import { applyD1Migrations, reset } from 'cloudflare:test'
import { afterEach, beforeEach, expect, inject, it, vi } from 'vitest'
import inventory from '@/core/features/data/schema-inventory.json'
import { hash, type Archive, type ErasureJournal } from '@/core/features/data/archive'
import { call, env, messages, mockMail, owner, requester } from './support'

const views = '/api/operator/views/requests'
const openView = (id: string) => `/api/operator/moderation?view=${id}`
const archivePath = '/api/operator/data/export'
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

async function save(actor: Headers, name: string, visibility: 'private' | 'shared', filters: Record<string, string> = { q: 'Roadmap', sort: 'name' }) {
  return (await json<{ id: string }>(views, actor, { name, visibility, filters }, 201)).id
}

beforeEach(async () => {
  await reset()
  await applyD1Migrations(env.DB, inject('migrations').filter(migration => migration.name < '0115'))
  mockMail()
})
afterEach(() => vi.restoreAllMocks())

it.each([
 ['[OPS-006 BASE-OPS-002] upgrades populated queues and admits only valid native saved views', async () => {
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
  const savedViewMigration = inject('migrations').filter(migration => migration.name === '0115_saved_views.sql')
  const before = await priorRows(), beforeLedger = await ledger()
  await applyD1Migrations(env.DB, savedViewMigration)
  expect(await priorRows()).toEqual(before)
  const upgradedLedger = await ledger()
  expect(upgradedLedger.slice(0, beforeLedger.length)).toEqual(beforeLedger)
  expect(upgradedLedger).toHaveLength(beforeLedger.length + 1)
  await applyD1Migrations(env.DB, savedViewMigration)
  expect(await priorRows()).toEqual(before)
  expect(await ledger()).toEqual(upgradedLedger)

  await applyD1Migrations(env.DB, inject('migrations'))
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
    { ...valid, filters: { page: 2 } }, { ...valid, filters: { item: 123 } },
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
}],
 ['[OPS-006 DATA-001 DATA-003] archives restore saved definitions and erasure removes the former operator’s private views', async () => {
  await applyD1Migrations(env.DB, inject('migrations'))
  const session = await owner()
  const { peer, actor } = await invite(session)
  const ownerView = await save(session, 'Owner-only view', 'private')
  const shared = await save(peer, 'Team board', 'shared')
  const privateId = await save(peer, 'saved-views-operator@example.test follow-up', 'private')
  const copied = await save(session, 'Look up the former operator', 'private', { q: 'saved-views-operator@EXAMPLE.TEST' })
  const source = await json<{ archive: Archive; journal: ErasureJournal }>(archivePath, session)
  expect(source.archive.tables.penny_saved_views.map(row => row.id).sort()).toEqual([ownerView, shared, privateId, copied].sort())

  await reset()
  await applyD1Migrations(env.DB, inject('migrations'))
  const destination = await owner()
  expect(await json(openView(shared), destination, undefined, 404)).toEqual({ error: 'not_found' })
  await json('/api/operator/data/import', destination, source)
  const roundTrip = await json<{ archive: Archive }>(archivePath, destination)
  expect(roundTrip.archive.tables.penny_saved_views).toEqual(source.archive.tables.penny_saved_views)
  expect(await json(openView(ownerView), destination)).toMatchObject({ savedView: { id: ownerView } })
  expect(await json(openView(shared), destination)).toMatchObject({ savedView: { id: shared } })
  expect(await json(openView(privateId), destination, undefined, 404)).toEqual({ error: 'not_found' })
  expect((await call(views, undefined, peer)).status).toBe(401)

  const target = { table: 'operators', id: actor }
  const preview = await json<{ planHash: string; counts: Record<string, number>; blockedCopies: unknown[] }>(
    '/api/operator/data/erasure/preview', destination, target,
  )
  expect(preview.counts.penny_saved_views).toBe(2)
  expect(preview.blockedCopies).toEqual([])
  expect(await json('/api/operator/data/erasure', destination, { ...target, planHash: preview.planHash })).toMatchObject({ status: 'complete' })
  const updated = await json<{ archive: Archive; journal: ErasureJournal }>(archivePath, destination)
  expect(updated.archive.tables.penny_saved_views.map(row => row.id).sort()).toEqual([ownerView, shared].sort())
  expect(updated.journal.tombstones.some(row => row.table_name === 'penny_saved_views')).toBe(true)
  expect(await json(openView(shared), destination)).toMatchObject({ savedView: { id: shared } })
  expect((await call('/api/operator/data/import', { archive: source.archive, journal: updated.journal }, destination)).status).toBe(409)
}],
 ['[DATA-003] erases saved definitions that repeat the erased evidence without listing them in the preview', async () => {
  await applyD1Migrations(env.DB, inject('migrations'))
  const session = await owner()
  const { peer } = await invite(session)
  const wording = 'Private evidence about the Horizon account renewal'
  const evidence = await json<{ id: string }>('/api/operator/evidence', session, {
    sourceType: 'interview', wording, observedAt: '2026-10-15T16:00:00Z',
  }, 201)
  const matching = (await json<{ id: string }>('/api/operator/views/evidence', session, {
    name: 'Confidential evidence lookup', visibility: 'private', filters: { q: wording },
  }, 201)).id
  const unrelated = (await json<{ id: string }>('/api/operator/views/evidence', session, {
    name: 'Confidential evidence lookup', visibility: 'shared', filters: { sort: 'observed' },
  }, 201)).id
  const target = { table: 'evidence_items', id: evidence.id }
  const preview = await json<{ planHash: string; counts: Record<string, number>; blockedCopies: unknown[] }>(
    '/api/operator/data/erasure/preview', peer, target,
  )
  expect(preview.counts.penny_saved_views).toBe(1)
  expect(preview.blockedCopies).toEqual([])
  expect(JSON.stringify(preview)).not.toContain(matching)
  expect(await json('/api/operator/data/erasure', peer, { ...target, planHash: preview.planHash })).toMatchObject({ status: 'complete' })
  const after = await json<{ archive: Archive; journal: ErasureJournal }>(archivePath, session)
  expect(after.archive.tables.penny_saved_views.map(row => row.id)).toEqual([unrelated])
  expect(after.journal.tombstones).toContainEqual(expect.objectContaining({ table_name: 'penny_saved_views' }))
  expect(after.archive.tables.audit_entries.some(row => row.entity_id === matching)).toBe(false)
}],
 ['[DATA-001] restores the previous JSON backup schema and refuses unrelated omissions', async () => {
  const migrations = inject('migrations')
  await applyD1Migrations(env.DB, migrations.filter(migration => migration.name < '0115'))
  const earlier = (await env.DB.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name").all<{name:string;sql:string}>()).results
  const sql = earlier.filter(({name}) => inventory[name as keyof typeof inventory]?.classification==='product')
  const earlierColumns = (await env.DB.prepare(
    'SELECT tables.value AS tableName,p.name AS columnName FROM json_each(?) tables,pragma_table_info(tables.value) p',
  ).bind(JSON.stringify(sql.map(table=>table.name))).all<{tableName:string;columnName:string}>()).results
  await applyD1Migrations(env.DB, migrations)
  const session = await owner()
  await json('/api/operator/boards', session, { slug: 'prior', name: 'Prior work', visibility: 'public' }, 201)
  await env.DB.prepare("INSERT INTO penny_portal_branding(singleton,description,accent,show_logo,updated_at) VALUES(1,'Previous portal copy','#173c2b',0,1)").run()
  const prior = await json<{ archive: Archive; journal: ErasureJournal }>(archivePath, session)
  const { sha256, ...body } = prior.archive
  expect(sha256).toBe(await hash(body))
  body.schemaHash = await hash(sql)
  body.tables = Object.fromEntries(sql.map(({name}) => {
    const columns = new Set(earlierColumns.filter(column=>column.tableName===name).map(column=>column.columnName))
    return [name,body.tables[name].map(row=>Object.fromEntries(Object.entries(row).filter(([key])=>columns.has(key))))]
  }))

  await reset()
  await applyD1Migrations(env.DB, inject('migrations'))
  const destination = await owner()
  const incomplete = { ...body, tables: { ...body.tables } }
  delete incomplete.tables.boards
  expect(await json('/api/operator/data/import', destination, {
    archive: { ...incomplete, sha256: await hash(incomplete) }, journal: prior.journal,
  }, 409)).toEqual({ error: 'unsupported_archive_schema' })
  expect(await json('/api/operator/data/import', destination, {
    archive: { ...body, sha256: await hash(body) }, journal: prior.journal,
  })).toMatchObject({ status: 'complete' })
  const restored = await json<{ archive: Archive }>(archivePath, destination)
  expect(restored.archive.tables.boards).toEqual(body.tables.boards.map(row=>({...row,moderation_mode:'hold'})))
  expect(restored.archive.tables.penny_saved_views).toEqual([])
  expect(restored.archive.tables.penny_portal_branding).toEqual(body.tables.penny_portal_branding.map(row=>({
    ...row, company_name:null, website_url:null, theme:'light', logo_id:null, favicon_id:null,
  })))
  expect(restored.archive.tables.penny_portal_brand_assets).toEqual([])
}]
] as const)('%s', async (_name, run) => { await run() })
