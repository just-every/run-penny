import { z } from 'zod'
import { MutationError } from '@/core/app/operator-mutations'
import { createUlid } from '@/core/shared/ulid'
import { audit } from '../decisions/write-support'
import { activeOwner } from '../ownership/repository'
import { redactCaptured, redactionFence } from '../redaction/settings'
import { caseOperation, nextCaseStatus, supportCase, type SupportCase } from './support-case'

export const caseList = z.strictObject({
  status: z.enum(['open', 'closed']).optional(),
  assignment: z.enum(['mine', 'unassigned']).optional(),
  source: supportCase.shape.source.optional(),
  after: supportCase.optional(),
  limit: z.number().int().min(1).max(50).default(50),
})

export const caseChange = supportCase.extend({
  operation: caseOperation,
  expectedRevision: z.number().int().nonnegative(),
  ownerOperatorId: z.string().min(1).max(160).nullable().optional(),
  body: z.string().trim().min(1).max(4000).optional(),
  updateId: z.string().min(1).max(160).optional(),
})

// The tuple order survives closing or reassigning earlier cases mid-queue.
const stateColumns = `sc.source, sc.case_ref AS caseRef, COALESCE(ev.status,'open') AS status,
  ev.owner_id AS ownerOperatorId, COALESCE(ev.revision,0) AS revision`
const currentEvent = `LEFT JOIN penny_case_events ev ON ev.id=(
  SELECT id FROM penny_case_events WHERE source=sc.source AND case_ref=sc.case_ref
  ORDER BY revision DESC LIMIT 1)`
export type CaseState = SupportCase & { status: 'open' | 'closed'; ownerOperatorId: string | null; revision: number }

export function caseSelection(actor: string, { status, assignment, source, after }: z.infer<typeof caseList>) {
  const sql = `SELECT ${stateColumns} FROM (
      SELECT DISTINCT source,case_ref FROM penny_support_cases
      WHERE (source,case_ref)>(?,?) AND (? IS NULL OR source=?)
    ) sc ${currentEvent}
    WHERE (? IS NULL OR COALESCE(ev.status,'open')=?)
      AND (? IS NULL OR ev.owner_id IS ?)`
  const params = [after?.source ?? '', after?.caseRef ?? '', source ?? null, source ?? null, status ?? null,
    status ?? null, assignment ?? null, assignment === 'mine' ? actor : null]
  return { sql, params }
}

export async function listCases(db: D1Database, actor: string, query: z.infer<typeof caseList>) {
  const { sql, params } = caseSelection(actor, query)
  const rows = (await db.prepare(`${sql} ORDER BY sc.source,sc.case_ref LIMIT ?`)
    .bind(...params, query.limit + 1).all<CaseState>()).results
  return casePage(rows, query.limit)
}

export function casePage<T extends SupportCase>(rows: T[], limit: number) {
  const items = rows.slice(0, limit)
  const last = items.at(-1)
  return { items, next: rows.length > limit && last ? { source: last.source, caseRef: last.caseRef } : null }
}

export function currentCase(db: D1Database, { source, caseRef }: SupportCase) {
  return db.prepare(`SELECT ${stateColumns} FROM penny_support_cases sc ${currentEvent}
    WHERE sc.source=? AND sc.case_ref=? LIMIT 1`).bind(source, caseRef)
}

/** The first line of a response that reports telling the customer about one public update. */
export const toldPrefix = 'Told the customer about update '

export async function changeCase(db: D1Database, input: z.infer<typeof caseChange>, actor: string, now: string) {
  const { source, caseRef, operation, expectedRevision, ownerOperatorId, body, updateId } = input
  if ((operation === 'assign') !== (ownerOperatorId !== undefined) || (operation === 'respond') !== (body !== undefined)) {
    throw new MutationError(422, 'Assign requires an owner or null. Only respond takes a body.')
  }
  if (updateId !== undefined) {
    if (operation !== 'respond') throw new MutationError(422, 'Only respond takes an updateId.')
    // The report must concern an update of a request this very conversation supports.
    const known = await db.prepare(`SELECT 1 FROM penny_support_cases sc JOIN request_evidence_links l ON l.evidence_id=sc.evidence_id
      WHERE sc.source=? AND sc.case_ref=? AND (EXISTS(SELECT 1 FROM request_status_updates WHERE id=? AND request_id=l.request_id)
        OR EXISTS(SELECT 1 FROM roadmap_update_histories WHERE id=? AND request_id=l.request_id))`)
      .bind(source, caseRef, updateId, updateId).first()
    if (!known) throw new MutationError(422, 'Use request.updateId from penny.replies.list for a request linked to this case.')
  }
  const previous = await currentCase(db, input).first<CaseState>()
  if (!previous) throw new MutationError(404, 'Support case unavailable.')
  const conflict = () => new MutationError(409, 'Refresh the support case and check the operation and owner.')
  const status = nextCaseStatus(previous.status, operation)
  if (previous.revision !== expectedRevision || !status) throw conflict()

  const id = createUlid(), revision = expectedRevision + 1
  const owner = ownerOperatorId === undefined ? previous.ownerOperatorId : ownerOperatorId
  const captured = await redactCaptured(db, { body }, ['body'])
  const fence = redactionFence(db, captured.revision)
  const response = updateId ? toldPrefix + updateId + '\n' + captured.input.body : captured.input.body ?? null
  // Recheck membership of a proposed owner in the transaction. An inactive
  // historical owner cannot prevent another operator from handling the case.
  try {
    await db.batch([
      fence.before, fence.after,
      db.prepare(`INSERT INTO penny_ownership_guards(id,allowed) VALUES(?,(
        EXISTS(SELECT 1 FROM penny_support_cases WHERE source=? AND case_ref=?)
        AND COALESCE((SELECT MAX(revision) FROM penny_case_events WHERE source=? AND case_ref=?),0)=?
        AND (? IS NULL OR ${activeOwner})))`)
        .bind(id, source, caseRef, source, caseRef, expectedRevision, ownerOperatorId ?? null, ownerOperatorId ?? null),
      db.prepare(`INSERT INTO penny_case_events(id,source,case_ref,revision,operation,status,owner_id,body,actor_id,occurred_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(id, source, caseRef, revision, operation, status, owner, response, actor, now),
      audit(db, actor, 'support_case_event', id, 'case.' + operation, now, { revision }),
      db.prepare('DELETE FROM penny_ownership_guards WHERE id=?').bind(id),
    ])
  } catch (error) {
    if (String(error).includes('penny_ownership_admitted')) throw conflict()
    throw error
  }
  return { id, revision, status }
}
