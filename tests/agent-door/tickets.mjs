import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { errorCode } from '../../base/modules/agent-door/conformance/protocol.mjs'
import { startBrowserRuntime } from '../browser/base-runtime.mjs'
import { authorize, ownerCookie } from './company.mjs'

// NOTIFY-007, CAP-014. A support tool Penny has no connector for: the agent
// carries each ticket itself. Everyone who asked must be told once.
const setup = randomUUID()
const runtime = await startBrowserRuntime({ bindings: { SETUP_TOKEN: setup } })
try {
  const { origin } = runtime, cookie = await ownerCookie(origin, setup)
  const c = await authorize(runtime, cookie)
  const tool = (name, args) => c.tool('penny.' + name, args)
  const call = async (name, args) => {
    const answer = await tool(name, args)
    assert.equal(errorCode(answer), null, name + ' ' + JSON.stringify(answer.message))
    return answer.result.structuredContent
  }
  const write = (name, args) => call(name, { idempotency_key: randomUUID(), ...args })
  const refused = async (name, args) => (await tool(name, { idempotency_key: randomUUID(), ...args })).result._meta['com.runeditrun/error']
  const post = async (path, body, token) => {
    const response = await fetch(origin + path, { method: 'POST', body: JSON.stringify(body),
      headers: { Origin: origin, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) } })
    assert.ok(response.ok, path + ' HTTP ' + response.status)
    return response.status === 204 ? null : response.json()
  }

  await write('boards.create', { slug: 'ideas', name: 'Ideas', visibility: 'public' })
  const draft = { title: 'Export invoices to CSV', description: 'Download invoices as a file.' }
  assert.match((await refused('requests.create', { ...draft, boardSlug: 'guess' })).reason, /Boards: ideas\./)
  const { id, slug } = await write('requests.create', { ...draft, boardSlug: 'ideas' })
  const ticket = async (caseRef, email, request = { id, slug }) => {
    const evidence = await write('evidence.capture', { sourceType: 'support_conversation', sourceLabel: 'Ticket ' + caseRef,
      supportCase: { source: 'desk', caseRef }, wording: 'Can we export invoices? ' + caseRef, observedAt: new Date().toISOString() })
    await write('evidence.update', { id: evidence.id, operation: 'link', target: 'request', targetId: request.id })
    return { evidenceId: evidence.id, ...await write('votes.record_proxy', { slug: request.slug, contact: { displayName: 'Customer', email }, source: 'desk ' + caseRef, evidenceId: evidence.id }) }
  }
  const first = await ticket('T-1', 'ada@example.test'), again = await ticket('T-2', 'ADA@example.test')
  await ticket('T-3', 'ben@example.test')
  assert.deepEqual([again.requesterId, first.created, again.created], [first.requesterId, true, false])
  const other = await refused('votes.record_proxy', { slug, contact: { displayName: 'Other', email: 'other@example.test' }, source: 'desk', evidenceId: first.evidenceId })
  assert.equal(other.code, 'revision_conflict')
  const held = await call('replies.list', { slug })
  assert.deepEqual(held.items, [])
  assert.match(held.reason, /no public page.*Linked excerpts: 3/)

  let request = await call('requests.get', { slug })
  assert.equal(request.context.demand.voteCount, 2)
  assert.equal(request.evidenceIds.length, 3)
  await write('moderation.decide', { slug, revision: request.revision, verdict: 'approved', ...draft })
  // Eve asked in a ticket and follows the public request with email consent.
  await post('/api/public/identity/email', { email: 'eve@example.test', displayName: 'Eve' })
  const link = new URL(runtime.outbox.findLast(mail => mail.email === 'eve@example.test').url)
  const { token } = await post('/api/public/identity/email/verify', { token: new URLSearchParams(link.hash.slice(1)).get('token') })
  const [board] = await (await fetch(origin + '/api/public/boards')).json()
  await post(`/api/public/requests/${slug}/vote`, { emailUpdates: true, subscriptionVersion: board.subscriptionDisclosure?.version }, token)
  await ticket('T-4', 'eve@example.test')
  assert.equal(await runtime.db.prepare("SELECT COUNT(*) AS n FROM requester_update_permissions p JOIN requester_addresses a ON a.id=p.requester_address_id WHERE a.email!='eve@example.test'").first('n'), 0)

  const publish = async (body, of = slug) => {
    request = await call('requests.get', { slug: of })
    return (await write('requests.set_status', { slug: of, revision: request.revision, status: 'shipped', body })).updateId
  }
  const rows = async () => Object.fromEntries((await call('replies.list', { slug })).items.map(item => [item.supportCase.caseRef, item]))
  const updateId = await publish('Open Invoices and choose Export CSV.')
  let list = await rows()
  for (const caseRef of ['T-1', 'T-2', 'T-3']) {
    assert.match(list[caseRef].handoff, new RegExp('^Answer in desk on ticket ' + caseRef))
    assert.deepEqual(list[caseRef].told, [])
    assert.match(list[caseRef].suggested, /choose Export CSV/)
  }
  assert.equal(list['T-1'].customerId, list['T-2'].customerId)
  assert.equal(list['T-4'].emailed, 'queued')
  assert.match(list['T-4'].handoff, /tell them twice/)

  // One read says who asked, where to reach them and who tells them.
  const asked = async of => {
    const { people } = await call('requests.askers', { slug: of })
    return Object.fromEntries(people.map(person => [person.email ?? person.name, person]))
  }
  const toWrite = people => Object.values(people).filter(person => person.whoTells === 'you' && person.email && !person.toldAt).map(person => person.email).sort()
  let people = await asked(slug)
  assert.deepEqual([people['ada@example.test'].reason, people['ada@example.test'].emailVerified, people['ada@example.test'].recorded[0].source], ['no_permission', false, 'desk T-1'])
  assert.deepEqual([people['eve@example.test'].whoTells, people['eve@example.test'].emailed], ['penny', 'queued'])
  assert.deepEqual(toWrite(people), ['ada@example.test', 'ben@example.test'])

  const report = { ...list['T-2'].supportCase, expectedRevision: 0, operation: 'respond', updateId, body: 'Reply accepted as desk-reply-7' }
  assert.match((await refused('cases.update', { ...report, updateId: 'unknown' })).reason, /updateId/)
  assert.equal((await refused('cases.update', { ...report, operation: 'close', body: undefined })).code, 'invalid_arguments')
  await write('cases.update', report)
  // One customer with two tickets, a new session and a wording correction: told once.
  await publish('Open Invoices, choose Export, then CSV.')
  list = await rows()
  for (const caseRef of ['T-1', 'T-2']) {
    assert.match(list[caseRef].handoff, /^Already told about this status .* desk T-2\. Do not send it again\.$/)
    assert.equal(list[caseRef].told[0].updateId, updateId)
  }
  assert.match(list['T-3'].handoff, /^Answer in desk/)
  assert.deepEqual(list['T-3'].told, [])

  // A duplicate that shipped by itself is joined later. Its tickets come along, and the customer told there stays told.
  const joined = { title: 'Invoice file for the accountant', description: 'A CSV for bookkeeping.' }
  const duplicate = await write('requests.create', { ...joined, boardSlug: 'ideas' })
  await write('moderation.decide', { slug: duplicate.slug, revision: (await call('requests.get', { slug: duplicate.slug })).revision, verdict: 'approved', ...joined })
  await ticket('D-1', 'fay@example.test', duplicate)
  await ticket('D-2', 'ben@example.test', duplicate)
  await ticket('D-3', 'gus@example.test', duplicate)
  const earlier = await publish('Use Export CSV for your accountant.', duplicate.slug)
  await write('cases.update', { source: 'desk', caseRef: 'D-1', expectedRevision: 0, operation: 'respond', updateId: earlier, body: 'Reply accepted as desk-reply-8' })
  await write('requests.merge', { slug: duplicate.slug, revision: (await call('requests.get', { slug: duplicate.slug })).revision, targetSlug: slug })
  assert.match((await call('replies.list', { slug: duplicate.slug })).reason, /no public page/)
  list = await rows()
  assert.deepEqual(Object.keys(list).sort(), ['D-1', 'D-2', 'D-3', 'T-1', 'T-2', 'T-3', 'T-4'])
  for (const caseRef of ['D-1', 'T-1', 'T-2']) assert.match(list[caseRef].handoff, /^Already told/, caseRef)
  for (const caseRef of ['D-2', 'D-3', 'T-3']) assert.match(list[caseRef].handoff, /^Answer in desk/, caseRef)
  assert.equal(list['D-2'].customerId, list['T-3'].customerId)
  // Gus told another tool to stop after writing the ticket, so this update is not for Gus any more.
  await write('stops.take', { stops: [{ email: 'gus@example.test', at: new Date().toISOString(), said_to: 'Buoy, a reply to a letter' }] })
  assert.match((await rows())['D-3'].handoff, /^They said stop on \d{4}-\d{2}-\d{2} \(Buoy, a reply to a letter\)\. .*do not write to them/)
  for (const caseRef of ['D-2', 'D-3']) await write('cases.update', { ...list[caseRef].supportCase, expectedRevision: list[caseRef].case.revision,
    operation: 'respond', updateId: list[caseRef].request.updateId, body: 'Reply accepted' })
  assert.deepEqual(Object.values(await rows()).filter(item => item.handoff.startsWith('Answer')), [])
  // The joined duplicate answers for the kept request, and every reported ticket counts.
  people = await asked(duplicate.slug)
  assert.deepEqual(Object.keys(people).sort(), ['ada', 'ben', 'eve', 'fay', 'gus'].map(name => name + '@example.test'))
  assert.deepEqual(toWrite(people), [])

  // A wish on an internal board. Penny tells nobody, and Eve has since asked for no more mail.
  const muted = await fetch(origin + '/api/public/requester/notifications', { method: 'PATCH', body: JSON.stringify({ muted: true }),
    headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } })
  assert.equal(muted.status, 200)
  await write('boards.create', { slug: 'wishes', name: 'Wishes', visibility: 'internal' })
  const wish = await write('requests.create', { title: 'Timetable in phone calendars', description: 'Teachers miss changes.', boardSlug: 'wishes' })
  for (const contact of [{ displayName: 'Tess', email: 'tess@example.test' }, { displayName: 'Eve', email: 'eve@example.test' }, { displayName: 'Caller' }])
    await write('votes.record_proxy', { slug: wish.slug, contact, source: 'Mail from ' + contact.displayName })
  people = await asked(wish.slug)
  assert.deepEqual(Object.fromEntries(Object.entries(people).map(([key, { whoTells, reason }]) => [key, [whoTells, reason]])),
    { 'tess@example.test': ['you', 'no_permission'], 'eve@example.test': ['nobody', 'unsubscribed'], Caller: ['you', 'no_address'] })
  assert.equal(people.Caller.recorded[0].source, 'Mail from Caller')
  assert.deepEqual(toWrite(people), ['tess@example.test'])
  await write('notes.add', { slug: wish.slug, body: `Wrote to ${people['tess@example.test'].customerId} by letter.` })
  assert.deepEqual(toWrite(await asked(wish.slug)), [])
  console.log('NOTIFY-007 tickets in an unconnected support tool: matched, attached once, told once, email followers not told twice.')
} finally { await runtime.close() }
