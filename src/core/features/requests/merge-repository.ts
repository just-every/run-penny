import { captureMergeNotice, activateMergeNoticeStatements, mergeEffectSql } from './merge-notices'
import { projectContributions } from './contributions'
import type { DatabaseConnection } from '@/core/platform/database'
import { createRequestId } from './lifecycle-ids'
import { RequestLifecycleError } from './lifecycle-types'

/** What a caller decided on. The write goes ahead only while all of it is still true. */
export interface MergeExpectation { revision: string; isPublic: number; recipients: number }
export interface MergeTarget { id: string; slug: string; title: string; boardName: string }
interface UnmergeReview { mergeId?: string; reviewedMergeIds?: readonly string[] }

// The contribution rows retain membership. Only a source's own contrary
// choices need a snapshot when two links collapse into one. Recheck it in
// the batch so a concurrent edit cannot leave the final audit out of date.
const sourceContradictions = `(SELECT json_group_array(evidence_id) FROM (
  SELECT l.evidence_id FROM request_evidence_links l
  JOIN request_evidence_contributions c ON c.request_id=l.request_id AND c.evidence_id=l.evidence_id
  WHERE l.request_id=s.id AND l.stance='contradicting' ORDER BY l.evidence_id))`

function mergeConflict(error: unknown): never {
  // Another editor can change the edge between the read and the atomic batch.
  if (/request_unmerge_conflict|NOT NULL constraint failed: request_merges\.(source_request_id|target_request_id|updated_at)|UNIQUE constraint failed: request_merges\.source_request_id/.test(String(error))) {
    throw new RequestLifecycleError(409, 'merge_changed', 'The request group changed. Reload it and review the merge again.')
  }
  throw error
}

export class RequestMergeRepository {
  private readonly connection: DatabaseConnection

  constructor(connection: DatabaseConnection) {
    this.connection = connection
  }

