import { affectedRequests, receiptAccount, receiptInput, receiptQuery, recordReceipt } from '../accounts/billing'
import { nativeTool } from './definition'

const supplied = { sourceKind: { const: 'caller_supplied' }, paymentVerified: { const: false } }
const string = { type: 'string' }
const integer = { type: 'integer' }
const recordResult = {
  type: 'object', properties: { id: string, revision: integer, ...supplied },
  required: ['id', 'revision', 'sourceKind', 'paymentVerified'],
}
const reportResult = {
  type: 'object',
  properties: {
    ...supplied, source: string, accountRef: string, accountId: string,
    charge: { type: 'object', properties: { id: string, chargeRef: string, accountId: string, revision: integer,
      currency: string, grossMinor: integer, refundedMinor: integer, refundState: { enum: ['none', 'partial', 'full'] } } },
    totals: { type: 'array', items: { type: 'object', properties: { ...supplied, currency: string,
      chargeCount: integer, grossMinor: string, refundedMinor: string, netMinor: string } } },
    requests: { type: 'array', items: { type: 'object', properties: { id: string, slug: string, title: string,
      status: string, evidenceCount: integer, sampleEvidenceId: string } } },
    nextPage: { anyOf: [integer, { type: 'null' }] },
  },
  required: ['sourceKind', 'paymentVerified', 'accountId', 'source', 'accountRef', 'totals', 'requests', 'nextPage'],
}

export const billingTools = [
  nativeTool({
    name: 'penny.billing.record', title: 'Record supplied receipt evidence',
    description: 'Attach a reported charge to evidence already on this native account. Use stable source, account and charge references, ISO currency and integer minor units. Set expectedRevision to 0 for creation or the current revision for another link or a cumulative refund correction. Never verifies, charges, refunds or contacts anyone.',
    scope: 'accounts:write', clauses: ['EVID-005', 'EVID-006'], input: receiptInput, output: recordResult,
    target: async (input, { db }) => ({ kind: 'account', id: await receiptAccount(db, input.evidenceId, input.accountId) }),
    summary: async input => ({
      target: { id: input.accountId, name: input.accountRef },
      items: [input.source, input.chargeRef, input.evidenceId, `Revision ${input.expectedRevision}`,
        `Reported ${input.currency} minor units, gross ${input.grossMinor}, refunded ${input.refundedMinor}`],
    }),
    run: (input, { db, actor }) => recordReceipt(db, input, actor, new Date().toISOString()),
  }),
  nativeTool({
    name: 'penny.billing.get', title: 'Find requests affected by reported charges',
    description: 'Look up an exact source and accountRef, optionally narrowed to one chargeRef for its revision. Returns private request IDs and slugs, including fully refunded charges, and exact per-currency totals in minor units. Follow nextPage as page. Supplied evidence grants no permission to contact.',
    scope: 'workspace:read', readOnly: true, clauses: ['EVID-005', 'EVID-006'],
    input: receiptQuery, output: reportResult,
    run: (query, { db }) => affectedRequests(db, query),
  }),
]
