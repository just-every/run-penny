import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import tls from 'node:tls'
import { signRequester } from '../../examples/host-identity/sign.mjs'
import { autonomousPolicy, heldPolicy } from '../../base/modules/agent-door/conformance/crypto.mjs'
import { errorCode } from '../../base/modules/agent-door/conformance/protocol.mjs'
import { startBrowserRuntime } from '../browser/base-runtime.mjs'
import { explicitConsentBoard } from '../browser/explicit-consent-board.mjs'
import { tlsIdentity } from '../data/tls-runtime.mjs'
import { authorize, ownerCookie } from './company.mjs'
import { accounts, days, owner, people, promise, requests, truth, votes } from './feedback-week-story.mjs'

// SURFACE-007. An agent looks after a week of product feedback through the public
// door of the emitted application. Only the mail provider is synthetic. Every step
// that belongs to the owner, a customer or engineering is made in their name below.
// FEEDBACK_WEEK_TRACE=<file> saves every agent call with its answer.
const identitySecret = randomUUID() + randomUUID(), setup = randomUUID(), mail = [], trace = []
// Customer mail carries an unsubscribe link, so the application needs an HTTPS address that this process trusts.
const certificates = await mkdtemp(join(tmpdir(), 'penny-week-')), https = await tlsIdentity(certificates).finally(() => rm(certificates, { recursive: true, force: true }))
tls.setDefaultCACertificates([...tls.getCACertificates('default'), https.cert])
const runtime = await startBrowserRuntime({ https, bindings: { SETUP_TOKEN: setup, PORTAL_IDENTITY_SECRET: identitySecret }, mailService: async request => {
  const sent = await request.json()
  mail.push({ to: sent.personalizations[0].to[0].email, text: sent.content[0].value })
  return new Response(null, { status: 202, headers: { 'x-message-id': 'week-' + mail.length } })
} })
try {
  const { origin } = runtime, cookie = await ownerCookie(origin, setup)
  const native = async (path, body, headers, method = 'POST') => {
    const response = await fetch(origin + path, { method, headers: { Origin: origin, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
    const answer = await response.text()
    assert.ok(response.ok, `${path} HTTP ${response.status} ${answer}`)
    return answer ? JSON.parse(answer) : null
  }
  const address = who => `${who}@${people[who].account}.example`
  const customer = who => {
    const { name, account } = people[who], { name: accountName, revenue, renewal } = accounts[account]
    const signed = signRequester({ email: address(who), displayName: name, accountId: account, accountName, revenueCents: revenue * 100, renewalDate: renewal }, { secret: identitySecret, appOrigin: origin })
    return { 'CF-Connecting-IP': `192.0.2.${10 + Object.keys(people).indexOf(who)}`, 'X-Penny-Identity': signed.claims, 'X-Penny-Identity-Signature': signed.signature }
  }

  // The owner opens a board where only people who ask for email receive it, and sets quiet hours.
  await native('/api/operator/boards', { slug: 'ideas', name: `Ideas for ${owner.company}`, visibility: 'public' }, { Cookie: cookie })
  await explicitConsentBoard(origin, 'ideas', cookie)
  const hour = new Date().getUTCHours()
  await native('/api/operator/settings/workspace-clock', { timezone: 'UTC', quietEnabled: true, quietStart: (hour + 12) % 24, quietEnd: (hour + 13) % 24 }, { Cookie: cookie }, 'PUT')
  const subscriptionVersion = (await native('/api/public/boards', undefined, {}, 'GET')).find(board => board.slug === 'ideas').subscriptionDisclosure.version
  for (const who of Object.keys(people)) await native('/api/public/identity/host', {}, customer(who))
  const c = await authorize(runtime, cookie)

  const tools = (await c.mcp('tools/list')).result.tools
  const attempt = async (name, args = {}) => {
    const tool = tools.find(item => item.name === 'penny.' + name)
    assert.ok(tool, 'penny.' + name)
    const answer = await c.tool(tool.name, tool.annotations.readOnlyHint ? args : { idempotency_key: randomUUID(), ...args })
    trace.push({ name, args, error: errorCode(answer), answer: answer.result ?? answer.error })
    return answer
  }
  const call = async (name, args) => {
    const answer = await attempt(name, args)
    assert.equal(errorCode(answer), null, `${name} ${JSON.stringify(answer.result ?? answer.error)}`)
    return answer.result.structuredContent
  }
  // Mail waits a minute so that one digest can carry several changes. Age the queue instead of waiting.
  const drain = async () => {
    const older = column => `${column}=strftime('%Y-%m-%dT%H:%M:%fZ',${column},'-10 minutes')`
    await runtime.db.batch([
      runtime.db.prepare(`UPDATE notification_batches SET ${older('window_start')},${older('window_end')} WHERE state!='queued'`),
      runtime.db.prepare(`UPDATE notification_intents SET ${older('created_at')} WHERE batch_id IS NULL`),
    ])
    await runtime.schedule()
    return mail.splice(0)
  }
  const recipients = sent => sent.map(item => item.to).sort()

  // The agent's reading of the words, which no tool decides for it: the request each item belongs to.
  const keep = { swap: 1, csv: 9, sms: 15, sap: 20, dark: 24, face: 26, calendar: 28, holiday: 30 }
  const slugs = new Map(), ids = new Map(), filed = new Map(), accountIds = new Map(), told = []
  const read = number => call('requests.get', { slug: slugs.get(number) })
  const publish = async (number, change) => {
    const { revision } = await read(number)
    const update = await call('requests.set_status', { slug: slugs.get(number), revision, ...change })
    told.push({ number, status: change.status, updateId: update.updateId })
  }
  const file = async item => {
    const { name } = accounts[item.account]
    if (!accountIds.has(name)) accountIds.set(name, (await call('search', { entity: 'accounts', q: name })).items.find(row => row.title === name || row.name === name).id)
    const evidence = await call('evidence.capture', { sourceType: item.channel === 'email' ? 'email' : 'sales_call', sourceLabel: `${item.channel}: ${item.speaker}`,
      wording: item.text, observedAt: days[item.day] + 'T10:00:00Z', namedSpeaker: item.speaker, accountId: accountIds.get(name) })
    await call('evidence.update', { id: evidence.id, operation: 'link', target: 'request', targetId: ids.get(keep[item.need]) })
    await call('evidence.update', { id: evidence.id, operation: 'review', reason: 'Filed with the request it supports.' })
    filed.set(item.need, [...filed.get(item.need) ?? [], evidence.id])
  }
  let decision
  for (const day of ['mon', 'tue', 'wed', 'thu']) {
    // Customers write on the board.
    for (const item of requests.filter(row => row.day === day && row.channel === 'board')) {
      const { slug } = await native('/api/public/requests', { title: item.title, description: item.text, boardSlug: 'ideas', emailUpdates: people[item.by].updates, subscriptionVersion, idempotencyKey: randomUUID() }, customer(item.by))
      slugs.set(item.n, slug)
    }
    for (const held of (await call('search', { unreviewed: true })).items) {
      const number = [...slugs].find(([, slug]) => slug === held.slug)[0], { need } = requests.find(row => row.n === number)
      ids.set(number, held.id)
      const { revision } = await read(number)
      await call('duplicates.suggest', { title: held.title })
      const approved = await call('moderation.decide', { slug: held.slug, revision, verdict: 'approved', title: held.title, description: held.description })
      if (number !== keep[need]) {
        const merged = await call('requests.merge', { slug: held.slug, revision: approved.revision, targetSlug: slugs.get(keep[need]) })
        assert.equal(merged.target.slug, slugs.get(keep[need]))
      }
    }
    // The agent files the day's email and sales notes.
    for (const item of requests.filter(row => row.day === day && row.channel !== 'board')) await file(item)
    // Customers vote.
    for (const [who, number, voted] of votes) if (voted === day) await native(`/api/public/requests/${slugs.get(number)}/vote`, { emailUpdates: people[who].updates, subscriptionVersion }, customer(who))

    if (day === 'mon') await publish(keep.sms, { status: 'planned', publicEta: promise.first, body: 'Text reminders are planned for December.' })
    if (day === 'wed') {
      // Engineering tells the agent that the text message supplier needs another month.
      await publish(keep.sms, { status: 'planned', publicEta: promise.moved, body: 'Text reminders move to January. We are sorry for the change. The message supplier needs more time.' })
      await publish(keep.face, { status: 'declined', body: 'Thank you for the idea. We will not add face recognition, because we do not want to hold face data about your staff. A PIN at the shared tablet stays available.' })
      // The agent weighs the loud account against the many.
      const ranked = (await call('search', { entity: 'requests', sort: 'votes', status: 'open' })).items
      const row = need => ranked.find(item => item.slug === slugs.get(keep[need]))
      assert.ok(row('swap').revenueCents > row('sap').revenueCents)
      const operator = (await call('operators.list')).items[0]
      decision = await call('decisions.create', { question: 'Do shift swaps or the SAP payroll connector come first in January?', ownerOperatorId: operator.id, confidence: 'high', reviewAt: '2027-01-29' })
      const swap = await call('bets.save', { decisionId: decision.id, title: 'Shift swaps on the phone', summary: `${row('swap').accountCount} accounts worth $${row('swap').revenueCents / 100} a year ask for it.` })
      const sap = await call('bets.save', { decisionId: decision.id, title: 'SAP payroll connector', summary: `${row('sap').accountCount} account worth $${row('sap').revenueCents / 100} a year asks for it, before a renewal on ${accounts.brightwater.renewal}.` })
      const commit = { id: decision.id, selectedCandidateBetId: swap.id, ownerOperatorId: operator.id, confidence: 'high', reviewAt: '2027-01-29',
        rationale: 'Swaps help more companies with more business behind them. Brightwater alone asks for SAP. The CSV release gives it a file to import before its renewal.' }
      // A decision rests on evidence. The refusal says what is missing and the agent adds it.
      assert.equal(errorCode(await attempt('decisions.commit', commit)), 'invalid_arguments')
      assert.match(JSON.stringify(trace.at(-1).answer), /Required: Linked evidence/)
      for (const [need, targetId] of [['swap', swap.id], ['sap', sap.id]])
        for (const evidenceId of filed.get(need)) await call('evidence.update', { id: evidenceId, operation: 'link', target: 'bet', targetId })
      await call('decisions.commit', commit)
      await publish(keep.sap, { status: 'under_review', body: 'We are not building a direct SAP connector in January. The CSV export on Thursday gives payroll a file to import. We will look at this again on 29 January.' })
    }
    if (day === 'thu') {
      // Engineering tells the agent that the export is live.
      await publish(keep.csv, { status: 'shipped', body: 'You can now export timesheets to CSV from the Timesheets page.' })
    }
    const sent = await drain()
    assert.ok(!recipients(sent).includes(address('joel')), 'Joel did not ask for email')
    if (day === 'thu') assert.deepEqual(recipients(sent), ['mina', 'priya', 'ruth'].map(address).sort())
  }

  // Friday. The agent reads the whole week back and tells the owner.
  const list = (await call('search', { entity: 'requests', sort: 'votes' })).items
  const report = { wanted: [], told: [] }
  for (const [need, number] of Object.entries(keep)) {
    const row = list.find(item => item.slug === slugs.get(number)), expected = truth(need)
    assert.deepEqual([row.accountCount, row.revenueCents, row.mergedInto], [expected.accounts, expected.revenueCents, null], need)
    report.wanted.push({ request: row.title, status: row.publicState, accounts: row.accountCount, dollarsAYear: row.revenueCents / 100 })
  }
  report.wanted.sort((a, b) => b.accounts - a.accounts || b.dollarsAYear - a.dollarsAYear)
  assert.equal(list.filter(item => item.mergedInto).length, 5)
  const { history } = await call('decisions.history', { id: decision.id })
  assert.equal(history.revisions.length, 1)
  assert.match(history.revisions[0].rationale, /Brightwater alone/)
  for (const { number, status, updateId } of told) {
    const { total, counts, submitter } = await call('requests.deliveries', { slug: slugs.get(number), updateId })
    assert.equal(counts.queued + counts.unknown + counts.failed, 0)
    report.told.push({ request: list.find(item => item.slug === slugs.get(number)).title, status, submitter, total, accepted: counts.accepted })
  }
  const weekCalls = trace.length

  // The same controls hold for a merge: a person's approval, Pause, a stale read, a replay, and the way back.
  const spare = async (who, title) => {
    const { slug } = await native('/api/public/requests', { title, description: 'The same wish again.', boardSlug: 'ideas', emailUpdates: true, subscriptionVersion, idempotencyKey: randomUUID() }, customer(who))
    const { revision } = await call('requests.get', { slug })
    const approved = await call('moderation.decide', { slug, revision, verdict: 'approved', title, description: 'The same wish again.' })
    await drain()
    return { slug, revision: approved.revision, targetSlug: slugs.get(keep.holiday) }
  }
  const state = async slug => (await call('requests.get', { slug })).mergedInto
  const first = await spare('lena', 'Holiday balance on the rota')
  await c.adopt(heldPolicy())
  const pending = await attempt('requests.merge', first)
  assert.equal(pending.decision.disposition, 'approval')
  assert.equal(await state(first.slug), null)
  assert.equal((await c.decideApproval(pending)).body.approval.state, 'executed') // The owner approves.
  assert.equal(await state(first.slug), first.targetSlug)
  assert.deepEqual(recipients(await drain()), [address('lena')])
  await c.adopt(autonomousPolicy())
  assert.equal(errorCode(await attempt('requests.set_status', { slug: first.slug, revision: (await call('requests.get', { slug: first.slug })).revision, status: 'planned' })), 'resource_unavailable')
  assert.match(JSON.stringify(trace.at(-1).answer), /Merged into /)
  await call('requests.merge', { slug: first.slug, operation: 'unmerge', revision: (await call('requests.get', { slug: first.slug })).revision })
  assert.equal(await state(first.slug), null)
  assert.deepEqual(await drain(), [])

  const second = await spare('owen', 'Show leave balance')
  assert.equal(errorCode(await attempt('requests.merge', { ...second, revision: '2026-12-14T00:00:00.000Z' })), 'revision_conflict')
  const once = { ...second, idempotency_key: randomUUID() }
  assert.deepEqual(await call('requests.merge', once), await call('requests.merge', once))
  await c.adopt(autonomousPolicy(), { paused: true }) // The owner pauses agents before the notice leaves.
  assert.deepEqual(await drain(), [])
  const notice = await runtime.db.prepare("SELECT b.state,b.failure_reason AS reason FROM notification_events e JOIN notification_batches b ON b.first_event_id=e.id WHERE e.kind='merge' ORDER BY e.created_at DESC LIMIT 1").first()
  assert.equal(notice.state, 'suppressed')
  assert.match(notice.reason, /pause/)
  await c.adopt(autonomousPolicy())
  assert.deepEqual(await drain(), [])

  if (process.env.FEEDBACK_WEEK_TRACE) await writeFile(process.env.FEEDBACK_WEEK_TRACE, JSON.stringify({ report, weekCalls, trace }, null, 1))
  console.log(JSON.stringify({ agentCalls: weekCalls, ...report }, null, 1))
} finally {
  await runtime.close()
}
