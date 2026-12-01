import { Buffer } from 'node:buffer'
import { applyD1Migrations, reset } from 'cloudflare:test'
import { beforeEach, expect, inject, it } from 'vitest'
import hierarchyCsv from '../fixtures/imports/productboard/hierarchy.csv?raw'
import notesCsv from '../fixtures/imports/productboard/notes.csv?raw'
import usersCsv from '../fixtures/imports/productboard/users.csv?raw'
import cardsCsv from '../fixtures/imports/productboard/cards.csv?raw'
import votesCsv from '../fixtures/imports/productboard/votes.csv?raw'
import type { SavedFeedbackInput } from '@/core/features/imports/types'
import type { FeedbackReceipt } from '@/core/features/imports/receipt'
import type { Hierarchy } from '@/core/features/hierarchy/types'
import { call, env, owner } from './support'
import { apply, complete, importPath, preview } from './feedback-import-fixture'

beforeEach(async () => { await reset(); await applyD1Migrations(env.DB, inject('migrations')) })
const createdAt = '2024-07-08T09:10:11Z'
const csv = (name: string, text: string) => ({
  name: name + '.csv', kind: ('productboard-' + name) as SavedFeedbackInput['files'][number]['kind'],
  version: 'productboard-csv' as const, base64: Buffer.from(text).toString('base64'),
})
const api = (name: string, body: unknown) => ({
  name: name + '.json', kind: ('productboard-' + name) as SavedFeedbackInput['files'][number]['kind'],
  version: 'productboard-api-v1' as const, base64: Buffer.from(JSON.stringify(body)).toString('base64'),
})
function fixture(format: 'CSV' | 'saved API'): SavedFeedbackInput {
  const files = format === 'CSV' ? [
    csv('hierarchy', hierarchyCsv), csv('notes', notesCsv),
    csv('users', usersCsv), csv('cards', cardsCsv), csv('votes', votesCsv),
  ] : [
    api('products', { data: [{ id: 'p-1', name: 'Northwind Platform', createdAt }], links: { next: null } }),
    api('components', { data: [{ id: 'c-1', name: 'Reporting', parent: { product: { id: 'p-1' } }, createdAt }] }),
    api('features', { data: [
      { id: 'f-1', name: 'Scheduled exports', parent: { component: { id: 'c-1' } }, createdAt, status: { name: 'In discovery', id: 'status-1' }, 'Custom rank': 12, 'status.name': 'Unmapped custom column' },
      { id: 'f-2', name: 'Column filters', parent: { component: { id: 'c-1' } }, createdAt },
    ] }),
    api('notes', { data: [{
      id: 'n-1', title: 'Reporting feedback', content: 'We need café, monthly and on demand.', createdAt,
      user: { id: 'u-1', email: 'harper@example.test' }, company: { id: 'company-1', name: 'Northwind Research' },
      features: [{ id: 'f-1', importance: 3 }, { feature: { id: 'f-2' }, text: 'selected text' }],
    }] }),
    api('users', { data: ['Harper Finch', 'Casey Fox', 'River Reed', 'Avery Park'].map((name, index) => ({
      id: 'u-' + (index + 1), name, createdAt, email: 'contributor-' + index + '@example.test',
    })) }),
    api('cards', { data: [
      { id: 'card-1', name: 'Automated exports', description: 'Original portal wording.', feature: { id: 'f-1' }, createdAt, totalVotes: 700 },
      { id: 'card-2', name: 'Exports beta', description: 'Another card on the same feature.', feature: { id: 'f-1' }, createdAt, totalVotes: 350 },
    ] }),
    api('votes', { data: [3, 2, 1, 0, 2].map((importance, index) => ({
      id: 'vote-' + (index + 1), cardId: index < 4 ? 'card-1' : 'card-2', userId: 'u-' + (index < 4 ? index + 1 : 1),
      importance, createdAt, comment: 'Historical private vote wording',
    })) }),
  ]
  return { namespace: 'productboard.northwind', statuses: { 'In discovery': 'under_review' }, files }
}
const count = (table: string) => env.DB.prepare('SELECT count(*) n FROM ' + table).first<number>('n')
async function json<T>(path: string, headers: Record<string, string>): Promise<T> {
  const response = await call(path, undefined, headers)
  expect(response.status, await response.clone().text()).toBe(200)
  return response.json()
}

