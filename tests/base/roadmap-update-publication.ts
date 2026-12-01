import {expect,inject,vi} from 'vitest'
import {call,env,owner,requester} from './support'
import {releaseGraph} from './release-fixture'
import {applyD1Migrations,createScheduledController,reset} from 'cloudflare:test'
import {runNotificationSchedule} from '@/core/features/notifications/scheduled'
import {createPennyRuntime} from '@/core/app/runtime'
import {providerMessages} from './provider-messages'
import type {RequestContext} from '@/core/features/requests/operator-context'
import type {PublicRequestDetail} from '@/core/shared/api/public'
import type {Archive,ErasureJournal} from '@/core/features/data/archive'
import {json} from './decision-loop-fixture'

/** The real publication route fans out history and one coalesced follower email. */
export async function proveRoadmapPublication(){
 // Keep daylight delivery deterministic without aging sessions past D1's real-time fence.
 vi.setSystemTime(new Date(vi.getRealSystemTime()).setUTCHours(9,0,0,0))
 try{
 const g=await releaseGraph(4),mapped=g.requests.slice(0,2),controls=g.requests.slice(2)
 await env.DB.prepare("UPDATE roadmap_request_mappings SET approved_at=NULL WHERE roadmap_item_id='release-item' AND request_id=?").bind(controls[0].id).run()
 await env.DB.prepare("DELETE FROM roadmap_request_mappings WHERE roadmap_item_id='release-item' AND request_id=?").bind(controls[1].id).run()
 const muted=await requester('synthetic-penny-muted-follower')
 for(const r of mapped)expect((await call(`/api/public/requests/${r.slug}/follow`,{},muted)).status).toBe(204)
 expect((await call('/api/public/requester/notifications',{muted:true},muted,'PATCH')).status).toBe(200)
 const detail=(slug:string)=>json<PublicRequestDetail>(call(`/api/public/requests/${slug}`))
 const histories=async()=>Promise.all(g.requests.map(async r=>(await detail(r.slug)).statusUpdates))
 expect(await histories()).toEqual([[],[],[],[]])
 async function publishMove(status:string){
  expect((await call('/api/operator/roadmap/release-item/move',{status,reason:'synthetic-penny-publication',idempotencyKey:crypto.randomUUID()},g.operator)).status).toBe(200)
  const draft=await env.DB.prepare('SELECT id,body FROM roadmap_update_versions WHERE published_at IS NULL AND discarded_at IS NULL ORDER BY version_number DESC LIMIT 1').first<{id:string;body:string}>()
  expect(draft).not.toBeNull()
  const path=`/api/operator/roadmap-updates/${draft!.id}/publish`
  expect((await call(path,{},g.operator)).status).toBe(200)
  return {...draft!,path}
 }
 const first=await publishMove('in_progress')
 const firstHistories=await histories()
 expect(firstHistories).toEqual([[expect.objectContaining({body:first.body})],[expect.objectContaining({body:first.body})],[],[]])
 const intents=()=>env.DB.prepare('SELECT i.requester_id,i.address_id,e.roadmap_update_version_id FROM notification_intents i JOIN notification_events e ON e.id=i.event_id WHERE e.roadmap_update_version_id IS NOT NULL ORDER BY e.roadmap_update_version_id,i.requester_id').all()
 expect((await intents()).results).toEqual([{requester_id:g.recipient.requesterId,address_id:g.recipient.addressId,roadmap_update_version_id:first.id}])
 const original=await detail(mapped[0].slug),update=original.statusUpdates[0],intentsBeforeEdit=(await intents()).results
 const contextPath=`/api/operator/requests/${mapped[0].slug}/context`
 expect((await json<RequestContext>(call(contextPath,undefined,g.operator))).publishedStatusUpdates)
  .toEqual([{id:update.id,status:update.status,body:update.body,publishedAt:update.publishedAt}])
 const editPath=(slug:string)=>`/api/operator/requests/${slug}/status-updates/${update.id}`
 const corrected='The rollout now starts with two teams.'
 expect((await call(editPath(mapped[1].slug),{body:corrected},g.operator,'PATCH')).status).toBe(404)
 await json(call(editPath(mapped[0].slug),{body:corrected},g.operator,'PATCH'))
 await json(call(editPath(mapped[0].slug),{body:corrected},g.operator,'PATCH'))
 expect(await detail(mapped[0].slug)).toEqual({...original,statusUpdates:[{...update,body:corrected}]})
 expect((await detail(mapped[1].slug)).statusUpdates).toEqual(firstHistories[1])
 expect((await json<RequestContext>(call(contextPath,undefined,g.operator))).publishedEdits)
  .toEqual([expect.objectContaining({subject:'Status update',subjectId:update.id,previousBody:first.body,editor:'Owner'})])
 expect((await intents()).results).toEqual(intentsBeforeEdit)
 const second=await publishMove('planned')
 expect((await intents()).results).toEqual([first.id,second.id].sort().map(id=>({requester_id:g.recipient.requesterId,address_id:g.recipient.addressId,roadmap_update_version_id:id})))
 const bindings={...env,WORKSPACE_TIMEZONE:'UTC'},capture=providerMessages(createPennyRuntime(bindings))!
 const priorMail=await capture.list(),before=priorMail.length
 const newMail=async()=>(await capture.list()).filter(row=>!priorMail.some(prior=>prior.id===row.id))
 const cron=()=>runNotificationSchedule(createScheduledController({scheduledTime:Date.now(),cron:'* * * * *'}),bindings)
 await cron()
 expect((await capture.list()).length).toBe(before)
 vi.setSystemTime(Date.now()+60_001)
 await cron()
 const delivered=await newMail()
 expect(delivered.map(row=>row.message.to)).toEqual([[g.recipient.email]])
 expect(delivered[0].message.text).toEqual(expect.stringContaining(first.body))
 expect(delivered[0].message.text).toEqual(expect.stringContaining(second.body))
 const beforeRepeat={histories:await histories(),intents:(await intents()).results}
 const repeat=await call(first.path,{},g.operator)
 expect(repeat.status).toBe(409)
 expect(await repeat.json()).toMatchObject({message:expect.any(String)})
 await cron()
 expect({histories:await histories(),intents:(await intents()).results,mail:await newMail()}).toEqual({...beforeRepeat,mail:delivered})

 const finalBody='The rollout begins with two finance teams.'
 await json(call(editPath(mapped[0].slug),{body:finalBody},g.operator,'PATCH'))
 const finalHistories=await histories()
 expect(finalHistories[0]).toContainEqual({...update,body:finalBody})
 const exported=await json<{archive:Archive;journal:ErasureJournal}>(call('/api/operator/data/export',undefined,g.operator))
 const edits=exported.archive.tables.penny_published_roadmap_edits
 expect(edits).toHaveLength(2)
 expect(edits).toEqual(expect.arrayContaining([
  expect.objectContaining({history_id:update.id,version_number:1,previous_body:first.body,body:corrected}),
  expect.objectContaining({history_id:update.id,version_number:2,previous_body:corrected,body:finalBody}),
 ]))
 await reset()
 await applyD1Migrations(env.DB,inject('migrations'))
 const restored=await owner({timezone:'UTC'})
 expect(await json(call('/api/operator/data/import',exported,restored))).toMatchObject({status:'complete'})
 expect(await histories()).toEqual(finalHistories)
 const roundTrip=await json<{archive:Archive}>(call('/api/operator/data/export',undefined,restored))
 expect(roundTrip.archive.tables.penny_published_roadmap_edits).toEqual(edits)
 }finally{vi.useRealTimers()}
}
