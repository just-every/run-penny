import { applyD1Migrations, reset } from 'cloudflare:test'
import { expect, inject, it, vi } from 'vitest'
import { call, env, mockMail, owner, requester } from './support'
import type { Archive, ErasureJournal } from '@/core/features/data/archive'
import type { OperatorRoadmapSettings } from '@/core/features/roadmap/status-roadmap-settings'
import type { NamedRoadmapInput, OperatorNamedRoadmaps } from '@/core/features/roadmap/named-roadmap-settings'

async function json<T>(path: string, body?: unknown, headers: Record<string,string> = {}, method?: string, status = 200) {
 const response = await call(path, body, headers, method)
 expect(response.status).toBe(status)
 return await response.json() as T
}

it('[ROAD-010] preserves populated legacy publications, keeps removed placements private and restores audience settings without source sessions', async () => {
 await reset()
 const migrations = inject('migrations')
 const upgrade = migrations.find(migration => migration.name.includes('named_roadmaps'))!
 await applyD1Migrations(env.DB, migrations.filter(migration => migration !== upgrade))
 mockMail()
 try {
  const operator = await owner(), viewer = await requester()
  const actor = (await env.DB.prepare('SELECT id FROM operators').first<string>('id'))!
  await json('/api/operator/boards', { slug: 'reports', name: 'Reports', visibility: 'public' }, operator, 'POST', 201)
  const { settings } = await json<OperatorRoadmapSettings>('/api/operator/settings/status-roadmap', undefined, operator)
  const approved = { ...settings, source: 'approved_items' } as const
  await json('/api/operator/settings/status-roadmap', approved, operator, 'PUT')
  const evidence = await json<{ id: string }>('/api/operator/evidence', {
   sourceType: 'interview', wording: 'Customers need weekly exports.', observedAt: new Date().toISOString(),
  }, operator, 'POST', 201)
  const decision = await json<{ id: string }>('/api/operator/decisions', { question: 'How should weekly exports work?', ownerOperatorId: actor }, operator, 'POST', 201)
  const bet = await json<{ id: string }>(`/api/operator/decisions/${decision.id}/bets`, {
   title: 'Weekly exports', summary: 'Build the export workflow.', urgency: 'This quarter', deliveryShape: 'Small release', successMeasure: 'Customers can download their reports',
  }, operator, 'POST', 201)
  await json(`/api/operator/evidence/${evidence.id}/links`, { target: 'bet', targetId: bet.id, stance: 'supporting' }, operator, 'PUT')
  const { itemId } = await json<{ itemId: string }>(`/api/operator/decisions/${decision.id}/commit`, {
   selectedCandidateBetId: bet.id, rationale: 'Weekly exports reduce repeated work.', ownerOperatorId: actor,
   confidence: 'medium', reviewAt: '2027-04-01', noViableAlternativeReason: 'One feasible approach',
  }, operator)
  await json(`/api/operator/roadmap/${itemId}/approve`, { publicTitle: 'Weekly exports', publicSummary: 'Download your weekly report.', boardSlug: 'reports', requestIds: [] }, operator)
  const { id: segmentId } = await json<{ id: string }>('/api/operator/segments', {
   name: 'Private reports segment', rule: { attribute: 'internalOwnerId', operator: 'equals', value: actor },
  }, operator, 'POST', 201)
  const { id: accountId } = await json<{ id: string }>('/api/operator/accounts', { name: 'Private account', internalOwnerId: actor }, operator, 'POST', 201)
  await env.DB.prepare('INSERT INTO requester_account_links(requester_id,account_id,created_at) SELECT requester_id,?,? FROM requester_addresses')
   .bind(accountId, new Date().toISOString()).run()

  const witness = async () => (await env.DB.batch([
   env.DB.prepare('SELECT * FROM penny_status_roadmap_settings'), env.DB.prepare('SELECT * FROM roadmap_items'),
   env.DB.prepare('SELECT * FROM roadmap_publications'), env.DB.prepare('SELECT * FROM native_requester_sessions'),
   env.DB.prepare('SELECT * FROM penny_segments'), env.DB.prepare('SELECT * FROM requester_account_links'),
  ])).map(result => result.results)
  const before = await witness()
  await applyD1Migrations(env.DB, migrations)
  expect(await witness()).toEqual(before)
  const ledger = (await env.DB.prepare('SELECT name FROM d1_migrations ORDER BY id').all()).results
  await applyD1Migrations(env.DB, migrations)
  expect(await witness()).toEqual(before)
  expect((await env.DB.prepare('SELECT name FROM d1_migrations ORDER BY id').all()).results).toEqual(ledger)

  const [legacy] = await json<{ slug: string; title: string }[]>('/api/public/roadmap')
  expect(legacy.title).toBe('Weekly exports')
  const endpoint = '/api/operator/settings/named-roadmaps'
  const input = { slug: 'reports-beta', name: 'Reports beta', segmentId, settings: approved, itemIds: [itemId] }
  const statuses = {
   ...settings, source: 'request_statuses' as const, boardSlugs: ['reports'], shippedDays: 90 as const,
   columns: settings.columns.map(column => column.status === 'planned' ? { ...column, label: 'On the schedule' } : column),
  }
  const statusInput = { slug: 'reports-status', name: 'Report requests', segmentId: null, settings: statuses }
  await json(endpoint, { ...statusInput, itemIds: [itemId] }, operator, 'POST', 422)
  expect(await json('/api/public/roadmap')).toEqual([legacy])
  await json(endpoint, { ...statusInput, itemIds: [] }, operator, 'POST', 201)
  expect(await json('/api/public/roadmaps/reports-status')).toMatchObject({
   source: 'request_statuses', columns: expect.arrayContaining([{ status: 'planned', label: 'On the schedule' }]),
  })
  expect((await call(endpoint, input, viewer)).status).toBe(401)
  expect((await call(endpoint, input, { ...operator, Origin: 'https://wrong.test' })).status).toBe(403)
  expect((await call(endpoint, { ...input, itemIds: ['unavailable'] }, operator)).status).toBe(422)
  await json(endpoint, input, operator, 'POST', 201)
  expect((await call(endpoint, input, operator)).status).toBe(409)
  expect(await json('/api/public/roadmap')).toEqual([])
  const publicPath = `/api/public/roadmaps/${input.slug}`, detail = `${publicPath}/items/${legacy.slug}`
  expect((await call(detail)).status).toBe(404)
  expect(await json(detail, undefined, viewer)).toMatchObject(legacy)
  expect((await call('/api/public/roadmaps/session', {}, { ...viewer, Origin: 'https://wrong.test' })).status).toBe(403)
  expect((await call('/api/public/roadmaps/session', {})).headers.has('set-cookie')).toBe(false)

  const { roadmaps } = await json<OperatorNamedRoadmaps>(endpoint, undefined, operator)
  const record = roadmaps.find(roadmap => roadmap.slug === input.slug)!
  const { slug, settings: selectedSettings, name, updatedAt } = record
  const edited: NamedRoadmapInput & { updatedAt: string } = { name, segmentId, settings: selectedSettings, itemIds: [], updatedAt }
  await json(`${endpoint}/${slug}`, edited, operator, 'PUT')
  expect((await call(`${endpoint}/${slug}`, edited, operator, 'PUT')).status).toBe(409)
  expect(await json(publicPath, undefined, viewer)).toMatchObject({ items: [] })
  expect((await call(detail, undefined, viewer)).status).toBe(404)
  expect(await json('/api/public/roadmap')).toEqual([])
  expect((await call('/api/public/roadmap/' + legacy.slug)).status).toBe(404)

  const portable = await json<{ archive: Archive; journal: ErasureJournal }>('/api/operator/data/export', undefined, operator)
  expect(portable.archive.tables.penny_named_roadmaps).toEqual(expect.arrayContaining([
   expect.objectContaining({ slug, audience: 'segment', segment_id: segmentId }),
   expect.objectContaining({ slug: statusInput.slug, board_slugs_json: '["reports"]', shipped_days: 90 }),
  ]))
  expect(portable.archive.tables.penny_named_roadmap_items).toEqual([{ roadmap_slug: slug, roadmap_item_id: itemId, listed: 0 }])
  await reset()
  await applyD1Migrations(env.DB, migrations)
  const restoredOwner = await owner()
  await json('/api/operator/data/import', portable, restoredOwner)
  expect((await call(publicPath, undefined, viewer)).status).toBe(404)
  expect(await json('/api/public/roadmap')).toEqual([])
  const restored = await json<typeof portable>('/api/operator/data/export', undefined, restoredOwner)
  for (const table of ['penny_named_roadmaps', 'penny_named_roadmap_items']) {
   expect(restored.archive.tables[table]).toEqual(portable.archive.tables[table])
  }
  expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])
 } finally {
  vi.restoreAllMocks()
 }
})
