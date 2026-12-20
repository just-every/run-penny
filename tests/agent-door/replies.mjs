import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { accessToken, autonomousPolicy, seconds, signJws } from '../../base/modules/agent-door/conformance/crypto.mjs'
import { errorCode } from '../../base/modules/agent-door/conformance/protocol.mjs'
import { startBrowserRuntime } from '../browser/base-runtime.mjs'
import { helpScoutEdge } from '../fixtures/helpscout/edge.mjs'
import { authorize, ownerCookie } from './company.mjs'

// NOTIFY-007. Only the Help Scout network edge is synthetic. Exercise the
// emitted application, signed callbacks and signed public MCP with real D1.
const config = { mailboxId: 12, tag: 'feedback', sidebarUserId: 42, purgeDays: 0,
  clientId: randomUUID(), clientSecret: randomUUID(), appSecret: randomUUID(), webhookSecret: randomUUID() }
const edge = helpScoutEdge(config), original = edge.worker.outboundService
const drafts = new Map(), writes = [], unexpected = []
let loseResponse = false, mismatched = false, refuseDraft = false
edge.worker.outboundService = async request => {
  const url = new URL(request.url)
  const match = /^\/v2\/conversations\/(\d+)(\/reply|\/threads(?:\/(\d+))?)?$/.exec(url.pathname)
  const id = Number(match?.[1])
  if (request.method !== 'GET' && url.pathname !== '/v2/oauth2/token') {
    assert.equal(request.headers.get('Authorization'), 'Bearer synthetic-helpscout-access-token')
    assert.equal(request.headers.get('Content-Type'), 'application/json')
    const body = await request.json()
    writes.push({ path: url.pathname, method: request.method, body })
    if (url.origin !== 'https://api.helpscout.net' || ![101, 102].includes(id)) unexpected.push(url.pathname)
    if (request.method === 'POST' && match?.[2] === '/reply' && body.draft === true) {
      if (refuseDraft) return new Response(null, { status: 403 })
      const threadId = 7000 + writes.length
      drafts.set(id, { id: threadId, type: 'message', state: 'draft', createdBy: { type: 'user', id: config.sidebarUserId },
        customer: { id: 501 }, body: body.text, createdAt: new Date().toISOString() })
      if (loseResponse) return new Response(null, { status: 504 })
      return new Response(null, { status: 201, headers: { 'Resource-ID': String(threadId) } })
    }
    unexpected.push(url.pathname)
    return new Response(null, { status: 400 })
  }
  const response = await original(request)
  if (!match || !response.ok) return response
  const data = await response.json()
  if (!match[2]) return Response.json({ ...data, state: 'published', status: 'active' })
  for (const thread of data._embedded.threads) {
    thread.state = 'published'
    if (thread.type === 'customer') {
      thread.customer.id = 501
      thread.createdBy = { type: 'customer', id: edge.modes.get(id) === 'wrong-author' ? 502 : 501 }
    }
  }
  if (id === 104) {
    const source = data._embedded.threads.find(t => t.type === 'customer')
    source.body = 'Unique erased support excerpt'
    source.customer = { id: 754, first: 'Distinct', last: 'Reporter' }
  }
  if (drafts.has(id) && !url.search) {
    const draft = drafts.get(id)
    data._embedded.threads.unshift({ ...draft, id: draft.id + 500, body: 'Other unsent draft' },
      { ...draft, ...(mismatched ? { body: 'Edited elsewhere' } : {}) })
  }
  return Response.json(data)
}

