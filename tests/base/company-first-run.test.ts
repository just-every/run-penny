import { applyD1Migrations } from 'cloudflare:test'
import { expect, inject, it } from 'vitest'
import { applyFirstContent } from '@/core/features/auth/company-first-run'
import { schema } from '@/core/features/data/archive'
import { call, env, owner } from './support'

it('[OPS-005] opens the claimed company workspace with a moderated public board and private products', async () => {
  await applyD1Migrations(env.DB, inject('migrations') as never)
  const operator = await owner({ finishSetup: false })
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
