import { applyD1Migrations, reset } from 'cloudflare:test'
import { exports } from 'cloudflare:workers'
import { afterEach, expect, inject, it, vi } from 'vitest'
import { call, env, messages, mockMail, origin, owner } from './support'
import { hash, planErasure, type Archive, type ErasureJournal } from '../../src/core/features/data/archive'

const settingsPath = '/api/operator/settings/branding'
const discardPath = `${settingsPath}/discard-uploads`
const brandPath = '/api/public/branding'
const original = { description: 'Existing public feedback', accent: '#173c2b', showLogo: false }
const replacement = { ...original, companyName: 'Acme', websiteUrl: 'https://acme.example/', theme: 'system' }
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#173c2b"></rect></svg>'
const favicon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="8"></circle></svg>'
type Cookie = { Cookie: string }

async function readBrand() {
  const response = await call(brandPath)
  expect(response.status).toBe(200)
  return await response.json() as { logoUrl: string | null; faviconUrl: string | null }
}

function upload(operator: Cookie, brand = replacement, logo: string | File = svg, icon?: string) {
  const body = new FormData()
  body.set('settings', JSON.stringify(brand))
  body.set('logo', typeof logo === 'string' ? new File([logo], 'brand.svg', { type: 'image/svg+xml' }) : logo)
  if (icon) body.set('favicon', new File([icon], 'icon.svg', { type: 'image/svg+xml' }))
  return exports.default.fetch(new Request(origin + settingsPath, { method: 'PUT', headers: { Origin: origin, ...operator }, body }))
}

async function signIn(email: string) {
  const link = messages.findLast(message => message.to === email)
  const response = await call('/auth/confirm', { token: new URL(link!.url).searchParams.get('token') })
  expect(response.status).toBe(303)
  return { Cookie: response.headers.get('Set-Cookie')!.split(';')[0] }
}

afterEach(() => vi.restoreAllMocks())

async function proveBrandUpgrade() {
  await reset()
  const migrations = inject('migrations'), next = migrations.find(migration => migration.name.endsWith('_portal_brand_assets.sql'))!
  await applyD1Migrations(env.DB, migrations.filter(migration => migration.name < next.name))
  const operator = await owner()
  await env.DB.prepare('INSERT INTO penny_portal_branding VALUES(1,?,?,0,?)').bind(original.description, original.accent, Date.now()).run()
  const previous = ['penny_portal_branding', 'penny_mail_identity', 'oa_operators', 'oa_sessions']
  const snapshots = await Promise.all(previous.map(async name => {
    const columns = await env.DB.prepare(`PRAGMA table_info(${name})`).all<{ name: string }>()
    return `SELECT ${columns.results.map(column => column.name).join(',')} FROM ${name} ORDER BY rowid`
  }))
  const readRows = async () => (await env.DB.batch(snapshots.map(query => env.DB.prepare(query)))).map(result => result.results)
  const oldRows = await readRows()
  await applyD1Migrations(env.DB, migrations)
  expect(await readRows()).toEqual(oldRows)
  const ledger = (await env.DB.prepare('SELECT name FROM d1_migrations ORDER BY id').all()).results
  await applyD1Migrations(env.DB, migrations)
  expect((await env.DB.prepare('SELECT name FROM d1_migrations ORDER BY id').all()).results).toEqual(ledger)
  expect(await readRows()).toEqual(oldRows)
  expect(await readBrand()).toMatchObject({ ...original, companyName: 'Test business', theme: 'light', logoUrl: null, faviconUrl: null })
  expect((await call(settingsPath, { ...original, description: 'Legacy API update' }, operator, 'PUT')).status).toBe(200)
  expect(await readBrand()).toMatchObject({ description: 'Legacy API update', theme: 'light' })

}

