import { applyD1Migrations, reset } from 'cloudflare:test'
import { afterEach, beforeEach, expect, inject, it, vi } from 'vitest'
import { createUlid } from '@/core/shared/ulid'
import { opaqueToken } from '@/core/features/auth/native-tokens'
import type { FormDefinition, Question } from '@/core/features/submission-forms/questions'
import type { Archive, ErasureJournal } from '@/core/features/data/archive'
import { advanceRedactionWork } from '@/core/features/redaction/background'
import { call, env, messages, owner, requester } from './support'
import { graph } from './notification-regression-fixture'
import { releaseGraph } from './release-fixture'
import { explicitConsentBoard } from './explicit-consent-board'

type Headers = Record<string, string>
async function json<T>(path: string, body?: unknown, headers?: Headers, method?: string, status = 200): Promise<T> {
 const response = await call(path, body, headers, method)
 expect(response.status, await response.clone().text()).toBe(status)
 return response.json() as Promise<T>
}

beforeEach(async () => { await reset(); await applyD1Migrations(env.DB, inject('migrations')) })
afterEach(() => vi.restoreAllMocks())

const settings = '/api/operator/boards/regression/submission-form'
const privateAnswer = 'A private workaround for this workflow'
const question = (label: string, type: Question['type'], choices: string[] = [], when: Question['when'] = null): Question =>
 ({ id: createUlid(), label, type, choices, when, required: true })

