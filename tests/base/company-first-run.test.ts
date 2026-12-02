import { applyD1Migrations } from 'cloudflare:test'
import { beforeAll, beforeEach, expect, inject, it } from 'vitest'
import { applyFirstContent } from '@/core/features/auth/company-first-run'
import { schema } from '@/core/features/data/archive'
import { call, env, owner } from './support'

let ownerSession: Awaited<ReturnType<typeof owner>>
const claimedOwner = async () => ownerSession ??= await owner({ finishSetup: false })
beforeAll(async () => {
  await applyD1Migrations(env.DB, inject('migrations') as never)
})

beforeEach(async () => {
  await env.DB.batch([
    ...['oa_first_run', 'penny_portal_branding', 'penny_workspace_clock', 'penny_mail_identity',
      'penny_products', 'boards', 'audit_entries', 'data_operations', 'rer_portability_jobs'].map(table => env.DB.prepare(`DELETE FROM ${table}`)),
  ])
})

it('[OPS-005] keeps company content unapplied before the first owner is claimed', async () => {
  const input = { name: 'Orchard Signal', address: '37 Juniper Lane', timeZone: 'America/Boise' }
  await applyFirstContent(env, input)
  expect(await (await call('/api/public/boards')).json()).toEqual([])
  expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM penny_workspace_clock').first())?.count).toBe(0)
  expect((await env.DB.prepare("SELECT COUNT(*) AS count FROM audit_entries WHERE action='installation.company_content_applied'").first())?.count).toBe(0)
})

it('[OPS-005] opens the claimed company workspace with a moderated public board and private products', async () => {
  const operator = await claimedOwner()
  const company = {
    name: 'Orchard Signal', address: '37 Juniper Lane', timeZone: 'America/Boise',
    about: 'Plan irrigation and compare field conditions.',
    offers: [{ name: 'Irrigation Planner', description: 'Private offer wording' }, { name: 'Field Reports' }],
  }

  await Promise.all([applyFirstContent(env, company), applyFirstContent(env, company)])
  const setup = await call('/setup', undefined, operator)
  expect(setup.status).toBe(303)
  expect(setup.headers.get('location')).toBe('/app')
  const branding = await call('/api/public/branding')
  expect(await branding.json()).toMatchObject({ companyName: company.name, description: company.about })

  const boards = await call('/api/public/boards')
  expect(await boards.json()).toMatchObject([{ slug: 'product-feedback', postingPolicy: 'requesters', requestCount: 0 }])
  const hierarchy = await call('/api/operator/hierarchy', undefined, operator)
  expect(hierarchy.status).toBe(200)
  expect(await hierarchy.json()).toMatchObject({ products: [{ name: 'Field Reports' }, { name: 'Irrigation Planner' }] })
  expect((await call('/api/operator/hierarchy')).status).toBe(401)
  expect((await env.DB.prepare('SELECT vote_subscriptions FROM boards').first())?.vote_subscriptions).toBe(0)
  expect(await env.DB.prepare('SELECT timezone,quiet_start,quiet_end FROM penny_workspace_clock').first())
    .toEqual({ timezone: env.WORKSPACE_TIMEZONE, quiet_start: 20, quiet_end: 8 })
  expect(await env.DB.prepare('SELECT company_name,postal_address,from_address FROM penny_mail_identity').first())
    .toEqual({ company_name: company.name, postal_address: company.address, from_address: null })

  const rename = await call('/api/operator/boards/product-feedback', { name: 'Customer ideas' }, operator, 'PATCH')
  expect(rename.status).toBe(200)
  await applyFirstContent(env, { ...company, name: 'Another Company', offers: [{ name: 'Another Product' }] })
  expect(await (await call('/api/public/boards')).json()).toMatchObject([{ name: 'Customer ideas' }])
  expect(await (await call('/api/public/branding')).json()).toMatchObject({ companyName: company.name })
  expect((await env.DB.prepare("SELECT COUNT(*) AS count FROM audit_entries WHERE action='installation.company_content_applied' AND actor_type='system'").first())?.count).toBe(1)

  await env.DB.prepare('CREATE TABLE rer_first_run (hash TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)').run()
  expect((await schema(env.DB)).map(table => table.name)).not.toContain('rer_first_run')
})

it('[OPS-005] preserves separate catalog entries for offers with the same name', async () => {
  const operator = await claimedOwner()
  await applyFirstContent(env, {
    name: 'Orchard Signal', address: '37 Juniper Lane', timeZone: 'America/Boise',
    offers: [{ name: 'Field Reports', description: 'Basic plan' }, { name: 'Field Reports', description: 'Enterprise plan' }],
  })
  const hierarchy = await (await call('/api/operator/hierarchy', undefined, operator)).json() as { products: { id: string; name: string }[] }
  expect(hierarchy.products.map(product => product.name)).toEqual(['Field Reports', 'Field Reports'])
  expect(new Set(hierarchy.products.map(product => product.id)).size).toBe(2)
})

it.each(['native', 'portable'])('[OPS-005] preserves a %s restore with no boards or products', async (mode) => {
  const operator = await claimedOwner()
  if (mode === 'native') {
    await env.DB.prepare(`INSERT INTO data_operations (id, kind, status, payload_json, created_at, updated_at)
      VALUES ('restore-fixture', 'restore', 'complete', '{}', datetime(), datetime())`).run()
  } else {
    await env.DB.prepare(`INSERT INTO rer_portability_jobs (id, kind, actor, phase, metadata)
      VALUES ('restore-fixture', 'import', 'local', 'complete', '{}')`).run()
  }
  await env.DB.prepare(`INSERT INTO penny_mail_identity (singleton, company_name, postal_address, updated_at)
    VALUES (1, 'Restored Company', '3 Original Lane', datetime())`).run()
  await applyFirstContent(env, {
    name: 'Orchard Signal', address: '37 Juniper Lane', timeZone: 'America/Boise',
    about: 'New portal wording.', offers: [{ name: 'Field Reports' }],
  })
  expect(await (await call('/api/public/boards')).json()).toEqual([])
  const hierarchy = await (await call('/api/operator/hierarchy', undefined, operator)).json()
  expect(hierarchy).toMatchObject({ products: [] })
  expect(await (await call('/api/public/branding')).json()).toMatchObject({ companyName: 'Restored Company' })
  expect((await call('/setup', undefined, operator)).status).toBe(200)
})
