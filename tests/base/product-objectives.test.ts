import { applyD1Migrations } from 'cloudflare:test'
import { afterAll, beforeAll, expect, inject, it, vi } from 'vitest'
import { call, env } from './support'
import { graph } from './notification-regression-fixture'
import type { Archive } from '@/core/features/data/archive'
import type { ObjectiveCatalog } from '@/core/features/hierarchy/objectives/repository'
import type { ViewResult } from '@/core/features/prioritisation/repository'
import type { OperatorRoadmapCard } from '@/core/shared/api/operator'

const migration = '0129_product_objectives.sql'
const objectives = '/api/operator/hierarchy/objectives'
beforeAll(async () => { await applyD1Migrations(env.DB, inject('migrations').filter(entry => entry.name < migration)) })
afterAll(() => vi.restoreAllMocks())

it('[PRIO-006] applies an additive upgrade and keeps live objective links, edits and archive records private', async () => {
 const g = await graph(2)
 const json = async <T>(path:string, body?:unknown, method?:string, status=200): Promise<T> => {
  const response = await call(path, body, g.operator, method)
  expect(response.status, await response.clone().text()).toBe(status)
  return response.json() as Promise<T>
 }
 const create = (kind: string, name: string, parentId?: string) =>
  json<{id: string}>(`/api/operator/hierarchy/${kind}`, {name, parentId}, 'POST', 201)
 const product = await create('product', 'Harbor Platform')
 const component = await create('component', 'Reporting', product.id)
 const feature = await create('feature', 'Scheduled reports', component.id)
 const decision = await json<{id:string}>('/api/operator/decisions', {question:'Choose the reporting cadence'}, 'POST', 201)
 const item = '01J00000000000000000000001', now = new Date().toISOString()
 await env.DB.prepare("INSERT INTO roadmap_items(id,slug,title,summary,status,decision_id,created_at,updated_at) VALUES(?,?,'Reporting delivery','Private context','planned',?,?,?)")
  .bind(item,item,decision.id,now,now).run()
 await json(`/api/operator/hierarchy/feature/${feature.id}/link`, {kind:'request', targetId:g.requests[0].id, linked:true}, 'PUT')
 await json(`/api/operator/hierarchy/feature/${feature.id}/link`, {kind:'roadmap', targetId:item, linked:true}, 'PUT')
 const ownerId = (await env.DB.prepare('SELECT id FROM operators').first<string>('id'))!

 // Compare every previous table through the populated upgrade and the no-op retry.
 const previous = (await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name!='d1_migrations' ORDER BY name").all<{name:string}>()).results
 const snapshot = async () => (await env.DB.batch(previous.map(({name}) => env.DB.prepare(`SELECT * FROM "${name}" ORDER BY rowid`)))).map(result => result.results)
 const ledger = async () => (await env.DB.prepare('SELECT name FROM d1_migrations ORDER BY id').all<{name:string}>()).results.map(row => row.name)
 const before = await snapshot(), beforeLedger = await ledger()
 for (let attempt = 0; attempt < 2; attempt++) {
  await applyD1Migrations(env.DB, inject('migrations'))
  expect(await snapshot()).toEqual(before)
  expect(await ledger()).toEqual([...beforeLedger, migration])
 }

 const definition = {name:'Private retention objective', ownerId, startsOn:'2027-01-01', endsOn:'2027-03-31', keyResults:[{name:'Retention after trials', target:'97%'}]}
 const {id} = await json<{id:string}>(objectives, definition, 'POST', 201)
 expect((await json<ObjectiveCatalog>(objectives)).objectives).toMatchObject([{...definition,id,revision:1}])
 const path = `${objectives}/${id}`
 const link = (kind: string, targetId: string, linked = true) => json(`${path}/link`, {kind, targetId, linked}, 'PUT')
 const {id: view} = await json<{id:string}>('/api/operator/prioritisation', {name:'Request priorities'}, 'POST', 201)
 const filteredView = () => json<ViewResult>(`/api/operator/prioritisation/${view}?objective=${id}`)
 const roadmap = () => json<{items:OperatorRoadmapCard[];total:number}>(`/api/operator/roadmap?group=objective&objective=${id}`)
 expect((await filteredView()).rows).toEqual([])
 expect((await roadmap()).total).toBe(0)
 await link('feature', feature.id)
 expect((await filteredView()).rows.map(row => row.id)).toEqual([g.requests[0].id])
 const groupedView = (query: string) => json<ViewResult>(`/api/operator/prioritisation/${view}?group=objective${query}`)
 expect((await groupedView('')).objectiveIdsByRow).toEqual({[g.requests[0].id]: [id]})
 const groupedAndFiltered = await groupedView(`&objective=${id}`)
 expect(groupedAndFiltered.rows.map(row => row.id)).toEqual([g.requests[0].id])
 expect(groupedAndFiltered.objectiveIdsByRow).toEqual({[g.requests[0].id]: [id]})
 expect((await call(`/api/operator/prioritisation/${view}?group=unknown`, undefined, g.operator)).status).toBe(400)
 expect((await roadmap()).items).toMatchObject([{id:item,objectiveIds:[id]}])
 await link('decision', decision.id)
 await link('roadmap', item)
 await link('roadmap', item)
 const auditCount = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_entries WHERE entity_id=? AND action='objective.roadmap.linked'").bind(id).first('n')
 expect(auditCount).toBe(1)
 expect(await roadmap()).toMatchObject({total:1, items:[{id:item,objectiveIds:[id]}]})
 await link('feature', feature.id, false)
 await link('roadmap', item, false)
 expect((await filteredView()).rows).toEqual([])
 expect((await roadmap()).items).toMatchObject([{id:item,objectiveIds:[id]}])
 await link('feature', feature.id)
 await link('roadmap', item)

 const edited = {...definition, endsOn:'2027-04-30', keyResults:[], revision:1}
 await json(path, edited, 'PATCH')
 const current = await json<ObjectiveCatalog>(objectives)
 expect(current.objectives).toMatchObject([{...edited,id,revision:2,links:{feature:[feature.id],decision:[decision.id],roadmap:[item]}}])
 expect((await call(path, edited, g.operator, 'PATCH')).status).toBe(409)
 expect((await call(objectives, {...definition, endsOn:'2026-12-30'}, g.operator)).status).toBe(400)
 expect((await call(objectives, {...definition, keyResults:[{name:'Retention'}]}, g.operator)).status).toBe(400)
 expect((await call(objectives, {...definition, ownerId:item}, g.operator)).status).toBe(422)
 expect((await call(`${path}/link`, {kind:'feature',targetId:item,linked:true}, g.operator, 'PUT')).status).toBe(404)
 expect((await call(path, {...edited,revision:2}, {...g.operator,Origin:'https://foreign.test'}, 'PATCH')).status).toBe(403)
 for (const headers of [{},g.person]) {
  expect((await call(objectives, undefined, headers)).status).toBe(401)
  expect((await call(`${path}/link`, {kind:'decision',targetId:decision.id,linked:false}, headers, 'PUT')).status).toBe(401)
 }
 await env.DB.exec("CREATE TRIGGER reject_objective_audit BEFORE INSERT ON audit_entries WHEN NEW.entity_type='objective' BEGIN SELECT RAISE(ABORT,'no audit'); END")
 try {
  expect((await call(path, {...edited,revision:2,name:'Unrecorded edit'}, g.operator, 'PATCH')).status).toBe(503)
  expect((await call(`${path}/link`, {kind:'decision',targetId:decision.id,linked:false}, g.operator, 'PUT')).status).toBe(503)
 } finally { await env.DB.exec('DROP TRIGGER reject_objective_audit') }
 expect(await json<ObjectiveCatalog>(objectives)).toEqual(current)
 const {archive} = await json<{archive:Archive}>('/api/operator/data/export')
 expect(archive.tables.penny_objectives).toMatchObject([{id,owner_id:ownerId,ends_on:edited.endsOn,key_results_json:'[]'}])
 expect(archive.tables.penny_objective_features).toEqual([{objective_id:id,feature_id:feature.id}])
 expect(archive.tables.penny_objective_decisions).toEqual([{objective_id:id,decision_id:decision.id}])
 expect(archive.tables.penny_objective_roadmap_items).toEqual([{objective_id:id,roadmap_item_id:item}])
 expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])
 expect((await call('/api/auth/sign-out', {}, g.operator)).status).toBe(204)
 expect((await call('/api/operator/objectives', undefined, g.operator)).status).toBe(401)
})