it.each(['CSV', 'saved API'] as const)('[MIG-002] previews, applies, replays and undoes Productboard %s', async format => {
  const operator = await owner(), input = fixture(format)
  const effectTables = ['notification_outbox', 'notification_intents', 'requester_update_permissions', 'requester_addresses']
  const beforeMail = await Promise.all(effectTables.map(count))
  expect((await call(importPath + '/preview', input)).status).toBe(401)
  expect((await call(importPath + '/preview', input, { ...operator, Origin: 'https://elsewhere.test' })).status).toBe(403)
  const plan = await preview(input, operator)
  expect(plan.counts.rejected, JSON.stringify(plan.rows)).toBe(0)
  expect(await count('penny_features')).toBe(0)
  expect(await count('ik_jobs')).toBe(0)
  const previewReceipt = (await (await call(importPath + '/preview', input, operator)).json() as { receipt: FeedbackReceipt }).receipt
  expect(previewReceipt.omissions.map(item => item.field)).toEqual(expect.arrayContaining(format === 'CSV'
    ? ['Custom rank', 'user_email', 'company_name', 'total_votes', 'comment']
    : ['Custom rank', 'status.id', 'status.name', 'user.email', 'company', 'features[].importance', 'features[].text', 'totalVotes', 'comment', 'links']))
  const notes = previewReceipt.sources.find(source => source.kind === 'productboard-notes')
  expect(notes).toMatchObject({ read: format === 'CSV' ? 2 : 1, eligible: 1 })
  if (format === 'CSV') {
    expect(previewReceipt.omissions.find(item => item.kind === 'productboard-notes' && item.field === 'user_email')).toMatchObject({ count: 2 })
  }
  expect(previewReceipt.effects).toEqual({ mail: 0, notifications: 0 })
  expect((await call(importPath + '/apply', { source: input, fingerprint: '0'.repeat(64) }, operator)).status).toBe(409)
  const job = await apply(input, operator)
  const hierarchy = await json<Hierarchy>('/api/operator/hierarchy', operator)
  expect(hierarchy.products).toMatchObject([{ name: 'Northwind Platform' }])
  expect(hierarchy.components).toMatchObject([{ name: 'Reporting', productId: hierarchy.products[0].id }])
  expect(hierarchy.features.map(({ name, componentId, demand }) => ({ name, componentId, evidence: demand.evidence, voters: demand.voters }))).toEqual([
    { name: 'Column filters', componentId: hierarchy.components[0].id, evidence: 2, voters: 0 },
    { name: 'Scheduled exports', componentId: hierarchy.components[0].id, evidence: 4, voters: 4 },
  ])
  const noteLinks = await env.DB.prepare(`SELECT r.title,v.wording,e.id,p.display_name FROM request_evidence_links l
    JOIN requests r ON r.id=l.request_id JOIN evidence_items e ON e.id=l.evidence_id
    JOIN evidence_versions v ON v.evidence_id=e.id JOIN requesters p ON p.id=e.requester_id ORDER BY r.title`).all()
  expect(noteLinks.results).toEqual(['Column filters', 'Scheduled exports'].map(title => ({
    title, wording: 'Reporting feedback\n\nWe need café, monthly and on demand.', display_name: 'Harper Finch', id: noteLinks.results[0]?.id,
  })))
  const origins = await env.DB.prepare(`SELECT r.title,e.source_label,v.wording FROM request_evidence_links l
    JOIN requests r ON r.id=l.request_id JOIN evidence_items e ON e.id=l.evidence_id
    JOIN evidence_versions v ON v.evidence_id=e.id WHERE e.requester_id IS NULL ORDER BY r.title`).all()
  const featureFile = format === 'CSV' ? 'hierarchy.csv' : 'features.json'
  expect(origins.results).toEqual([
    { title: 'Automated exports', source_label: 'cards.' + (format === 'CSV' ? 'csv' : 'json') + ' · productboard.northwind · card-1', wording: 'Original portal wording.' },
    { title: 'Column filters', source_label: featureFile + ' · productboard.northwind · f-2', wording: format === 'CSV' ? 'Filter by column.' : 'Column filters' },
    { title: 'Exports beta', source_label: 'cards.' + (format === 'CSV' ? 'csv' : 'json') + ' · productboard.northwind · card-2', wording: 'Another card on the same feature.' },
    { title: 'Scheduled exports', source_label: featureFile + ' · productboard.northwind · f-1', wording: format === 'CSV' ? 'Schedule a monthly export.' : 'Scheduled exports' },
  ])
  expect(await env.DB.prepare("SELECT public_state FROM requests WHERE title='Scheduled exports'").first('public_state')).toBe('under_review')
  const votes = () => env.DB.prepare(`SELECT r.title,p.display_name,i.importance FROM penny_vote_importance i
    JOIN request_votes v ON v.request_id=i.request_id AND v.requester_id=i.requester_id
    JOIN requests r ON r.id=i.request_id JOIN requesters p ON p.id=i.requester_id ORDER BY r.title,i.importance`).all()
  const voted = await votes()
  expect(voted.results).toEqual([
    { title: 'Automated exports', display_name: 'Avery Park', importance: 1 },
    { title: 'Automated exports', display_name: 'River Reed', importance: 2 },
    { title: 'Automated exports', display_name: 'Casey Fox', importance: 3 },
    { title: 'Automated exports', display_name: 'Harper Finch', importance: 4 },
    { title: 'Exports beta', display_name: 'Harper Finch', importance: 3 },
  ])
  const receipt = await json<FeedbackReceipt>(importPath + '/jobs/' + job.id + '/receipt', operator)
  expect(receipt.omissions).toEqual(previewReceipt.omissions)
  expect(receipt.voteImportance?.map(row => [row.importance, row.created]).sort()).toEqual([[1, 1], [2, 1], [3, 2], [4, 1]])
  expect((await apply({ ...input, files: input.files.toReversed() }, operator)).id).toBe(job.id)
  expect(await json('/api/operator/hierarchy', operator)).toEqual(hierarchy)
  expect((await votes()).results).toEqual(voted.results)
  expect(await count('request_evidence_links')).toBe(6)
  expect(await count('ik_jobs')).toBe(1)
  expect(await Promise.all(effectTables.map(count))).toEqual(beforeMail)
  const publicBoards = await (await call('/api/public/boards')).text()
  expect(publicBoards).not.toContain('Productboard feedback')
  const reversed = await call(importPath + '/jobs/' + job.id + '/undo', {}, operator)
  expect(reversed.status, await reversed.clone().text()).toBe(200)
  expect((await complete(await reversed.json() as typeof job, operator)).state).toBe('undone')
  expect(await count('penny_features')).toBe(0)
  expect(await count('evidence_items')).toBe(0)
  expect(await count('penny_vote_importance')).toBe(0)
})