  async merge(sourceSlug: string, targetSlug: string, operatorId: string, now: string, notifySubscribers=false, expected?: MergeExpectation, reviewedTargetId?: string): Promise<void> {
    const source = await this.findUnmergedRequest(sourceSlug)
    if (!source) throw new RequestLifecycleError(404, 'source_not_found', 'The duplicate request does not exist.')
    const target = await this.resolveCanonical(targetSlug)
    if (!target) throw new RequestLifecycleError(404, 'target_not_found', 'The canonical request does not exist.')
    if (reviewedTargetId !== undefined && target.id !== reviewedTargetId) throw new RequestLifecycleError(409, 'merge_changed', 'The destination changed. Review the merge again.')
    if (source.id === target.id) throw new RequestLifecycleError(409, 'merge_cycle', 'A request cannot merge into itself.')
    const visibility=await this.connection.binding.prepare('SELECT COUNT(DISTINCT b.visibility) AS count FROM requests r JOIN boards b ON b.id=r.board_id WHERE r.id IN (?,?)').bind(source.id,target.id).first<{count:number}>()
    if(visibility?.count!==1)throw new RequestLifecycleError(409,'merge_visibility_mismatch','Move requests to boards with the same visibility before merging.')
    const mergeId = createRequestId()
    await this.write(source.id, target.id, expected, [
      this.connection.binding.prepare(`
        INSERT INTO request_merges (id, source_request_id, target_request_id, actor_operator_id, merged_at, unmerged_at, unmerged_by_operator_id, created_at, updated_at)
        VALUES (?, (SELECT s.id FROM requests s WHERE s.id=? AND s.merged_into_request_id IS NULL AND ${sourceContradictions}=?),
          (SELECT t.id FROM requests t JOIN boards tb ON tb.id=t.board_id JOIN requests s ON s.id=? JOIN boards sb ON sb.id=s.board_id
            WHERE t.id=? AND t.merged_into_request_id IS NULL AND tb.visibility=sb.visibility
            AND t.id=(SELECT canonical_id FROM request_canonical_roots WHERE origin_id=(SELECT id FROM requests WHERE slug=?))),
          ?, ?, NULL, NULL, ?, ?)
      `).bind(mergeId, source.id, source.contradictions, source.id, target.id, targetSlug, operatorId, now, now, now),
      ...captureMergeNotice(this.connection.binding,mergeId,source.id,target.id,notifySubscribers,now),
      this.connection.binding.prepare(`
        INSERT INTO request_merge_evidence_transfers (merge_id, evidence_id, target_was_linked, created_at)
        SELECT ?, source_link.evidence_id,
          CASE WHEN EXISTS(SELECT 1 FROM request_evidence_links target_link WHERE target_link.request_id = ? AND target_link.evidence_id = source_link.evidence_id) THEN 1 ELSE 0 END,
          ?
        FROM request_evidence_links source_link WHERE source_link.request_id = ?
      `).bind(mergeId, target.id, now, source.id),
      this.connection.binding.prepare(`
        INSERT INTO request_merge_vote_transfers (merge_id, requester_id, target_had_vote, source_created_at, source_updated_at, created_at)
        SELECT ?, source_vote.requester_id,
          CASE WHEN EXISTS(SELECT 1 FROM request_votes target_vote WHERE target_vote.request_id = ? AND target_vote.requester_id = source_vote.requester_id) THEN 1 ELSE 0 END,
          source_vote.created_at, source_vote.updated_at, ?
        FROM request_votes source_vote WHERE source_vote.request_id = ?
      `).bind(mergeId, target.id, now, source.id),
      this.connection.binding.prepare(`
        INSERT INTO request_merge_follow_transfers (merge_id, requester_id, target_had_follow, source_permission_granted_at, source_muted_at, source_created_at, source_updated_at, created_at)
        SELECT ?, source_follow.requester_id,
          CASE WHEN EXISTS(SELECT 1 FROM request_follows target_follow WHERE target_follow.request_id = ? AND target_follow.requester_id = source_follow.requester_id) THEN 1 ELSE 0 END,
          source_follow.permission_granted_at, source_follow.muted_at, source_follow.created_at, source_follow.updated_at, ?
        FROM request_follows source_follow WHERE source_follow.request_id = ?
      `).bind(mergeId, target.id, now, source.id),
      this.connection.binding.prepare(`
        INSERT INTO request_merge_comment_transfers (merge_id, comment_id, created_at)
        SELECT ?, id, ? FROM request_comments WHERE request_id = ?
      `).bind(mergeId, now, source.id),
      this.connection.binding.prepare(`
        INSERT INTO request_merge_attachment_transfers (merge_id, attachment_id, created_at)
        SELECT ?, id, ? FROM attachments WHERE request_id = ? AND public_state = 'published'
      `).bind(mergeId, now, source.id),
      this.connection.binding.prepare(`INSERT OR IGNORE INTO request_tag_assignments (request_id, tag_id, created_at) SELECT ?, tag_id, ? FROM request_tag_assignments WHERE request_id = ?`).bind(target.id, now, source.id),
      this.connection.binding.prepare(`UPDATE requests SET merged_into_request_id = ?, merged_at = ?, updated_at = ? WHERE id = ?`).bind(target.id, now, now, source.id),
      ...projectContributions(this.connection, [target.id]),
      ...activateMergeNoticeStatements(this.connection.binding,now),
      this.connection.binding.prepare(`
        INSERT INTO audit_entries (id, actor_type, actor_id, action, entity_type, entity_id, occurred_at, details_json, created_at, updated_at)
        VALUES (?, 'operator', ?, 'request.merged', 'request', ?, ?, json_object(
          'canonicalRequestId',?, 'notifySubscribers',?, 'noticeRecipients',(SELECT COUNT(*) FROM penny_merge_notice_recipients WHERE merge_id=?),
          'mergeId',?, 'sourceContradictions',json(?)), ?, ?)
      `).bind(createRequestId(), operatorId, source.id, now, target.id,notifySubscribers?1:0,mergeId, mergeId, source.contradictions, now, now),
    ]).catch(mergeConflict)
  }

