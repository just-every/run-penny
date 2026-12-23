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
const drafts = new Map(), writes = [], unexpected = [], holds = []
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
      // Observe D1 at the intercepted POST, before acknowledging any effect.
      holds.push(await runtime.db.prepare(`SELECT d.body FROM penny_helpscout_replies d
        JOIN penny_helpscout_captures h ON h.evidence_id=d.evidence_id WHERE h.conversation_id=?
        AND d.state='held' AND d.remote_state='unknown' AND d.remote_thread_id IS NULL`).bind(id).first('body'))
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
  if (!match[2] && edge.modes.get(id) === 'wrong-recipient') data.primaryCustomer.id = 502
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
  const publish = async (request, status, body, publicEta) => {
    const { revision } = await call('requests.get', { slug: request.slug })
    return write('requests.set_status', { slug: request.slug, revision, status, body, publicEta })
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
  const reviewPolicy = { ...autonomousPolicy(), rules: [
    { id: 'review-drafts', class: 'external', do: 'approval', approver: ['sponsor'], wait: 'PT1H' },
    { id: 'rest', class: '*', do: 'autonomous' },
  ] }
  await c.adopt(reviewPolicy)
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
  c.consent = randomUUID() // A withdrawn consent stays withdrawn: the owner gives a new one.
  await c.adopt(autonomousPolicy())
  loseResponse = true
  await publish(selected, 'in_progress', 'New work has started. ' + 'More context. '.repeat(300) + 'Only owners have access.')
  await denied(uncertain, 'revision_conflict')
  const changed = (await list()).find(t => t.evidenceId === second.evidenceId)
  assert.ok(changed.shortening && changed.request.wording.includes('Only owners have access.'))
  assert.ok(!changed.suggested.includes('New work'))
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
  const erasable = await c.personRequest('/api/operator/data/erasure/preview', {
    method: 'POST', body: JSON.stringify({ table: 'evidence_items', id: first.evidenceId }),
  })
  assert.equal(erasable.status, 200)
  assert.equal((await erasable.json()).counts.evidence_items, 1)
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
  assert.equal(writes.length, 4)
  refuseDraft = false
  const preview = async include => (await call('replies.list', { slug, include })).items.find(t => t.evidenceId === first.evidenceId)
  const noAccess = edge.calls.length
  // Measure the actual title, status and local origin. Budget plain UTF-16
  // and the entity-escaped Help Scout text separately.
  const prefix = 'Export 🌍 <CSV> & reports. '
  const suffix = ' Only team owners can export.'
  const escaped = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  await publish(selected, 'shipped', prefix + suffix)
  const sample = await preview()
  const compact = await preview([])
  assert.ok(compact.suggested.length < sample.suggested.length)
  assert.equal(compact.request.wording, sample.request.wording)
  await denied(prepare(compact), 'revision_conflict')
  const room = 4000 - escaped(sample.suggested).length
  const exact = prefix + 'x'.repeat(room - 1) + '.' + suffix
  await publish(selected, 'shipped', exact)
  const boundary = await preview()
  assert.equal(boundary.shortening, null)
  assert.equal(escaped(boundary.suggested).length, 4000)
  assert.ok(boundary.suggested.includes(exact))
  await denied({ ...prepare(boundary), body: boundary.suggested + 'x' }, 'invalid_arguments')
  await denied({ ...prepare(boundary), body: '🌍'.repeat(2001) }, 'invalid_arguments')
  assert.equal(edge.calls.length, noAccess)
  assert.equal((await draft(prepare(boundary))).outcome, 'verified')
  assert.equal(writes.at(-1).body.text, escaped(boundary.suggested))
  const noMoreReads = edge.calls.length
  await publish(selected, 'shipped', prefix + 'X'.repeat(room) + '.' + suffix)
  const over = await preview()
  assert.equal(over.shortening.originalEscapedLength, 4001)
  assert.ok(over.shortening.originalLength < 4000)
  assert.ok(over.request.wording.includes(suffix.trim()) && over.request.wording.includes(prefix.trim()))
  assert.ok(!over.suggested.includes(prefix.trim()))
  assert.equal((await preview([1])).suggested, null)
  assert.ok(over.shortening.escapedLength <= 4000)
  await publish(selected, 'shipped', 'Only owners may export ' + '🌍'.repeat(2200) + '.')
  const indivisible = await preview()
  assert.equal(indivisible.handoff, null)
  assert.equal(indivisible.suggested, compact.suggested)
  assert.equal(indivisible.shortening.parts[0].text, indivisible.request.wording)
  assert.equal((await preview([1])).suggested, null)

  const detail = 'Columns follow the visible report order.'
  const restriction = 'Scheduled exports are not included.'
  const closing = 'Choose Download to save the file.'
  const update = (size, extra = detail) => {
    const start = [prefix.trim(), extra, restriction, ''].join('\n\n')
    const end = ['', suffix.trim(), closing].join('\n\n')
    const context = Array.from({ length: 250 }, (_, i) =>
      `Report ${i + 1} will use the saved view when an administrator enables exports for the workspace.`).join(' ')
    return start + context.slice(0, size - start.length - end.length - 1).trimEnd().padEnd(size - start.length - end.length - 1, '.') + '.' + end
  }
  // Even a private literal wholly inside an omitted statement blocks the
  // preview. Capture prose and arbitrary edits cannot become approved facts.
  await publish(selected, 'shipped', update(3990, 'Harbor customer company.'))
  const unsafe = await preview()
  assert.ok(unsafe.handoff)
  assert.equal(unsafe.shortening, null)
  assert.equal(unsafe.suggested, null)
  assert.ok(!JSON.stringify(unsafe).includes('Harbor customer company'))
  // A new private note matching even omitted wording invalidates a preview.
  const background = 'Reports use the dashboard sorting order.'
  await publish(selected, 'shipped', update(3990, background))
  const reviewed = await preview()
  assert.ok(reviewed.suggested && !reviewed.suggested.includes(background))
  await write('notes.add', { slug, body: background })
  await denied(prepare(reviewed), 'revision_conflict')
  assert.ok(!JSON.stringify(await preview()).includes(background))
  await publish(selected, 'shipped', update(20000))
  const maximum = await preview()
  assert.equal(maximum.request.wording.length, 20000)
  assert.equal(maximum.suggested, compact.suggested)
  const qualifications = await preview([3, 5, 6])
  assert.ok(qualifications.suggested.includes(restriction))
  assert.ok(qualifications.suggested.includes(suffix.trim()))
  assert.ok(qualifications.suggested.includes(closing))
  assert.equal(maximum.handoff, null)
  await c.adopt(reviewPolicy)
  const stale = await c.tool('penny.replies.draft', { ...prepare(maximum), idempotency_key: randomUUID() })
  assert.equal(stale.result.resultType, 'input_required')
  // Change only omitted detail while the sponsor is deciding.
  const replacement = await c.tool('penny.requests.set_status', { slug, revision: (await call('requests.get', { slug })).revision,
    status: 'shipped', body: update(3990), idempotency_key: randomUUID() })
  assert.equal((await c.decideApproval(replacement)).body.approval.state, 'executed')
  assert.equal((await c.decideApproval(stale)).body.approval.state, 'refused')
  await c.adopt(autonomousPolicy())
  await denied(prepare(maximum), 'revision_conflict')
  const concise = await preview()
  assert.equal(concise.request.wording.length, 3990)
  assert.equal(concise.suggested, maximum.suggested)
  assert.ok(concise.shortening.originalLength > 4000)
  assert.ok(!concise.suggested.includes(detail))
  const include = concise.shortening.parts.filter(p => p.number !== 4).map(p => p.number).reverse()
  const choice = await preview(include)
  const selectedArgs = { ...prepare(choice), include, idempotency_key: randomUUID() }
  assert.notEqual(choice.revision, concise.revision)
  const expected = ['Update on “Public CSV exports”: shipped.',
    prefix.trim(), detail, restriction, suffix.trim(), closing, choice.request.url].join('\n\n')
  assert.equal(choice.suggested, expected)
  assert.equal(choice.shortening.escapedLength, escaped(expected).length)
  for (const body of [expected.replace('not ', ''), expected + ' Extra promise.', 'Do not copy private source.', concise.suggested])
    await denied({ ...prepare(choice), include, body }, 'revision_conflict')
  await denied(prepare(choice), 'revision_conflict')
  await denied({ ...prepare(choice), include: [9999] }, 'invalid_arguments')
  await denied({ ...prepare(choice), include: [...include, ...include] }, 'invalid_arguments')
  await denied({ ...prepare(choice), include, evidenceId: third.evidenceId }, 'revision_conflict')
  await denied({ ...prepare(choice), include }, 'unauthenticated', { token })
  await denied({ ...prepare(choice), include }, 'insufficient_scope', { token: await accessToken(c, { scope: 'drafts:write evidence:read' }) })
  assert.equal(edge.calls.length, noMoreReads)
  assert.equal(writes.length, 5)
  // Revoke consent while the provider is serving the first GET. There
  // must be no further read, let alone a write, on that admission.
  edge.onRead = async () => c.adopt(autonomousPolicy(), { revoked: { agents: [], consents: [...c.adoptedPolicy.revoked.consents, c.consent] } })
  await denied({ ...prepare(choice), include }, 'integration_authority_changed')
  assert.equal(edge.calls.length, noMoreReads + 1)
  edge.onRead = async () => {}
  c.consent = randomUUID()
  await c.adopt(autonomousPolicy())
  for (const mode of ['changed', 'wrong-recipient']) {
    edge.modes.set(101, mode)
    assert.equal((await draft({ ...prepare(choice), include })).outcome, 'handoff')
  }
  edge.modes.delete(101)
  await c.adopt(reviewPolicy)
  const approval = await c.tool('penny.replies.draft', selectedArgs)
  assert.equal(approval.result.resultType, 'input_required')
  const { summary } = (await c.personJson('/agents/api/approvals/' + approval.result._meta['com.runeditrun/approval'].id)).approval
  assert.ok(summary.items.includes(expected) && summary.items.includes(choice.request.wording))
  assert.equal(writes.length, 5)
  assert.equal((await c.decideApproval(approval)).body.approval.state, 'executed')
  const shorter = await draft(selectedArgs)
  assert.equal(shorter.outcome, 'verified', shorter.reason)
  assert.equal(shorter.body, expected)
  assert.equal(shorter.threadId, drafts.get(101).id)
  assert.deepEqual(writes.at(-1), { method: 'POST', path: '/v2/conversations/101/reply',
    body: { customer: { id: 501 }, user: 42, draft: true, text: escaped(expected) } })
  await c.adopt(autonomousPolicy())
  await runtime.restart()
  assert.deepEqual(await draft(selectedArgs), shorter)
  assert.equal((await draft({ ...verify, threadId: shorter.threadId, revision: shorter.revision })).body, expected)
  await denied({ ...selectedArgs, body: concise.suggested }, 'idempotency_conflict')
  assert.equal(writes.length, 6)
  const eta = '2030-Q2'
  const planned = await publish(selected, 'planned', update(20000, 'Rows follow the visible report order.'), eta)
  const estimate = await preview()
  assert.equal(estimate.request.updateId, planned.updateId)
  assert.ok(estimate.suggested.includes(eta))
  assert.equal(estimate.request.wording.length, 20000)
  assert.equal((await draft(prepare(estimate))).outcome, 'verified')
  assert.equal(writes.at(-1).body.text, escaped(estimate.suggested))
  await publish(selected, 'shipped', update(3990, 'Rows follow the visible report order.'), null)
  mismatched = true
  const mismatch = { ...prepare(await preview()), idempotency_key: randomUUID() }
  assert.equal((await draft(mismatch)).outcome, 'unknown')
  mismatched = false
  await runtime.restart()
  assert.equal((await draft(mismatch)).outcome, 'unknown')
  assert.equal((await draft(prepare(await preview()))).outcome, 'handoff')
  assert.equal(writes.length, 8)
  const active = (await list()).find(t => t.evidenceId === third.evidenceId)
  assert.ok(active.shortening)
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
  assert.equal(errorCode(stoppedCall), 'unauthenticated')
  assert.equal(stoppedCall.result, undefined)
  assert.equal(edge.calls.length, reads + 1)
  assert.equal(writes.length, 8)
  assert.ok(writes.every(w => w.method === 'POST' && w.body.draft === true))
  assert.deepEqual(holds.map(escaped), writes.map(w => w.body.text))
  assert.deepEqual(unexpected, [])
  assert.equal(runtime.outbox.length, 0)
  assert.ok(c.points.every(p => p.ok))
  console.log('NOTIFY-007 verified original and shortened Help Scout drafts, exact approval, readback, holds and authority through signed MCP.')
} finally { await runtime.close() }
