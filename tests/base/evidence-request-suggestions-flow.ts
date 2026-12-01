import { applyD1Migrations, reset } from 'cloudflare:test'
import { expect, inject, vi } from 'vitest'
import type { Archive, ErasureJournal } from '@/core/features/data/archive'
import { explicitConsentBoard } from './explicit-consent-board'
import { call, env, mockMail, owner, requester } from './support'

async function readJson<T>(pending:Promise<Response>,status=200):Promise<T> {
 const response=await pending
 expect(response.status,await response.clone().text()).toBe(status)
 return response.json() as Promise<T>
}

async function finishDataOperation(response:Response,cookie:Record<string,string>) {
 expect([200,202],await response.clone().text()).toContain(response.status)
 let value=await response.json() as {status:string;operationId:string}
 for(let step=0;step<80&&value.status!=='complete';step++){
  const next=await call(`/api/operator/data/operations/${value.operationId}/resume`,{},cookie)
  expect([200,202],await next.clone().text()).toContain(next.status)
  value=await next.json() as typeof value
 }
 expect(value.status).toBe('complete')
}

export async function proveSuggestionReview() {
 await reset()
 const migrations=inject('migrations')
 const next=migrations.find(migration=>migration.name.endsWith('_evidence_suggestion_dismissals.sql'))!
 await applyD1Migrations(env.DB,migrations.filter(migration=>migration.name<next.name))
 let cookie=await owner()
 const json=<T>(path:string,body?:unknown,status=200) =>readJson<T>(call(path,body,cookie),status)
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
 await finishDataOperation(await call('/api/operator/data/import',archive,cookie),cookie)
 expect(await matches()).toEqual([])
 expect(await json(linkPath)).toEqual([{target:'request',targetId:linked.id,label:'Ledger reconciliation',stance:'supporting'}])
 expect((await env.DB.prepare('SELECT * FROM penny_evidence_suggestion_dismissals').all()).results).toEqual(archive.archive.tables.penny_evidence_suggestion_dismissals)
 const target={table:'evidence_items',id:evidence.id}
 const {planHash,counts}=await json<{planHash:string;counts:Record<string,number>}>('/api/operator/data/erasure/preview',target)
 expect(counts.penny_evidence_suggestion_dismissals).toBe(1)
 await finishDataOperation(await call('/api/operator/data/erasure',{...target,planHash},cookie),cookie)
 expect((await call(path,undefined,cookie)).status).toBe(404)
 expect((await env.DB.prepare('SELECT * FROM penny_evidence_suggestion_dismissals').all()).results).toEqual([])
 expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])

}

export async function proveFullWordingMatch() {
 await reset()
 await applyD1Migrations(env.DB,inject('migrations'))
 const cookie=await owner()
 await readJson(call('/api/operator/boards',{slug:'research',name:'Research',visibility:'internal'},cookie),201)
 const {id:requestId}=await readJson<{id:string}>(call('/api/operator/requests',{title:'Reconciliation audit',description:'Trace changes in the ledger',boardSlug:'research'},cookie),201)
 const wording=Array.from({length:110},(_,index)=>`Customer${index}`).join(' ')+' Reconciliation audit'
 const {id}=await readJson<{id:string}>(call('/api/operator/evidence',{sourceType:'interview',wording,observedAt:'2026-10-08T09:15:00Z'},cookie),201)
 const path=`/api/operator/evidence/${id}/request-suggestions`
 expect(await readJson(call(path,undefined,cookie))).toEqual([{id:requestId,title:'Reconciliation audit',matchedTerms:['reconciliation','audit']}])
 await readJson(call(path,{requestId,decision:'link'},cookie))

}

export async function proveSuggestionCustody() {
 await reset()
 await applyD1Migrations(env.DB,inject('migrations'))
 mockMail()
 try{
  const cookie=await owner(),person=await requester()
  await readJson(call('/api/operator/boards',{slug:'portal',name:'Portal feedback',visibility:'public',moderationMode:'hold'},cookie),201)
  await explicitConsentBoard('portal',(path,method,body)=>call(path,body,cookie,method))
  const submit=async(title:string,description:string)=>{
   const {slug}=await readJson<{slug:string}>(call('/api/public/requests',{title,description,boardSlug:'portal',idempotencyKey:crypto.randomUUID()},person),201)
   const keys=await env.DB.prepare('SELECT k.request_id AS requestId,k.evidence_id AS evidenceId FROM request_submission_keys k JOIN requests r ON r.id=k.request_id WHERE r.slug=?').bind(slug).first<{requestId:string;evidenceId:string}>()
   return {slug,...keys!}
  }
  const source=await submit('Workspace exports with labels','I need labels in my workspace exports.')
  const target=await submit('Scheduled workspace exports','I need these to arrive early on Mondays.')
  const path=`/api/operator/evidence/${source.evidenceId}/request-suggestions`
  expect((await call(path,undefined,person)).status).toBe(401)
  expect(await readJson(call(path,undefined,cookie))).toEqual([expect.objectContaining({id:target.requestId})])
  await readJson(call(path,{requestId:target.requestId,decision:'link'},cookie))
  expect((await call(`/api/public/requests/${target.slug}/withdraw`,{},person)).status).toBe(204)
  const withdrawn=(id:string)=>env.DB.prepare('SELECT withdrawn_at FROM evidence_items WHERE id=?').bind(id).first('withdrawn_at')
  expect(await withdrawn(target.evidenceId)).toBeTruthy()
  expect.soft(await withdrawn(source.evidenceId)).toBeNull()
  const erase={table:'requests',id:target.requestId}
  const {counts,planHash,blockedCopies}=await readJson<{counts:Record<string,number>;planHash:string;blockedCopies:unknown[]}>(call('/api/operator/data/erasure/preview',erase,cookie))
  expect(counts.evidence_items).toBe(1)
  expect(blockedCopies).toEqual([])
  await finishDataOperation(await call('/api/operator/data/erasure',{...erase,planHash},cookie),cookie)
  expect(await env.DB.prepare('SELECT id FROM evidence_items WHERE id IN (?,?)').bind(source.evidenceId,target.evidenceId).all()).toMatchObject({results:[{id:source.evidenceId}]})
 }finally{vi.restoreAllMocks()}

}
