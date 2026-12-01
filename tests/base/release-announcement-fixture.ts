import { expect } from 'vitest'
import { call, env } from './support'
import type { releaseGraph } from './release-fixture'
import { rows } from './notification-regression-fixture'
import type { providerMessages } from './provider-messages'

async function json<T>(response:Response,status=200):Promise<T>{
 expect(response.status,await response.clone().text()).toBe(status)
 return response.json() as Promise<T>
}

export const announcementSubscriberNames=['First announcement subscriber','Second announcement subscriber','Former announcement subscriber']

export async function proveAnnouncementDelivery(
 g:Awaited<ReturnType<typeof releaseGraph>>,
 subscribers:Record<string,string>[],
 cron:()=>Promise<void>,
 capture:ReturnType<typeof providerMessages>,
){
 const subscription='/api/public/updates/subscription'
 for(const subscriber of subscribers)await json(await call(subscription,{subscribed:true},subscriber,'PATCH'))
 await json(await call(subscription,{subscribed:false},subscribers[2],'PATCH'))
 await json(await call('/api/public/requester/notifications',{muted:false},g.person,'PATCH'))
 const addresses=await env.DB.prepare(`SELECT a.email FROM requester_addresses a JOIN requesters r ON r.id=a.requester_id
  WHERE r.display_name IN (?,?) ORDER BY a.email`).bind(...announcementSubscriberNames.slice(0,2)).all<{email:string}>()
 const expectedEmails=addresses.results.map(a=>a.email)
 expect(expectedEmails).toHaveLength(2)

 const label=await json<{id:string}>(await call('/api/operator/releases/labels',{name:'Service notices'},g.operator),201)
 const input={...g.input,title:'New support hours',body:'Support now opens an hour earlier.',labelIds:[label.id],tagIds:[],targetIds:[]}
 const draft=async(body:typeof input&{notifySubscribers?:boolean})=>json<{id:string;slug:string;versionId:string}>(await call('/api/operator/releases',body,g.operator),201)
 const announcement=await draft(input)
 const publicPath=`/api/public/releases/${announcement.slug}`
 const publishPath=`/api/operator/releases/${announcement.slug}/publish`
 expect((await call(publicPath)).status).toBe(404)
 expect((await call(publishPath,{},subscribers[0])).status).toBe(401)
 expect((await call(publishPath,{}, {...g.operator,Origin:'https://foreign.test'})).status).toBe(403)
 const beforeMail=new Set((await capture.list()).map(message=>message.id))
 const results=await Promise.all([call(publishPath,{},g.operator),call(publishPath,{},g.operator)])
 for(const result of results)expect(await json(result)).toEqual({id:announcement.id,versionId:announcement.versionId})
 expect(await json(await call(publicPath))).toMatchObject({title:input.title,body:input.body,hasOutcomeTargets:false,labels:[{id:label.id,name:'Service notices'}]})
 expect(await json(await call(publicPath+'/outcomes',undefined,subscribers[0]))).toEqual({prompt:'',targets:[]})
 expect((await call(publicPath+'/outcomes',{targetId:g.input.targetIds[0],outcome:'adopted'},subscribers[0])).status).toBe(404)
 const deliveries=(await rows('notification_outbox')).filter(row=>row.subject_id===announcement.versionId)
 expect(deliveries).toHaveLength(2)
 for(const delivery of deliveries)expect(delivery).toMatchObject({delivery_state:'queued',attempt_count:0})
 const snapshots=(await rows('release_recipient_snapshots')).filter(row=>row.release_version_id===announcement.versionId)
 expect(snapshots.map(row=>row.recipient_email).sort()).toEqual(expectedEmails)
 expect(snapshots.every(row=>row.request_id===null)).toBe(true)

 const silent=await draft({...input,title:'Support calendar published',notifySubscribers:false})
 const silentPath=`/api/operator/releases/${silent.slug}`
 await json(await call(silentPath,{...input,title:'Support calendar published'},g.operator,'PATCH'))
 expect(await json(await call(silentPath,undefined,g.operator))).toMatchObject({notifySubscribers:false})
 await json(await call(silentPath+'/publish',{},g.operator))
 expect(await json(await call(`/api/public/releases/${silent.slug}`))).toMatchObject({title:'Support calendar published'})
 const sealed=await rows('release_recipient_snapshots'),queued=await rows('notification_outbox')
 expect(sealed.filter(row=>row.release_version_id===silent.versionId)).toEqual([])
 expect(queued.filter(row=>row.subject_id===silent.versionId)).toEqual([])
 const corrected=await json<{versionId:string}>(await call(silentPath+'/corrections',{
  expectedVersionId:silent.versionId,title:'Updated support calendar',body:input.body,
 },g.operator),201)
 expect(await json(await call(`/api/public/releases/${silent.slug}`))).toMatchObject({
  title:'Updated support calendar',versionNumber:2,hasOutcomeTargets:false,labels:[{id:label.id,name:'Service notices'}],
 })
 expect(await json(await call(silentPath+'/versions',undefined,g.operator))).toMatchObject([
  {id:corrected.versionId,outcomePrompt:''},{id:silent.versionId,outcomePrompt:''},
 ])
 await Promise.all([cron(),cron()])
 const mail=await capture.list(),sent=mail.filter(message=>!beforeMail.has(message.id))
 expect(sent.map(message=>message.message.to).sort()).toEqual(expectedEmails.map(email=>[email]))
 expect(sent.map(message=>message.message.deliveryId).sort()).toEqual(deliveries.map(row=>row.id).sort())
 for(const {message} of sent){
  expect(message.subject).toBe(input.title)
  expect(message.text.includes(input.body),'mail includes published wording').toBe(true)
  expect(message.text.includes(`/portal/updates/${announcement.slug}`),'mail links to the announcement').toBe(true)
  expect(message.text.includes('/portal/feedback/'),'mail has no request context').toBe(false)
 }
 await json(await call(publishPath,{},g.operator))
 await json(await call(silentPath+'/publish',{},g.operator))
 await cron()
 expect((await capture.list()).map(message=>message.id)).toEqual(mail.map(message=>message.id))
 expect(await rows('release_recipient_snapshots')).toEqual(sealed)
 expect((await rows('notification_outbox')).map(row=>row.id)).toEqual(queued.map(row=>row.id))
 await json(await call('/api/public/requester/notifications',{muted:true},g.person,'PATCH'))
}
