import { applyD1Migrations, reset } from 'cloudflare:test'
import { expect, inject, it } from 'vitest'
import type { Archive, ErasureJournal } from '@/core/features/data/archive'
import { call, env, owner } from './support'

it('[AI-002] upgrades a populated inbox and keeps reviews private, idempotent and portable', async () => {
 const migrations=inject('migrations')
 await applyD1Migrations(env.DB,migrations.filter(migration=>migration.name<'0114'))
 let cookie=await owner()
 const json=async<T>(path:string,body?:unknown,status=200) => {
  const response=await call(path,body,cookie)
  expect(response.status,await response.clone().text()).toBe(status)
  return response.json() as Promise<T>
 }
 await json('/api/operator/boards',{slug:'ledger',name:'Ledger',visibility:'public'},201)
 const capture=(wording:string)=>json<{id:string}>('/api/operator/evidence',{sourceType:'interview',wording,observedAt:'2026-10-08T09:15:00Z'},201)
 const evidence=await capture('Ledger reconciliation export from interview'),other=await capture('Ledger reconciliation export from call')
 const request=async(title:string)=>json<{id:string;slug:string}>('/api/operator/requests',{title,description:'Proposed capability',boardSlug:'ledger'},201)
 const dismissed=await request('Ledger reconciliation export'),linked=await request('Ledger reconciliation'),unrelated=await request('Account approval')
 const priorRows=async()=>(await env.DB.batch(['requests','evidence_items','evidence_versions','oa_sessions','request_evidence_links'].map(table=>env.DB.prepare(`SELECT * FROM ${table} ORDER BY rowid`)))).map(result=>result.results)
 const before=await priorRows()
 await applyD1Migrations(env.DB,migrations)
 const ledger=async()=>(await env.DB.prepare('SELECT * FROM d1_migrations ORDER BY id').all()).results
 const applied=await ledger()
 await applyD1Migrations(env.DB,migrations)
 expect(await priorRows()).toEqual(before)
 expect(await ledger()).toEqual(applied)

 const path=`/api/operator/evidence/${evidence.id}/request-suggestions`
 const matches=(endpoint=path)=>json<{id:string}[]>(endpoint).then(rows=>rows.map(row=>row.id))
 const dismiss={decision:'dismiss',requestId:dismissed.id},link={decision:'link',requestId:linked.id}
 const actions=async()=>(await env.DB.prepare("SELECT action FROM audit_entries WHERE entity_id=? AND action IN ('evidence.linked','evidence.suggestion_dismissed') ORDER BY action").bind(evidence.id).all()).results
 expect(await matches()).toEqual([dismissed.id,linked.id])
 expect(await matches()).not.toContain(unrelated.id)
 expect((await call(path)).status).toBe(401)
 expect((await call(path,dismiss)).status).toBe(401)
 expect((await call(path,dismiss,{...cookie,Origin:'https://elsewhere.test'})).status).toBe(403)
 expect((await call(path,{...dismiss,auto:true},cookie)).status).toBe(400)
 expect((await call(path,{...link,requestId:unrelated.id},cookie)).status).toBe(409)
 expect(await actions()).toEqual([])
 await json(path,dismiss)
 await json(path,dismiss)
 expect((await call(path,{...dismiss,decision:'link'},cookie)).status).toBe(409)
 expect(await matches()).toEqual([linked.id])
 expect(await matches(`/api/operator/evidence/${other.id}/request-suggestions`)).toEqual([dismissed.id,linked.id])
 const linkPath=`/api/operator/evidence/${evidence.id}/links`
 expect(await json(linkPath)).toEqual([])
 const responses=await Promise.all([call(path,link,cookie),call(path,link,cookie)])
 expect(responses.map(response=>response.status)).toEqual([200,200])
 expect(await matches()).toEqual([])
 expect(await json(linkPath)).toEqual([{target:'request',targetId:linked.id,label:'Ledger reconciliation',stance:'supporting'}])
 expect(await actions()).toEqual([{action:'evidence.linked'},{action:'evidence.suggestion_dismissed'}])
 expect((await call(`/api/public/requests/${linked.slug}`)).status).toBe(404)
 expect(await env.DB.prepare('SELECT review_state FROM evidence_items WHERE id=?').bind(evidence.id).first('review_state')).toBe('unreviewed')
 for(const table of ['request_votes','notification_events','notification_outbox']){
  expect(await env.DB.prepare(`SELECT count(*) AS count FROM ${table}`).first('count')).toBe(0)
 }

 const archive=await json<{archive:Archive;journal:ErasureJournal}>('/api/operator/data/export')
 expect(archive.archive.tables.penny_evidence_suggestion_dismissals).toEqual([expect.objectContaining({evidence_id:evidence.id,request_id:dismissed.id})])
 expect(archive.archive.tables.request_evidence_contributions).toEqual([expect.objectContaining({evidence_id:evidence.id,request_id:linked.id})])
 await reset()
 await applyD1Migrations(env.DB,migrations)
 cookie=await owner()
 const finish=async(value:{status:string;operationId:string})=>{
  for(let step=0;step<80&&value.status!=='complete';step++){
   const response=await call(`/api/operator/data/operations/${value.operationId}/resume`,{},cookie)
   expect([200,202]).toContain(response.status)
   value=await response.json() as typeof value
  }
  expect(value.status).toBe('complete')
 }
 const restored=await call('/api/operator/data/import',archive,cookie)
 expect([200,202]).toContain(restored.status)
 await finish(await restored.json() as {status:string;operationId:string})
 expect(await matches()).toEqual([])
 const target={table:'evidence_items',id:evidence.id}
 const {planHash,counts}=await json<{planHash:string;counts:Record<string,number>}>('/api/operator/data/erasure/preview',target)
 expect(counts.penny_evidence_suggestion_dismissals).toBe(1)
 const erased=await call('/api/operator/data/erasure',{...target,planHash},cookie)
 expect([200,202],await erased.clone().text()).toContain(erased.status)
 await finish(await erased.json() as {status:string;operationId:string})
 expect((await call(path,undefined,cookie)).status).toBe(404)
 expect((await env.DB.prepare('SELECT * FROM penny_evidence_suggestion_dismissals').all()).results).toEqual([])
 expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])
})
