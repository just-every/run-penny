import { z } from 'zod'
import { MutationError } from '@/core/app/operator-mutations'
import { caseList, casePage, caseSelection, type CaseState } from '../evidence/case-service'
import { provenance, receiptTotal } from './billing'

export const caseQueue = caseList.extend({ reportedCharges: z.boolean().optional() })

// Split safe integer receipts before SUM so neither SQLite's signed 64-bit
// accumulator nor D1's number transport rounds a large queue. Each part is
// below 10^8 per charge. Return the sums as text and recombine with BigInt.
const base = 100_000_000
const amount = (high: string, low: string) => BigInt(high) * BigInt(base) + BigInt(low)
type Total = ReturnType<typeof receiptTotal>
type ReportedCase = CaseState & { totals: (Total & { sampleEvidenceId: string })[] }
type Row = {
  currency: string; chargeCount: number; caseCount: number
  grossHigh: string; grossLow: string; refundHigh: string; refundLow: string
} & ({ source: null } | (CaseState & { sampleEvidenceId: string }))

export async function reportedCases(db: D1Database, actor: string, query: z.infer<typeof caseQueue>) {
  if (query.status === 'closed') throw new MutationError(422, 'Reported charges are for open cases.')
  const { after, limit } = query
  const eligible = caseSelection(actor, { ...query, status: 'open', after: undefined })

  // One snapshot. Deduplicate links by case and charge before paging cases.
  // The NULL pair represents the entire filtered queue, independent of the
  // cursor. Charge IDs identify unique (billing source, charge reference) pairs.
  const { results } = await db.prepare(`WITH eligible AS (${eligible.sql}),
    links AS (
      SELECT q.source, q.caseRef, b.charge_id, MIN(b.evidence_id) AS evidenceId
      FROM eligible q JOIN penny_support_cases s ON s.source=q.source AND s.case_ref=q.caseRef
      JOIN evidence_items e ON e.id=s.evidence_id AND e.source_type='support_conversation'
      JOIN penny_billing_evidence b ON b.evidence_id=e.id AND b.account_id=e.account_id
      GROUP BY q.source, q.caseRef, b.charge_id
    ), matched AS (
      SELECT DISTINCT source, caseRef FROM links
    ), page AS (
      SELECT * FROM matched WHERE (source,caseRef)>(?,?) ORDER BY source,caseRef LIMIT ?
    ), selected AS (
      SELECT NULL AS source, NULL AS caseRef, charge_id, NULL AS evidenceId FROM links GROUP BY charge_id
      UNION ALL
      SELECT l.* FROM links l JOIN page USING(source,caseRef)
    )
    SELECT s.source, s.caseRef, q.status, q.ownerOperatorId, q.revision,
      (SELECT COUNT(*) FROM matched) AS caseCount, MIN(s.evidenceId) AS sampleEvidenceId,
      c.currency, COUNT(*) AS chargeCount,
      CAST(SUM(c.gross_minor / ${base}) AS TEXT) AS grossHigh,
      CAST(SUM(c.gross_minor % ${base}) AS TEXT) AS grossLow,
      CAST(SUM(c.refunded_minor / ${base}) AS TEXT) AS refundHigh,
      CAST(SUM(c.refunded_minor % ${base}) AS TEXT) AS refundLow
    FROM selected s JOIN penny_billing_charges c ON c.id=s.charge_id
    LEFT JOIN eligible q ON q.source=s.source AND q.caseRef=s.caseRef
    GROUP BY s.source, s.caseRef, c.currency ORDER BY s.source, s.caseRef, c.currency`)
    .bind(...eligible.params, after?.source ?? '', after?.caseRef ?? '', limit + 1).all<Row>()

  const queueTotals: Total[] = []
  const cases: ReportedCase[] = []
  for (const row of results) {
    const total = receiptTotal(row.currency, row.chargeCount,
      amount(row.grossHigh, row.grossLow), amount(row.refundHigh, row.refundLow))
    if (row.source === null) {
      queueTotals.push(total)
      continue
    }
    const { source, caseRef, status, ownerOperatorId, revision, sampleEvidenceId } = row
    let item = cases.at(-1)
    if (item?.source !== source || item.caseRef !== caseRef) {
      item = { source, caseRef, status, ownerOperatorId, revision, totals: [] }
      cases.push(item)
    }
    item.totals.push({ ...total, sampleEvidenceId })
  }
  return { ...provenance, caseCount: results[0]?.caseCount ?? 0, queueTotals, ...casePage(cases, limit) }
}
