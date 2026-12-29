import type { DatabaseConnection } from '@/core/platform/database'

/** The editor and the write use the same per-origin choice. An earlier merge
 * has no snapshot, but an explicit choice made on this live link may survive.
 * Never infer a choice from a different request or from before an unlink. */
export function mergeStanceSql(origin: string, merge: string, evidence: string) {
  return `COALESCE(
    (SELECT CASE WHEN EXISTS(SELECT 1 FROM json_each(a.details_json,'$.sourceContradictions') WHERE value=${evidence})
      THEN 'contradicting' ELSE 'supporting' END FROM audit_entries a
      WHERE a.entity_type='request' AND a.entity_id=${origin} AND a.action='request.merged'
      AND json_extract(a.details_json,'$.mergeId')=${merge} AND json_type(a.details_json,'$.sourceContradictions')='array'),
    (SELECT CASE WHEN a.action='evidence.linked' AND json_extract(a.details_json,'$.stance') IN ('supporting','contradicting')
      THEN json_extract(a.details_json,'$.stance') END FROM audit_entries a
      JOIN request_merges prior ON prior.id=${merge} AND prior.source_request_id=${origin}
      JOIN request_evidence_contributions original ON original.request_id=prior.source_request_id AND original.evidence_id=a.entity_id
      WHERE a.entity_type='evidence' AND a.entity_id=${evidence} AND a.action IN ('evidence.linked','evidence.unlinked')
      AND json_extract(a.details_json,'$.target')='request' AND json_extract(a.details_json,'$.targetId')=${origin}
      AND a.occurred_at BETWEEN original.created_at AND prior.merged_at
      ORDER BY a.occurred_at DESC,a.rowid DESC LIMIT 1))`
}

function groupScope(roots: readonly string[]) {
  const canonical = `SELECT canonical_id FROM request_canonical_roots WHERE origin_id IN (${roots.map(() => '?').join(',')})`
  return { canonical, origins: `SELECT origin_id FROM request_canonical_roots WHERE canonical_id IN (${canonical})` }
}

/** Direct actions keep their origin across any number/order of merge reversals.
 * Call inside the same D1 batch as the action or graph change. */
export function projectContributions(database: DatabaseConnection, roots: readonly string[], reversedMergeId?: string): D1PreparedStatement[] {
  const db = database.binding
  const { canonical, origins } = groupScope(roots)
  return [
    db.prepare(`DELETE FROM request_votes WHERE request_id IN (${origins})`).bind(...roots),
    db.prepare(`INSERT INTO request_votes(request_id,requester_id,created_at,updated_at)
      SELECT r.canonical_id,c.requester_id,MIN(c.created_at),MAX(c.updated_at)
      FROM request_vote_contributions c JOIN requests origin ON origin.id=c.request_id AND origin.withdrawn_at IS NULL
      JOIN request_canonical_roots r ON r.origin_id=c.request_id
      WHERE r.canonical_id IN (${canonical}) GROUP BY r.canonical_id,c.requester_id`).bind(...roots),
    db.prepare(`DELETE FROM request_follows WHERE request_id IN (${origins})`).bind(...roots),
    db.prepare(`INSERT INTO request_follows(request_id,requester_id,permission_granted_at,muted_at,created_at,updated_at)
      SELECT r.canonical_id,c.requester_id,MIN(c.permission_granted_at),
        CASE WHEN COUNT(*)=COUNT(c.muted_at) THEN MAX(c.muted_at) ELSE NULL END,MIN(c.created_at),MAX(c.updated_at)
      FROM request_follow_contributions c JOIN request_canonical_roots r ON r.origin_id=c.request_id
      WHERE r.canonical_id IN (${canonical}) AND (
        NOT EXISTS(SELECT 1 FROM requester_update_permissions p WHERE p.request_id=c.request_id AND p.requester_id=c.requester_id) OR
        EXISTS(SELECT 1 FROM requester_update_permissions p WHERE p.request_id=c.request_id AND p.requester_id=c.requester_id AND p.revoked_at IS NULL)) GROUP BY r.canonical_id,c.requester_id`).bind(...roots),
    ...projectEvidenceLinks(db, roots, { reversedMergeId }),
    db.prepare(`UPDATE request_comments SET request_id=(SELECT canonical_id FROM request_canonical_roots WHERE origin_id=origin_request_id)
      WHERE origin_request_id IN (${origins})`).bind(...roots),
    // Private originals stay at their origin. Once transferred, custody follows
    // reversals even when the file is subsequently rejected.
    db.prepare(`UPDATE attachments SET request_id=(SELECT canonical_id FROM request_canonical_roots WHERE origin_id=origin_request_id)
      WHERE (public_state='published' OR request_id!=origin_request_id) AND origin_request_id IN (${origins})`).bind(...roots),
  ]
}

