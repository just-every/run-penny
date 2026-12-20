import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { accessToken, autonomousPolicy, seconds, signJws } from '../../base/modules/agent-door/conformance/crypto.mjs'
import { createProtocol, errorCode } from '../../base/modules/agent-door/conformance/protocol.mjs'
import { chromium } from '@playwright/test'
import { browserOptions } from '../browser/browser-options.mjs'
import { startBrowserRuntime } from '../browser/base-runtime.mjs'
import owner from './owner.mjs'
import fixtures from './fixtures.mjs'

// EVID-005/006. Use the emitted Worker and the same signed protocol as conformance.
const surface = JSON.parse(await readFile('agent-surface.json', 'utf8'))
const setup = randomUUID()
const runtime = await startBrowserRuntime({ bindings: { SETUP_TOKEN: setup } })
try {
  const { origin } = runtime
  const boot = await owner({ request: fetch, origin, claim: { path: '/auth/bootstrap', token: setup }, displayName: 'Synthetic owner', returnTo: '/app' })
  const cookie = boot.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ')
  const { values: { actor, published, board }, clients } = await fixtures({ phase: 'billing', request: fetch, origin, cookie })
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const signer = { issuer: 'https://synthetic.invalid', installationId: randomUUID(), kid: randomUUID(), privateKey: pair.privateKey }
  await runtime.configure({
    RER_OWNER_CLAIM_ISSUER: signer.issuer, RER_OWNER_CLAIM_INSTALLATION_ID: signer.installationId,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [signer.kid]: await crypto.subtle.exportKey('jwk', pair.publicKey) }),
  })
  const person = { sub: randomUUID(), email: 'owner@penny.invalid', cookie }
  const c = createProtocol({ origin, fetch, signer, surface, person, business: randomUUID(), agentId: randomUUID(), consent: randomUUID(), revision: 0, seq: 0, points: [] })
  c.clients.set('local', clients.local)
  const settings = await signJws(pair.privateKey, signer.kid, 'rer-business-settings+jwt', {
    v: 1, iss: signer.issuer, aud: origin, sub: signer.installationId, business: c.business,
    email: person.email, owner_id: person.sub, jti: randomUUID(), iat: seconds(), exp: seconds() + 300,
    rev: 1, values: {}, logo: null, team: null,
  })
  const paired = await c.request('/api/rer/business-settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings }) })
  assert.equal(paired.status, 200)
  await paired.body.cancel()
  await c.adopt(autonomousPolicy())
  const tools = (await c.mcp('tools/list')).result.tools
  for (const name of ['penny.billing.record', 'penny.billing.get']) {
    const definition = tools.find(tool => tool.name === name)
    assert.equal(definition._meta['com.runeditrun/scope'], surface.tools.find(tool => tool.name === name).scope)
  }
  const call = async (name, args, options) => {
    const answer = await c.tool('penny.' + name, args, options)
    assert.equal(errorCode(answer), null, name + ' HTTP ' + answer.status)
    assert.ok(answer.result?.structuredContent, name)
    return answer.result.structuredContent
  }
  const write = (name, args) => call(name, { idempotency_key: randomUUID(), ...args })
  const account = () => write('accounts.update', { name: 'Twin Works', internalOwnerId: actor.id, revenueCents: 890000 })
  const a = await account(), b = await account()
  assert.notEqual(a.id, b.id)
  const capture = accountId => write('evidence.capture', {
    sourceType: 'support_conversation', sourceLabel: 'Private complaint', wording: 'Duplicate renewal on my invoice.',
    observedAt: new Date().toISOString(), accountId,
  })
  const first = await capture(a.id)
  assert.equal((await call('evidence.get', { id: first.id })).account?.id, a.id, 'Capture must retain the exact native paying account')
  const denied = async (name, args, refusal, options) => {
    const answer = await c.tool('penny.' + name, args, options)
    assert.equal(errorCode(answer), refusal, name + ' HTTP ' + answer.status)
    assert.equal(answer.result?.structuredContent, undefined)
    if (refusal === 'unauthenticated') assert.equal(answer.status, 401)
    if (refusal === 'insufficient_scope') assert.equal(answer.status, 403)
  }
  const updated = await capture()
  const assign = { id: updated.id, operation: 'account', previousAccountId: null, accountId: a.id }
  await write('evidence.update', assign)
  await denied('evidence.update', { ...assign, accountId: b.id, idempotency_key: randomUUID() }, 'revision_conflict')
  const duplicate = await call('evidence.get', { id: updated.id })
  assert.equal(duplicate.account.id, a.id)
  assert.equal(duplicate.revision, updated.versionId)
  const other = await capture(b.id)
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
  const note = await write('notes.add', { slug, body: 'Private refund follow-up for review' })
  assert.ok((await c.personJson('/api/operator/requests/' + slug + '/context')).notes.some(row => row.id === note.id))
  assert.deepEqual((await c.personJson('/api/operator/requests/' + slug + '/context')).receipts, context.receipts)
  assert.equal((await fetch(origin + '/api/operator/requests/' + slug + '/context')).status, 401)
  const publicOnly = text => {
    assert.ok(text.includes('Customer feedback fixture'))
    for (const value of [a.id, 'Twin Works', 'Private refund', 'Private complaint', refs.accountRef, refs.chargeRef,
      'grossMinor', 'refundedMinor', 'paymentVerified', '9007199254741336']) assert.ok(!text.includes(value), value)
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
  assert.deepEqual((await request()).context.receipts, full.totals)
  await link(updated.id, 'unlink')
  assert.deepEqual((await read()).requests.map(row => row.id), [second.id])
  assert.deepEqual((await request()).context.receipts, [])
  const audit = (await call('audit.list', {})).items.find(row => row.action === 'billing.receipt_recorded')
  assert.equal(audit.agent_id, c.agentId)
  assert.ok(audit.sponsor_native_id && audit.door_operation_id)
  // Two separate writes using the same prior revision cannot both replace it.
  const concurrent = await Promise.all([501, 502].map(refundedMinor => c.tool('penny.billing.record', {
    ...receipt, ...twin, accountRef: 'acct_B', chargeRef: 'ch_other', expectedRevision: 1, refundedMinor, idempotency_key: randomUUID(),
  })))
  assert.deepEqual(concurrent.map(errorCode).sort(), [null, 'revision_conflict'])
  const winner = concurrent.findIndex(answer => answer.result?.structuredContent?.revision === 2)
  assert.ok(winner >= 0)
  assert.equal((await read({ accountRef: 'acct_B', chargeRef: 'ch_other' })).charge.refundedMinor, 501 + winner)
  // The same opaque references in an independent namespace describe another payer.
  await save({ ...twin, source: 'second-ledger' })
  assert.equal((await read({ source: 'second-ledger' })).accountId, b.id)
  const { archive } = await c.personJson('/api/operator/data/export')
  assert.equal(archive.tables.penny_billing_accounts.length, 3)
  assert.equal(archive.tables.penny_billing_charges.length, 5)
  assert.equal(archive.tables.penny_billing_evidence.filter(row => row.charge_id === one.id).length, 2)
  assert.equal(archive.tables.penny_billing_charges.find(row => row.id === one.id).refunded_minor, receipt.grossMinor)
  const beforeStop = await read()
  await c.adopt(autonomousPolicy(), { paused: true })
  await refuseWrite({ refundedMinor: 0, expectedRevision: 3 }, 'agents_paused')
  await c.adopt(autonomousPolicy(), { revoked: { agents: [], consents: [c.consent] } })
  // Revocation at admission is the shared door's HTTP 401 challenge.
  await refuseWrite({ refundedMinor: 0, expectedRevision: 3 }, 'unauthenticated')
  await denied('billing.get', refs, 'unauthenticated')
  await c.adopt(autonomousPolicy())
  assert.deepEqual(await read(), beforeStop)
  const stop = await c.personRequest('/agents/api/agents/' + c.agentId + '/revoke', { method: 'POST', body: '{}' })
  assert.equal(stop.status, 200)
  await stop.body.cancel()
  await refuseWrite({ refundedMinor: 0, expectedRevision: 3 }, 'unauthenticated')
  await denied('billing.get', refs, 'unauthenticated')
  assert.deepEqual((await c.personJson('/api/operator/requests/' + second.slug + '/context')).receipts, full.totals)
  assert.equal(runtime.outbox.length, 0)
  assert.ok(c.points.every(point => point.ok))
  console.log('EVID-005/006 passed on the built Worker through MCP, operator and public routes.')
} finally {
  await runtime.close()
}