  async unmerge(sourceSlug: string, operatorId: string, now: string, expected?: MergeExpectation, review: UnmergeReview = {}): Promise<void> {
    const { mergeId, reviewedMergeIds } = review
    const merge = await this.connection.binding.prepare(`
      SELECT merge_row.id AS id, merge_row.source_request_id AS sourceId, merge_row.target_request_id AS targetId
      FROM request_merges merge_row
      INNER JOIN requests source ON source.id = merge_row.source_request_id
      WHERE source.slug = ? AND merge_row.unmerged_at IS NULL LIMIT 1
    `).bind(sourceSlug).first<{ id: string; sourceId: string; targetId: string }>()
    if (!merge) throw new RequestLifecycleError(409, 'not_merged', 'The request is not actively merged.')
    if (mergeId !== undefined && merge.id !== mergeId) throw new RequestLifecycleError(409, 'merge_changed', 'This request was merged again. Reload its group before reversing a merge.')
    const reviewed = reviewedMergeIds && JSON.stringify([...reviewedMergeIds].sort())
    await this.write(merge.sourceId, merge.targetId, expected, [
      // Only the edges in this group determine the split. A changed set must
      // abort the whole batch (updated_at is required). Notes may still arrive.
      this.connection.binding.prepare(`
        UPDATE request_merges SET unmerged_at=?1, unmerged_by_operator_id=?2,
          updated_at=CASE WHEN ?3 IS NULL OR ?3=(SELECT json_group_array(id) FROM (
            SELECT m.id FROM request_merges m JOIN request_canonical_roots r ON r.origin_id=m.source_request_id
            WHERE m.unmerged_at IS NULL AND r.canonical_id=(SELECT canonical_id FROM request_canonical_roots WHERE origin_id=?4)
            ORDER BY m.id
          )) THEN ?1 END
        WHERE id=?5
      `).bind(now, operatorId, reviewed ?? null, merge.sourceId, merge.id),
      this.connection.binding.prepare(`UPDATE requests SET merged_into_request_id = NULL, merged_at = NULL, updated_at = ? WHERE id = ?`).bind(now, merge.sourceId),
      ...projectContributions(this.connection, [merge.sourceId, merge.targetId], merge.id),
      this.connection.binding.prepare(`
        INSERT INTO audit_entries (id, actor_type, actor_id, action, entity_type, entity_id, occurred_at, details_json, created_at, updated_at)
        VALUES (?, 'operator', ?, 'request.unmerged', 'request', ?, ?, ?, ?, ?)
      `).bind(createRequestId(), operatorId, merge.sourceId, now, JSON.stringify({ mergeId: merge.id }), now, now),
    ]).catch(mergeConflict)
  }

  /** The expectation is checked inside the same transaction as the graph change. */
  private async write(sourceId: string, targetId: string, expected: MergeExpectation | undefined, statements: D1PreparedStatement[]): Promise<void> {
    const db = this.connection.binding
    if (!expected) { await db.batch(statements); return }
    const guard = createRequestId()
    try {
      await db.batch([
        db.prepare(`INSERT INTO requester_write_guards(id,permitted) SELECT ?3,
          CASE WHEN effect.isPublic=?4 AND effect.recipients=?5 AND EXISTS(SELECT 1 FROM requests WHERE id=?1 AND updated_at=?6) THEN 1 ELSE 0 END
          FROM (${mergeEffectSql}) effect`).bind(sourceId, targetId, guard, expected.isPublic, expected.recipients, expected.revision),
        ...statements,
        db.prepare('DELETE FROM requester_write_guards WHERE id=?').bind(guard),
      ])
    } catch (error) {
      if (String(error).includes('requester_write_admitted')) throw new RequestLifecycleError(409, 'revision_conflict', 'The duplicate or its subscribers changed. Read it again before merging.')
      throw error
    }
  }

  private async findUnmergedRequest(slug: string) {
    return this.connection.binding.prepare(`SELECT s.id,${sourceContradictions} AS contradictions
      FROM requests s WHERE s.slug=? AND s.merged_into_request_id IS NULL`).bind(slug).first<{ id: string; contradictions: string }>()
  }

  async resolveCanonical(slug: string): Promise<MergeTarget | null> {
    const select = `SELECT r.id,r.slug,r.title,b.name AS boardName,r.merged_into_request_id AS parent
      FROM requests r JOIN boards b ON b.id=r.board_id`
    type Row = MergeTarget & { parent: string | null }
    let current = await this.connection.binding.prepare(`${select} WHERE r.slug=?`).bind(slug).first<Row>()
    const seen = new Set<string>()
    while (current?.parent) {
      if (seen.has(current.id)) throw new RequestLifecycleError(409, 'merge_cycle', 'The merge history contains a cycle.')
      seen.add(current.id)
      current = await this.connection.binding.prepare(`${select} WHERE r.id=?`).bind(current.parent).first<Row>()
    }
    return current && { id: current.id, title: current.title, slug: current.slug, boardName: current.boardName }
  }
}
