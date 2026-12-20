import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { accessToken, autonomousPolicy, heldPolicy, seconds, signJws } from '../../base/modules/agent-door/conformance/crypto.mjs'
import { createProtocol, errorCode } from '../../base/modules/agent-door/conformance/protocol.mjs'
import { chromium } from '@playwright/test'
import { browserOptions } from '../browser/browser-options.mjs'
import { startBrowserRuntime } from '../browser/base-runtime.mjs'
import owner from './owner.mjs'
import fixtures from './fixtures.mjs'

// EVID-002/004/005/006. Use the emitted Worker and the same signed protocol as conformance.
const reported = { reportedCharges: true }
const supplied = { sourceKind: 'caller_supplied', paymentVerified: false }
const usd = (chargeCount, grossMinor, refundedMinor, netMinor) => ({
  ...supplied, currency: 'USD', chargeCount, grossMinor, refundedMinor, netMinor,
})
const surface = JSON.parse(await readFile('agent-surface.json', 'utf8'))
async function ownerCookie(origin, setup) {
  const boot = await owner({ request: fetch, origin, claim: { path: '/auth/bootstrap', token: setup }, displayName: 'Synthetic owner', returnTo: '/app' })
  return boot.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ')
}

async function authorize(runtime, cookie) {
  const { origin } = runtime
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const signer = { issuer: 'https://synthetic.invalid', installationId: randomUUID(), kid: randomUUID(), privateKey: pair.privateKey }
  await runtime.configure({
    RER_OWNER_CLAIM_ISSUER: signer.issuer, RER_OWNER_CLAIM_INSTALLATION_ID: signer.installationId,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [signer.kid]: await crypto.subtle.exportKey('jwk', pair.publicKey) }),
  })
  const person = { sub: randomUUID(), email: 'owner@penny.invalid', cookie }
  const c = createProtocol({ origin, fetch, signer, surface, person, business: randomUUID(), agentId: randomUUID(), consent: randomUUID(), revision: 0, seq: 0, points: [] })
  const settings = await signJws(pair.privateKey, signer.kid, 'rer-business-settings+jwt', {
    v: 1, iss: signer.issuer, aud: origin, sub: signer.installationId, business: c.business,
    email: person.email, owner_id: person.sub, jti: randomUUID(), iat: seconds(), exp: seconds() + 300,
    rev: 1, values: {}, logo: null, team: null,
  })
  const paired = await c.request('/api/rer/business-settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings }) })
  assert.equal(paired.status, 200)
  await paired.body.cancel()
  await c.adopt(autonomousPolicy())
  return c
}

// Recover into a pristine installation before authorizing a new agent.
// Agent authority and replay records must stay on the original installation.
async function recoverCase(backup, supportCase, expected, eraseId, remaining) {
  const setup = randomUUID()
  const target = await startBrowserRuntime({ bindings: { SETUP_TOKEN: setup } })
  try {
    const { origin } = target
    const cookie = await ownerCookie(origin, setup)
    const restored = await fetch(origin + '/api/operator/data/import', {
      method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(backup),
    })
    assert.equal(restored.status, 200, (await restored.json()).error)
    // Erase the only charged excerpt in a second case before admitting an agent.
    // Its shared receipt and the closed case's independent evidence must survive.
    const erase = async (path, args) => {
      const response = await fetch(origin + '/api/operator/data/erasure' + path, {
        method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
      })
      const result = await response.json()
      assert.equal(response.status, 200, result.error)
      return result
    }
    const root = { table: 'evidence_items', id: eraseId }
    const plan = await erase('/preview', root)
    assert.equal(plan.counts.penny_billing_evidence, 1)
    await erase('', { ...root, planHash: plan.planHash })
    const reader = await authorize(target, cookie)
    const queue = await reader.tool('penny.cases.list', reported)
    assert.equal(errorCode(queue), null)
    assert.deepEqual(queue.result.structuredContent, remaining)
    assert.equal(errorCode(await reader.tool('penny.evidence.get', { id: eraseId })), 'resource_unavailable')
    const result = await reader.tool('penny.evidence.by_case', supportCase)
    assert.equal(errorCode(result), null)
    assert.deepEqual(result.result.structuredContent, expected)
    assert.equal(target.outbox.length, 0)
  } finally { await target.close() }
}

