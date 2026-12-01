import { applyD1Migrations, reset } from 'cloudflare:test'
import { exports } from 'cloudflare:workers'
import { afterEach, expect, inject, it, vi } from 'vitest'
import { exportArchive } from '@/core/features/data/archive'
import { restoreArchive } from '@/core/features/data/operations'
import { unsubscribeUrl } from '@/core/features/notifications/unsubscribe'
import { call, env, messages, requester } from './support'
import { graph, provider, rows, runtime } from './notification-regression-fixture'
import { releaseGraph } from './release-fixture'
import { accepted, body, type ProviderMessage } from './subscription-fixture'
import type { CapturedRecipientPreview } from '@/core/features/releases/recipient-preview'

afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks()})

it.each([
 {name: '[NOTIFY-009] previews and publishes a one-time, quiet-hours release update', run: async()=>{
 await reset()
 await applyD1Migrations(env.DB,inject('migrations'))
 vi.useFakeTimers({toFake:['Date']})
 vi.setSystemTime(new Date(vi.getRealSystemTime()).setUTCHours(21,0,0,0))
 const requestGraph=await graph(1,true)
 const request=requestGraph.requests[0]
 const worker=exports.default as typeof exports.default&{scheduled(options:{scheduledTime:number;cron:string}):Promise<void>}
 const cron=()=>worker.scheduled({scheduledTime:Date.now(),cron:'* * * * *'})
 const linkedEvidence=async(requesterId:string)=>{
  const id=crypto.randomUUID(),pageUrl='https://support.example.test/conversation/'+id
  await accepted(call('/api/operator/browser-captures',{
   id,pageUrl,wording:'Private customer conversation',requestId:request.id,requesterId,
   observedAt:new Date().toISOString(),proxyVote:false,purgeDays:30,
  },requestGraph.operator),201)
  await accepted(call(`/api/operator/browser-captures/${id}/ready`,{},requestGraph.operator),202)
  return {id,pageUrl}
 }
 const contact=async(name:string,withEvidence=true)=>{
  const session=await requester(name),email=messages.at(-1)!.to
  const identity=(await env.DB.prepare('SELECT id AS addressId, requester_id AS requesterId FROM requester_addresses WHERE email=?').bind(email).first<{addressId:string;requesterId:string}>())!
  const capture=withEvidence?await linkedEvidence(identity.requesterId):null
  return {session,email,...identity,capture}
 }
 const directVoter=await contact('Customer who now votes directly',false)
 await accepted(call(`/api/operator/requests/${request.slug}/proxy-votes`,{requesterId:directVoter.requesterId,source:'Recorded interview'},requestGraph.operator))
 await accepted(call(`/api/public/requests/${request.slug}/vote`,{},directVoter.session),204)
 const g=await releaseGraph(1,true,requestGraph)
 await linkedEvidence(g.recipient.requesterId)
 const evidence=await contact('Captured customer'),muted=await contact('Muted customer'),unsubscribed=await contact('Unsubscribed customer')
 const lateMute=await contact('Customer who mutes after publication'),suppressed=await contact('Bounced customer')
 const removedSource=await contact('Customer whose source is removed after publication')
 await cron()
 const portalAuthor=await env.DB.prepare('SELECT a.email FROM requests r JOIN requester_addresses a ON a.requester_id=r.author_requester_id WHERE r.id=?').bind(request.id).first<string>('email')
 expect(portalAuthor).not.toBe(g.recipient.email)
 const mute=async(person:typeof muted,value:boolean)=>accepted(call('/api/public/requester/notifications',{muted:value},person.session,'PATCH'))
 await mute(muted,true)
 const unsubscribe=async(url:string)=>{
  const link=new URL(url)
  return accepted(call(link.pathname+link.search,{}))
 }
 await unsubscribe(await unsubscribeUrl(runtime(),unsubscribed,'all'))
 await mute(unsubscribed,false)
 await env.DB.prepare("UPDATE requester_addresses SET suppressed_at=? WHERE id=?").bind(new Date().toISOString(),suppressed.addressId).run()
 const proxyEmail='captured-proxy@example.test'
 const proxy=async(email:string)=>accepted(call(`/api/operator/requests/${request.slug}/proxy-votes`,{contact:{displayName:'Captured proxy',email},source:'Recorded interview'},g.operator))
 await proxy(proxyEmail)
 const endpoint=(slug=g.draft.slug)=>`/api/operator/releases/${slug}`
 const previewPath=(slug=g.draft.slug)=>`${endpoint(slug)}/captured-recipient-preview`
 const preview=async(slug?:string)=>{
  const response=await accepted(call(previewPath(slug),undefined,g.operator))
  expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  return response.json() as Promise<CapturedRecipientPreview>
 }
 const publish=(capturedRecipientPreview?:string,slug?:string)=>call(`${endpoint(slug)}/publish`,capturedRecipientPreview?{capturedRecipientPreview}:{},g.operator)
 const permissions=await rows('requester_update_permissions')
 const beforePreview=await preview()
 expect(beforePreview.emails).not.toContain(portalAuthor)
 expect(beforePreview.emails).not.toContain(directVoter.email)
 expect(beforePreview.emails).toEqual([evidence.email,lateMute.email,removedSource.email,proxyEmail].sort())
 expect((await call(previewPath(),undefined,g.person)).status).toBe(401)
 expect((await call(`${endpoint()}/publish`,{capturedRecipientPreview:beforePreview.token},{...g.operator,Origin:'https://foreign.test'})).status).toBe(403)
 await env.DB.prepare('DELETE FROM penny_mail_identity').run()
 const noAddress=await preview()
 expect(noAddress).toMatchObject({available:false,token:null,emails:[]})
 const refused=await accepted(publish(beforePreview.token!),422)
 expect(await refused.json()).toMatchObject({message:noAddress.reason})
 expect(await rows('release_recipient_snapshots')).toEqual([])
 expect(await rows('notification_outbox')).toEqual([])
 const postalAddress='1 Fixture Street'
 await accepted(call('/api/operator/settings/business',{companyName:'Test business',postalAddress,confirmPostalAddress:true},g.operator,'PUT'))
 const newEmail='new-captured-contact@example.test'
 // The request keeps one proxy contribution per person; a new contact can
 // appear after a preview and must be reviewed before sending.
 await proxy(newEmail)
 await accepted(publish(beforePreview.token!),409)
 expect(await rows('release_recipient_snapshots')).toEqual([])
 const current=await preview()
 expect(current.emails).toEqual([evidence.email,lateMute.email,removedSource.email,proxyEmail,newEmail].sort())
 await accepted(publish(current.token!))
 await accepted(publish(current.token!))
 await mute(lateMute,true)
 const removed=removedSource.capture!
 await accepted(call(`/api/operator/browser-captures/${removed.id}/check`,{pageUrl:removed.pageUrl,wording:'',status:404},g.operator))
 const audit=async(id:string)=>{
  const audits=(await rows('audit_entries')).filter(row=>row.entity_id===id&&row.action==='release.published')
  expect(audits).toEqual([expect.objectContaining({actor_type:'operator',actor_id:g.actor})])
  return JSON.parse(String(audits[0].details_json))
 }
 expect(await audit(g.draft.id)).toEqual({capturedContactOptIn:true,capturedRecipientCount:5,recipientCount:6})
 expect(await rows('requester_update_permissions')).toEqual(permissions)

 const sent=provider()
 await cron()
 expect(sent).toEqual([])
 vi.setSystemTime(Date.now()+15*60*60*1000)
 await cron()
 await cron()
 type Envelope = ProviderMessage & {headers:Record<string,string>}
 const mail=()=>sent.map(message=>message.body as unknown as Envelope)
 const recipients=()=>mail().map(message=>message.personalizations[0].to[0].email).sort()
 expect(recipients()).toEqual([g.recipient.email,evidence.email,proxyEmail,newEmail].sort())
 const captured=mail().find(message=>message.personalizations[0].to[0].email===evidence.email)!
 const text=body(captured)
 expect(text).toContain(g.input.body)
 expect(text).toContain('one-time update because you gave feedback')
 expect(text.endsWith(postalAddress)).toBe(true)
 expect(text).not.toContain('Private customer conversation')
 expect(captured.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
 const publicRelease=await accepted(call(`/api/public/releases/${g.draft.slug}`))
 expect(await publicRelease.text()).not.toContain(evidence.email)

 const corrected=await accepted(call(`${endpoint()}/corrections`,{
  expectedVersionId:g.draft.versionId,title:'Corrected release',body:'Updated public wording.',
 },g.operator),201)
 const correction=await corrected.json() as {versionId:string}
 const delivery=await accepted(call(`${endpoint()}/versions/${correction.versionId}/deliver`,{},g.operator))
 expect(await delivery.json()).toMatchObject({deliveryCounts:{queued:1}})
 await cron()
 expect(recipients()).toEqual([g.recipient.email,g.recipient.email,evidence.email,proxyEmail,newEmail].sort())

 await unsubscribe(captured.headers['List-Unsubscribe'].slice(1,-1))
 await mute(evidence,false)
 const proxyMessage=mail().find(message=>message.personalizations[0].to[0].email===proxyEmail)!
 await unsubscribe(proxyMessage.headers['List-Unsubscribe'].slice(1,-1))
 const next=await accepted(call('/api/operator/releases',{...g.input,title:'A separate improvement'},g.operator),201)
 const untouched=await next.json() as {id:string;slug:string}
 expect((await preview(untouched.slug)).emails).toEqual([newEmail])
 await accepted(publish(undefined,untouched.slug))
 expect(await audit(untouched.id)).toEqual({capturedContactOptIn:false,capturedRecipientCount:0,recipientCount:1})
 await cron()
 expect(recipients()).toEqual([g.recipient.email,g.recipient.email,g.recipient.email,evidence.email,proxyEmail,newEmail].sort())
 expect(await rows('requester_update_permissions')).toEqual(permissions)

 const archive=await exportArchive(env.DB,env.FILES)
 expect(archive.archive.tables.requester_addresses).toContainEqual(expect.objectContaining({
  id:evidence.addressId,captured_mail_unsubscribed_at:expect.any(String),
 }))
 expect(archive.archive.tables.notification_outbox).toContainEqual(expect.objectContaining({
  requester_id:evidence.requesterId,payload_json:JSON.stringify({capturedContact:1}),
 }))
 await reset()
 await applyD1Migrations(env.DB,inject('migrations'))
 expect((await restoreArchive(env.DB,env.FILES,archive.archive,archive.journal)).status).toBe('complete')
 const restored=await exportArchive(env.DB,env.FILES)
 for(const table of ['requester_addresses','release_recipient_snapshots','release_recipient_contexts','notification_outbox']){
  expect(restored.archive.tables[table],table).toEqual(archive.archive.tables[table])
 }
}},
 {name: '[BASE-OPS-002] preserves populated address and permission records across the opt-out upgrade and repeat', run: async()=>{
 await reset()
 const migrations=inject('migrations')
 const old=migrations.filter(migration=>migration.name<'0126')
 await applyD1Migrations(env.DB,old)
 const at=new Date().toISOString()
 const ids=['muted','unsubscribed','available']
 await env.DB.batch([
  ...ids.flatMap(id=>[
   env.DB.prepare('INSERT INTO requesters(id,display_name,created_at,updated_at) VALUES(?,?,?,?)').bind(id,id,at,at),
   env.DB.prepare('INSERT INTO requester_addresses(id,requester_id,email,created_at,updated_at) VALUES(?,?,?,?,?)').bind(id,id,`${id}@example.test`,at,at),
  ]),
  env.DB.prepare("INSERT INTO requester_notification_preferences(requester_id,muted_at,created_at,updated_at) VALUES('muted',?,?,?)").bind(at,at,at),
  env.DB.prepare("INSERT INTO requester_update_permissions(id,requester_id,requester_address_id,source,granted_at,revoked_at,created_at,updated_at) VALUES('subscription','unsubscribed','unsubscribed','subscription',?,?,?,?)").bind(at,at,at,at),
 ])
 const permissions=await rows('requester_update_permissions')
 const addresses=await rows('requester_addresses')
 await applyD1Migrations(env.DB,migrations)
 const expected=addresses.map(address=>({...address,captured_mail_unsubscribed_at:address.id==='available'?null:at}))
 expect(await rows('requester_addresses')).toEqual(expected)
 expect(await rows('requester_update_permissions')).toEqual(permissions)
 await applyD1Migrations(env.DB,migrations)
 expect(await rows('requester_addresses')).toEqual(expected)
 expect(await rows('requester_update_permissions')).toEqual(permissions)
}}
])('$name', async ({run}) => { await run() })