it.each([
 {name: '[CAP-018] native submission validates the current board form, holds verified answers as evidence and never publishes them', run: async () => {
 const g = await graph()
 const area = question('Work area', 'single', ['Billing', 'Other'])
 const issue = question('Private workaround', 'text', [], { questionId: area.id, equals: 'Billing' })
 const tools = question('Tools used', 'multiple', ['Spreadsheet', 'Export'], { questionId: area.id, equals: 'Billing' })
 const hours = question('Hours spent', 'number')
 const rating = question('Impact rating', 'rating')
 const questions = [area, issue, tools, hours, rating]
 const initial = { revision: null, questions }
 await json(settings, initial, g.person, 'PUT', 401)
 await json(settings, initial, { ...g.operator, Origin: 'https://elsewhere.test' }, 'PUT', 403)
 await json(settings, { ...initial, questions: [issue, area] }, g.operator, 'PUT', 400)
 const form = await json<FormDefinition>(settings, initial, g.operator, 'PUT')
 await json(settings, initial, g.operator, 'PUT', 409)
 await json('/api/operator/boards', { name: 'Other board', slug: 'other', visibility: 'public' }, g.operator, 'POST', 201)
 await explicitConsentBoard('other', (path, method, body) => call(path, body, g.operator, method))
 const boards = await json<{ slug: string; submissionForm?: FormDefinition }[]>('/api/public/boards')
 expect(boards.find(row => row.slug === 'regression')?.submissionForm).toEqual({ revision: form.revision, questions })
 expect(boards.find(row => row.slug === 'other')).not.toHaveProperty('submissionForm')

 const input = {
  title: 'A public customer request', description: 'Improve the common workflow.', boardSlug: 'regression',
  idempotencyKey: crypto.randomUUID(), formRevision: form.revision,
 }
 const simple = { [area.id]: 'Other', [hours.id]: 0, [rating.id]: 2 }
 const complete = { [area.id]: 'Billing', [issue.id]: privateAnswer, [tools.id]: ['Export'], [hours.id]: 1.5, [rating.id]: 5 }
 const path = '/api/public/requests'
 await json(path, { ...input, boardSlug: 'other', formRevision: undefined, idempotencyKey: crypto.randomUUID() }, g.person, 'POST', 201)
 await json(path, { ...input, formRevision: undefined, answers: complete }, g.person, 'POST', 409)
 await json(path, { ...input, answers: { ...simple, [area.id]: 'Billing' } }, g.person, 'POST', 400)
 await json(path, { ...input, answers: { ...simple, [issue.id]: privateAnswer } }, g.person, 'POST', 400)
 await json(path, { ...input, answers: { ...complete, [tools.id]: ['Export', 'Export'] } }, g.person, 'POST', 400)
 await json(path, { ...input, answers: { ...complete, [rating.id]: 7 } }, g.person, 'POST', 400)
 await json(path, { ...input, answers: { ...complete, [hours.id]: '1.5' } }, g.person, 'POST', 400)
 const pending = opaqueToken()
 await json(path, { ...input, answers: {} }, { 'X-Penny-Pending-Token': pending }, 'POST', 400)
 const otherInput = { ...input, title: 'A held submission', idempotencyKey: crypto.randomUUID(), answers: simple }
 const held = await json<{ actionHeld: boolean }>(path, otherInput, { 'X-Penny-Pending-Token': pending }, 'POST', 202)
 expect(held.actionHeld).toBe(true)
 const email = 'conditional-held@example.test'
 await json('/api/public/identity/email', { email, displayName: 'Held customer', pendingToken: pending }, {}, 'POST', 202)
 const link = new URL(messages.findLast(row => row.to === email)!.url)
 const verify = await json<{ token: string }>('/api/public/identity/email/verify', { token: new URLSearchParams(link.hash.slice(1)).get('token') })
 const activity = await json<{ requests: { slug: string }[] }>('/api/public/requester/activity', undefined, { Authorization: `Bearer ${verify.token}` })
 const heldReport = await json<{ submissions: { answers: { value: unknown }[] }[] }>(`/api/operator/requests/${activity.requests[0].slug}/polls`, undefined, g.operator)
 expect(heldReport.submissions[0].answers.map(row => row.value)).toEqual(['Other', 0, 2])

 // A failed evidence insert rolls back the request and its idempotency key.
 await env.DB.exec("CREATE TRIGGER fail_submission_answers BEFORE INSERT ON penny_submission_answers BEGIN SELECT RAISE(ABORT,'test evidence refusal'); END")
 try { await json(path, { ...input, answers: complete }, g.person, 'POST', 503) }
 finally { await env.DB.exec('DROP TRIGGER fail_submission_answers') }
 const saved = await json<{ slug: string }>(path, { ...input, answers: complete }, g.person, 'POST', 201)
 const secondForm = await json<FormDefinition>(settings, { revision: form.revision, questions: [] }, g.operator, 'PUT')
 expect(secondForm.revision).not.toBe(form.revision)
 expect(await json(path, { ...input, answers: complete }, g.person, 'POST', 201)).toEqual(saved)
 await json(path, { ...input, idempotencyKey: crypto.randomUUID(), answers: complete }, g.person, 'POST', 409)

 const report = await json<{ submissions: { answers: { question: Question; value: unknown }[] }[] }>(`/api/operator/requests/${saved.slug}/polls`, undefined, g.operator)
 expect(report.submissions).toHaveLength(1)
 expect(report.submissions[0].answers).toEqual(questions.map(item => ({ question: item, value: complete[item.id] })))
 await json(`/api/operator/moderation/${saved.slug}`, { verdict: 'approved', title: input.title, description: input.description, boardSlug: 'regression', displayName: 'Customer' }, g.operator)
 for (const publicPath of [`/api/public/requests/${saved.slug}`, `/portal/feedback/${saved.slug}`, '/api/public/requests', '/api/public/requester/activity']) {
  const response = await call(publicPath, undefined, g.person)
  expect(response.status).toBe(200)
  const content = await response.text()
  expect(content).not.toContain(privateAnswer)
  expect(content).not.toContain(issue.label)
 }
 expect((await call(`/api/operator/requests/${saved.slug}/polls`, undefined, g.person)).status).toBe(401)
 const exported = await json<{ archive: { tables: { penny_submission_answers: unknown[] } } }>('/api/operator/data/export', undefined, g.operator)
 expect(exported.archive.tables.penny_submission_answers).toHaveLength(2)
}},
 {name: '[CAP-018] request and release polls accept verified responses and expose only operator totals for current saved segments', run: async () => {
 const g = await releaseGraph(1), request = g.requests[0], release = g.draft
 const another = await requester('Other customer')
 const peerEmail = 'poll-report-peer@example.test'
 await json('/api/operator/settings/operators', { email: peerEmail }, g.operator, 'POST', 202)
 const token = new URL(messages.findLast(message => message.to === peerEmail)!.url).searchParams.get('token')
 const confirmed = await call('/auth/confirm', { token })
 expect(confirmed.status).toBe(303)
 const peer = { Cookie: confirmed.headers.get('Set-Cookie')!.split(';')[0] }
 const { operator: { id: peerId } } = await json<{ operator: { id: string } }>('/api/auth/session', undefined, peer)
 const input = { prompt: 'How important is this workflow?', choices: ['Essential', 'Nice to have', 'Unsure'] }
 const accountIds = []
 for (const name of ['Segment account', 'Second linked account']) {
  const account = await json<{ id: string }>('/api/operator/accounts', { name, internalOwnerId: g.actor }, g.operator, 'POST', 201)
  accountIds.push(account.id)
  await env.DB.prepare('INSERT INTO requester_account_links(requester_id,account_id,created_at) VALUES(?,?,?)')
   .bind(g.recipient.requesterId, account.id, new Date().toISOString()).run()
 }
 const segment = await json<{ id: string }>('/api/operator/segments', {
  name: 'Private account segment', rule: { attribute: 'internalOwnerId', operator: 'equals', value: g.actor },
 }, g.operator, 'POST', 201)

 for (const [kind, slug] of [['requests', request.slug], ['releases', release.slug]] as const) {
  const operatorPath = `/api/operator/${kind}/${slug}/polls`, publicPath = `/api/public/${kind}/${slug}/poll`
  await json(operatorPath, input, peer, 'POST', 403)
  const open = await json<{ id: string }>(operatorPath, input, g.operator, 'POST', 201)
  await json(operatorPath, input, g.operator, 'POST', 409)
  if (kind === 'releases') {
   expect((await call(publicPath)).status).toBe(404)
   await json(`/api/operator/releases/${slug}/publish`, {}, g.operator)
  }
  const prompt = await json(publicPath)
  expect(prompt).toEqual({ poll: { id: open.id, ...input } })
  const vote = { pollId: open.id, choice: 0 }
  expect((await call(publicPath, vote)).status).toBe(401)
  expect((await call(publicPath, vote, { ...g.person, Origin: 'https://elsewhere.test' })).status).toBe(403)
  expect((await call(publicPath, { ...vote, choice: 4 }, g.person)).status).toBe(400)
  for (const who of [g.person, g.person, another]) {
   expect((await call(publicPath, { ...vote, choice: who === another ? 1 : 0 }, who)).status).toBe(204)
  }
  expect((await call(operatorPath)).status).toBe(401)
  expect((await call(operatorPath, undefined, g.person)).status).toBe(401)
  const report = await call(operatorPath, undefined, peer)
  expect(report.headers.get('Cache-Control')).toBe('no-store')
  expect(await report.json()).toMatchObject({ polls: [{ id: open.id, totals: [1, 1, 0] }] })
  expect(await json(`${operatorPath}?segment=${segment.id}`, undefined, g.operator)).toMatchObject({
   polls: [{ id: open.id, totals: [1, 0, 0] }],
  })
  expect(await json(publicPath, undefined, g.person)).toEqual(prompt)
  expect(await json(publicPath, undefined, g.operator)).toEqual(prompt)
  expect((await call(`${operatorPath}/${open.id}/close`, {}, g.operator)).status).toBe(204)
  expect(await json(publicPath)).toEqual({ poll: null })
  expect((await call(publicPath, vote, g.person)).status).toBe(409)
  expect(await json(operatorPath, undefined, g.operator)).toMatchObject({
   polls: [{ id: open.id, closedAt: expect.any(String), totals: [1, 1, 0] }],
  })
 }
 for (const [index, id] of accountIds.entries()) {
  await json(`/api/operator/accounts/${id}`, { name: `Moved account ${index}`, internalOwnerId: peerId }, g.operator, 'PATCH')
 }
 expect(await json(`/api/operator/requests/${request.slug}/polls?segment=${segment.id}`, undefined, g.operator)).toMatchObject({
  polls: [{ totals: [0, 0, 0] }],
 })
 const exported = await json<{ archive: { tables: { penny_polls: unknown[]; penny_poll_answers: unknown[] } } }>('/api/operator/data/export', undefined, g.operator)
 expect(exported.archive.tables.penny_polls).toHaveLength(2)
 expect(exported.archive.tables.penny_poll_answers).toHaveLength(4)
}},
 {name: '[CAP-018 DATA-001 DATA-003] poll and form rows round trip, poll answers respect maintenance and requester custody', run: async () => {
 const g = await graph()
 const q = question('Private process', 'text')
 const form = await json<FormDefinition>(settings, { revision: null, questions: [q] }, g.operator, 'PUT')
 const submission = await json<{ slug: string }>('/api/public/requests', {
  title: 'A new process', description: 'A customer requests a simpler process.', boardSlug: 'regression',
  idempotencyKey: crypto.randomUUID(), formRevision: form.revision, answers: { [q.id]: privateAnswer },
 }, g.person, 'POST', 201)
 const pollPath = `/api/operator/requests/${g.requests[0].slug}/polls`
 const publicPath = `/api/public/requests/${g.requests[0].slug}/poll`
 const poll = await json<{ id: string }>(pollPath, { prompt: 'Use this workflow?', choices: ['Yes', 'Later'] }, g.operator, 'POST', 201)
 const other = await requester('Second poll respondent')
 const otherId = await env.DB.prepare('SELECT id FROM requesters WHERE display_name=?').bind('Second poll respondent').first<string>('id')
 const sourceId = g.recipient.requesterId
 const answer = (who: Headers, choice: number) => call(publicPath, { pollId: poll.id, choice }, who)
 expect((await answer(other, 0)).status).toBe(204)
 expect((await answer(g.person, 1)).status).toBe(204)
 await env.DB.prepare("UPDATE data_state SET phase='locked' WHERE singleton=1").run()
 try { expect((await answer(other, 1)).status).toBe(409) }
 finally { await env.DB.prepare("UPDATE data_state SET phase='idle' WHERE singleton=1").run() }
 await json(`/api/operator/requesters/${sourceId}/merge`, { targetRequesterId: otherId }, g.operator)
 const report = await json(pollPath, undefined, g.operator)
 expect(report).toMatchObject({ polls: [{ id: poll.id, totals: [0, 1] }] })
 const submissionPath = `/api/operator/requests/${submission.slug}/polls`
 const answerReport = await json(submissionPath, undefined, g.operator)
 const exported = await json<{ archive: Archive; journal: ErasureJournal }>('/api/operator/data/export', undefined, g.operator)

 await reset(); await applyD1Migrations(env.DB, inject('migrations'))
 const destination = await owner()
 await json('/api/operator/data/import', exported, destination)
 const restored = await json<{ archive: Archive }>('/api/operator/data/export', undefined, destination)
 for (const table of ['penny_board_submission_forms', 'penny_submission_answers', 'penny_polls', 'penny_poll_answers']) {
  expect(exported.archive.tables[table]).toHaveLength(1)
  expect(restored.archive.tables[table]).toEqual(exported.archive.tables[table])
 }
 expect(await json(pollPath, undefined, destination)).toEqual(report)
 expect(await json(submissionPath, undefined, destination)).toEqual(answerReport)
 expect(await json(settings, undefined, destination)).toMatchObject({ revision: form.revision, questions: [q] })
 expect((await call(pollPath, undefined, g.operator)).status).toBe(401)
 expect((await answer(other, 0)).status).toBe(401)

 const root = { table: 'requesters', id: otherId }
 const preview = await json<{ planHash: string; counts: Record<string, number> }>('/api/operator/data/erasure/preview', root, destination)
 expect(preview.counts).toMatchObject({ penny_submission_answers: 1, penny_poll_answers: 1 })
 expect(await json('/api/operator/data/erasure', { ...root, planHash: preview.planHash }, destination)).toMatchObject({ status: 'complete' })
 const erased = await json<{ archive: Archive }>('/api/operator/data/export', undefined, destination)
 expect(erased.archive.tables.penny_submission_answers).toEqual([])
 expect(erased.archive.tables.penny_poll_answers).toEqual([])
 expect(erased.archive.tables.penny_board_submission_forms).toEqual(exported.archive.tables.penny_board_submission_forms)
}},
 {name: '[CAP-018 REQ-023] held poll responses count only after verification and cannot outlive an open poll', run: async () => {
 const g = await releaseGraph(1)
 await json(`/api/operator/releases/${g.draft.slug}/publish`, {}, g.operator)
 for (const [kind, slug] of [['requests', g.requests[0].slug], ['releases', g.draft.slug]] as const) {
  const operatorPath = `/api/operator/${kind}/${slug}/polls`, publicPath = `/api/public/${kind}/${slug}/poll`
  const poll = await json<{ id: string }>(operatorPath, { prompt: 'Use this workflow?', choices: ['Yes', 'Later'] }, g.operator, 'POST', 201)
  const pending = opaqueToken(), headers = { 'X-Penny-Pending-Token': pending }
  await json(publicPath, { pollId: poll.id, choice: 4 }, headers, 'POST', 400)
  expect(await json(publicPath, { pollId: poll.id, choice: 1 }, headers, 'POST', 202)).toMatchObject({ actionHeld: true })
  expect(await json(operatorPath, undefined, g.operator)).toMatchObject({ polls: [{ totals: [0, 0] }] })
  const email = `held-${kind}@example.test`
  await json('/api/public/identity/email', { email, displayName: 'New respondent', pendingToken: pending }, {}, 'POST', 202)
  const link = new URL(messages.findLast(row => row.to === email)!.url)
  if (kind === 'releases') expect((await call(`${operatorPath}/${poll.id}/close`, {}, g.operator)).status).toBe(204)
  const verification = await json('/api/public/identity/email/verify', { token: new URLSearchParams(link.hash.slice(1)).get('token') })
  expect(verification).toMatchObject({ rejectedPendingActions: kind === 'requests' ? 0 : 1 })
  expect(await json(operatorPath, undefined, g.operator)).toMatchObject({ polls: [{ totals: kind === 'requests' ? [0, 1] : [0, 0] }] })
 }
}},
 {name: '[CAP-018 AI-008] owner-confirmed redaction rewrites private text answers and preserves their questions and options', run: async () => {
 const g = await graph()
 const accountRef = 'ACCOUNT-1234'
 const text = question('What happened with ACCOUNT-1234?', 'text')
 const options = question('Which work item?', 'single', [accountRef, 'Other'])
 const form = await json<FormDefinition>(settings, { revision: null, questions: [text, options] }, g.operator, 'PUT')
 const saved = await json<{ slug: string }>('/api/public/requests', {
  title: 'A report about exports', description: 'Export trouble', boardSlug: 'regression',
  idempotencyKey: crypto.randomUUID(), formRevision: form.revision, answers: { [text.id]: `Export from ${accountRef}`, [options.id]: accountRef },
 }, g.person, 'POST', 201)
 const reportPath = `/api/operator/requests/${saved.slug}/polls`
 const report = () => json(reportPath, undefined, g.operator)
 expect(await report()).toMatchObject({ submissions: [{ answers: [{ value: `Export from ${accountRef}` }, { value: accountRef }] }] })
 const settingsPath = '/api/operator/settings/redaction'
 await json(settingsPath, { enabled: true, kinds: [], patterns: ['ACCOUNT-[0-9]{4}'] }, g.operator, 'PUT')
 type Redaction = { id: string; state: string; planHash: string; changed: number; places: { table: string; changes: number }[] }
 async function finish(run: Redaction, state: string) {
  for (let attempt = 0; run.state !== state && run.state !== 'failed' && attempt < 30; attempt++) {
   await advanceRedactionWork(env)
   run = await json<Redaction>(`${settingsPath}/runs/${run.id}`, undefined, g.operator)
  }
  expect(run.state).toBe(state)
  return run
 }
 const preview = await finish(await json<Redaction>(`${settingsPath}/preview`, {}, g.operator, 'POST', 202), 'ready')
 expect(preview.places.find(place => place.table === 'penny_submission_answers')).toMatchObject({ changes: 1 })
 const run = await json<Redaction>(`${settingsPath}/reapply`, { planHash: preview.planHash, confirmIrreversible: true }, g.operator, 'POST', 202)
 expect((await finish(run, 'complete')).changed).toBe(1)
 expect(await report()).toMatchObject({ submissions: [{ answers: [
  { question: text, value: 'Export from [REDACTED:custom]' }, { question: options, value: accountRef },
 ] }] })
}}
])('$name', async ({run}) => { await run() })
