import { ToolRefusal } from '../../../../base/modules/agent-door/index.ts'
import { affectedRequests, caseQuery, supportCaseReport, receiptAccount, receiptInput, receiptQuery, recordReceipt } from '../accounts/billing'
import { nativeTool } from './definition'

const supplied = { sourceKind: { const: 'caller_supplied' }, paymentVerified: { const: false } }
const string = { type: 'string' }
const integer = { type: 'integer' }
const recordResult = {
  type: 'object', properties: { id: string, revision: integer, ...supplied },
  required: ['id', 'revision', 'sourceKind', 'paymentVerified'],
}
const chargeFields = {
  id: string, chargeRef: string, accountId: string, revision: integer, currency: string,
  grossMinor: integer, refundedMinor: integer, refundState: { enum: ['none', 'partial', 'full'] },
}
const nextPage = { anyOf: [integer, { type: 'null' }] }
const reportResult = {
  type: 'object',
  properties: {
    ...supplied, source: string, accountRef: string, accountId: string,
    charge: { type: 'object', properties: chargeFields },
    totals: { type: 'array', items: { type: 'object', properties: { ...supplied, currency: string,
      chargeCount: integer, grossMinor: string, refundedMinor: string, netMinor: string } } },
    requests: { type: 'array', items: { type: 'object', properties: { id: string, slug: string, title: string,
      status: string, evidenceCount: integer, sampleEvidenceId: string } } },
    nextPage,
  },
  required: ['sourceKind', 'paymentVerified', 'accountId', 'source', 'accountRef', 'totals', 'requests', 'nextPage'],
}

const caseResult = {
  type: 'object',
  properties: {
    ...supplied, source: string, caseRef: string,
    evidence: { type: 'array', items: { type: 'object',
      properties: { id: string, observedAt: string, accountId: { anyOf: [string, { type: 'null' }] } },
      required: ['id', 'observedAt', 'accountId'] } },
    requests: { type: 'array', items: { type: 'object',
      properties: { evidenceId: string, id: string, slug: string, title: string, status: string, stance: string },
      required: ['evidenceId', 'id', 'slug', 'title', 'status', 'stance'] } },
    charges: { type: 'array', items: { type: 'object',
      properties: { ...chargeFields, ...supplied,
        evidenceId: string, source: string, accountRef: string, netMinor: integer },
      required: ['evidenceId', 'id', 'source', 'accountId', 'accountRef', 'chargeRef', 'revision', 'currency',
        'grossMinor', 'refundedMinor', 'netMinor', 'refundState', 'sourceKind', 'paymentVerified'] } },
    nextPage,
  },
  required: ['source', 'caseRef', 'sourceKind', 'paymentVerified', 'evidence', 'requests', 'charges', 'nextPage'],
}

export const billingTools = [
  nativeTool({
    name: 'penny.evidence.by_case', title: 'Trace a private support conversation',
    description: 'Requires evidence:read and workspace:read. Supply the exact support source and caseRef. Follow nextPage as page. Each request or reported charge link names its evidenceId. Read wording with penny.evidence.get. A case never proves payment, account identity or consent.',
    scope: 'evidence:read', readOnly: true, clauses: ['EVID-002', 'EVID-004', 'EVID-005', 'EVID-006'],
    input: caseQuery, output: caseResult,
    run: (query, { db }, ctx) => {
      if (!ctx.scopes.includes('workspace:read')) throw new ToolRefusal('insufficient_scope')
      return supportCaseReport(db, query)
    },
  }),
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
