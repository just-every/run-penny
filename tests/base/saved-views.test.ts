import { applyD1Migrations, reset } from 'cloudflare:test'
import { afterEach, beforeEach, expect, inject, it, vi } from 'vitest'
import type { Archive, ErasureJournal } from '@/core/features/data/archive'
import { call, env, messages, mockMail, owner, requester } from './support'

const views = '/api/operator/views/requests'
const openView = (id: string) => `/api/operator/moderation?view=${id}`
type Headers = Record<string, string>

async function json<T>(path: string, headers: Headers, body?: unknown, status = 200): Promise<T> {
  const response = await call(path, body, headers)
  expect(response.status, await response.clone().text()).toBe(status)
  return response.json() as Promise<T>
}

async function invite(owner: Headers) {
  const email = 'saved-views-operator@example.test'
  expect((await call('/api/operator/settings/operators', { email }, owner)).status).toBe(202)
  const token = new URL(messages.findLast(message => message.to === email)!.url).searchParams.get('token')
  const confirmed = await call('/auth/confirm', { token })
  expect(confirmed.status).toBe(303)
  const peer = { Cookie: confirmed.headers.get('Set-Cookie')!.split(';')[0] }
  const nativeId = await env.DB.prepare('SELECT id FROM oa_operators WHERE email=?').bind(email).first<string>('id')
  const { operator } = await json<{ operator: { id: string } }>('/api/auth/session', peer)
  return { peer, nativeId, actor: operator.id }
}

async function save(actor: Headers, name: string, visibility: 'private' | 'shared') {
  return (await json<{ id: string }>(views, actor, { name, visibility, filters: { q: 'Roadmap', sort: 'name' } }, 201)).id
}

beforeEach(async () => {
  await reset()
  await applyD1Migrations(env.DB, inject('migrations').filter(migration => migration.name < '0114'))
  mockMail()
})
afterEach(() => vi.restoreAllMocks())

