import { applyD1Migrations,reset } from 'cloudflare:test'
import type {Archive,ErasureJournal} from '../../src/core/features/data/archive'
import { afterEach,beforeEach,expect,inject,it,vi } from 'vitest'
import { call,env,mockMail,owner,requester } from './support'
import { assign,capture,catalog,good,peer } from './ownership-fixture'
import { drainAging,agingSummary } from '../../src/core/features/triage/reminders'
import type { AgingSummary } from '../../src/core/features/triage/reminders'
beforeEach(async()=>{await reset();mockMail()})
afterEach(()=>vi.restoreAllMocks())
async function setup(){await applyD1Migrations(env.DB,inject('migrations'));const cookie=await owner(),self=(await catalog(cookie)).operators[0];await good('/api/operator/boards',{slug:'follow-up',name:'Follow up',visibility:'public',moderationMode:'hold'},cookie,'POST',201);await assign('boards','follow-up',self.id,cookie);return {cookie,self}}
it("[TRIAGE-002] triage aging survives upgrades and archives and clears attention when work moves",async()=>{
 // Send reminders once per age step and clear stale work on response or status change.
 {
  const {cookie,self}=await setup(),{request,evidence}=await capture(cookie,'follow-up','Scheduled finance exports')
  await good(`/api/operator/moderation/${request.slug}`,{verdict:'approved',title:'Scheduled finance exports',description:'Finance needs a monthly file',boardSlug:'follow-up',displayName:'Product'},cookie)
  const identity=await requester('Finance lead'),comment=await good(`/api/public/requests/${request.slug}/comments`,{body:'When can finance try this?'},identity,'POST',201)
  const since='2026-08-01T00:00:00.000Z',week='2026-08-08T01:00:00.000Z'
  await env.DB.batch([env.DB.prepare('UPDATE requests SET published_at=? WHERE id=?').bind(since,request.id),env.DB.prepare('UPDATE evidence_items SET created_at=? WHERE id=?').bind(since,evidence.id),env.DB.prepare('UPDATE request_comments SET created_at=? WHERE id=?').bind(since,comment.id)])
  await drainAging(env.DB,week);await drainAging(env.DB,week)
  let summary=await agingSummary(env.DB,self.id,week)
  expect(summary.counts).toEqual({inbox:1,comment:1,response:1,stale:0});expect(summary.reminders).toHaveLength(3)
  await drainAging(env.DB,'2026-08-15T01:00:00.000Z')
  expect(await env.DB.prepare('SELECT count(*) n FROM penny_triage_reminders').first<number>('n')).toBe(6)
  const until=new Date(Date.now()+7*86400000).toISOString()
  await good(`/api/operator/triage/evidence/${evidence.id}/snooze`,{until},cookie,'PATCH')
  const read=await good<AgingSummary>('/api/operator/triage',undefined,cookie)
  expect(read.snoozed.map(item=>item.id)).toEqual([evidence.id]);expect(read.items.some(item=>item.id===evidence.id)).toBe(false)
  expect((await good<{items:{id:string}[]}>('/api/operator/evidence?unreviewed=true',undefined,cookie)).items.some(item=>item.id===evidence.id)).toBe(false)
  expect((await agingSummary(env.DB,self.id,new Date(Date.parse(until)+1).toISOString())).counts.inbox).toBe(1)
  await good(`/api/operator/triage/evidence/${evidence.id}/snooze`,{until:null},cookie,'PATCH')
  await good(`/api/operator/requests/${request.slug}/comments`,{body:'We are reviewing the finance workflow.'},cookie,'POST',201)
  summary=await agingSummary(env.DB,self.id)
  expect(summary.counts.comment).toBe(0);expect(summary.counts.response).toBe(0)
  await good(`/api/operator/requests/${request.slug}/status-updates`,{status:'planned'},cookie)
  await env.DB.prepare('UPDATE requests SET direct_status_changed_at=? WHERE id=?').bind(since,request.id).run()
  await env.DB.prepare('UPDATE penny_triage_status_clock SET since_at=? WHERE request_id=?').bind(since,request.id).run()
  await drainAging(env.DB,'2026-08-29T01:00:00.000Z');await drainAging(env.DB,'2026-08-29T01:00:00.000Z')
  expect((await agingSummary(env.DB,self.id,'2026-08-29T01:00:00.000Z')).counts.stale).toBe(1)
  expect(await env.DB.prepare("SELECT count(*) n FROM penny_triage_reminders WHERE kind='stale'").first<number>('n')).toBe(1)
  await good(`/api/operator/requests/${request.slug}/status-updates`,{status:'planned',body:'The finance workflow is still planned.'},cookie)
  expect((await good<AgingSummary>('/api/operator/triage',undefined,cookie)).counts.stale).toBe(1)
  await good(`/api/operator/requests/${request.slug}/status-updates`,{status:'in_progress'},cookie)
  expect((await good<AgingSummary>('/api/operator/triage',undefined,cookie)).counts.stale).toBe(0)
  expect((await good<AgingSummary>('/api/operator/triage',undefined,cookie)).reminders.some(item=>item.kind==='stale')).toBe(false)
  const decision=await good('/api/operator/decisions',{question:'How should finance exports be delivered?',ownerOperatorId:self.id},cookie,'POST',201)
  const a=await good(`/api/operator/decisions/${decision.id}/bets`,{title:'Schedule exports',summary:'Generate files monthly',urgency:'Next review',deliveryShape:'Small release',successMeasure:'No manual report assembly'},cookie,'POST',201)
  await good(`/api/operator/decisions/${decision.id}/bets`,{title:'Improve manual downloads',summary:'Keep an on-demand workflow',urgency:'Next review',deliveryShape:'Small release',successMeasure:'Fewer manual steps'},cookie,'POST',201)
  await good(`/api/operator/evidence/${evidence.id}/links`,{target:'bet',targetId:a.id,stance:'supporting'},cookie,'PUT')
  const committed=await good('/api/operator/decisions/'+decision.id+'/commit',{selectedCandidateBetId:a.id,rationale:'Finance confirmed a monthly schedule.',ownerOperatorId:self.id,confidence:'medium',reviewAt:'2027-01-01'},cookie)
  await good(`/api/operator/roadmap/${committed.itemId}/approve`,{publicTitle:'Monthly finance exports',publicSummary:'Deliver a CSV each month.',boardSlug:'follow-up',requestIds:[request.id]},cookie)
  await env.DB.prepare('UPDATE penny_triage_status_clock SET since_at=? WHERE request_id=?').bind(since,request.id).run()
  expect((await good<AgingSummary>('/api/operator/triage',undefined,cookie)).counts.stale).toBe(1)
  await good(`/api/operator/roadmap/${committed.itemId}/move`,{status:'in_progress',reason:'Engineering started the scheduled job.',idempotencyKey:crypto.randomUUID()},cookie)
  expect((await good<AgingSummary>('/api/operator/triage',undefined,cookie)).counts.stale).toBe(0)
  expect((await call('/api/operator/triage',undefined,identity)).status).toBe(401)
  expect((await call('/api/operator/triage/settings',{inbox_days:1},cookie,'PATCH')).status).toBe(400)
  expect(JSON.stringify(await good(`/api/public/requests/${request.slug}`))).not.toMatch(/ageStep|reminder|snooze|ownerId/)
 }
 // Apply settings on populated history and preserve snooze custody through archive and erase.
 {
  await reset();mockMail()
  const migrations=inject('migrations') as {name:string}[],cut=migrations.findIndex(m=>m.name.startsWith('0075_'))
  await applyD1Migrations(env.DB,migrations.slice(0,cut) as never)
  let cookie=await owner();await good('/api/operator/boards',{slug:'follow-up',name:'Follow up',visibility:'public',moderationMode:'hold'},cookie,'POST',201)
  const {request,evidence}=await capture(cookie,'follow-up'),before=await env.DB.prepare('SELECT * FROM requests WHERE id=?').bind(request.id).first()
  await applyD1Migrations(env.DB,migrations as never);await applyD1Migrations(env.DB,migrations as never)
  expect(await env.DB.prepare('SELECT * FROM requests WHERE id=?').bind(request.id).first()).toEqual(before)
  const other=await peer(cookie)
  const settings={inbox_days:2,comment_days:3,response_days:4,under_review_days:5,planned_days:6,in_progress_days:7}
  expect((await call('/api/operator/triage/settings',settings,other.cookie,'PATCH')).status).toBe(403)
  expect((await call('/api/operator/triage/settings',settings,{...cookie,Origin:'https://elsewhere.test'},'PATCH')).status).toBe(403)
  await good('/api/operator/triage/settings',settings,cookie,'PATCH');expect(await good('/api/operator/triage/settings',undefined,cookie)).toMatchObject(settings)
  const until=new Date(Date.now()+86400000).toISOString();await good(`/api/operator/triage/evidence/${evidence.id}/snooze`,{until},cookie,'PATCH')
  const archive=await good<{archive:Archive;journal:ErasureJournal}>('/api/operator/data/export',undefined,cookie)
  expect(archive.archive.tables.penny_evidence_snoozes).toHaveLength(1)
  await reset();await applyD1Migrations(env.DB,migrations as never);cookie=await owner()
  let restored=await good<{status:string;operationId:string}>('/api/operator/data/import',archive,cookie,'POST',[200,202])
  for(let step=0;step<80&&restored.status!=='complete';step++)restored=await good(`/api/operator/data/operations/${restored.operationId}/resume`,{},cookie,'POST',[200,202])
  expect(restored.status).toBe('complete')
  expect(await good('/api/operator/triage/settings',undefined,cookie)).toMatchObject(settings)
  expect((await good<AgingSummary>('/api/operator/triage',undefined,cookie)).snoozed.map(item=>item.id)).toEqual([evidence.id])
  const target={table:'evidence_items',id:evidence.id},preview=await good<{planHash:string}>('/api/operator/data/erasure/preview',target,cookie)
  await good('/api/operator/data/erasure',{...target,planHash:preview.planHash},cookie)
  expect(await env.DB.prepare('SELECT * FROM penny_evidence_snoozes').all()).toMatchObject({results:[]})
  expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])
 }
})