const setup = randomUUID()
const runtime = await startBrowserRuntime({ bindings: { SETUP_TOKEN: setup }, networkWorker: edge.worker, networkBinding: 'PENNY_HELPSCOUT_EGRESS' })
try {
  const { origin } = runtime, cookie = await ownerCookie(origin, setup)
  const native = async (path, body, headers = { Cookie: cookie }) => {
    const response = await fetch(origin + path, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body) })
    assert.ok(response.ok, path + ' HTTP ' + response.status)
    return response.json()
  }
  const settings = '/api/operator/integrations/helpscout'
  await native(settings, config)
  await native('/api/operator/boards', { slug: 'exports', name: 'Exports', visibility: 'public' })
  const feature = async (title, publish = true) => {
    const request = await native('/api/operator/requests', { title, description: 'Private request description', boardSlug: 'exports' })
    if (publish) await native('/api/operator/requests/' + request.slug + '/moderate',
      { verdict: 'approved', title: 'Public ' + title, description: 'Reviewed description.', boardSlug: 'exports' })
    return request
  }
  const selected = await feature('CSV exports'), excluded = await feature('Excluded dashboard'), held = await feature('Excluded private', false)
  const { slug } = selected
  const callback = async (kind, body, secret) => native('/api/integrations/helpscout/' + kind, body,
    { 'X-HelpScout-Signature': createHmac('sha1', secret).update(JSON.stringify(body)).digest('base64') })
  const sidebar = async id => {
    const { html } = await callback('sidebar', { ticket: { id }, mailbox: { id: 12 }, user: { id: 42 } }, config.appSecret)
    const token = new URLSearchParams(new URL(/src="([^"]+)"/.exec(html)[1]).hash.slice(1)).get('context')
    return body => native('/api/integrations/helpscout/action', body, { Authorization: 'Bearer ' + token })
  }
  for (const id of [101, 101, 102, 103, 104]) {
    await callback('webhook', { id, mailboxId: 12, tags: [{ tag: 'feedback' }] }, config.webhookSecret)
  }
  await runtime.schedule()
  const ids = new Map()
  for (const id of [101, 102, 103, 104]) {
    const act = await sidebar(id)
    ids.set(id, (await act({ action: 'view' })).capture.evidenceId)
    await act({ action: 'link', requestId: selected.id })
  }
  // Erase through the native door before signing in any agent. Base correctly
  // blocks erasure once it has retained an agent's decision evidence.
  const root = { table: 'evidence_items', id: ids.get(104) }
  let plan = await native('/api/operator/data/erasure/preview', root)
  while (plan.status === 'pending') plan = await native('/api/operator/data/erasure/preview', { ...root, continuation: plan.continuation })
  assert.deepEqual(plan.blockedCopies, [])
  let erased = await native('/api/operator/data/erasure', { ...root, planHash: plan.planHash })
  while (erased.status !== 'complete') erased = await native('/api/operator/data/operations/' + erased.operationId + '/resume', {})
  const c = await authorize(runtime, cookie)
  const tools = (await c.mcp('tools/list')).result.tools
  for (const name of ['penny.replies.list', 'penny.replies.draft']) assert.ok(tools.some(t => t.name === name))
  const call = async (name, args) => {
    const answer = await c.tool('penny.' + name, args)
    assert.equal(errorCode(answer), null, name + ' HTTP ' + answer.status + ' ' + errorCode(answer))
    return answer.result.structuredContent
  }
  const write = (name, args) => call(name, { idempotency_key: randomUUID(), ...args })
  const denied = async (args, code, options) => {
    const answer = await c.tool('penny.replies.draft', { idempotency_key: randomUUID(), ...args }, options)
    assert.equal(errorCode(answer), code)
    assert.equal(answer.result?.structuredContent, undefined)
  }
  const publish = async (request, status, body) => {
    const { revision } = await call('requests.get', { slug: request.slug })
    return write('requests.set_status', { slug: request.slug, revision, status, body })
  }
  const wording = 'Choose Export CSV on the reports page.'
  await publish(selected, 'shipped', wording)
  await publish(excluded, 'shipped', 'Excluded wording for dashboards.')
  const link = (id, targetId, operation = 'link') => write('evidence.update', { id, operation, target: 'request', targetId })
  await link(ids.get(101), excluded.id)
  await link(ids.get(101), held.id)
  const manual = await write('evidence.capture', { sourceType: 'support_conversation', sourceLabel: 'Help Scout conversation 101',
    supportCase: { source: 'helpscout', caseRef: '101' }, wording: 'Do not copy private source.', observedAt: new Date().toISOString() })
  await link(manual.id, selected.id)
  const list = async () => (await call('replies.list', { slug })).items
  const items = await list()
  assert.equal(items.length, 4)
  assert.ok(!JSON.stringify(items).match(/Excluded|Private request|Do not copy|Harbor customer|source.person/))
  assert.deepEqual((await call('replies.list', { slug: held.slug })).items, [])
  const itemFor = id => items.find(t => t.evidenceId === ids.get(id))
  const prepare = item => ({ slug, operation: 'prepare', evidenceId: item.evidenceId, revision: item.revision, body: item.suggested })
  const draft = args => write('replies.draft', args)
  const first = itemFor(101), second = itemFor(102)
  for (const [id, item] of [[101, first], [102, second]]) {
    assert.equal(item.destination.conversationId, id)
    assert.equal(item.supportCase.caseRef, String(id))
    assert.equal(item.request.wording, wording)
    assert.ok(item.suggested.includes(wording) && item.suggested.includes('Public CSV exports'))
    assert.equal(item.handoff, null)
    const report = await call('evidence.by_case', item.supportCase)
    assert.equal(report.evidence[0].accountId, item.accountId)
    assert.ok(item.accountId)
  }
  const args = { ...prepare(first), idempotency_key: randomUUID() }
  const before = edge.calls.length
  assert.equal((await draft(prepare(items.find(i => i.evidenceId === manual.id)))).outcome, 'handoff')
  await denied({ ...prepare(first), evidenceId: ids.get(104) }, 'resource_unavailable')
  for (const scope of ['evidence:read workspace:read cases:write', 'drafts:write evidence:read', 'drafts:write workspace:read']) {
    await denied(prepare(first), 'insufficient_scope', { token: await accessToken(c, { scope }) })
  }
  assert.equal(edge.calls.length, before)
  assert.equal(writes.length, 0)
  await c.adopt({ ...autonomousPolicy(), rules: [
    { id: 'review-drafts', class: 'external', do: 'approval', approver: ['sponsor'], wait: 'PT1H' },
    { id: 'rest', class: '*', do: 'autonomous' },
  ] })
  const pending = await c.tool('penny.replies.draft', args)
  assert.equal(pending.result.resultType, 'input_required')
  assert.equal(edge.calls.length, before)
  assert.equal(writes.length, 0)
  assert.equal((await c.decideApproval(pending)).body.approval.state, 'executed')
  const saved = await draft(args)
  await c.adopt(autonomousPolicy())
  await denied(args, 'insufficient_scope', { token: await accessToken(c, { scope: 'drafts:write' }) })
  assert.equal(saved.outcome, 'verified', saved.reason)
  assert.equal(saved.threadId, drafts.get(101).id)
  assert.equal(saved.destination.url, 'https://secure.helpscout.net/conversation/101/')
  const portal = await fetch(origin + '/api/public/requests/' + slug)
  assert.equal(portal.status, 200)
  const projection = await portal.text()
  assert.ok(projection.includes(wording))
  for (const value of ['secure.helpscout.net', first.accountId, first.evidenceId, first.supportCase.source, 'Harbor customer company']) {
    assert.ok(!projection.includes(value))
  }
  assert.equal(saved.body, first.suggested)
  assert.deepEqual(writes[0], { method: 'POST', path: '/v2/conversations/101/reply',
    body: { customer: { id: 501 }, user: 42, draft: true, text: first.suggested } })
  assert.deepEqual(await draft(args), saved)
  await denied(prepare(first), 'revision_conflict')
  await denied({ ...args, body: 'Different' }, 'idempotency_conflict')
  const verify = { slug, evidenceId: first.evidenceId, operation: 'verify', threadId: saved.threadId, revision: saved.revision }
  assert.equal((await draft(verify)).body, saved.body)
  const body = 'We shipped CSV exports. Thank you for suggesting them!'
  const revise = { ...verify, operation: 'revise', body }
  await denied({ ...revise, threadId: saved.threadId + 500 }, 'revision_conflict')
  await denied({ ...revise, body: 'Harbor customer company' }, 'helpscout_reply_private')
  mismatched = true
  assert.equal((await draft(revise)).outcome, 'handoff')
  assert.equal((await draft(verify)).outcome, 'handoff')
  mismatched = false
  assert.equal((await draft(revise)).outcome, 'handoff')
  assert.equal(drafts.get(101).body, saved.body)
  // Simulate a native editor saving a different change first. Penny may only
  // acknowledge the exact text now in Help Scout, never overwrite it.
  const remote = drafts.get(101)
  remote.body = 'Concurrent change'
  assert.equal((await draft(revise)).outcome, 'handoff')
  assert.equal(remote.body, 'Concurrent change')
  remote.body = body
  for (const patch of [{ state: 'published' }, { scheduled: { scheduledFor: '2030-01-01' } },
      { to: ['other@example.test'] }, { cc: ['other@example.test'] }, { bcc: ['other@example.test'] },
      { customer: { id: 500 } }, { createdBy: { type: 'user', id: 43 } }]) {
    drafts.set(101, { ...remote, ...patch })
    assert.equal((await draft(revise)).outcome, 'handoff')
  }
  drafts.set(101, remote)
  assert.equal(writes.length, 1)
  const edited = await draft(revise)
  assert.equal(edited.outcome, 'verified', edited.reason)
  assert.equal(edited.draftRevision, 2)
  assert.equal(edited.threadId, saved.threadId)
  assert.equal(writes.length, 1)
  assert.equal((await draft({ ...verify, revision: edited.revision })).body, body)
  await denied(revise, 'revision_conflict')
  assert.deepEqual(await draft(args), saved)
  assert.equal(drafts.get(101).body, body)
  const side = await (await sidebar(101))({ action: 'view' })
  assert.equal(side.replies[0].state, 'held')
  assert.equal(side.replies[0].body, body)
  edge.modes.set(102, 'wrong-author')
  assert.equal((await draft(prepare(second))).outcome, 'handoff')
  edge.modes.set(102, 'changed')
  assert.equal((await draft(prepare(second))).outcome, 'handoff')
  edge.modes.delete(102)
  edge.modes.set(102, 'wrong-mailbox')
  assert.equal((await draft(prepare(second))).outcome, 'handoff')
  edge.modes.set(102, 403)
  assert.equal((await draft(prepare(second))).outcome, 'handoff')
  edge.modes.delete(102)
  const other = await draft(prepare(second))
  assert.equal(other.outcome, 'verified', other.reason)
  assert.notEqual(other.threadId, saved.threadId)
  assert.equal(drafts.get(102).body, second.suggested)
  assert.equal(writes.length, 2)
  const third = itemFor(103)
  await link(third.evidenceId, selected.id, 'unlink')
  await denied(prepare(third), 'resource_unavailable')
  const uncertain = { ...revise, evidenceId: second.evidenceId, threadId: other.threadId, revision: other.revision, body: 'CSV is now available.' }
  await c.adopt(autonomousPolicy(), { paused: true })
  await denied(uncertain, 'agents_paused')
  await c.adopt(autonomousPolicy(), { revoked: { agents: [], consents: [c.consent] } })
  await denied(uncertain, 'unauthenticated')
  await c.adopt(autonomousPolicy())
  loseResponse = true
  await publish(selected, 'in_progress', 'New work has started.')
  await denied(uncertain, 'revision_conflict')
  const changed = (await list()).find(t => t.evidenceId === second.evidenceId)
  const lost = { ...prepare(changed), idempotency_key: randomUUID() }
  assert.equal((await draft(lost)).outcome, 'unknown')
  await runtime.restart()
  assert.equal((await draft(lost)).outcome, 'unknown')
  const heldItem = (await list()).find(t => t.evidenceId === second.evidenceId)
  assert.equal(heldItem.lastReceipt.state, 'unknown')
  assert.equal((await draft(prepare(heldItem))).outcome, 'handoff')
  loseResponse = false
  refuseDraft = true
  const firstChanged = (await list()).find(t => t.evidenceId === first.evidenceId)
  const refused = await draft(prepare(firstChanged))
  assert.equal(refused.outcome, 'handoff')
  assert.match(refused.reason, /403/)
  assert.equal((await list()).find(t => t.evidenceId === first.evidenceId).lastReceipt.state, 'refused')
  const protectedEvidence = await c.personRequest('/api/operator/data/erasure/preview', {
    method: 'POST', body: JSON.stringify({ table: 'evidence_items', id: first.evidenceId }),
  })
  assert.equal(protectedEvidence.status, 409)
  assert.equal((await protectedEvidence.json()).error, 'agent_retained_evidence_requires_review')
  const { archive } = await c.personJson('/api/operator/data/export')
  assert.equal(Object.hasOwn(archive.tables, 'penny_helpscout_secrets'), false)
  const receipts = archive.tables.penny_helpscout_replies.filter(row => row.draft_revision > 0)
  assert.equal(receipts.length, 4)
  assert.ok(receipts.every(row => row.state === 'held' && row.remote_state === 'restored'))
  assert.ok(receipts.some(row => row.remote_thread_id === edited.threadId && row.body === edited.body))
  // A separate agent loses its native grant even with an unexpired token.
  const peer = randomUUID()
  const token = await accessToken(c, { act: { sub: peer, name: 'Peer', specialist: c.surface.specialist } })
  await c.tool('penny.replies.list', { slug }, { token })
  const revoke = await c.personRequest('/agents/api/agents/' + peer + '/revoke', { method: 'POST', body: '{}' })
  assert.equal(revoke.status, 200)
  await revoke.body.cancel()
  await denied(prepare(firstChanged), 'unauthenticated', { token })
  await native(settings + '/control', { action: 'pause' })
  const paused = (await list()).find(t => t.evidenceId === first.evidenceId)
  assert.ok(paused.handoff)
  assert.equal((await draft(prepare(paused))).outcome, 'handoff')
  await native(settings + '/control', { action: 'resume' })
  await link(third.evidenceId, selected.id)
  const active = (await list()).find(t => t.evidenceId === third.evidenceId)
  assert.equal(active.handoff, null)
  // Stop the Business while Help Scout is still serving the source. The
  // pending tool must not cross the next network boundary or claim a draft.
  let stopped = false
  edge.onRead = async id => {
    if (id !== 103) return
    const settings = await signJws(c.signer.privateKey, c.signer.kid, 'rer-business-settings+jwt', {
      v: 1, iss: c.signer.issuer, aud: origin, sub: c.signer.installationId, business: c.business,
      email: c.person.email, owner_id: c.person.sub, jti: randomUUID(), iat: seconds(), exp: seconds() + 300,
      rev: 2, values: {}, logo: null, team: null, detached: true,
    })
    const stop = await c.request('/api/rer/business-settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings }) })
    assert.equal(stop.status, 200)
    await stop.body.cancel()
    stopped = true
  }
  const reads = edge.calls.length
  await denied(prepare(active), 'integration_authority_changed')
  assert.equal(stopped, true)
  assert.equal(edge.calls.length, reads + 1)
  await runtime.restart()
  const stoppedCall = await c.tool('penny.replies.draft', { ...prepare(active), idempotency_key: randomUUID() })
  assert.equal(stoppedCall.status, 401)
  assert.equal(errorCode(stoppedCall), -32001)
  assert.equal(stoppedCall.result, undefined)
  assert.equal(edge.calls.length, reads + 1)
  assert.equal(writes.length, 4)
  assert.ok(writes.every(w => w.method === 'POST' && w.body.draft === true))
  assert.deepEqual(unexpected, [])
  assert.equal(runtime.outbox.length, 0)
  assert.ok(c.points.every(p => p.ok))
  console.log('NOTIFY-007 verified two distinct original Help Scout drafts, revision, readback, holds and authority through signed MCP.')
} finally { await runtime.close() }
