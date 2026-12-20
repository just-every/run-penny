import { lastSafePage } from '../workspace/list-query'
import { z } from 'zod'
import { MutationError } from '@/core/app/operator-mutations'
import { createUlid } from '@/core/shared/ulid'
import { audit } from '../decisions/write-support'
import { currentCase } from '../evidence/case-service'
import { supportCase } from '../evidence/support-case'
import { requestStatusExpression } from '../requests/status-sql'

const reference = z.string().max(160).regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/)
const identity = {
  source: z.string().max(64).regex(/^[a-z0-9][a-z0-9_-]*$/),
  accountRef: reference,
  chargeRef: reference,
}
export const receiptInput = z.strictObject({
  ...identity, accountId: reference, evidenceId: reference,
  currency: z.string().regex(/^[A-Z]{3}$/),
  grossMinor: z.number().int().positive(),
  refundedMinor: z.number().int().nonnegative(),
  expectedRevision: z.number().int().nonnegative(),
  // Undeclared MCP arguments are ignored. Explicitly reject a verification claim.
  paymentVerified: z.literal(false).optional(),
})
const pageNumber = z.number().int().min(1).max(lastSafePage(50)).default(1)
export const caseQuery = supportCase.extend({ page: pageNumber })
export const receiptQuery = z.strictObject({
  ...identity, chargeRef: reference.optional(), page: pageNumber,
})

const supportedCurrencies = new Set(Intl.supportedValuesOf('currency'))
export const provenance = { sourceKind: 'caller_supplied', paymentVerified: false } as const
const conflict = () => new MutationError(409, 'Check the account, charge and current receipt revision.')
type Amounts = { currency: string; grossMinor: number; refundedMinor: number }
type Charge = Amounts & { id: string; revision: number; accountId: string }

export async function receiptAccount(db: D1Database, evidenceId: string, accountId: string) {
  const evidence = await db.prepare('SELECT account_id FROM evidence_items WHERE id=?').bind(evidenceId).first<{ account_id: string | null }>()
  if (!evidence) throw new MutationError(404, 'Evidence unavailable.')
  if (evidence.account_id !== accountId) throw conflict()
  return evidence.account_id
}

