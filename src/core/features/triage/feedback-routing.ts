import { activeOwnerSql } from '../ownership/repository'
import { snapshotUlidSql } from '../decisions/write-support'

export const availableRoutingTargets = `(rule.board_id IS NULL OR EXISTS(SELECT 1 FROM boards WHERE id=rule.board_id AND archived_at IS NULL))
 AND (rule.owner_id IS NULL OR ${activeOwnerSql('rule.owner_id')})
 AND (rule.tag_id IS NULL OR EXISTS(SELECT 1 FROM tags WHERE id=rule.tag_id))`

/** Shared by preview and capture. Earlier rules take priority for the one owner.
 * Tag rules accumulate in order, with duplicates attributed to the first rule. */
export const routingMatches = `
 eligible AS (SELECT rule.* FROM rules rule WHERE ${availableRoutingTargets}),
 ranked AS (
  SELECT item.id,item.source_type,item.board_id,item.wording,rule.position,rule.owner_id,rule.tag_id,
    row_number() OVER (PARTITION BY item.id,rule.tag_id ORDER BY rule.position) AS priority
  FROM items item JOIN eligible rule
    ON (rule.source_type IS NULL OR rule.source_type=item.source_type)
    AND (rule.board_id IS NULL OR rule.board_id=item.board_id)
    AND (rule.keyword IS NULL OR instr(lower(item.wording),lower(rule.keyword))>0)
 ),
 matched AS (SELECT * FROM ranked WHERE priority=1)`

export function captureFeedbackBoard(db: D1Database, evidenceId: string, boardSlug: string | null | undefined) {
 if (!boardSlug) return []
 return [db.prepare(`INSERT INTO penny_feedback_capture_boards(evidence_id,board_id)
  SELECT ?,id FROM boards WHERE slug=? AND archived_at IS NULL`).bind(evidenceId, boardSlug)]
}

export function routeCapturedFeedback(db: D1Database, evidenceId: string, requestId: string | null, now: string) {
 const cte = `WITH rules AS (SELECT * FROM penny_feedback_rules), items AS (
  SELECT e.id,e.source_type,b.board_id,v.wording
  FROM evidence_items e JOIN evidence_versions v ON v.evidence_id=e.id AND v.version_number=1
  LEFT JOIN penny_feedback_capture_boards b ON b.evidence_id=e.id WHERE e.id=?
 ),${routingMatches}`
 const apply = (table: 'requests' | 'evidence', id: string) => {
  const key = table === 'requests' ? 'request_id' : 'evidence_id'
  const ownerTable = table === 'requests' ? 'penny_request_owners' : 'penny_evidence_owners'
  const tagTable = table === 'requests' ? 'request_tag_assignments' : 'evidence_tag_assignments'
  return [
   db.prepare(`${cte}
    INSERT INTO ${ownerTable}(${key},operator_id,updated_at)
    SELECT ?,owner_id,? FROM matched WHERE owner_id IS NOT NULL
    ON CONFLICT(${key}) DO UPDATE SET operator_id=excluded.operator_id,updated_at=excluded.updated_at`).bind(evidenceId,id,now),
   db.prepare(`${cte}
    INSERT INTO ${tagTable}(${key},tag_id,created_at)
    SELECT ?,tag_id,? FROM matched WHERE tag_id IS NOT NULL
    ON CONFLICT(${key},tag_id) DO NOTHING`).bind(evidenceId,id,now),
  ]
 }
 // Native retries are fenced by the submission key in this same batch. A
 // request and its evidence receive the same routing with one audit per action.
 return [
  ...apply('evidence',evidenceId),
  ...(requestId ? apply('requests',requestId) : []),
  db.prepare(`${cte}
   INSERT INTO audit_entries(id,actor_type,actor_id,action,entity_type,entity_id,details_json,occurred_at,created_at,updated_at)
   SELECT ${snapshotUlidSql(now)},'system','feedback-routing',
     CASE WHEN owner_id IS NOT NULL THEN 'triage.rule_assigned' ELSE 'triage.rule_tagged' END,
     'evidence',id,json_object('position',position,'ownerId',owner_id,'tagId',tag_id),?,?,?
   FROM matched ORDER BY position`).bind(evidenceId,now,now,now),
 ]
}
