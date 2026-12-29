import { voteImportanceSql } from '../requests/vote-importance'
import type { FormulaRow } from './formulas'

type Counts = Omit<FormulaRow, 'importance'> & {
  importance1: number
  importance2: number
  importance3: number
  importance4: number
}

/** Use the current request projection for both views. A vote belongs to one
 * request, but its voter, account and evidence can recur across a feature. */
export async function comparisonRows(db: D1Database, entity: 'requests' | 'features'): Promise<FormulaRow[]> {
  const members = entity === 'requests'
    ? 'SELECT id, title, id AS request_id FROM current_requests'
    : `SELECT f.id, f.name AS title, r.id AS request_id
       FROM penny_features f LEFT JOIN penny_feature_requests l ON l.feature_id=f.id
       LEFT JOIN current_requests r ON r.id=l.request_id`

  // Count choices before joining a voter to potentially several accounts.
  // Evidence uses only its own account, including when it has none.
  const rows = await db.prepare(`WITH current_requests AS (
      SELECT id, title FROM requests WHERE withdrawn_at IS NULL AND merged_into_request_id IS NULL
    ), members AS (${members}), voters AS (
      SELECT m.id, v.requester_id, ${voteImportanceSql()} AS importance
      FROM members m JOIN request_votes v ON v.request_id=m.request_id
      JOIN requesters p ON p.id=v.requester_id AND p.blocked_at IS NULL
    ), choices AS (
      SELECT id, count(*) AS requestVotes,
        count(*) FILTER (WHERE importance=1) AS importance1,
        count(*) FILTER (WHERE importance=2) AS importance2,
        count(*) FILTER (WHERE importance=3) AS importance3,
        count(*) FILTER (WHERE importance=4) AS importance4
      FROM voters GROUP BY id
    ), links AS (
      SELECT v.id, v.requester_id, a.account_id, NULL AS evidence_id, 'vote' AS source
      FROM voters v LEFT JOIN requester_account_links a ON a.requester_id=v.requester_id
      UNION ALL
      SELECT m.id, NULL, e.account_id, e.id, l.stance
      FROM members m JOIN request_evidence_links l ON l.request_id=m.request_id
      JOIN evidence_items e ON e.id=l.evidence_id
    )
    SELECT r.id, r.title, coalesce(c.requestVotes,0) AS requestVotes,
      count(DISTINCT requester_id) AS votes,
      count(DISTINCT requester_id) FILTER (WHERE account_id IS NULL) AS votersWithoutAccount,
      count(DISTINCT account_id) FILTER (WHERE source='vote') AS voterAccounts,
      count(DISTINCT account_id) FILTER (WHERE source IN ('vote','supporting')) AS accountsWithVoteOrSupport,
      count(DISTINCT account_id) AS accounts,
      count(DISTINCT evidence_id) AS evidence,
      count(DISTINCT evidence_id) FILTER (WHERE account_id IS NULL) AS evidenceWithoutAccount,
      count(DISTINCT evidence_id) FILTER (WHERE source='supporting') AS supportingEvidence,
      count(DISTINCT account_id) FILTER (WHERE source='supporting') AS supportingEvidenceAccounts,
      count(DISTINCT evidence_id) FILTER (WHERE source='supporting' AND account_id IS NULL) AS supportingWithoutAccount,
      count(DISTINCT evidence_id) FILTER (WHERE source='contradicting') AS contradictingEvidence,
      count(DISTINCT account_id) FILTER (WHERE source='contradicting') AS contradictingEvidenceAccounts,
      count(DISTINCT evidence_id) FILTER (WHERE source='contradicting' AND account_id IS NULL) AS contradictingWithoutAccount,
      coalesce(c.importance1,0) AS importance1, coalesce(c.importance2,0) AS importance2,
      coalesce(c.importance3,0) AS importance3, coalesce(c.importance4,0) AS importance4
    FROM (SELECT DISTINCT id, title FROM members) r
    LEFT JOIN choices c ON c.id=r.id LEFT JOIN links l ON l.id=r.id
    GROUP BY r.id ORDER BY r.title, r.id`).all<Counts>()

  return rows.results.map(({ importance1, importance2, importance3, importance4, ...row }) => ({
    ...row, importance: [importance1, importance2, importance3, importance4],
  }))
}