it('[OPS-006 BASE-OPS-002] upgrades populated queues and admits only valid native saved views', async () => {
  const session = await owner()
  const { peer, nativeId } = await invite(session)
  const customer = await requester()
  await json('/api/operator/boards', session, { slug: 'roadmap', name: 'Roadmap', visibility: 'public' }, 201)
  const request = await json<{ id: string }>('/api/operator/requests', session, {
    title: 'Roadmap planning', description: 'Customers asked for a planning calendar.', boardSlug: 'roadmap',
  }, 201)

  const tables = (await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name!='d1_migrations' ORDER BY name").all<{ name: string }>()).results
  const priorRows = async () => (await env.DB.batch(tables.map(({ name }) => env.DB.prepare(`SELECT * FROM "${name}" ORDER BY rowid`)))).map(result => result.results)
  const ledger = async () => (await env.DB.prepare('SELECT * FROM d1_migrations ORDER BY id').all()).results
  const before = await priorRows(), beforeLedger = await ledger()
  await applyD1Migrations(env.DB, inject('migrations'))
  expect(await priorRows()).toEqual(before)
  const upgradedLedger = await ledger()
  expect(upgradedLedger.slice(0, beforeLedger.length)).toEqual(beforeLedger)
  expect(upgradedLedger).toHaveLength(beforeLedger.length + 1)
  await applyD1Migrations(env.DB, inject('migrations'))
  expect(await priorRows()).toEqual(before)
  expect(await ledger()).toEqual(upgradedLedger)

  const shared = await save(session, 'Review together', 'shared')
  const privateId = await save(session, 'My queue', 'private')
  const visible = await call(views, undefined, peer)
  expect(visible.headers.get('Cache-Control')).toBe('no-store')
  expect(await visible.json()).toEqual([{ id: shared, name: 'Review together', visibility: 'shared' }])
  expect(await json(openView(privateId), session)).toMatchObject({ items: [{ id: request.id }], savedView: { id: privateId } })
  const sharedPage = await call(openView(shared) + '&q=override&sort=age', undefined, peer)
  expect(sharedPage.headers.get('Cache-Control')).toBe('no-store')
  expect(await sharedPage.json()).toMatchObject({
    items: [{ id: request.id }], savedView: { id: shared, filters: { q: 'Roadmap', sort: 'name' } },
  })
  expect(await json(openView(shared) + '&page=2', peer)).toMatchObject({ items: [], total: 1, page: 2 })
  expect(await json(openView(privateId), peer, undefined, 404)).toEqual({ error: 'not_found' })
  expect(await json('/api/operator/data/overview', peer)).toMatchObject({ canBackup: false, canExport: false })
  expect(await json('/api/operator/data/export', peer, undefined, 403)).toEqual({ error: 'forbidden' })
  expect(await json(`/api/operator/evidence?view=${shared}`, peer, undefined, 404)).toEqual({ error: 'not_found' })

  const valid = { name: 'New view', visibility: 'private', filters: { q: 'Roadmap' } }
  for (const invalid of [
    { ...valid, name: '  ' }, { ...valid, visibility: 'public' }, { ...valid, creator: 'claimed-operator' },
    { ...valid, filters: { status: 'reviewed' } }, { ...valid, filters: { sort: 'observed' } },
    { ...valid, filters: { page: 2 } }, { ...valid, filters: { item: request.id } },
  ]) expect((await call(views, invalid, session)).status).toBe(400)
  expect((await call('/api/operator/moderation?view=bad', undefined, peer)).status).toBe(400)
  expect((await call(views, valid, { ...session, Origin: 'https://other.example' })).status).toBe(403)
  expect((await call(views, valid, { ...session, Origin: '' })).status).toBe(403)

  expect((await call(`/api/operator/settings/operators/${nativeId}`, {}, session, 'DELETE')).status).toBe(200)
  for (const denied of [{}, customer, peer]) {
    expect((await call(views, undefined, denied)).status).toBe(401)
    expect((await call(views, valid, denied)).status).toBe(401)
    expect((await call(openView(shared), undefined, denied)).status).toBe(401)
  }
  expect((await json<{ id: string }[]>(views, session)).map(view => view.id).sort()).toEqual([shared, privateId].sort())
  expect(await json('/api/operator/views/evidence', session)).toEqual([])
})

it('[OPS-006 DATA-001 DATA-003] archives restore saved definitions and erasure removes the former operator’s private views', async () => {
  await applyD1Migrations(env.DB, inject('migrations'))
  const session = await owner()
  const { peer, actor } = await invite(session)
  const ownerView = await save(session, 'Owner-only view', 'private')
  const shared = await save(peer, 'Team board', 'shared')
  const privateId = await save(peer, 'saved-views-operator@example.test follow-up', 'private')
  const archivePath = '/api/operator/data/export'
  const source = await json<{ archive: Archive; journal: ErasureJournal }>(archivePath, session)
  expect(source.archive.tables.penny_saved_views.map(row => row.id).sort()).toEqual([ownerView, shared, privateId].sort())

  await reset()
  await applyD1Migrations(env.DB, inject('migrations'))
  const destination = await owner()
  await json('/api/operator/data/import', destination, source)
  expect(await json(openView(ownerView), destination)).toMatchObject({ savedView: { id: ownerView } })
  expect(await json(openView(shared), destination)).toMatchObject({ savedView: { id: shared } })
  expect(await json(openView(privateId), destination, undefined, 404)).toEqual({ error: 'not_found' })
  expect((await call(views, undefined, peer)).status).toBe(401)

  const target = { table: 'operators', id: actor }
  const preview = await json<{ planHash: string; counts: Record<string, number>; blockedCopies: unknown[] }>(
    '/api/operator/data/erasure/preview', destination, target,
  )
  expect(preview.counts.penny_saved_views).toBe(1)
  expect(preview.blockedCopies).toEqual([])
  expect(await json('/api/operator/data/erasure', destination, { ...target, planHash: preview.planHash })).toMatchObject({ status: 'complete' })
  const updated = await json<{ archive: Archive; journal: ErasureJournal }>(archivePath, destination)
  expect(updated.archive.tables.penny_saved_views.map(row => row.id).sort()).toEqual([ownerView, shared].sort())
  expect(updated.journal.tombstones.some(row => row.table_name === 'penny_saved_views')).toBe(true)
  expect(await json(openView(shared), destination)).toMatchObject({ savedView: { id: shared } })
  expect((await call('/api/operator/data/import', { archive: source.archive, journal: updated.journal }, destination)).status).toBe(409)
})
