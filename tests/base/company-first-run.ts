import { applyD1Migrations, reset } from 'cloudflare:test'
import { expect, inject } from 'vitest'
import { applyFirstContent, completeSuppliedFirstRun } from '@/core/features/auth/company-first-run'
import { schema } from '@/core/features/data/archive'
import { call, env, owner } from './support'

async function freshDatabase() {
  await reset()
  await applyD1Migrations(env.DB, inject('migrations') as never)
}

export async function proveCompanySetup() {
  await freshDatabase()
  const input = { name: 'Orchard Signal', address: '37 Juniper Lane', timeZone: 'America/Boise' }
  await applyFirstContent(env, input)
  expect(await (await call('/api/public/boards')).json()).toEqual([])
  expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM penny_workspace_clock').first())?.count).toBe(0)
  expect((await env.DB.prepare("SELECT COUNT(*) AS count FROM audit_entries WHERE action='installation.company_content_applied'").first())?.count).toBe(0)

  const operator = await owner({ finishSetup: false })
  const company = {
    name: 'Orchard Signal', address: '37 Juniper Lane', timeZone: 'America/Boise',
    about: 'Plan irrigation and compare field conditions.',
    offers: [{ name: 'Irrigation Planner', description: 'Private offer wording' }, { name: 'Field Reports' }],
  }

  const configured = { ...env, MAIL_PHYSICAL_ADDRESS: '34 Shipping Lane' }
  await Promise.all([applyFirstContent(configured, company), applyFirstContent(configured, company)])
  const setup = await call('/setup', undefined, operator)
  expect(setup.status).toBe(303)
  expect(setup.headers.get('location')).toBe('/app')
  const branding = await call('/api/public/branding')
  expect(await branding.json()).toMatchObject({ description: company.about })
  const portal = await (await call('/')).text()
  expect(portal).toContain(company.name)
  expect(portal).toContain(company.about)
  expect(portal).not.toContain(company.address)
  expect(portal).not.toContain(configured.MAIL_PHYSICAL_ADDRESS)
  expect(portal).not.toContain(company.offers[0]!.name)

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
    .toEqual({ company_name: company.name, postal_address: configured.MAIL_PHYSICAL_ADDRESS, from_address: null })

  const rename = await call('/api/operator/boards/product-feedback', { name: 'Customer ideas' }, operator, 'PATCH')
  expect(rename.status).toBe(200)
  await applyFirstContent(env, { ...company, name: 'Another Company', offers: [{ name: 'Another Product' }] })
  expect(await (await call('/api/public/boards')).json()).toMatchObject([{ name: 'Customer ideas' }])
  expect(await (await call('/')).text()).toContain(company.name)
  expect((await env.DB.prepare("SELECT COUNT(*) AS count FROM audit_entries WHERE action='installation.company_content_applied' AND actor_type='system'").first())?.count).toBe(1)

  await env.DB.batch([
    env.DB.prepare('CREATE TABLE rer_first_run (hash TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)'),
    env.DB.prepare('CREATE TABLE rer_first_run_rows (run TEXT NOT NULL, name TEXT NOT NULL, fingerprints TEXT NOT NULL, PRIMARY KEY(run,name))'),
  ])
  const archived = (await schema(env.DB)).map(table => table.name)
  expect(archived).not.toContain('rer_first_run')
  expect(archived).not.toContain('rer_first_run_rows')

  await freshDatabase()
  const duplicateOwner = await owner({ finishSetup: false })
  await applyFirstContent(env, {
    name: 'Orchard Signal', address: '37 Juniper Lane', timeZone: 'America/Boise',
    offers: [{ name: 'Field Reports', description: 'Basic plan' }, { name: 'Field Reports', description: 'Enterprise plan' }],
  })
  const duplicateHierarchy = await (await call('/api/operator/hierarchy', undefined, duplicateOwner)).json() as { products: { id: string; name: string }[] }
  expect(duplicateHierarchy.products.map(product => product.name)).toEqual(['Field Reports', 'Field Reports'])
  expect(new Set(duplicateHierarchy.products.map(product => product.id)).size).toBe(2)

  for (const mode of ['native', 'portable']) await proveExistingRestore(mode)
}

async function proveExistingRestore(mode: string) {
  await freshDatabase()
  const operator = await owner({ finishSetup: false })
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
  expect(await (await call('/')).text()).toContain('Restored Company')
  expect((await call('/setup', undefined, operator)).status).toBe(200)
}

/** A Business's Open lands on /app: answers with a name and time zone but no postal address finish setup, an
 * installation left at Finish setup by an earlier release catches up, and answers without a time zone still ask. */
export async function proveAnswersWithoutAddress() {
  await freshDatabase()
  const operator = await owner({ finishSetup: false })
  const firstRuns = async () => (await env.DB.prepare('SELECT COUNT(*) n FROM oa_first_run').first<{ n: number }>())!.n
  await applyFirstContent(env, { name: 'Orchard Signal', timeZone: 'Australia/Brisbane' })
  expect(await firstRuns()).toBe(1)
  expect((await call('/app', undefined, { ...operator, Accept: 'text/html' })).status).toBe(200)
  expect(await env.DB.prepare('SELECT postal_address FROM penny_mail_identity').first()).toEqual({ postal_address: '' })

  // What 0.2.13 left behind: answers applied and the supplied clock confirmed, but no first-run record.
  await env.DB.prepare('DELETE FROM oa_first_run').run()
  expect((await call('/app', undefined, { ...operator, Accept: 'text/html' })).headers.get('location')).toBe('/setup')
  await completeSuppliedFirstRun(env, 'Europe/London')
  expect(await firstRuns()).toBe(0)
  await completeSuppliedFirstRun(env, 'Australia/Brisbane')
  expect(await firstRuns()).toBe(1)
  expect((await call('/app', undefined, { ...operator, Accept: 'text/html' })).status).toBe(200)

  await freshDatabase()
  const unzoned = await owner({ finishSetup: false })
  await applyFirstContent({ ...env, WORKSPACE_TIMEZONE: '' }, { name: 'Orchard Signal' })
  expect(await firstRuns()).toBe(0)
  expect((await env.DB.prepare('SELECT COUNT(*) n FROM penny_workspace_clock').first<{ n: number }>())!.n).toBe(0)
  expect((await call('/setup', undefined, { ...unzoned, Accept: 'text/html' })).status).toBe(200)
}
