import { applyD1Migrations, reset } from 'cloudflare:test'
import { afterEach, expect, inject, it, vi } from 'vitest'
import { hash, type Archive, type ErasureJournal } from '@/core/features/data/archive'
import type { ScorecardRanking } from '@/core/features/prioritisation/scorecard-ranking'
import { graph } from './notification-regression-fixture'
import { call, env, owner } from './support'

const path = '/api/operator/prioritisation/scorecards'
const definition = { name: 'Request priorities', entity: 'requests', criteria: [{ name: 'Impact', scale: 5, weight: 2 }] }

afterEach(() => vi.restoreAllMocks())

it.each([
 {name: '[PRIO-004] validates scores and revisions through native routes and restores their original criteria and attribution', run: async () => {
 await reset()
 await applyD1Migrations(env.DB, inject('migrations'))
 const fixture = await graph(2)
 const json = async <T>(url: string, body?: unknown, method?: string, status = 200, operator = fixture.operator): Promise<T> => {
  const response = await call(url, body, operator, method)
  expect(response.status, await response.clone().text()).toBe(status)
  return response.json() as Promise<T>
 }

 expect((await call(path, definition)).status).toBe(401)
 expect((await call(path, definition, { ...fixture.operator, Origin: 'https://elsewhere.test' })).status).toBe(403)
 for (const criteria of [[], [{ name: 'Impact', scale: 7, weight: 1 }], [{ name: 'Impact', scale: 5, weight: 0 }]]) {
  expect((await call(path, { ...definition, criteria }, fixture.operator)).status).toBe(400)
 }
 const { id } = await json<{ id: string }>(path, definition, 'POST', 201)
 const rankingPath = `${path}/${id}`
 const original = await json<ScorecardRanking>(rankingPath)
 expect(original.rows.every(row => row.weighted === null)).toBe(true)
 const [request, other] = fixture.requests
 const ratingPath = `${rankingPath}/ideas/${request.id}`
 const input = { versionId: original.current.id, ratings: [3] }
 expect((await call(ratingPath, { ...input, ratings: [6] }, fixture.operator, 'PUT')).status).toBe(422)
 expect((await call(ratingPath, { ...input, ratings: [3, 3] }, fixture.operator, 'PUT')).status).toBe(422)
 expect((await call(ratingPath, { ...input, operatorId: 'forged' }, fixture.operator, 'PUT')).status).toBe(400)
 expect((await call(`${rankingPath}/ideas/${original.current.id}`, input, fixture.operator, 'PUT')).status).toBe(404)
 expect(await json(rankingPath)).toEqual(original)

 await json(ratingPath, input, 'PUT')
 await json(ratingPath, { ...input, ratings: [4] }, 'PUT')
 const ranked = await json<ScorecardRanking>(rankingPath)
 expect(ranked.rows.map(({ id, weighted }) => [id, weighted])).toEqual([[request.id, 80], [other.id, null]])
 expect(ranked.rows[0].ballots).toEqual([expect.objectContaining({ yours: true, ratings: [4] })])

 const revision = { name: definition.name, versionId: input.versionId, criteria: [{ name: 'Urgency', scale: 10, weight: 1 }] }
 const revisions = await Promise.all([
  call(rankingPath, revision, fixture.operator, 'PUT'),
  call(rankingPath, revision, fixture.operator, 'PUT'),
 ])
 expect(revisions.map(response => response.status).sort()).toEqual([200, 409])
 expect((await call(ratingPath, input, fixture.operator, 'PUT')).status).toBe(409)
 const changes = await env.DB.prepare("SELECT action,count(*) AS total FROM audit_entries WHERE entity_type='scorecard' AND entity_id=? GROUP BY action ORDER BY action").bind(id).all()
 expect(changes.results).toEqual([{ action: 'scorecard.created', total: 1 }, { action: 'scorecard.revised', total: 1 }, { action: 'scorecard.scored', total: 2 }])
 const revised = await json<ScorecardRanking>(rankingPath)
 expect(revised.history).toEqual([original.current])
 expect(revised.current.criteria).toEqual(revision.criteria)
 expect(revised.rows.find(row => row.id === request.id)).toMatchObject({ weighted: null, ballots: ranked.rows[0].ballots })

 const source = await json<{ archive: Archive; journal: ErasureJournal }>('/api/operator/data/export')
 expect(source.archive.tables.penny_scorecard_scores).toHaveLength(1)
 await reset()
 await applyD1Migrations(env.DB, inject('migrations'))
 const destination = await owner()
 const invalidCard = structuredClone(source)
 invalidCard.archive.tables.penny_scorecards[0].id = 'unreachable-card'
 for (const version of invalidCard.archive.tables.penny_scorecard_versions) version.scorecard_id = 'unreachable-card'
 const invalidVersion = structuredClone(source)
 const current = invalidVersion.archive.tables.penny_scorecard_versions.find(row => row.id === revised.current.id)!
 current.id = 'unusable-version'
 const invalidCriteria = structuredClone(source)
 const criteriaVersion = invalidCriteria.archive.tables.penny_scorecard_versions.find(row => row.id === revised.current.id)!
 criteriaVersion.criteria_json = JSON.stringify([
  { name: 'Impact', scale: 5, weight: 1 }, { name: 'impact', scale: 10, weight: 2 },
 ])
 const invalidRevision = structuredClone(source)
 invalidRevision.archive.tables.penny_scorecard_versions[0].revision = 1.5
 for (const invalid of [invalidCard, invalidVersion, invalidCriteria, invalidRevision]) {
  const { sha256: _, ...body } = invalid.archive
  invalid.archive.sha256 = await hash(body)
  expect(await json('/api/operator/data/import', invalid, 'POST', 400, destination)).toEqual({ error: 'invalid_scorecard_archive' })
 }
 expect(await json(path, undefined, 'GET', 200, destination)).toEqual([])
 await json('/api/operator/data/import', source, 'POST', 200, destination)
 const restored = await json<ScorecardRanking>(rankingPath, undefined, 'GET', 200, destination)
 expect(restored.history).toEqual(revised.history)
 expect(restored.current).toEqual(revised.current)
 expect(restored.rows.find(row => row.id === request.id)?.ballots).toEqual([
  expect.objectContaining({ scorer: ranked.rows[0].ballots[0].scorer, ratings: [4], weighted: 80, versionId: original.current.id }),
 ])
 const exportedAgain = await json<{ archive: Archive }>('/api/operator/data/export', undefined, 'GET', 200, destination)
 for (const table of ['penny_scorecards', 'penny_scorecard_versions', 'penny_scorecard_scores']) {
  expect(exportedAgain.archive.tables[table]).toEqual(source.archive.tables[table])
 }
 expect((await call(ratingPath, input, fixture.operator, 'PUT')).status).toBe(401)
}},
 {name: '[PRIO-004 DATA-003] scores requests carried forward from the previous schema and erases their ratings with the request', run: async () => {
 await reset()
 const migrations = inject('migrations')
 await applyD1Migrations(env.DB, migrations.filter(migration => migration.name < '0121'))
 const operator = await owner()
 await call('/api/operator/boards', { name: 'Internal ideas', slug: 'internal-ideas', visibility: 'internal' }, operator)
 const requestId = 'legacy/request #1'
 const now = new Date().toISOString()
 await env.DB.prepare(`INSERT INTO requests(id,slug,board_id,title,description,moderation_state,public_state,created_at,updated_at)
  SELECT ?,'prior-request',id,'Previous idea','Earlier data','awaiting_review','unpublished',?,? FROM boards WHERE slug='internal-ideas'`)
  .bind(requestId, now, now).run()
 await applyD1Migrations(env.DB, migrations)

 const created = await call(path, definition, operator, 'POST')
 expect(created.status).toBe(201)
 const { id } = await created.json() as { id: string }
 const rankingPath = `${path}/${id}`
 const ranking = await (await call(rankingPath, undefined, operator)).json() as ScorecardRanking
 expect(ranking.rows).toEqual([expect.objectContaining({ id: requestId, weighted: null })])
 const rated = await call(`${rankingPath}/ideas?${new URLSearchParams({ idea: requestId })}`, { versionId: ranking.current.id, ratings: [3] }, operator, 'PUT')
 expect(rated.status, await rated.clone().text()).toBe(200)
 const saved = await (await call(rankingPath, undefined, operator)).json() as ScorecardRanking
 expect(saved.rows).toEqual([expect.objectContaining({ id: requestId, weighted: 60 })])

 const root = { table: 'requests', id: requestId }
 const preview = await call('/api/operator/data/erasure/preview', root, operator)
 expect(preview.status).toBe(200)
 const { planHash, counts } = await preview.json() as { planHash: string; counts: Record<string, number> }
 expect(counts.penny_scorecard_scores).toBe(1)
 const erased = await call('/api/operator/data/erasure', { ...root, planHash }, operator)
 expect(erased.status, await erased.clone().text()).toBe(200)
 const exported = await (await call('/api/operator/data/export', undefined, operator)).json() as { archive: Archive; journal: ErasureJournal }
 expect(exported.archive.tables.penny_scorecard_scores).toEqual([])
 expect(exported.archive.tables.penny_scorecard_versions).toHaveLength(1)
 expect(exported.journal.tombstones.some(row => row.table_name === 'penny_scorecard_scores')).toBe(true)
}}
])('$name', async ({run}) => { await run() })