export async function recordReceipt(db: D1Database, input: z.infer<typeof receiptInput>, actor: string, now: string) {
  const { source, accountId, accountRef, chargeRef, evidenceId, currency, grossMinor, refundedMinor, expectedRevision } = input
  if (refundedMinor > grossMinor || !supportedCurrencies.has(currency)) {
    throw new MutationError(422, 'Use a supported currency and a cumulative refund at most equal to the gross receipt.')
  }
  await receiptAccount(db, evidenceId, accountId)

  const current = await db.prepare(`SELECT id, account_id AS accountId, currency, gross_minor AS grossMinor,
    refunded_minor AS refundedMinor, revision FROM penny_billing_charges WHERE source=? AND charge_ref=?`)
    .bind(source, chargeRef).first<Charge>()
  if ((current?.revision ?? 0) !== expectedRevision ||
    (current && (current.accountId !== accountId || current.currency !== currency || current.grossMinor !== grossMinor))) throw conflict()

  const id = current?.id ?? createUlid()
  const revision = current?.refundedMinor === refundedMinor ? expectedRevision : expectedRevision + 1
  // The unique keys refuse either direction of rebinding. A concurrent correction
  // fails the revision CHECK, rolling the entire attribution and audit batch back.
  try {
    await db.batch([
      db.prepare(`INSERT INTO penny_billing_accounts(source,account_id,account_ref,created_at)
        SELECT ?,?,?,? WHERE NOT EXISTS (
          SELECT 1 FROM penny_billing_accounts WHERE source=? AND account_id=? AND account_ref=?
        )`).bind(source, accountId, accountRef, now, source, accountId, accountRef),
      current
        ? db.prepare(`UPDATE penny_billing_charges SET refunded_minor=?,
            revision=CASE WHEN revision=? THEN ? ELSE 0 END, updated_at=? WHERE id=?`)
          .bind(refundedMinor, expectedRevision, revision, now, id)
        : db.prepare(`INSERT INTO penny_billing_charges
            (id,source,account_id,charge_ref,currency,gross_minor,refunded_minor,revision,created_at,updated_at)
            VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(id, source, accountId, chargeRef, currency, grossMinor, refundedMinor, revision, now, now),
      db.prepare(`INSERT INTO penny_billing_evidence(charge_id,evidence_id,account_id,created_at)
        VALUES(?,?,?,?) ON CONFLICT(charge_id,evidence_id) DO NOTHING`).bind(id, evidenceId, accountId, now),
      audit(db, actor, 'account', accountId, 'billing.receipt_recorded', now, { chargeId: id, evidenceId, revision }),
    ])
  } catch (error) {
    if (/billing_revision|UNIQUE constraint failed: penny_billing_|FOREIGN KEY constraint failed/.test(String(error))) throw conflict()
    throw error
  }
  return { id, revision, ...provenance }
}

// Aggregate distinct charge rows, never evidence rows or account ARR. Decimal
// strings keep even a total above Number.MAX_SAFE_INTEGER exact on the wire.
export function receiptTotals(rows: Amounts[]) {
  const groups = new Map<string, { count: number; gross: bigint; refunded: bigint }>()
  for (const row of rows) {
    const group = groups.get(row.currency) ?? { count: 0, gross: 0n, refunded: 0n }
    group.count++
    group.gross += BigInt(row.grossMinor)
    group.refunded += BigInt(row.refundedMinor)
    groups.set(row.currency, group)
  }
  return [...groups.keys()].sort().map(currency => {
    const { count, gross, refunded } = groups.get(currency)!
    return receiptTotal(currency, count, gross, refunded)
  })
}

export function receiptTotal(currency: string, chargeCount: number, gross: bigint, refunded: bigint) {
  return { currency, chargeCount, grossMinor: String(gross), refundedMinor: String(refunded),
    netMinor: String(gross - refunded), ...provenance }
}

function refundState({ grossMinor, refundedMinor }: Amounts) {
  return refundedMinor === 0 ? 'none' : refundedMinor === grossMinor ? 'full' : 'partial'
}

export async function affectedRequests(db: D1Database, query: z.infer<typeof receiptQuery>) {
  const { source, accountRef, chargeRef, page } = query
  const matches = `FROM penny_billing_accounts a JOIN penny_billing_charges c
    ON c.source=a.source AND c.account_id=a.account_id
    WHERE a.source=? AND a.account_ref=? AND (? IS NULL OR c.charge_ref=?)`
  const params = [source, accountRef, chargeRef ?? null, chargeRef ?? null]
  const [charges, linked] = await db.batch([
    db.prepare(`SELECT c.id, c.account_id AS accountId, c.currency, c.gross_minor AS grossMinor,
      c.refunded_minor AS refundedMinor, c.revision ${matches}`).bind(...params),
    db.prepare(`SELECT r.id, r.slug, r.title, ${requestStatusExpression} AS status,
        count(DISTINCT l.evidence_id) AS evidenceCount, min(l.evidence_id) AS sampleEvidenceId
      FROM requests r JOIN request_evidence_links l ON l.request_id=r.id
      JOIN penny_billing_evidence e ON e.evidence_id=l.evidence_id
      WHERE e.charge_id IN (SELECT c.id ${matches})
      GROUP BY r.id ORDER BY r.id LIMIT 51 OFFSET ?`).bind(...params, (page - 1) * 50),
  ])
  const rows = charges.results as Charge[]
  if (!rows.length) throw new MutationError(404, 'Receipt unavailable.')
  const first = rows[0]
  return { ...provenance, source, accountRef, accountId: first.accountId,
    ...(chargeRef ? { charge: { ...first, chargeRef, refundState: refundState(first) } } : {}),
    totals: receiptTotals(rows), requests: linked.results.slice(0, 50), nextPage: linked.results.length > 50 ? page + 1 : null }
}

type CaseCharge = Charge & { evidenceId: string; source: string; accountRef: string; chargeRef: string }

// Page each relationship separately in one snapshot. Joining requests to
// charges via the case (or account) would invent links between complaints.
export async function supportCaseReport(db: D1Database, { source, caseRef, page }: z.infer<typeof caseQuery>) {
  const matches = `FROM penny_support_cases sc JOIN evidence_items e ON e.id=sc.evidence_id
    WHERE e.source_type='support_conversation' AND sc.source=? AND sc.case_ref=?`
  const params = [source, caseRef, (page - 1) * 50]
  const [state, history, evidence, requests, charges] = await db.batch<Record<string, unknown>>([
    currentCase(db, { source, caseRef }),
    db.prepare(`SELECT id,revision,operation,status,owner_id AS ownerOperatorId,body,
        actor_id AS actorId,occurred_at AS occurredAt FROM penny_case_events
      WHERE source=? AND case_ref=? ORDER BY revision LIMIT 51 OFFSET ?`).bind(...params),
    db.prepare(`SELECT e.id, e.account_id AS accountId, e.observed_at AS observedAt
      ${matches} ORDER BY e.id LIMIT 51 OFFSET ?`).bind(...params),
    db.prepare(`SELECT l.evidence_id AS evidenceId, r.id, r.slug, r.title, ${requestStatusExpression} AS status, l.stance
      FROM request_evidence_links l JOIN requests r ON r.id=l.request_id
      WHERE l.evidence_id IN (SELECT e.id ${matches})
      ORDER BY l.evidence_id, r.id LIMIT 51 OFFSET ?`).bind(...params),
    db.prepare(`SELECT b.evidence_id AS evidenceId, c.id, c.source, a.account_ref AS accountRef,
        c.account_id AS accountId, c.charge_ref AS chargeRef, c.currency, c.revision,
        c.gross_minor AS grossMinor, c.refunded_minor AS refundedMinor
      FROM penny_billing_evidence b JOIN penny_billing_charges c ON c.id=b.charge_id AND c.account_id=b.account_id
      JOIN penny_billing_accounts a ON a.source=c.source AND a.account_id=c.account_id
      WHERE b.evidence_id IN (SELECT e.id ${matches})
      ORDER BY b.evidence_id, c.id LIMIT 51 OFFSET ?`).bind(...params),
  ])
  const rows = charges.results as CaseCharge[]
  const counts = [history, evidence, requests, charges].map(result => result.results.length)
  if (!state.results.length || !counts.some(Boolean)) throw new MutationError(404, 'Support case unavailable.')
  return {
    ...state.results[0], ...provenance, history: history.results.slice(0, 50),
    evidence: evidence.results.slice(0, 50),
    requests: requests.results.slice(0, 50),
    charges: rows.slice(0, 50).map(row => ({
      ...row, ...provenance, refundState: refundState(row), netMinor: row.grossMinor - row.refundedMinor,
    })),
    nextPage: counts.some(count => count > 50) ? page + 1 : null,
  }
}
