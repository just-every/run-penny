import type { EvidenceLink, LinkOrigin } from './inherited-link'

const originsSql = `WITH RECURSIVE members(id) AS (
    SELECT ?1 UNION SELECT child.id FROM members JOIN requests child ON child.merged_into_request_id=members.id
  )
  SELECT origin.id,origin.slug,origin.title FROM members
  JOIN request_evidence_contributions c ON c.request_id=members.id AND c.evidence_id=?2
  JOIN requests origin ON origin.id=members.id WHERE members.id<>?1 ORDER BY origin.merged_at,origin.id`

/** The merged requests that still bring this evidence to the survivor. */
export const inheritedOrigins = (db: D1Database, requestId: string, evidenceId: string) =>
  db.prepare(originsSql).bind(requestId, evidenceId)

/** Runs inside the unlink batch, where no merge can commit in between. The
 * missing guard ID aborts everything when there is no direct link to remove. */
export const refuseInheritedUnlink = (db: D1Database, requestId: string, evidenceId: string) =>
  db.prepare(`INSERT INTO requester_write_guards(id,permitted) SELECT NULL,1 WHERE EXISTS(${originsSql})
    AND NOT EXISTS(SELECT 1 FROM request_evidence_contributions WHERE request_id=?1 AND evidence_id=?2)`)
    .bind(requestId, evidenceId)
export const inheritedUnlinkRefused = (error: unknown) =>
  String(error).includes('NOT NULL constraint failed: requester_write_guards.id')

/** Each surviving request is expanded once for all the evidence on a page. */
export const requestLinks = (db: D1Database, evidenceIds: readonly string[]) => db.prepare(`WITH RECURSIVE
  links AS (SELECT * FROM request_evidence_links WHERE evidence_id IN (SELECT value FROM json_each(?))),
  members(canonical_id,id) AS (
    SELECT request_id,request_id FROM links
    UNION SELECT members.canonical_id,child.id FROM members JOIN requests child ON child.merged_into_request_id=members.id
  )
  SELECT l.evidence_id AS entityId,'request' AS target,l.request_id AS targetId,r.title AS label,l.stance,
    EXISTS(SELECT 1 FROM request_evidence_contributions c WHERE c.request_id=l.request_id AND c.evidence_id=l.evidence_id) AS own,
    (SELECT json_group_array(json_object('id',id,'slug',slug,'title',title)) FROM (
      SELECT origin.id,origin.slug,origin.title FROM members JOIN request_evidence_contributions c
        ON c.request_id=members.id AND c.evidence_id=l.evidence_id JOIN requests origin ON origin.id=members.id
      WHERE members.canonical_id=l.request_id AND members.id<>l.request_id ORDER BY origin.merged_at,origin.id)) AS inheritedFrom
  FROM links l JOIN requests r ON r.id=l.request_id`).bind(JSON.stringify(evidenceIds))
const betLinks = (db: D1Database, evidenceIds: readonly string[]) => db.prepare(`SELECT l.evidence_id AS entityId,'bet' AS target,
    l.candidate_bet_id AS targetId,b.title AS label,l.stance FROM candidate_bet_evidence_links l
  JOIN candidate_bets b ON b.id=l.candidate_bet_id WHERE l.evidence_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(evidenceIds))

/** Run these two statements in one batch, then read them with evidenceLinks. */
export const linkStatements = (db: D1Database, evidenceIds: readonly string[]) => [requestLinks(db, evidenceIds), betLinks(db, evidenceIds)]
type LinkRow = Omit<EvidenceLink, 'own' | 'inheritedFrom'> & { entityId: string; own?: number; inheritedFrom?: string }
export function evidenceLinks(results: readonly D1Result<unknown>[], evidenceId: string): EvidenceLink[] {
  return results.flatMap(result => result.results as LinkRow[]).filter(row => row.entityId === evidenceId)
    .map(({ entityId: _, own, inheritedFrom, ...link }) => {
      const origins = JSON.parse(inheritedFrom ?? '[]') as LinkOrigin[]
      return origins.length ? { ...link, own: Boolean(own), inheritedFrom: origins } : link
    })
}
