import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { accessToken, autonomousPolicy } from '../../base/modules/agent-door/conformance/crypto.mjs'
import { errorCode } from '../../base/modules/agent-door/conformance/protocol.mjs'
import { startBrowserRuntime } from '../browser/base-runtime.mjs'
import { authorize, ownerCookie } from './company.mjs'

// REQ-008, REQ-009, NOTIFY-012, SURFACE-003, MEAS-006. A company agent takes a new
// installation from its first board to a shipped request whose people were each told
// once. Only the mail provider's network edge is synthetic.
// Customer mail needs an https origin. The loopback Worker serves its own certificate.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
const provider = generateKeyPairSync('ec', { namedCurve: 'P-256' }), setup = randomUUID(), mail = []
const runtime = await startBrowserRuntime({ https: true,
  bindings: { SETUP_TOKEN: setup, SENDGRID_EVENT_PUBLIC_KEY: provider.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') },
  mailService: async request => {
    assert.equal(request.url, 'https://api.sendgrid.com/v3/mail/send')
    const body = await request.json(), id = 'synthetic-' + randomUUID()
    mail.push({ id, to: body.personalizations[0].to[0].email, from: body.from.name, text: body.content.find(part => part.type === 'text/plain').value,
      args: { ...body.custom_args, ...body.personalizations[0].custom_args } })
    return new Response(null, { status: 202, headers: { 'x-message-id': id } })
  } })
try {
  const { origin } = runtime, cookie = await ownerCookie(origin, setup)
  const http = async (path, body, headers = {}) => {
    const response = await fetch(origin + path, { method: body === undefined ? 'GET' : 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    const text = await response.text()
    assert.ok(response.ok, path + ' HTTP ' + response.status + ' ' + text)
    return text && JSON.parse(text)
  }
  let address = 1
  const customer = async name => {
    const headers = { 'CF-Connecting-IP': '192.0.2.' + ++address }, email = name + '@example.test'
    await http('/api/public/identity/email', { email, displayName: name }, headers)
    const link = new URL(mail.findLast(message => message.to === email).text.match(/https:\/\/\S+/)[0])
    const { token } = await http('/api/public/identity/email/verify', { token: new URLSearchParams(link.hash.slice(1)).get('token') }, headers)
    return (path, body) => http('/api/public/requests' + path, body, { ...headers, Authorization: 'Bearer ' + token })
  }
  const c = await authorize(runtime, cookie)
  const call = async (name, args = {}) => {
    const answer = await c.tool('penny.' + name, args)
    assert.equal(errorCode(answer), null, name + ' ' + JSON.stringify(answer.result ?? answer.message))
    return answer.result.structuredContent
  }
  const write = (name, args) => call(name, { idempotency_key: randomUUID(), ...args })
  const denied = async (name, args, code, reason) => {
    const answer = await c.tool('penny.' + name, { idempotency_key: randomUUID(), ...args })
    assert.equal(errorCode(answer), code, name)
    if (reason) assert.equal(JSON.parse(answer.result.content[0].text).reason, reason)
  }
  const send = async () => {
    const before = mail.length
    await runtime.schedule()
    await runtime.db.prepare("UPDATE notification_batches SET next_attempt_at='2020-01-01T00:00:00.000Z' WHERE state='queued'").run()
    await runtime.schedule()
    return mail.slice(before)
  }
  const get = slug => call('requests.get', { slug })
  const merge = async (slug, targetSlug, rest = {}) => ({ slug, targetSlug, revision: (await get(slug)).revision, ...rest })
  const notified = async () => (await http('/api/operator/overview', undefined, { Cookie: cookie })).loopHealth.notified

  await write('boards.create', { slug: 'feedback', name: 'Feedback', visibility: 'public' })
  const subscriptionVersion = (await http('/api/public/boards'))[0].subscriptionDisclosure.version
  const subscribe = { emailUpdates: true, subscriptionVersion }
  const ann = await customer('ann'), bo = await customer('bo'), cy = await customer('cy'), dee = await customer('dee')
  const ask = async (post, title) => (await post('', { title, description: 'Private words.', boardSlug: 'feedback', ...subscribe, idempotencyKey: randomUUID() })).slug
  const kept = await ask(ann, 'Export invoices to CSV'), duplicate = await ask(bo, 'CSV download for invoices')
  const note = await write('evidence.capture', { sourceType: 'free_text', sourceLabel: 'Call notes', wording: 'Asked for a CSV of invoices.', observedAt: new Date().toISOString() })
  const own = (await write('requests.create', { title: 'Invoice CSV', description: 'From a call.', boardSlug: 'feedback', evidenceIds: [note.id] })).slug
  // REQ-029.2. The team's older list goes public in one action, as it stood, and tells
  // nobody. A post a customer wrote here is never published that way.
  const older = (await write('requests.create', { title: 'Dark theme', description: 'A dark theme for late shifts.', boardSlug: 'feedback', status: 'shipped' })).slug
  const listed = await write('moderation.publish_imported', { slugs: [older, kept] })
  assert.deepEqual([listed.published, listed.held.map(item => item.slug)], [[older], [kept]])
  assert.equal((await http('/api/public/requests/' + older)).status, 'shipped')
  assert.equal((await send()).length, 0)
  for (const slug of [kept, duplicate]) {
    const { revision, title } = await get(slug)
    await write('moderation.decide', { slug, revision, verdict: 'approved', title, description: 'Export invoices as CSV.' })
  }
  await cy('/' + duplicate + '/vote', subscribe)
  await ann('/' + duplicate + '/vote', subscribe)

  assert.equal((await send()).length, 2)

  // Company policy holds every public step. Approval covers the audience the person saw.
  await c.adopt({ ...autonomousPolicy(), rules: [{ id: 'review', class: 'external', do: 'approval', approver: ['sponsor'], wait: 'PT1H' }, { id: 'rest', class: '*', do: 'autonomous' }] })
  const reviewed = { idempotency_key: randomUUID(), ...await merge(duplicate, kept) }
  const pending = await c.tool('penny.requests.merge', reviewed)
  assert.equal(pending.result.resultType, 'input_required')
  await dee('/' + duplicate + '/vote', subscribe)
  assert.notEqual((await c.decideApproval(pending)).body.approval?.state, 'executed')
  assert.equal((await get(duplicate)).mergedInto, null)
  const approved = async (name, input) => {
    const args = { idempotency_key: randomUUID(), ...input }
    assert.equal((await c.decideApproval(await c.tool('penny.' + name, args))).body.approval.state, 'executed')
    return call(name, args)
  }
  // The person approving a list reads all that becomes public, and what stays as it is.
  const offline = (await write('requests.create', { title: 'Work offline', description: 'Keep drafts on the train.', boardSlug: 'feedback', status: 'planned' })).slug
  const list = { idempotency_key: randomUUID(), slugs: [offline, older, 'missing'] }
  const asked = await c.tool('penny.moderation.publish_imported', list)
  const { approval: shown } = await c.personJson('/agents/api/approvals/' + asked.result._meta['com.runeditrun/approval'].id)
  assert.equal(shown.state, 'pending')
  const wording = ['Publish as Requester with the wording they have now. No email',
    'Work offline · Feedback · Planned. Keep drafts on the train.', 'Not published: Dark theme. Already published.', 'Not published: missing. No such request.']
  assert.deepEqual(shown.summary, { target: { name: '1 request' }, items: wording })
  // Once decided, the record keeps what was done and says which name it no longer holds.
  const decided = (await c.decideApproval(asked)).body.approval
  assert.equal(decided.state, 'executed')
  assert.deepEqual(decided.summary, { items: wording, withheld: ['target.name'] })
  assert.deepEqual((await call('moderation.publish_imported', list)).published, [offline])
  const { target, noticeRecipients } = await approved('requests.merge', await merge(duplicate, kept))
  assert.deepEqual([target.slug, noticeRecipients], [kept, 3])

  // A request nobody has seen joins too. A missing target changes nothing.
  await denied('requests.merge', await merge(own, 'missing'), 'resource_unavailable')
  await denied('requests.merge', await merge(own), 'invalid_arguments', 'Name the request to keep.')
  // Keeping the unpublished one takes the public request off the portal, and the person approving is told.
  const hidden = await c.tool('penny.requests.merge', { idempotency_key: randomUUID(), ...await merge(kept, own) })
  assert.match(JSON.stringify((await c.decideApproval(hidden, 'reject')).body), /leaves the portal until the kept request is published/)
  assert.equal((await get(kept)).mergedInto, null)
  const joined = await approved('requests.merge', await merge(own, kept))
  await approved('requests.merge', { slug: own, revision: joined.revision, operation: 'unmerge' })
  assert.equal((await get(own)).mergedInto, null)
  await approved('requests.merge', await merge(own, duplicate))
  assert.equal((await get(own)).mergedInto, kept)
  const { evidenceIds } = await get(kept)
  assert.equal(evidenceIds.length, 3)
  assert.ok(evidenceIds.includes(note.id))

  const { currentOperatorId: ownerOperatorId } = await call('operators.list')
  const { id: decisionId } = await write('decisions.create', { question: 'How do invoices leave?', ownerOperatorId, reviewAt: '2099-01-01' })
  const bet = await write('bets.save', { decisionId, title: 'CSV export', summary: 'Download a file.' })
  const commitment = { id: decisionId, selectedCandidateBetId: bet.id, rationale: 'Three asks.', ownerOperatorId, confidence: 'high', reviewAt: '2099-01-01' }
  await denied('decisions.commit', commitment, 'invalid_arguments', 'Required: No viable alternative reason, Linked evidence.')
  for (const id of evidenceIds) await write('evidence.update', { id, operation: 'link', target: 'bet', targetId: bet.id, stance: 'supporting' })
  await write('decisions.commit', { ...commitment, noViableAlternativeReason: 'Retyping is the only other way.' })

  await approved('requests.set_status', { slug: kept, revision: (await get(kept)).revision, status: 'shipped', body: 'Choose Export CSV.' })
  const told = await send()
  assert.deepEqual(told.map(message => message.to).sort(), ['ann', 'bo', 'cy', 'dee'].map(name => name + '@example.test'))
  for (const message of told) {
    assert.match(message.text, /Choose Export CSV\./)
    assert.equal(message.text.includes('Request merged'), !message.to.startsWith('ann'))
    assert.match(message.from, / for /)
  }
  assert.deepEqual(await send(), [])
  assert.equal((await call('requests.deliveries', { slug: kept })).counts.accepted, 4)
  assert.equal((await notified()).notified, 0)
  const receipt = async messages => {
    const timestamp = String(Math.floor(Date.now() / 1000))
    const body = JSON.stringify(messages.map(({ id, to, args }) => ({ email: to, event: 'delivered', timestamp: Number(timestamp), sg_event_id: randomUUID(), sg_message_id: id, ...args })))
    const response = await fetch(origin + '/api/public/mail/events', { method: 'POST', body, headers: { 'Content-Type': 'application/json',
      'X-Twilio-Email-Event-Webhook-Timestamp': timestamp, 'X-Twilio-Email-Event-Webhook-Signature': sign('sha256', Buffer.from(timestamp + body), provider.privateKey).toString('base64') } })
    assert.equal(response.status, 200)
  }
  await receipt(told.slice(1))
  assert.equal((await notified()).notified, 0)
  await receipt(told.slice(0, 1))
  assert.deepEqual(await notified(), { notified: 1, total: 1, share: 1 })
  assert.equal((await call('requests.deliveries', { slug: kept })).counts.delivered, 4)

  // Pause reaches a merge notice the agent queued before it was sent.
  await c.adopt(autonomousPolicy())
  const pdf = await ask(ann, 'PDF invoices'), print = await ask(bo, 'Print invoices')
  for (const slug of [pdf, print]) await write('moderation.decide', { slug, revision: (await get(slug)).revision, verdict: 'approved', title: slug, description: 'Reviewed.' })
  await send()
  await denied('requests.merge', { ...await merge(print, pdf), revision: 'stale' }, 'revision_conflict')
  assert.equal((await write('requests.merge', await merge(print, pdf))).noticeRecipients, 1)
  await c.adopt(autonomousPolicy(), { paused: true })
  assert.deepEqual(await send(), [])

  // A customer asks to be forgotten after the agent worked with their records.
  await c.adopt(autonomousPolicy())
  const marigold = await customer('marigold'), choir = (await marigold('', { title: 'Choir seating chart', description: 'Our altos never know where to sit.', boardSlug: 'feedback', ...subscribe, idempotencyKey: randomUUID() })).slug
  await write('moderation.decide', { slug: choir, revision: (await get(choir)).revision, verdict: 'approved', title: 'Seating charts', description: 'Reviewed.' })
  await write('notes.add', { slug: choir, body: 'marigold@example.test wants to hear by phone.' })
  await call('search', { q: 'altos never know' })
  const { id: requesterId } = await runtime.db.prepare("SELECT requester_id AS id FROM requester_addresses WHERE email='marigold@example.test'").first()
  const traces = ['marigold', 'altos never know', requesterId]
  const everywhere = async db => JSON.stringify(await Promise.all((await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all()).results
    .map(async ({ name }) => (await db.prepare(`SELECT * FROM "${name}"`).all()).results)))
  const found = async db => { const text = await everywhere(db); return traces.filter(trace => text.includes(trace)) }
  assert.deepEqual(await found(runtime.db), traces)
  const owner = { Cookie: cookie }, records = async () => (await runtime.db.prepare('SELECT id,at,agent FROM agent_door_audit ORDER BY sequence').all()).results
  const agentRecords = await records()
  const plan = await http('/api/operator/data/erasure/preview', { table: 'requesters', id: requesterId }, owner)
  let step = await http('/api/operator/data/erasure', { table: 'requesters', id: requesterId, planHash: plan.planHash, copies: plan.blockedCopies.map(({ table, key }) => ({ table, key, resolution: 'redact' })) }, owner)
  for (let turn = 0; step.status !== 'complete'; turn++) {
    assert.ok(turn < 60, JSON.stringify(step))
    await runtime.schedule()
    step = await http('/api/operator/data/operations/' + step.operationId, undefined, owner)
  }
  assert.deepEqual(await found(runtime.db), [])
  assert.deepEqual(await records(), agentRecords)
  // The backup made afterwards loads into a new store that has met an agent of its own.
  // The person stays gone and the first agent has no access there.
  const backup = await http('/api/operator/data/export', undefined, owner), token = await accessToken(c), nextSetup = randomUUID()
  const next = await startBrowserRuntime({ bindings: { SETUP_TOKEN: nextSetup } })
  try {
    const nextOwner = await ownerCookie(next.origin, nextSetup)
    await (await authorize(next, nextOwner)).tool('penny.search', { q: 'invoice' })
    const nextHttp = async (path, body) => (await fetch(next.origin + path, { method: body ? 'POST' : 'GET', headers: { Origin: next.origin, Cookie: nextOwner, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json()
    let loaded = await nextHttp('/api/operator/data/import', backup)
    for (let turn = 0; loaded.status !== 'complete'; turn++) {
      assert.ok(turn < 60 && loaded.operationId, JSON.stringify(loaded))
      await next.schedule()
      loaded = await nextHttp('/api/operator/data/operations/' + loaded.operationId)
    }
    for (const [table, rows] of Object.entries(backup.archive.tables)) assert.equal(await next.db.prepare(`SELECT count(*) n FROM "${table}"`).first('n'), rows.length + (table === 'audit_entries' ? 1 : 0), table)
    assert.deepEqual(await found(next.db), [])
    const refused = await fetch(next.origin + '/mcp', { method: 'POST', headers: { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) })
    assert.equal(refused.status, 401)
  } finally { await next.close() }
  console.log('First request passed: joined duplicates, reviewed audience, reasoned refusal, one message each, delivered loop health, Pause, a customer erased and the backup loaded.')
} finally { await runtime.close() }
