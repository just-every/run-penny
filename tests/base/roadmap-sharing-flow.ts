import { applyD1Migrations } from 'cloudflare:test'
import { expect, inject } from 'vitest'
import { call, env, owner } from './support'
import { parseCsv } from './csv-vote-reconciliation'

const share = '/api/operator/roadmap/share'
const csv = '/api/operator/roadmap/export.csv'
const privateFields = ['Private renewal forecast $340,000', 'Private delivery note 6821', '2029-03-17']

export async function proveRoadmapSharing() {
  await applyD1Migrations(env.DB, inject('migrations'))
  const operator = await owner()
  const stamp = new Date().toISOString()
  const summary = 'Support "quarterly", exports.\nKeep prior reports.'
  const insert = env.DB.prepare(`
    INSERT INTO roadmap_items(id,slug,title,summary,status,account_impact,delivery_notes,target_window,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)
  `)
  const item = (id: string, title: string, status: string, wording = summary) =>
    insert.bind(id, id, title, wording, status, ...privateFields, stamp, stamp)
  await env.DB.batch([
    ...Array.from({ length: 25 }, (_, index) => item(`history-${index}`, `Reports ${String(index).padStart(2, '0')}`, 'planned')),
    item('second-page', 'Reports Z', 'planned'),
    item('shipped', 'Reports A', 'shipped'),
    item('not-in-search', 'Unrelated record', 'planned', 'Outside the search.'),
    item('formula', '=1+2', 'in_progress'),
  ])
  await env.DB.batch([
    env.DB.prepare("INSERT INTO tags(id,name,created_at,updated_at) VALUES('finance','Finance',?,?)").bind(stamp, stamp),
    env.DB.prepare("INSERT INTO evidence_items(id,source_type,observed_at,review_state,created_at,updated_at) VALUES('finance-evidence','interview',?,'reviewed',?,?)").bind(stamp, stamp, stamp),
    env.DB.prepare("INSERT INTO evidence_tag_assignments(evidence_id,tag_id,created_at) VALUES('finance-evidence','finance',?)").bind(stamp),
    env.DB.prepare("INSERT INTO roadmap_evidence_links(roadmap_item_id,evidence_id,created_at,updated_at) VALUES('second-page','finance-evidence',?,?)").bind(stamp, stamp),
  ])

  const read = (path: string) => call(path, undefined, operator)
  const query = '?q=reports&status=planned&active=true&sort=name&page=2'
  const expected = [{ title: 'Reports Z', summary, status: 'planned' }]
  const editor = await read('/api/operator/roadmap' + query)
  expect(editor.status).toBe(200)
  expect(await editor.json()).toMatchObject({ items: expected, total: 26, page: 2 })

  const shared = await read(share + query)
  expect(shared.status).toBe(200)
  expect(shared.headers.get('Cache-Control')).toBe('private, no-store')
  expect(await shared.json()).toEqual({ items: expected, total: 26, page: 2, pageSize: 25 })

  const exported = await read(csv + query)
  expect(exported.status).toBe(200)
  expect(exported.headers.get('Content-Type')).toBe('text/csv; charset=utf-8')
  expect(exported.headers.get('Content-Disposition')).toBe('attachment; filename="penny-roadmap.csv"')
  expect(exported.headers.get('Cache-Control')).toBe('private, no-store')
  expect(parseCsv(await exported.text())).toEqual(expected)

  const tagged = '?tag=Finance&active=true'
  expect(await (await read(share + tagged)).json()).toMatchObject({ items: expected, total: 1 })
  expect(parseCsv(await (await read(csv + tagged)).text())).toEqual(expected)
  await env.DB.prepare("INSERT INTO penny_roadmap_themes(roadmap_item_id,name) VALUES('second-page','Export reporting')").run()
  const savedResponse = await call('/api/operator/roadmap/views', {
    name: 'Export reporting', definition: { theme: 'Export reporting', layout: 'quarter' },
  }, operator)
  expect(savedResponse.status).toBe(201)
  const { id: viewId } = await savedResponse.json() as { id: string }
  const saved = `?view=${viewId}`
  expect(await (await read('/api/operator/roadmap' + saved)).json()).toMatchObject({ items: expected, total: 1 })
  expect(await (await read(share + saved)).json()).toMatchObject({ items: expected, total: 1 })
  expect(parseCsv(await (await read(csv + saved)).text())).toEqual(expected)

  const formula = await read(csv + '?item=formula')
  expect(parseCsv(await formula.text())).toEqual([{ title: "'=1+2", summary, status: 'in_progress' }])
  expect(parseCsv(await (await read(csv + '?item=shipped&active=true')).text())).toEqual([])
  expect(parseCsv(await (await read(csv + '?q=absent')).text())).toEqual([])

  for (const route of [share, csv]) {
    expect((await read(route + '?status=ready')).status).toBe(400)
    const denied = await call(route + query)
    expect(denied.status).toBe(401)
    expect(await denied.json()).toEqual({ error: 'unauthenticated' })
  }
  const url = '/app/roadmap/share' + query
  expect((await call(share, {}, operator)).status).toBe(404)
  expect((await call(share, {}, { ...operator, Origin: 'https://outside.test' })).status).toBe(403)
  const deniedDocument = await call(url, undefined, { Accept: 'text/html' })
  expect(deniedDocument.status).toBe(302)
  expect(deniedDocument.headers.get('Location')).toBe('/signin')
  expect(await deniedDocument.text()).not.toContain(expected[0].title)

  expect((await call('/api/auth/sign-out', {}, operator)).ok).toBe(true)
  for (const route of [share, csv, url]) {
    expect((await read(route)).status).toBe(401)
  }
}