/** Rebuild the links shown for a group. Name one evidence item to leave every
 * other link in the group exactly as it is. */
export function projectEvidenceLinks(db: D1Database, roots: readonly string[], { reversedMergeId, evidenceId }: { reversedMergeId?: string; evidenceId?: string } = {}): D1PreparedStatement[] {
  const { canonical, origins } = groupScope(roots)
  const only = (column: string) => evidenceId === undefined ? '' : `AND ${column}=?`
  const item = evidenceId === undefined ? [] : [evidenceId]
  return [
    // Visit each parent before its children and each earlier branch before a
    // later sibling. A shared link keeps the survivor's choice, even if that
    // choice came from a nested duplicate. Splitting removes just one branch.
    db.prepare(`WITH RECURSIVE members(canonical_id,origin_id,merge_id,path) AS (
      SELECT r.id,r.id,closed.id,'' FROM requests r
      LEFT JOIN request_merges closed ON closed.source_request_id=r.id AND closed.id=?
      WHERE r.id IN (${canonical})
      UNION ALL
      SELECT parent.canonical_id,child.id,m.id,
        parent.path || '/' || COALESCE(m.merged_at,child.merged_at,'') || printf(':%020d',m.rowid)
      FROM members parent JOIN requests child ON child.merged_into_request_id=parent.origin_id
      LEFT JOIN request_merges m ON m.source_request_id=child.id AND m.unmerged_at IS NULL
    ), ranked AS (
      SELECT r.canonical_id,r.origin_id,r.merge_id,c.evidence_id,
        MIN(c.created_at) OVER (PARTITION BY r.canonical_id,c.evidence_id) AS created_at,
        ROW_NUMBER() OVER (PARTITION BY r.canonical_id,c.evidence_id ORDER BY r.path,r.origin_id) AS priority
      FROM members r JOIN request_evidence_contributions c ON c.request_id=r.origin_id ${only('c.evidence_id')}
    )
    INSERT INTO request_evidence_links(request_id,evidence_id,created_at,stance)
      SELECT link.canonical_id,link.evidence_id,link.created_at,COALESCE(
        direct.stance,
        ${mergeStanceSql('link.origin_id','link.merge_id','link.evidence_id')},
        -- Earlier merges have no snapshot. Keep the surviving link within this group.
        current.stance,
        (SELECT old.stance FROM request_evidence_links old
          WHERE old.request_id IN (${origins}) AND old.evidence_id=link.evidence_id ORDER BY old.request_id LIMIT 1),
        'supporting')
      FROM ranked link LEFT JOIN request_evidence_links direct
        ON direct.request_id=link.origin_id AND direct.evidence_id=link.evidence_id
      LEFT JOIN request_evidence_links current
        ON current.request_id=link.canonical_id AND current.evidence_id=link.evidence_id
      WHERE link.priority=1
      ON CONFLICT(request_id,evidence_id) DO UPDATE SET created_at=excluded.created_at,stance=excluded.stance
      WHERE request_evidence_links.created_at<>excluded.created_at OR request_evidence_links.stance<>excluded.stance`)
      .bind(reversedMergeId ?? null,...roots,...item,...roots),
    db.prepare(`DELETE FROM request_evidence_links WHERE request_id IN (${origins}) ${only('evidence_id')}
      AND NOT EXISTS (SELECT 1 FROM request_evidence_contributions c JOIN request_canonical_roots r ON r.origin_id=c.request_id
        WHERE r.canonical_id=request_evidence_links.request_id AND c.evidence_id=request_evidence_links.evidence_id)`).bind(...roots,...item),
  ]
}

export const contributionScope = 'SELECT origin_id FROM request_canonical_roots WHERE canonical_id=(SELECT canonical_id FROM request_canonical_roots WHERE origin_id=?)'