it.each([
 ['[MIG-002] refuses an unresolved link and unknown importance before any write', async () => {
  const operator = await owner(), input = fixture('CSV')
  input.files = input.files.map(file => file.kind === 'productboard-votes'
    ? csv('votes', votesCsv.replace('Critical', 'Urgent')) : file.kind === 'productboard-notes'
      ? csv('notes', notesCsv.replace('104,', 'missing-feature,')) : file)
  const plan = await preview(input, operator)
  const { receipt } = await (await call(importPath + '/preview', input, operator)).json() as { receipt: FeedbackReceipt }
  expect(receipt.unresolved).toMatchObject([{ field: 'featureId', target: 'missing-feature' }])
  const failures = plan.rows.filter(row => row.rejection).map(row => row.rejection)
  expect(failures).toEqual(expect.arrayContaining([expect.stringContaining('relationships'), expect.stringContaining('importance')]))
  expect((await call(importPath + '/apply', { source: input, fingerprint: plan.fingerprint }, operator)).status).toBe(422)
  expect(await count('ik_jobs')).toBe(0)
  expect(await count('requests')).toBe(0)
}],
 ['[MIG-002 DATA-003] erases an imported note independently of its feature requests', async () => {
  const operator = await owner(), input = fixture('saved API')
  const job = await apply(input, operator)
  const id = await env.DB.prepare('SELECT id FROM evidence_items WHERE requester_id IS NOT NULL').first<string>('id')
  const path = '/api/operator/data/erasure'
  let reviewed = await call(path + '/preview', { table: 'evidence_items', id }, operator)
  while (reviewed.status === 202) {
    const { continuation } = await reviewed.json() as { continuation: string }
    reviewed = await call(path + '/preview', { table: 'evidence_items', id, continuation }, operator)
  }
  expect(reviewed.status, await reviewed.clone().text()).toBe(200)
  const { planHash, blockedCopies } = await reviewed.json() as { planHash: string; blockedCopies: unknown[] }
  expect(blockedCopies).toEqual([])
  let erased = await call(path, { table: 'evidence_items', id, planHash }, operator)
  for (let step = 0; erased.status === 202 && step < 20; step++) {
    const { operationId } = await erased.json() as { operationId: string }
    erased = await call('/api/operator/data/operations/' + operationId + '/resume', {}, operator)
  }
  expect(erased.status, await erased.clone().text()).toBe(200)
  expect(await erased.json()).toMatchObject({ status: 'complete' })
  expect(await count('evidence_items')).toBe(4)
  expect(await count('request_evidence_links')).toBe(4)
  expect(await count('requests')).toBe(4)
  expect(await count('penny_vote_importance')).toBe(5)
  const originals = await (await call(importPath + '/jobs/' + job.id + '/originals', undefined, operator)).text()
  for (const file of input.files) expect(originals).not.toContain(file.base64)
  expect((await json<FeedbackReceipt>(importPath + '/jobs/' + job.id + '/receipt', operator)).originalsRetained).toBe(false)
  const replay = await preview(input, operator)
  expect((await call(importPath + '/apply', { source: input, fingerprint: replay.fingerprint }, operator)).status).toBe(422)
}],
 ['[MIG-002] previews undated API records with an explicit owner date and names skipped subfeature fields', async () => {
  const operator = await owner()
  const input: SavedFeedbackInput = {
    namespace: 'productboard.undated',
    statuses: {},
    files: [
      api('products', { data: { id: 'p', name: 'Platform' }, links: { next: null } }),
      api('components', { data: [{ id: 'c', name: 'Reports', parent: { product: { id: 'p' } } }] }),
      api('features', { data: [{ id: 'f', name: 'Exports', parent: { component: { id: 'c' } } }] }),
      csv('hierarchy', 'type,id,name,created_at,updated_at\nSubfeature,s,Weekly exports,2024-07-09T09:10:11Z,2024-07-10T09:10:11Z\n'),
    ],
  }
  const rejected = await preview(input, operator)
  expect(rejected.counts.rejected).toBe(3)
  expect(await count('ik_jobs')).toBe(0)
  const reviewed = { ...input, productboardDate: '2024-07-08' }
  const response = await call(importPath + '/preview', reviewed, operator)
  expect(response.status, await response.clone().text()).toBe(200)
  const { receipt, fingerprint } = await response.json() as { receipt: FeedbackReceipt; fingerprint: string }
  expect(receipt.omissions.filter(item => item.kind === 'productboard-unsupported').map(item => item.field).sort()).toEqual([
    'created_at', 'id', 'name', 'type', 'updated_at',
  ])
  expect(receipt.omissions.filter(item => item.field === 'creation date').map(item => item.kind).sort()).toEqual([
    'productboard-components', 'productboard-features', 'productboard-products',
  ])
  expect((await call(importPath + '/apply', { source: { ...reviewed, productboardDate: '2024-07-09' }, fingerprint }, operator)).status).toBe(409)
  const job = await apply(reviewed, operator)
  expect(await env.DB.prepare('SELECT created_at FROM requests').first('created_at')).toBe('2024-07-08T00:00:00Z')
  expect((await apply(reviewed, operator)).id).toBe(job.id)
}]
] as const)('%s', async (_name, run) => { await run() })