async function proveBrandArchive() {
  await reset()
  const migrations = inject('migrations')
  await applyD1Migrations(env.DB, migrations)
  mockMail()
  const operator = await owner(), email = 'branding-admin@example.test'
  expect((await call(settingsPath, replacement, {}, 'PUT')).status).toBe(401)
  expect((await call(settingsPath, replacement, { ...operator, Origin: 'https://other.test' }, 'PUT')).status).toBe(403)
  expect((await call('/api/operator/settings/operators', { email }, operator)).status).toBe(202)
  const member = await signIn(email)
  expect(await (await call(settingsPath, undefined, member)).json()).toMatchObject({ canEdit: false })
  expect((await upload(member)).status).toBe(403)
  expect((await call(discardPath, {}, member)).status).toBe(403)

  await env.DB.prepare("UPDATE oa_operators SET role='admin' WHERE email=?").bind(email).run()
  expect((await upload(member)).status).toBe(401)
  expect((await call('/api/auth/magic-link', { email })).status).toBe(202)
  const admin = await signIn(email)
  expect(await (await call(settingsPath, undefined, admin)).json()).toMatchObject({ canEdit: true })
  expect((await upload(admin, { ...replacement, websiteUrl: 'http://acme.example/' })).status).toBe(400)
  expect((await upload(admin, replacement, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><image href="https://other.test/asset.png"/></svg>')).status).toBe(400)
  expect((await env.FILES.list()).objects).toHaveLength(0)
  const firstSave = await upload(admin, replacement, svg, favicon)
  expect(firstSave.status, await firstSave.clone().text()).toBe(200)
  const first = await readBrand()
  expect(first).toMatchObject(replacement)
  expect((await call(first.logoUrl!.replace('/logo/', '/favicon/'))).status).toBe(404)
  expect((await call(first.logoUrl!, undefined, {}, 'HEAD')).status).toBe(200)
  expect((await exports.default.fetch(new Request('https://other.test' + first.logoUrl))).status).toBe(404)
  const header = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 32, 0, 0, 0, 32, 8, 6, 0, 0, 0, 115, 122, 122, 244])
  expect((await upload(admin, replacement, new File([header], 'incomplete.png', { type: 'image/png' }))).status).toBe(400)
  expect(await readBrand()).toEqual(first)

  const updatedSvg = svg.replaceAll('#173c2b', '#287042')
  await env.DB.prepare(`CREATE TRIGGER refuse_brand_audit BEFORE INSERT ON audit_entries
    WHEN NEW.action='portal.branding_replaced' BEGIN SELECT RAISE(ABORT,'brand_audit_failure'); END`).run()
  expect((await upload(admin, replacement, updatedSvg)).status).toBe(503)
  expect(await readBrand()).toEqual(first)
  expect((await env.FILES.list()).objects).toHaveLength(2)
  await env.DB.prepare('DROP TRIGGER refuse_brand_audit').run()
  expect((await upload(admin, replacement, updatedSvg)).status).toBe(200)
  const saved = await readBrand()
  expect(saved).toMatchObject(replacement)
  expect(saved.logoUrl).not.toBe(first.logoUrl)
  expect(saved.faviconUrl).toBe(first.faviconUrl)
  expect(await (await call(first.logoUrl!)).text()).toBe(svg)
  expect(await (await call(saved.logoUrl!)).text()).toBe(updatedSvg)

  const exportResponse = await call('/api/operator/data/export', undefined, operator)
  expect(exportResponse.status, await exportResponse.clone().text()).toBe(200)
  const archived = await exportResponse.json() as { archive: Archive; journal: ErasureJournal }
  await reset()
  await applyD1Migrations(env.DB, migrations)
  const freshOwner = await owner()
  expect(await readBrand()).toMatchObject({ companyName: 'Test business', logoUrl: null, faviconUrl: null })
  expect((await call(saved.logoUrl!)).status).toBe(404)
  expect((await call(saved.faviconUrl!)).status).toBe(404)

  const tampered = structuredClone(archived)
  tampered.archive.tables.penny_portal_branding[0].favicon_id = tampered.archive.tables.penny_portal_branding[0].logo_id
  const { sha256: _previousHash, ...contents } = tampered.archive
  tampered.archive.sha256 = await hash(contents)
  const wrongKind = await call('/api/operator/data/import', tampered, freshOwner)
  expect(wrongKind.status).toBe(400)
  expect((await env.FILES.list()).objects).toHaveLength(0)

  const restored = await call('/api/operator/data/import', archived, freshOwner)
  expect(restored.status, await restored.clone().text()).toBe(200)
  expect(await readBrand()).toEqual(saved)
  expect(await (await call(saved.logoUrl!)).text()).toBe(updatedSvg)
  expect(await (await call(saved.faviconUrl!)).text()).toBe(favicon)
  expect(await (await call(first.logoUrl!)).text()).toBe(svg)
  expect((await call(settingsPath, { ...replacement, websiteUrl: null }, freshOwner, 'PUT')).status).toBe(200)
  expect(await readBrand()).toMatchObject({ ...saved, websiteUrl: null })

}

async function proveBrandUploadRecovery() {
  await reset()
  await applyD1Migrations(env.DB, inject('migrations'))
  const operator = await owner()
  expect((await upload(operator)).status).toBe(200)
  const published = await readBrand()
  const id = crypto.randomUUID(), key = `portal-brand/${id}`
  const orphan = new TextEncoder().encode(svg)
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', orphan)), byte => byte.toString(16).padStart(2, '0')).join('')
  await env.DB.prepare("INSERT INTO penny_portal_brand_assets VALUES(?,'logo',?,'image/svg+xml',?,?,'writing')")
    .bind(id, key, orphan.byteLength, sha256).run()
  await env.FILES.put(key, orphan)

  expect(await (await call(settingsPath, undefined, operator)).json()).toMatchObject({ pendingUploads: [id] })
  expect((await call(`${brandPath}/logo/${id}`)).status).toBe(404)
  expect((await call('/api/operator/data/export', undefined, operator)).status).toBe(409)
  expect((await call(discardPath, { ids: [id], confirmPriorWriterStopped: false }, operator)).status).toBe(400)
  expect(await env.FILES.head(key)).not.toBeNull()
  const ids = [id, published.logoUrl!.split('/').at(-1)]
  for (let attempt = 0; attempt < 2; attempt++) {
    expect((await call(discardPath, { ids, confirmPriorWriterStopped: true }, operator)).status).toBe(204)
  }

  expect(await (await call(settingsPath, undefined, operator)).json()).toMatchObject({ pendingUploads: [] })
  expect(await env.FILES.head(key)).toBeNull()
  expect(await readBrand()).toEqual(published)
  expect(await (await call(published.logoUrl!)).text()).toBe(svg)
  expect((await call('/api/operator/data/export', undefined, operator)).status).toBe(200)

}

async function proveBrandErasure() {
  await reset()
  await applyD1Migrations(env.DB, inject('migrations'))
  const operator = await owner()
  expect((await upload(operator, replacement, svg, favicon)).status).toBe(200)
  const published = await readBrand(), now = new Date().toISOString()
  const privateWording = 'Erase this private wording'
  await env.DB.batch([
    env.DB.prepare("INSERT INTO boards(id,name,slug,visibility,position,created_at,updated_at) VALUES('board','Ideas','ideas','internal',0,?,?)").bind(now, now),
    env.DB.prepare(`INSERT INTO requests(id,slug,board_id,title,description,moderation_state,public_state,created_at,updated_at)
      VALUES('r','old-request','board','A private request',?,'awaiting_review','unpublished',?,?)`).bind(privateWording, now, now),
  ])
  expect((await call(settingsPath, { ...replacement, description: privateWording }, operator, 'PUT')).status).toBe(200)
  const withCopy = await planErasure(env.DB, 'requests', 'r')
  expect(withCopy.blockedCopies).toContainEqual({ table: 'penny_portal_branding', key: '[1]', columns: ['description'] })
  expect((await call(settingsPath, replacement, operator, 'PUT')).status).toBe(200)
  const plan = await planErasure(env.DB, 'requests', 'r')
  expect(plan.selected.penny_portal_brand_assets).toEqual([])
  expect(plan.selected.penny_portal_branding).toEqual([])
  const erased = await call('/api/operator/data/erasure', { table: 'requests', id: 'r', planHash: plan.planHash }, operator)
  expect(erased.status, await erased.clone().text()).toBe(200)
  expect(await env.DB.prepare("SELECT id FROM requests WHERE id='r'").first()).toBeNull()
  expect(await readBrand()).toEqual(published)
  expect(await (await call(published.logoUrl!)).text()).toBe(svg)
  expect(await (await call(published.faviconUrl!)).text()).toBe(favicon)
  expect((await call('/api/operator/data/export', undefined, operator)).status).toBe(200)

}

it.each([
  ['[BASE-OPS-002 INT-007] keeps populated previous-head appearance and native sessions through migration and repeat', proveBrandUpgrade],
  ['[INT-007 INT-009] guards branding writes and round-trips the selected version through an archive', proveBrandArchive],
  ['[INT-007 INT-009] discards a stopped upload without touching published branding', proveBrandUploadRecovery],
  ['[DATA-003 INT-009] keeps installation branding when erasing an unrelated request', proveBrandErasure],
] as const)('%s', async (_name, prove) => { await prove() })