const setup = randomUUID()
const runtime = await startBrowserRuntime({ bindings: { SETUP_TOKEN: setup } })
try {
  const { origin } = runtime
  const cookie = await ownerCookie(origin, setup)
  const { values: { actor, published, board }, clients } = await fixtures({ phase: 'billing', request: fetch, origin, cookie })
  const c = await authorize(runtime, cookie)
  c.clients.set('local', clients.local)
  const discovery = await c.mcp('server/discover')
  assert.equal(errorCode(discovery), null)
  const tools = (await c.mcp('tools/list')).result.tools
  for (const name of ['penny.billing.record', 'penny.billing.get', 'penny.evidence.by_case', 'penny.cases.list', 'penny.cases.update', 'penny.operators.list', 'penny.triage.queue']) {
    const definition = tools.find(tool => tool.name === name)
    assert.ok(definition, 'Missing from MCP discovery ' + name)
    assert.equal(definition._meta['com.runeditrun/scope'], surface.tools.find(tool => tool.name === name).scope)
  }
  const call = async (name, args, options) => {
    const answer = await c.tool('penny.' + name, args, options)
    assert.equal(errorCode(answer), null, name + ' HTTP ' + answer.status)
    assert.ok(answer.result?.structuredContent, name)
    return answer.result.structuredContent
  }
  const write = (name, args) => call(name, { idempotency_key: randomUUID(), ...args })
  const { currentOperatorId, items: operators } = await call('operators.list', {})
  assert.ok(operators.some(row => row.id === currentOperatorId && !('email' in row)))
  assert.equal(currentOperatorId, actor.id)
  const account = () => write('accounts.update', { name: 'Twin Works', internalOwnerId: currentOperatorId, revenueCents: 890000 })
  const a = await account(), b = await account()
  assert.notEqual(a.id, b.id)
  // EVID-002/004. Same wording, label and case number across independent desks.
  const east = { source: 'desk-east', caseRef: 'Case/0042' }
  const west = { ...east, source: 'desk-west' }
  const trace = (args = east, options) => call('evidence.by_case', args, options)
  const complaint = {
    sourceType: 'support_conversation', sourceLabel: 'Private complaint', wording: 'Duplicate renewal on my invoice.',
    observedAt: new Date().toISOString(), namedSpeaker: 'Synthetic reporter',
  }
  const capture = (accountId, supportCase) => write('evidence.capture', { ...complaint, accountId, supportCase })
  const original = { ...complaint, supportCase: east, accountId: a.id, idempotency_key: randomUUID() }
  const first = await write('evidence.capture', original)
  assert.deepEqual(await write('evidence.capture', original), first)
  assert.equal((await call('evidence.get', { id: first.id })).account?.id, a.id, 'Capture must retain the exact native paying account')
  const denied = async (name, args, refusal, options) => {
    const answer = await c.tool('penny.' + name, args, options)
    assert.equal(errorCode(answer), refusal, name + ' HTTP ' + answer.status)
    assert.equal(answer.result?.structuredContent, undefined)
    if (refusal === 'unauthenticated') assert.equal(answer.status, 401)
    if (refusal === 'insufficient_scope') assert.equal(answer.status, 403)
  }
  await denied('evidence.capture', { ...original, supportCase: west }, 'idempotency_conflict')
  for (const patch of [{ sourceType: 'email' }, { supportCase: { source: east.source } },
    { supportCase: { ...east, caseRef: ' ' } }, { supportCase: { ...east, source: ' desk-east' } },
    { supportCase: { ...east, paymentVerified: true } }]) {
    await denied('evidence.capture', { ...original, ...patch, idempotency_key: randomUUID() }, 'invalid_arguments')
  }
  for (const args of [{ ...east, caseRef: 'case/0042' }, { ...east, caseRef: 'Case/42' }, west]) {
    await denied('evidence.by_case', args, 'resource_unavailable')
  }
  const legacy = await capture(a.id)
  assert.equal((await call('evidence.get', { id: legacy.id })).supportCase, undefined)
  const updated = await capture(undefined, east)
  const unassigned = await trace()
  assert.equal(unassigned.evidence.find(row => row.id === updated.id).accountId, null)
  assert.deepEqual(unassigned.charges, [])
  assert.deepEqual(unassigned.requests, [])
  const assign = { id: updated.id, operation: 'account', previousAccountId: null, accountId: a.id }
  await write('evidence.update', assign)
  await denied('evidence.update', { ...assign, accountId: b.id, idempotency_key: randomUUID() }, 'revision_conflict')
  const duplicate = await call('evidence.get', { id: updated.id })
  assert.equal(duplicate.account.id, a.id)
  assert.equal(duplicate.revision, updated.versionId)
  assert.deepEqual(duplicate.supportCase, { ...east, sourceKind: 'caller_supplied' })
  assert.equal(duplicate.wording, complaint.wording)
  assert.equal(duplicate.namedSpeaker, complaint.namedSpeaker)
  const other = await capture(b.id, west)
  const draft = evidenceIds => write('requests.create', { boardSlug: board.slug, title: 'Track invoice issue', description: 'Internal triage.', evidenceIds })
  const second = await draft([updated.id]), unrelated = await draft([other.id])
  const link = (id, operation = 'link') => write('evidence.update', { id, operation, target: 'request', targetId: published.id })
  await link(first.id)
  await link(updated.id)

  const refs = { source: 'ledger', accountRef: 'acct_A', chargeRef: 'ch_primary' }
  const receipt = { ...refs, accountId: a.id, evidenceId: first.id, currency: 'USD', grossMinor: 12345, refundedMinor: 0, expectedRevision: 0 }
  const save = patch => write('billing.record', { ...receipt, ...patch })
  const read = (patch = {}) => call('billing.get', { ...refs, ...patch })
  const refuseWrite = (patch, code = 'revision_conflict', options) =>
    denied('billing.record', { ...receipt, idempotency_key: randomUUID(), ...patch }, code, options)
  const evidenceOnly = { token: await accessToken(c, { scope: 'evidence:read evidence:write' }) }
  await refuseWrite({}, 'insufficient_scope', evidenceOnly)
  await denied('billing.get', refs, 'insufficient_scope', { client: 'local' })
  await denied('billing.get', refs, 'resource_unavailable')
  for (const invalid of [{ grossMinor: 1.5 }, { grossMinor: 2 ** 53 }, { refundedMinor: -1 },
    { refundedMinor: 12346 }, { currency: 'ZZZ' }, { paymentVerified: true }, { accountRef: ' ' }]) {
    await refuseWrite(invalid, 'invalid_arguments')
  }
  const one = await save({})
  assert.equal(one.revision, 1)
  assert.equal(one.paymentVerified, false)
  assert.deepEqual((await trace()).charges.map(row => row.evidenceId), [first.id])
  await save({ evidenceId: updated.id, expectedRevision: 1 })
  await save({ evidenceId: updated.id, expectedRevision: 1 })
  const twin = { accountId: b.id, evidenceId: other.id }
  await refuseWrite({ ...twin, chargeRef: 'ch_other' })
  await refuseWrite({ ...twin, accountRef: 'acct_B', expectedRevision: 1 })
  await refuseWrite({ accountRef: 'acct_B', chargeRef: 'ch_other' })
  await refuseWrite({ evidenceId: other.id, expectedRevision: 1 })
  await refuseWrite({ currency: 'JPY', expectedRevision: 1 })
  await denied('evidence.update', { ...assign, accountId: b.id, previousAccountId: a.id, idempotency_key: randomUUID() }, 'revision_conflict')
  await save({ ...twin, accountRef: 'acct_B', chargeRef: 'ch_other' })
  const exact = await read({ accountRef: 'acct_B', chargeRef: 'ch_other' })
  assert.deepEqual(exact.requests.map(r => r.id), [unrelated.id])
  await denied('billing.get', { ...refs, accountRef: 'acct_B' }, 'resource_unavailable')
  const partial = { expectedRevision: 1, refundedMinor: 2346, idempotency_key: randomUUID() }
  const corrected = await save(partial)
  assert.deepEqual(await save(partial), corrected)
  await refuseWrite({ ...partial, refundedMinor: 2347 }, 'idempotency_conflict')
  await refuseWrite({ expectedRevision: 1, refundedMinor: 2399 })
  const both = { token: await accessToken(c, { scope: 'workspace:read evidence:read' }) }
  const charges = (filters = {}) => call('cases.list', { ...reported, ...filters }, both)
  const report = await trace(east, both)
  assert.equal(report.paymentVerified, false)
  assert.equal(report.sourceKind, 'caller_supplied')
  assert.equal(report.nextPage, null)
  assert.deepEqual(report.evidence.map(row => row.id).sort(), [first.id, updated.id].sort())
  const links = report => report.requests.map(row => row.evidenceId + '/' + row.id).sort()
  assert.deepEqual(links(report), [first.id + '/' + published.id, updated.id + '/' + published.id, updated.id + '/' + second.id].sort())
  assert.deepEqual(report.charges.map(row => row.evidenceId).sort(), [first.id, updated.id].sort())
  for (const charge of report.charges) {
    assert.deepEqual(charge, { ...refs, id: one.id, evidenceId: charge.evidenceId, accountId: a.id,
      sourceKind: 'caller_supplied', paymentVerified: false, revision: 2, currency: 'USD',
      grossMinor: 12345, refundedMinor: 2346, netMinor: 9999, refundState: 'partial' })
  }
  const western = await trace(west)
  assert.deepEqual(western.evidence.map(row => row.id), [other.id])
  assert.deepEqual(links(western), [other.id + '/' + unrelated.id])
  assert.deepEqual(western.charges.map(row => row.chargeRef), ['ch_other'])
  // Even the same account and request give an independent complaint no receipt.
  const separate = { ...east, caseRef: 'Case/0043' }
  const nearby = await capture(a.id, separate)
  await link(nearby.id)
  assert.deepEqual((await trace(separate)).charges, [])
  assert.deepEqual(await trace(), report)
  // Account and request coincidences do not bring a case into the queue.
  const initial = await charges()
  assert.equal(initial.caseCount, 2)
  assert.deepEqual(initial.items.map(({ source, caseRef }) => ({ source, caseRef })), [east, west])
  assert.deepEqual(initial.queueTotals, [usd(2, '24690', '2346', '22344')])
  await link(nearby.id, 'unlink')
  const shared = await write('evidence.capture', {
    sourceType: 'support_conversation', sourceLabel: 'Separate renewal report', supportCase: separate, accountId: a.id,
    wording: 'Second report of this renewal.', observedAt: complaint.observedAt,
  })
  await save({ evidenceId: shared.id, expectedRevision: 2, refundedMinor: 2346 })
  const pageOne = await charges({ limit: 1 })
  assert.deepEqual(pageOne.next, east)
  assert.equal(pageOne.caseCount, 3)
  assert.equal(pageOne.sourceKind, 'caller_supplied')
  assert.equal(pageOne.paymentVerified, false)
  assert.deepEqual(pageOne.queueTotals, initial.queueTotals)
  assert.deepEqual(pageOne.items[0].totals, [{
    ...usd(1, '12345', '2346', '9999'), sampleEvidenceId: [first.id, updated.id].sort()[0],
  }])
  const pageTwo = await charges({ limit: 1, after: pageOne.next })
  assert.deepEqual(pageTwo.queueTotals, pageOne.queueTotals)
  assert.deepEqual(pageTwo.next, separate)
  assert.deepEqual(pageTwo.items[0].totals, [{ ...pageOne.items[0].totals[0], sampleEvidenceId: shared.id }])
  const fromQueue = await trace(pageTwo.next, both)
  assert.deepEqual(fromQueue.charges.map(row => [row.id, row.evidenceId]), [[one.id, shared.id]])
  assert.equal((await call('evidence.get', { id: pageTwo.items[0].totals[0].sampleEvidenceId }, both)).wording, 'Second report of this renewal.')
  const lastPage = await charges({ limit: 1, after: pageTwo.next })
  assert.deepEqual(lastPage, { ...pageOne, items: [initial.items[1]], next: null })
  assert.deepEqual(await charges({ after: west }), { ...pageOne, items: [], next: null })
  assert.deepEqual((await charges({ source: east.source })).queueTotals, [usd(1, '12345', '2346', '9999')])
  await denied('cases.list', { ...reported, status: 'closed' }, 'invalid_arguments')
  await denied('cases.list', { reportedCharges: 'true' }, 'invalid_arguments')
  const result = await read()
  assert.equal(result.charge.revision, 2)
  assert.equal(result.charge.refundState, 'partial')
  const source = await call('evidence.get', { id: result.requests[0].sampleEvidenceId })
  assert.equal(source.account.id, a.id)
  assert.equal(result.accountId, a.id)
  assert.equal(result.sourceKind, 'caller_supplied')
  assert.equal(result.paymentVerified, false)
  assert.deepEqual(result.requests.map(r => r.id).sort(), [published.id, second.id].sort())
  assert.equal(result.requests.find(r => r.id === published.id).evidenceCount, 2)
  assert.deepEqual(result.totals, [{ currency: 'USD', chargeCount: 1, grossMinor: '12345', refundedMinor: '2346',
    netMinor: '9999', sourceKind: 'caller_supplied', paymentVerified: false }])
  const slug = result.requests.find(r => r.id === published.id).slug
  const request = () => call('requests.get', { slug })
  assert.deepEqual((await request()).context.receipts, result.totals)
  await save({ chargeRef: 'ch_jpy', currency: 'JPY', grossMinor: 345 })
  await save({ chargeRef: 'ch_large', currency: 'JPY', grossMinor: Number.MAX_SAFE_INTEGER })
  await save({ expectedRevision: 2, refundedMinor: receipt.grossMinor })
  assert.deepEqual(await save(partial), corrected)
  const full = await read()
  const latest = await trace()
  assert.deepEqual(latest.charges.filter(row => row.evidenceId === updated.id).map(row => row.refundState), ['full'])
  assert.deepEqual(latest.charges.filter(row => row.evidenceId === first.id).map(row => row.chargeRef).sort(),
    ['ch_jpy', 'ch_large', refs.chargeRef])
  assert.equal(full.charge.revision, 3)
  assert.equal(full.charge.refundState, 'full')
  assert.equal(full.totals[0].netMinor, '0')
  assert.deepEqual(full.requests, result.requests)
  const accountReport = await read({ chargeRef: undefined })
  assert.deepEqual(accountReport.totals.map(row => [row.currency, row.chargeCount, row.netMinor]),
    [['JPY', 2, '9007199254741336'], ['USD', 1, '0']])
  const context = (await request()).context
  assert.deepEqual(context.receipts, accountReport.totals)
  assert.deepEqual(context.accounts.map(row => row.id), [a.id])
  assert.equal(context.demand.accountCount, 1)
  assert.equal((await call('search', { entity: 'accounts' })).items.find(row => row.id === a.id).revenueCents, 890000)
  // TRIAGE-001. Resolve the assigned case from the agent's own queue and readback.
  await write('evidence.update', { id: first.id, operation: 'assign', ownerOperatorId: currentOperatorId })
  const queue = await call('triage.queue', {})
  assert.ok(queue.evidence.some(row => row.id === first.id))
  const page = await call('cases.list', { status: 'open', limit: 1 })
  assert.deepEqual(page.next, east)
  const change = (operation, expectedRevision, extra) => ({
    ...page.next, operation, expectedRevision, ...extra, idempotency_key: randomUUID(),
  })
  const assignCase = change('assign', page.items[0].revision, { ownerOperatorId: currentOperatorId })
  await denied('cases.update', assignCase, 'insufficient_scope', both)
  await denied('cases.update', { ...assignCase, ownerOperatorId: 'unavailable' }, 'revision_conflict')
  await write('cases.update', assignCase)
  const mine = () => call('cases.list', { assignment: 'mine', status: 'open' })
  const assigned = (await mine()).items
  assert.deepEqual(assigned, [{ ...east, status: 'open', ownerOperatorId: currentOperatorId, revision: 1 }])
  const myCharges = await charges({ status: 'open', assignment: 'mine' })
  assert.equal(myCharges.caseCount, 1)
  assert.deepEqual(myCharges.queueTotals, accountReport.totals)
  assert.deepEqual(myCharges.items, [{ ...assigned[0], totals: [
    { ...accountReport.totals[0], sampleEvidenceId: first.id },
    { ...full.totals[0], sampleEvidenceId: [first.id, updated.id].sort()[0] },
  ] }])
  const unowned = await charges({ assignment: 'unassigned' })
  assert.deepEqual(unowned.queueTotals, [usd(2, '24690', '12345', '12345')])
  assert.deepEqual(unowned.items[0].totals, [{ ...full.totals[0], sampleEvidenceId: shared.id }])
  const assignedReport = await trace({ source: assigned[0].source, caseRef: assigned[0].caseRef }, both)
  assert.deepEqual(assignedReport.charges, latest.charges)
  const body = 'Private response about the reported renewal. No payment verification.'
  const reply = change('respond', assignedReport.revision, { body })
  const delegated = { token: await accessToken(c, { scope: 'cases:write' }) }
  await denied('cases.list', {}, 'insufficient_scope', delegated)
  const response = await call('cases.update', reply, delegated)
  assert.deepEqual(await call('cases.update', reply, delegated), response)
  await denied('cases.update', change('close', assignedReport.revision), 'revision_conflict')
  const close = () => c.tool('penny.cases.update', change('close', response.revision))
  const competing = await Promise.all([close(), close()])
  assert.deepEqual(competing.map(errorCode).sort(), [null, 'revision_conflict'])
  const closed = competing.find(answer => !errorCode(answer)).result.structuredContent
  assert.equal(closed.status, 'closed')
  assert.deepEqual((await mine()).items, [])
  assert.deepEqual(await charges(), unowned)
  assert.deepEqual(await charges({ assignment: 'mine' }), { ...supplied, caseCount: 0, items: [], queueTotals: [], next: null })
  assert.deepEqual((await call('cases.list', { status: 'open', after: page.next })).items.map(row => row.caseRef),
    [separate.caseRef, west.caseRef])
  await denied('cases.update', change('respond', closed.revision, { body }), 'revision_conflict')
  await c.adopt(heldPolicy())
  const reopened = await c.tool('penny.cases.update', change('reopen', closed.revision))
  assert.equal(reopened.decision.disposition, 'review')
  assert.equal(reopened.result.structuredContent.status, 'open')
  const reopenedQueue = await charges()
  assert.deepEqual(reopenedQueue.queueTotals, [accountReport.totals[0], ...unowned.queueTotals])
  assert.equal(reopenedQueue.items[0].revision, reopened.result.structuredContent.revision)
  assert.ok((await c.personJson('/agents/api/reviews')).reviews.some(row => row.decision_id === reopened.decision.id && row.state === 'open'))
  await c.adopt(autonomousPolicy())
  const resolved = await write('cases.update', change('close', (await mine()).items[0].revision))
  const casePath = '/api/operator/support-case?' + new URLSearchParams(east)
  assert.equal((await fetch(origin + casePath)).status, 401)
  const history = await trace()
  assert.equal(history.revision, resolved.revision)
  assert.deepEqual(history.history.map(event => event.operation), ['assign', 'respond', 'close', 'reopen', 'close'])
  assert.equal(history.history[1].body, body)
  assert.deepEqual(history, await c.personJson(casePath))
  assert.deepEqual(await trace(west), western)
  assert.deepEqual(await read(), full)
  const note = await write('notes.add', { slug, body: 'Private refund follow-up for review' })
  assert.ok((await c.personJson('/api/operator/requests/' + slug + '/context')).notes.some(row => row.id === note.id))
  assert.deepEqual((await c.personJson('/api/operator/requests/' + slug + '/context')).receipts, context.receipts)
  assert.equal((await fetch(origin + '/api/operator/requests/' + slug + '/context')).status, 401)
  const publicOnly = text => {
    assert.ok(text.includes('Customer feedback fixture'))
    for (const value of [body, east.source, east.caseRef, first.id, updated.id, a.id, 'Twin Works', 'Private refund', 'Private complaint', refs.accountRef, refs.chargeRef,
      shared.id, 'queueTotals', 'grossMinor', 'refundedMinor', 'paymentVerified', '9007199254741336']) assert.ok(!text.includes(value), value)
  }
  const publicScope = { token: await accessToken(c, { scope: 'requests:read' }) }
  publicOnly(JSON.stringify(await call('portal.requests.get', { slug }, publicScope)))
  await denied('requests.get', { slug }, 'insufficient_scope', publicScope)
  for (const path of ['/api/public/requests/' + slug, '/portal/feedback/' + slug]) {
    const response = await fetch(origin + path)
    assert.equal(response.status, 200)
    publicOnly(await response.text())
  }
  await denied('billing.get', refs, 'insufficient_scope', evidenceOnly)
  await denied('billing.get', refs, 'insufficient_scope', publicScope)
  await denied('evidence.by_case', east, 'insufficient_scope', publicScope)
  await denied('evidence.by_case', east, 'insufficient_scope', { token: await accessToken(c, { scope: 'workspace:read' }) })
  // A different Business is rejected by the transport before any tool decision.
  const foreign = await c.tool('penny.cases.list', reported, { token: await accessToken(c, { business: randomUUID() }) })
  assert.equal(foreign.status, 401)
  assert.equal(errorCode(foreign), -32001)
  assert.equal(foreign.result, undefined)
  assert.equal(foreign.headers.get('www-authenticate'), `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`)
  await denied('cases.list', reported, 'insufficient_scope', publicScope)
  await denied('cases.list', reported, 'insufficient_scope', { client: 'local' })
  await denied('cases.list', reported, 'insufficient_scope', { token: await accessToken(c, { scope: 'workspace:read' }) })
  assert.deepEqual(await call('cases.list', { status: 'open' }, evidenceOnly), {
    items: [separate, west].map(pair => ({ ...pair, status: 'open', ownerOperatorId: null, revision: 0 })), next: null,
  })
  for (const args of [reported, { ...reported, source: 'missing' }, { ...reported, after: east }]) {
    const answer = await c.tool('penny.cases.list', args, evidenceOnly)
    assert.equal(errorCode(answer), 'insufficient_scope')
    assert.equal(answer.result?.structuredContent, undefined)
  }
  // The door challenges the primary scope over HTTP. The tool refuses the second inside MCP.
  for (const args of [east, { ...east, caseRef: 'absent' }]) {
    const answer = await c.tool('penny.evidence.by_case', args, evidenceOnly)
    assert.equal(errorCode(answer), 'insufficient_scope')
    assert.equal(answer.result?.structuredContent, undefined)
  }
  const narrow = await call('evidence.get', { id: first.id }, evidenceOnly)
  assert.deepEqual(narrow.supportCase, { ...east, sourceKind: 'caller_supplied' })
  assert.ok(!JSON.stringify(narrow).includes(refs.chargeRef))
  const resource = await c.mcp('resources/read', { uri: 'penny://evidence/' + first.id }, evidenceOnly)
  assert.equal(errorCode(resource), null)
  assert.deepEqual(JSON.parse(resource.result.contents[0].text), narrow)
  const browser = await chromium.launch(browserOptions())
  try {
    const page = await browser.newPage()
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await page.context().addCookies(cookie.split('; ').map(value => {
      const at = value.indexOf('=')
      return { name: value.slice(0, at), value: value.slice(at + 1), url: origin }
    }))
    await page.goto(origin + '/app/moderation?q=Customer%20feedback%20fixture', { waitUntil: 'networkidle' })
    const panel = page.getByRole('region', { name: 'Reported receipts' })
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await panel.waitFor({ timeout: 10000 })
      assert.match(await panel.textContent(), /9007199254741336 net/)
      assert.match(await panel.textContent(), /123[.]45 gross · 123[.]45 refunded · 0[.]00 net/)
      assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth))
    }
    await page.context().clearCookies()
    await page.goto(origin + '/portal/feedback/' + slug, { waitUntil: 'networkidle' })
    publicOnly(await page.content())
  } finally { await browser.close() }
  await link(first.id, 'unlink')
  assert.deepEqual(links(await trace()), [updated.id + '/' + published.id, updated.id + '/' + second.id].sort())
  assert.deepEqual((await request()).context.receipts, full.totals)
  await link(updated.id, 'unlink')
  const unlinked = await trace()
  assert.deepEqual(links(unlinked), [updated.id + '/' + second.id])
  assert.deepEqual(unlinked.charges, latest.charges)
  assert.deepEqual(unlinked.evidence, latest.evidence)
  assert.deepEqual((await read()).requests.map(row => row.id), [second.id])
  assert.deepEqual((await request()).context.receipts, [])
  const activity = await call('audit.list', {})
  assert.ok(activity.items.some(row => row.action === 'case.respond' && row.entity_id === response.id && row.agent_id === c.agentId))
  const audit = activity.items.find(row => row.action === 'billing.receipt_recorded')
  assert.equal(audit.agent_id, c.agentId)
  assert.ok(audit.sponsor_native_id && audit.door_operation_id)
  // Two separate writes using the same prior revision cannot both replace it.
  const concurrent = await Promise.all([501, 502].map(refundedMinor => c.tool('penny.billing.record', {
    ...receipt, ...twin, accountRef: 'acct_B', chargeRef: 'ch_other', expectedRevision: 1, refundedMinor, idempotency_key: randomUUID(),
  })))
  assert.deepEqual(concurrent.map(errorCode).sort(), [null, 'revision_conflict'])
  const winner = concurrent.findIndex(answer => answer.result?.structuredContent?.revision === 2)
  assert.ok(winner >= 0)
  const currentRefund = 501 + winner
  assert.equal((await read({ accountRef: 'acct_B', chargeRef: 'ch_other' })).charge.refundedMinor, currentRefund)
  // The same opaque references in an independent namespace describe another payer.
  const independent = { ...twin, source: 'second-ledger' }
  await save({ ...independent, refundedMinor: receipt.grossMinor })
  assert.equal((await read({ source: independent.source })).accountId, b.id)
  assert.deepEqual((await charges()).queueTotals,
    [usd(3, '37035', String(24690 + currentRefund), String(12345 - currentRefund))])
  // A correction can reduce the cumulative refund. The other ledger stays fully refunded.
  const correction = await save({ ...independent, expectedRevision: 1, refundedMinor: 0 })
  const remaining = await charges({ source: west.source })
  assert.deepEqual(remaining.queueTotals, [usd(2, '24690', String(currentRefund), String(24690 - currentRefund))])
  const correctedQueue = await charges()
  assert.deepEqual(correctedQueue.queueTotals,
    [usd(3, '37035', String(12345 + currentRefund), String(24690 - currentRefund))])
  assert.deepEqual(correctedQueue.items[0].totals, unowned.items[0].totals)
  const blocked = await c.personRequest('/api/operator/data/erasure/preview', {
    method: 'POST', body: JSON.stringify({ table: 'evidence_items', id: shared.id }),
  })
  assert.equal(blocked.status, 409)
  assert.equal((await blocked.json()).error, 'agent_retained_evidence_requires_review')
  const backup = await c.personJson('/api/operator/data/export')
  const { archive } = backup
  assert.deepEqual(archive.tables.penny_support_cases.filter(row => row.source === east.source && row.case_ref === east.caseRef)
    .map(row => row.evidence_id).sort(), [first.id, updated.id].sort())
  assert.equal(archive.tables.penny_billing_accounts.length, 3)
  assert.equal(archive.tables.penny_billing_charges.length, 5)
  assert.deepEqual(archive.tables.penny_billing_evidence.filter(row => row.charge_id === one.id)
    .map(row => row.evidence_id).sort(), [first.id, updated.id, shared.id].sort())
  assert.equal(archive.tables.penny_billing_charges.find(row => row.id === one.id).refunded_minor, receipt.grossMinor)
  await save({ evidenceId: legacy.id, chargeRef: 'no-case', currency: 'EUR' })
  assert.deepEqual(await charges(), correctedQueue)
  // A second link to the same charge lands on the next page of the trace.
  for (let i = 0; i < 48; i++) {
    await save({ ...twin, accountRef: 'acct_B', chargeRef: 'large_' + i, currency: 'JPY',
      grossMinor: Number.MAX_SAFE_INTEGER, refundedMinor: Number.MAX_SAFE_INTEGER - 1 })
  }
  const repeated = await capture(b.id, west)
  await save({ ...independent, evidenceId: repeated.id, expectedRevision: correction.revision })
  const beforeRestart = await charges()
  assert.deepEqual(beforeRestart.queueTotals[0], {
    ...supplied, currency: 'JPY', chargeCount: 48, grossMinor: String(48n * 9007199254740991n),
    refundedMinor: String(48n * 9007199254740990n), netMinor: '48',
  })
  assert.deepEqual(beforeRestart.queueTotals.slice(1), correctedQueue.queueTotals)
  assert.deepEqual(beforeRestart.items[1].totals, [
    { ...beforeRestart.queueTotals[0], sampleEvidenceId: other.id }, ...remaining.items[0].totals,
  ])
  const beforeStop = await read()
  const reopen = change('reopen', unlinked.revision)
  await c.adopt({ ...autonomousPolicy(), rules: [{ id: 'all', class: '*', do: 'approval', approver: ['sponsor'], wait: 'PT1H' }] })
  const pending = await c.tool('penny.cases.update', reopen)
  assert.equal(pending.result.resultType, 'input_required')
  await runtime.restart()
  await c.adopt(autonomousPolicy())
  const stillPending = await c.tool('penny.cases.update', reopen)
  assert.equal(stillPending.result.resultType, 'input_required')
  assert.equal(stillPending.result.requestState, pending.result.requestState)
  assert.deepEqual(await c.personJson(casePath), unlinked)
  assert.deepEqual(await charges(), beforeRestart)
  const westFirst = await trace(west)
  assert.equal(westFirst.nextPage, 2)
  const westLast = await trace({ ...west, page: westFirst.nextPage })
  assert.equal(westLast.nextPage, null)
  assert.deepEqual(westLast.charges.map(row => row.evidenceId), [repeated.id])
  assert.ok(westFirst.charges.some(row => row.id === westLast.charges[0].id && row.evidenceId === other.id))
  await c.adopt({ ...autonomousPolicy(), rules: [{ id: 'all', class: '*', do: 'blocked' }] })
  await denied('cases.update', change('reopen', unlinked.revision), 'policy_blocked')
  await denied('evidence.by_case', east, 'policy_blocked')
  await denied('cases.list', reported, 'policy_blocked', both)
  await denied('evidence.capture', original, 'policy_blocked')
  await c.adopt(autonomousPolicy(), { paused: true })
  await denied('cases.update', reopen, 'agents_paused')
  await denied('evidence.by_case', east, 'agents_paused')
  await denied('cases.list', reported, 'agents_paused', both)
  await refuseWrite({ refundedMinor: 0, expectedRevision: 3 }, 'agents_paused')
  await c.adopt(autonomousPolicy(), { revoked: { agents: [], consents: [c.consent] } })
  // Revocation at admission is the shared door's HTTP 401 challenge.
  await denied('cases.update', change('reopen', unlinked.revision), 'unauthenticated', delegated)
  await refuseWrite({ refundedMinor: 0, expectedRevision: 3 }, 'unauthenticated')
  await denied('billing.get', refs, 'unauthenticated')
  await denied('evidence.by_case', east, 'unauthenticated', both)
  await denied('cases.list', reported, 'unauthenticated', both)
  await c.adopt(autonomousPolicy())
  await denied('cases.update', reopen, 'approval_expired')
  assert.deepEqual(await read(), beforeStop)
  assert.deepEqual(await trace(), unlinked)
  const stop = await c.personRequest('/agents/api/agents/' + c.agentId + '/revoke', { method: 'POST', body: '{}' })
  assert.equal(stop.status, 200)
  await stop.body.cancel()
  await denied('cases.update', change('reopen', unlinked.revision), 'unauthenticated', delegated)
  await refuseWrite({ refundedMinor: 0, expectedRevision: 3 }, 'unauthenticated')
  await denied('billing.get', refs, 'unauthenticated')
  await denied('evidence.by_case', east, 'unauthenticated', both)
  await denied('cases.list', reported, 'unauthenticated', both)
  assert.deepEqual((await c.personJson('/api/operator/requests/' + second.slug + '/context')).receipts, full.totals)
  assert.equal(runtime.outbox.length, 0)
  assert.ok(c.points.every(point => point.ok))
  assert.deepEqual(await c.personJson(casePath), unlinked)
  await recoverCase(backup, east, unlinked, shared.id, remaining)
  console.log('EVID-002/004/005/006 and TRIAGE-001 passed on the built Worker through MCP, operator and public routes.')
} finally {
  await runtime.close()
}
