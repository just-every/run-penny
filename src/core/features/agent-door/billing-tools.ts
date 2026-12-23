import { refused } from '../../../../base/modules/agent-door/answers.ts'
import { affectedRequests, caseQuery, supportCaseReport, receiptAccount, receiptInput, receiptQuery, recordReceipt } from '../accounts/billing'
import { caseQueue, reportedCases } from '../accounts/reported-cases'
import { caseChange, changeCase, listCases } from '../evidence/case-service'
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
const totalFields = { ...supplied, currency: string, chargeCount: integer, grossMinor: string, refundedMinor: string, netMinor: string }
const totals = { type: 'array', items: { type: 'object', properties: totalFields, required: Object.keys(totalFields) } }
const caseTotals = { type: 'array', items: { type: 'object', properties: { ...totalFields, sampleEvidenceId: string },
  required: [...Object.keys(totalFields), 'sampleEvidenceId'] } }
const reportResult = {
  type: 'object',
  properties: {
    ...supplied, source: string, accountRef: string, accountId: string,
    charge: { type: 'object', properties: chargeFields },
    totals,
    requests: { type: 'array', items: { type: 'object', properties: { id: string, slug: string, title: string,
      status: string, evidenceCount: integer, sampleEvidenceId: string } } },
    nextPage,
  },
  required: ['sourceKind', 'paymentVerified', 'accountId', 'source', 'accountRef', 'totals', 'requests', 'nextPage'],
}

const nullableString = { anyOf: [string, { type: 'null' }] }
const state = { status: { enum: ['open', 'closed'] }, ownerOperatorId: nullableString, revision: integer }
const identity = { source: string, caseRef: string }
const caseResult = {
  type: 'object',
  properties: {
    ...supplied, ...identity, ...state,
    history: { type: 'array', items: { type: 'object', properties: {
      ...state, id: string, operation: { enum: ['assign', 'respond', 'close', 'reopen'] },
      actorId: string, occurredAt: string, body: nullableString,
    }, required: ['id', 'revision', 'operation', 'status', 'ownerOperatorId', 'actorId', 'occurredAt', 'body'] } },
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
  required: ['source', 'caseRef', 'status', 'ownerOperatorId', 'revision', 'history', 'sourceKind', 'paymentVerified', 'evidence', 'requests', 'charges', 'nextPage'],
}

export const billingTools = [
  nativeTool({
    name: 'penny.cases.list', title: 'List private support cases',
    description: 'Filter by source, status or assignment (mine means my native sponsor, unassigned means no case owner). Pass next as after until null. Set reportedCharges=true with evidence:read and workspace:read for open cases with reported charges, including full refunds. Per-currency minor units are unverified testimony. Use queueTotals across all matches, never add cases or pages. Trace source and caseRef with penny.evidence.by_case.',
    scope: 'evidence:read', readOnly: true, clauses: ['EVID-002', 'EVID-005', 'EVID-006', 'TRIAGE-001'], input: caseQueue,
    output: { type: 'object', properties: {
      ...supplied, caseCount: integer, queueTotals: totals,
      items: { type: 'array', items: { type: 'object', properties: { ...identity, ...state, totals: caseTotals },
        required: ['source', 'caseRef', 'revision', 'ownerOperatorId', 'status'] } },
      next: { anyOf: [{ type: 'object', properties: identity, required: ['source', 'caseRef'] }, { type: 'null' }] },
    }, required: ['items', 'next'] },
    run: (query, { db, actor }, ctx) => {
      if (!query.reportedCharges) return listCases(db, actor, query)
      if (!ctx.scopes.includes('workspace:read')) throw refused('insufficient_scope', { scope: 'workspace:read' })
      return reportedCases(db, actor, query)
    },
  }),
  nativeTool({
    name: 'penny.cases.update', title: 'Assign, respond to, close or reopen a private case',
    description: 'Use source, caseRef and expectedRevision from penny.cases.list or penny.evidence.by_case. For open cases assign ownerOperatorId from penny.operators.list (null clears), respond with a private body, or close. After answering the customer in their own support tool, respond with updateId from penny.replies.list and the reply ID in body, so that list shows who has been told. Only reopen a closed case. Never sends, verifies payment or changes linked records.',
    scope: 'cases:write', clauses: ['EVID-002', 'TRIAGE-001'], input: caseChange,
    output: { type: 'object', properties: { id: string, revision: integer, status: state.status }, required: ['id', 'revision', 'status'] },
    summary: async input => ({ target: { name: input.caseRef },
      items: [input.source, input.operation, `Revision ${input.expectedRevision}`,
        ...(input.operation === 'assign' ? [input.ownerOperatorId ?? 'Unassigned'] : []),
        ...(input.updateId ? ['Reported told about update ' + input.updateId] : []),
        ...(input.body ? ['Private response only', input.body] : [])] }),
    run: (input, { db, actor }, ctx) => changeCase(db, input, actor, new Date(ctx.now()).toISOString()),
  }),
  nativeTool({
    name: 'penny.evidence.by_case', title: 'Trace a private support conversation',
    description: 'Requires evidence:read and workspace:read. Use source and caseRef from penny.cases.list. Returns state, revision and private history in revision order. Follow nextPage as page. Each request or reported charge link names its evidenceId. Read wording with penny.evidence.get. A case never proves payment, account identity or consent.',
    scope: 'evidence:read', readOnly: true, clauses: ['EVID-002', 'EVID-004', 'EVID-005', 'EVID-006'],
    input: caseQuery, output: caseResult,
    run: (query, { db }, ctx) => {
      if (!ctx.scopes.includes('workspace:read')) throw refused('insufficient_scope', { scope: 'workspace:read' })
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
