import { boundedIds } from '../workspace/list-query'

export interface RequestBusiness {
  accountCount: number
  /** Each account counts once however often its people ask. Null when no linked account has a revenue figure. */
  revenueCents: number | null
  accountsWithoutRevenue: number
  mergedInto: string | null
}

/** Who stands behind each request: the accounts of its current voters and of its linked evidence. */
export async function requestBusiness(db: D1Database, ids: readonly string[]): Promise<Map<string, RequestBusiness>> {
  const rows = await db.prepare(`WITH picked AS (SELECT r.id,r.merged_into_request_id FROM requests r${boundedIds('r', ids)}),
    linked AS (
      SELECT v.request_id,l.account_id FROM request_votes v JOIN picked ON picked.id=v.request_id
      JOIN requesters p ON p.id=v.requester_id AND p.blocked_at IS NULL JOIN requester_account_links l ON l.requester_id=v.requester_id
      UNION SELECT e.request_id,i.account_id FROM request_evidence_links e JOIN picked ON picked.id=e.request_id
      JOIN evidence_items i ON i.id=e.evidence_id WHERE i.account_id IS NOT NULL
    ) SELECT picked.id,COUNT(a.id) AS accountCount,SUM(a.revenue_cents) AS revenueCents,
      COUNT(a.id)-COUNT(a.revenue_cents) AS accountsWithoutRevenue,
      (SELECT target.slug FROM request_canonical_roots root JOIN requests target ON target.id=root.canonical_id
        WHERE root.origin_id=picked.id AND picked.merged_into_request_id IS NOT NULL) AS mergedInto
    FROM picked LEFT JOIN linked ON linked.request_id=picked.id LEFT JOIN accounts a ON a.id=linked.account_id GROUP BY picked.id`)
    .bind(...ids).all<RequestBusiness & { id: string }>()
  return new Map(rows.results.map(({ id, ...row }) => [id, row]))
}
