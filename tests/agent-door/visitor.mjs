import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { autonomousPolicy } from '../../base/modules/agent-door/conformance/crypto.mjs'
import { errorCode } from '../../base/modules/agent-door/conformance/protocol.mjs'
import { startBrowserRuntime } from '../browser/base-runtime.mjs'
import { authorize, ownerCookie } from './company.mjs'

// REQ-021, REQ-030, REQ-032, NOTIFY-004, SURFACE-003. An agent knows who a public act tells before it acts,
// takes a post down and puts it back, and asks the visitor for a missing detail. Only the mail provider's
// network edge is synthetic.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
const setup = randomUUID(), mail = []
const runtime = await startBrowserRuntime({ https: true, bindings: { SETUP_TOKEN: setup }, mailService: async request => {
  assert.equal(request.url, 'https://api.sendgrid.com/v3/mail/send')
  const body = await request.json()
  mail.push({ to: body.personalizations[0].to[0].email, from: body.from.name, subject: body.personalizations[0].subject ?? body.subject, text: body.content.find(part => part.type === 'text/plain').value })
  return new Response(null, { status: 202, headers: { 'x-message-id': randomUUID() } })
} })
try {
  const { origin } = runtime, cookie = await ownerCookie(origin, setup)
  let address = 1
  const visitor = async name => {
    const headers = { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.' + ++address }
    const http = async (path, body, method = body ? 'POST' : 'GET') => {
      const response = await fetch(origin + '/api/public' + path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) })
      const text = await response.text()
      assert.ok(response.ok, path + ' HTTP ' + response.status + ' ' + text)
      return text && JSON.parse(text)
    }
    if (name === 'val') headers.Authorization = 'Bearer ' + (await http('/identity/return-link', { displayName: name })).token
    else {
      await http('/identity/email', { email: name + '@example.test', displayName: name })
      const link = new URL(mail.findLast(message => message.to.startsWith(name)).text.match(/https:\/\/\S+/)[0])
      headers.Authorization = 'Bearer ' + (await http('/identity/email/verify', { token: new URLSearchParams(link.hash.slice(1)).get('token') })).token
    }
    return { http, post: async (title, emailUpdates = false) => (await http('/requests', { title, description: 'Private words.', boardSlug: 'feedback', idempotencyKey: randomUUID(), emailUpdates })).slug }
  }
  const c = await authorize(runtime, cookie)
  const call = async (name, args = {}) => {
    const answer = await c.tool('penny.' + name, args)
    assert.equal(errorCode(answer), null, name + ' ' + JSON.stringify(answer.result ?? answer.message))
    return answer.result.structuredContent
  }
  const write = (name, args) => call(name, { idempotency_key: randomUUID(), ...args })
  const refused = async (name, args, reason) => assert.match(JSON.parse((await c.tool('penny.' + name, { idempotency_key: randomUUID(), ...args })).result.content[0].text).reason, reason)
  const get = slug => call('requests.get', { slug })
  const act = async (name, slug, args) => write(name, { slug, revision: (await get(slug)).revision, ...args })
  const names = audience => audience.people.map(person => person.displayName)
  const send = async () => {
    const before = mail.length
    await runtime.schedule()
    await runtime.db.prepare("UPDATE notification_batches SET next_attempt_at='2020-01-01T00:00:00.000Z' WHERE state='queued'").run()
    await runtime.schedule()
    return mail.slice(before)
  }
  const onPortal = async slug => (await fetch(origin + '/api/public/requests/' + slug)).status

  await write('boards.create', { slug: 'feedback', name: 'Feedback', visibility: 'public' })
  // This board asks for permission instead of subscribing everyone who posts or votes.
  const [{ subscriptionDisclosure: { version } }] = await (await fetch(origin + '/api/public/boards')).json()
  const asks = await fetch(origin + '/api/operator/boards/feedback/vote-subscriptions', { method: 'PUT', body: JSON.stringify({ enabled: false, version }), headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' } })
  assert.ok(asks.ok)
  // Where Penny cannot mail customers, a visitor posts with a return link. The board can turn mail on later.
  await runtime.configure({ MAIL_PROVIDER: 'none' })
  const val = await visitor('val')
  await runtime.configure({ MAIL_PROVIDER: 'sendgrid' })
  const ann = await visitor('ann'), bo = await visitor('bo')
  const quiet = await val.post('Dark mode'), told = await ann.post('Export the ledger', true), silent = await bo.post('Bigger print')

  // The read made before an approval names who hears of it, and why someone cannot.
  const before = [await get(quiet), await get(told)]
  assert.deepEqual(before.map(request => names(request.wouldEmail.approve)), [[], ['ann']])
  assert.deepEqual([before[0].wouldEmail.author.reason, before[1].wouldEmail.author.reachable, before[0].wouldEmail.mail], ['no_email_address', true, 'ready'])
  const approve = { verdict: 'approved', title: 'Dark theme', description: 'A dark theme.' }
  await act('moderation.decide', quiet, approve)
  await ann.http('/requests/' + quiet + '/vote', { emailUpdates: true })
  const { status } = (await get(quiet)).wouldEmail
  assert.deepEqual([names(status), names(status.notEmailed)], [['ann'], ['val']])
  assert.deepEqual(await send(), [])

  // A take-down waits for the person that policy names, who sees its effect. Approving again restores the post and its vote.
  await refused('moderation.decide', { slug: quiet, revision: 'any', verdict: 'rejected' }, /Give the reason/)
  await c.adopt({ ...autonomousPolicy(), rules: [{ id: 'review', class: 'external', do: 'approval', approver: ['sponsor'], wait: 'PT1H' }, { id: 'rest', class: '*', do: 'autonomous' }] })
  const down = { slug: quiet, revision: (await get(quiet)).revision, verdict: 'rejected', reason: 'It names a person.', notifyAuthor: true, idempotency_key: randomUUID() }
  const held = await c.tool('penny.moderation.decide', down)
  assert.equal(await onPortal(quiet), 200)
  const decided = (await c.decideApproval(held)).body
  assert.match(JSON.stringify(decided), /Hide this public request from the portal.*It names a person.*No email\. The customer posted with a return link/)
  assert.equal((await call('moderation.decide', down)).authorEmail, 'none')
  assert.equal(await onPortal(quiet), 404)
  await c.adopt(autonomousPolicy())
  await act('moderation.decide', quiet, approve)
  assert.equal(await onPortal(quiet), 200)
  assert.deepEqual([names((await get(quiet)).wouldEmail.status), await send()], [['ann'], []])

  // One private question, only to a customer who agreed to email. The answer comes back as an edit.
  await refused('requests.ask', { slug: quiet, revision: (await get(quiet)).revision, question: 'Which screen?' }, /return link/)
  await refused('requests.ask', { slug: silent, revision: (await get(silent)).revision, question: 'Which screen?' }, /did not agree/)
  await act('requests.ask', told, { question: 'Which columns should the ledger export have?' })
  const [question, ...rest] = await send()
  assert.deepEqual([question.to, question.subject, rest], ['ann@example.test', 'A question about your feedback', []])
  assert.match(question.text, /Which columns should the ledger export have\?[^]*\/portal\/feedback\/activity[^]*Unsubscribe/)
  assert.match(question.from, / for /)
  assert.doesNotMatch(question.text, /Private words|Asked the customer/)
  await ann.http('/requests/' + told, { title: 'Export the ledger', description: 'Date, account and amount.' }, 'PATCH')
  const answered = await get(told)
  assert.equal(answered.description, 'Date, account and amount.')
  assert.deepEqual(answered.wouldEmail.authorMessages.map(({ kind, state }) => [kind, state]), [['question', 'accepted']])
  const found = await call('notes.search', { q: 'columns LEDGER' })
  assert.deepEqual([found.total, found.items[0].slug], [1, told])
  assert.match(found.items[0].author, / for /, 'the agent, not its sponsor, asked')

  // Pause reaches a question that has not left. A customer who then opts out is never asked.
  await act('requests.ask', told, { question: 'Which date format?' })
  await c.adopt(autonomousPolicy(), { paused: true })
  assert.deepEqual(await send(), [])
  await c.adopt(autonomousPolicy())
  assert.deepEqual(await send(), [])
  await runtime.db.prepare("INSERT INTO requester_notification_preferences(requester_id,muted_at,created_at,updated_at) SELECT id,?1,?1,?1 FROM requesters WHERE display_name='ann'").bind(new Date().toISOString()).run()
  await refused('requests.ask', { slug: told, revision: answered.revision, question: 'Which date format?' }, /^They said stop on \d{4}-\d{2}-\d{2} \(Penny, all email turned off\)\. Nothing was sent\.$/)

  // Only the visitor withdraws. The private evidence of the post settles with it.
  const { evidenceIds: [evidence] } = await get(quiet)
  assert.equal((await call('evidence.get', { id: evidence })).reviewState, 'unreviewed')
  await val.http('/requests/' + quiet + '/withdraw', {})
  assert.equal((await call('evidence.get', { id: evidence })).reviewState, 'reviewed')
  assert.equal(await onPortal(quiet), 410)
  console.log('Visitor journey passed: named audience, take-down and return, one consented question, note search, Pause, opt-out and withdrawal.')
} finally { await runtime.close() }
