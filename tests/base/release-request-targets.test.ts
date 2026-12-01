import { applyD1Migrations,createScheduledController,reset } from 'cloudflare:test'
import { afterEach,beforeEach,expect,inject,it,vi } from 'vitest'
import { call,env,mockMail,owner,requester } from './support'
import { body,graph as subscriptionGraph } from './subscription-fixture'
import { graph,rows,time } from './notification-regression-fixture'
import { releaseGraph } from './release-fixture'
import { runNotificationSchedule } from '@/core/features/notifications/scheduled'
import type { Archive,ErasureJournal } from '@/core/features/data/archive'
import type { RequesterReleaseOutcomes,ReleaseOutcomeReport } from '@/core/features/releases/outcomes'

beforeEach(async()=>{await reset();await applyD1Migrations(env.DB,inject('migrations'));mockMail()})
afterEach(()=>vi.restoreAllMocks())

async function json<T=unknown>(response:Response,status=200):Promise<T>{
 expect(response.status,await response.clone().text()).toBe(status)
 return response.json() as Promise<T>
}
async function draftInput(operator:Record<string,string>,requestIds:string[]) {
 const {id}=await json<{id:string}>(await call('/api/operator/catalog/tags',{name:'Release themes'},operator),201)
 const authorOperatorId=(await env.DB.prepare('SELECT id FROM operators').first<string>('id'))!
 return {title:'Export improvements',body:'You can now export your work.',releaseType:'improved',tagIds:[id],publicationDate:time().slice(0,10),targetIds:[],authorOperatorId,requestIds}
}
async function requestId(slug:string){return (await env.DB.prepare('SELECT id FROM requests WHERE slug=?').bind(slug).first<string>('id'))!}
async function expectStatuses(slugs:string[],status:string){
 for(const slug of slugs)expect(await json(await call(`/api/public/requests/${slug}`))).toMatchObject({status})
}
const cron=(scheduledTime:number)=>runNotificationSchedule(createScheduledController({scheduledTime,cron:'* * * * *'}),env)

it('[REL-019] request-only publication ships atomically, keeps each eligible context and sends once per recipient',async()=>{
 const g=await subscriptionGraph(),follower=await requester('Multi-request follower'),outsider=await requester('Unsubscribed voter')
 await json(await call('/api/operator/settings/workspace-clock',{timezone:'UTC',quietEnabled:false,quietStart:20,quietEnd:8},g.operator,'PUT'))
 const slugs=[await g.submit(),await g.submit()]
 for(const slug of slugs){
  await g.publish(slug)
  expect((await call(`/api/public/requests/${slug}/follow`,{},follower)).status).toBe(204)
 }
 expect((await call(`/api/public/requests/${slugs[0]}/vote`,{subscriptionVersion:g.disclosure.version},g.voter)).status).toBe(204)
 await json(await call('/api/operator/boards/subscriptions/vote-subscriptions',{enabled:false,version:g.disclosure.version},g.operator,'PUT'))
 expect((await call(`/api/public/requests/${slugs[1]}/vote`,{},outsider)).status).toBe(204)
 await g.flush()
 const input=await draftInput(g.operator,await Promise.all(slugs.map(requestId)))
 const held=await g.submit(),heldId=await requestId(held)
 expect((await call('/api/operator/releases/options')).status).toBe(401)
 const {requests}=await json<{requests:{id:string}[]}>(await call('/api/operator/releases/options',undefined,g.operator))
 expect(requests.map(request=>request.id).sort()).toEqual([...input.requestIds].sort())
 expect((await call('/api/operator/releases',{...input,requestIds:[heldId]},g.operator)).status).toBe(422)
 const release=await json<{slug:string;versionId:string}>(await call('/api/operator/releases',input,g.operator),201)
 const path=`/api/operator/releases/${release.slug}`,pub=`/api/public/releases/${release.slug}`
 const denied=await json<{message:string}>(await call(`${path}/publish`,{},g.operator),422)
 expect(denied.message).toContain('must be Shipped')
 expect((await call(pub)).status).toBe(404)
 await expectStatuses(slugs,'open')
 expect(await rows('notification_outbox')).toEqual([])
 expect((await call(path,{...input,markLinkedRequestsShipped:true},{...g.operator,Origin:'https://foreign.test'},'PATCH')).status).toBe(403)
 await json(await call(path,{...input,requestIds:[...input.requestIds,input.requestIds[0]],markLinkedRequestsShipped:true},g.operator,'PATCH'))
 await expectStatuses(slugs,'open')
 // Failing after both status and snapshot writes rolls the whole publication back.
 await env.DB.prepare("CREATE TRIGGER interrupt_release BEFORE INSERT ON notification_outbox WHEN NEW.event_type='release_version' BEGIN SELECT RAISE(ABORT,'simulated outbox interruption'); END").run()
 expect((await call(`${path}/publish`,{},g.operator)).status).toBe(503)
 await env.DB.prepare('DROP TRIGGER interrupt_release').run()
 await expectStatuses(slugs,'open')
 for(const table of ['request_status_updates','release_recipient_snapshots','release_request_contexts','notification_outbox'])expect(await rows(table),table).toEqual([])
 const events=await rows('notification_events')
 for(const result of await Promise.all([call(`${path}/publish`,{},g.operator),call(`${path}/publish`,{},g.operator)]))await json(result)
 await expectStatuses(slugs,'shipped')
 expect((await rows('request_status_updates')).map(row=>row.request_id).sort()).toEqual([...input.requestIds].sort())
 expect(await rows('notification_events')).toEqual(events)
 expect(await json(await call(pub))).toMatchObject({requests:expect.arrayContaining(slugs.map(slug=>({slug,title:'Improve feedback'})))})
 const snapshots=await rows('release_recipient_snapshots'),outbox=await rows('notification_outbox')
 const expectedEmails=await Promise.all(['Author','Voter','Multi-request follower'].map(name=>env.DB.prepare(`
  SELECT a.email FROM requester_addresses a JOIN requesters p ON p.id=a.requester_id
  WHERE p.display_name=? AND a.verified_at IS NOT NULL`).bind(name).first<string>('email')))
 expect(expectedEmails.every(Boolean)).toBe(true)
 expect(snapshots.map(row=>row.recipient_email).sort()).toEqual([...expectedEmails].sort())
 expect(outbox.map(row=>row.release_snapshot_id).sort()).toEqual(snapshots.map(row=>row.id).sort())
 expect(outbox.every(row=>row.subject_id===release.versionId&&row.delivery_state==='queued')).toBe(true)
 const sentBefore=g.sent.length
 await cron(Date.now());await cron(Date.now())
 const sent=g.sent.slice(sentBefore)
 expect(sent.map(mail=>mail.personalizations[0].to[0].email).sort()).toEqual([...expectedEmails].sort())
 const followerMail=body(sent.find(mail=>mail.personalizations[0].to[0].email===expectedEmails[2])!)
 const voterMail=body(sent.find(mail=>mail.personalizations[0].to[0].email===expectedEmails[1])!)
 for(const slug of slugs)expect(followerMail).toContain(`/portal/feedback/${slug}`)
 expect(voterMail).toContain(`/portal/feedback/${slugs[0]}`)
 expect(voterMail).not.toContain(`/portal/feedback/${slugs[1]}`)
 const correction=await json<{versionId:string}>(await call(`${path}/corrections`,{expectedVersionId:release.versionId,title:'Export is improved',body:input.body,outcomePrompt:'Have you adopted this update?'},g.operator),201)
 expect(correction.versionId).not.toBe(release.versionId)
 expect(await rows('notification_outbox')).toHaveLength(expectedEmails.length)
 expect(await json(await call(pub))).toMatchObject({versionNumber:2,requests:expect.arrayContaining(slugs.map(slug=>({slug,title:'Improve feedback'})))})
 expect((await call(`/api/public/requests/${slugs[0]}/follow`,{muted:true},follower,'PATCH')).status).toBe(204)
 const outcomes=await json<RequesterReleaseOutcomes>(await call(`${pub}/outcomes`,undefined,follower))
 expect(outcomes.targets).toHaveLength(2)
 expect((await json<RequesterReleaseOutcomes>(await call(`${pub}/outcomes`,undefined,g.voter))).targets.map(target=>target.targetId)).toEqual([`request:${input.requestIds[0]}`])
 expect((await call(`${pub}/outcomes`,{targetId:`request:${input.requestIds[1]}`,outcome:'adopted'},g.voter,'PUT')).status).toBe(404)
 expect((await call(`${pub}/outcomes`,undefined,outsider)).status).toBe(404)
 await json(await call(`${pub}/outcomes`,{targetId:outcomes.targets[0].targetId,outcome:'adopted'},follower,'PUT'))
 await json(await call(`${pub}/outcomes`,{targetId:outcomes.targets[0].targetId,outcome:'adopted'},follower,'PUT'))
 const report=await json<ReleaseOutcomeReport>(await call(`${path}/outcomes`,undefined,g.operator))
 expect(report.whole).toMatchObject({adopted:1,responses:1,snapshotRecipients:3})
 expect(report.responses[0].contexts).toEqual([expect.objectContaining({requestId:expect.any(String),roadmapId:null})])
 const saved=await json<{archive:Archive;journal:ErasureJournal}>(await call('/api/operator/data/export',undefined,g.operator))
 await reset();await applyD1Migrations(env.DB,inject('migrations'))
 const destination=await owner({timezone:'UTC'})
 await json(await call('/api/operator/data/import',saved,destination))
 for(const table of ['release_request_targets','release_request_contexts','release_request_outcomes']){
  const ordered=(items:Record<string,unknown>[])=>items.map(item=>JSON.stringify(Object.entries(item).sort(([left],[right])=>left.localeCompare(right)))).sort()
  expect(ordered(await rows(table)),table).toEqual(ordered(saved.archive.tables[table]))
 }
 const root={table:'requesters',id:snapshots.find(row=>row.recipient_email===expectedEmails[2])!.requester_id}
 const preview=await json<{planHash:string;blockedCopies:unknown[];counts:Record<string,number>}>(await call('/api/operator/data/erasure/preview',root,destination))
 expect(preview.blockedCopies).toEqual([])
 expect(preview.counts).toMatchObject({release_request_contexts:2,release_request_outcomes:1})
 expect(await json(await call('/api/operator/data/erasure',{...root,planHash:preview.planHash},destination))).toMatchObject({status:'complete'})
 expect(await rows('release_request_outcomes')).toEqual([])
 expect(await rows('release_request_targets')).toHaveLength(2)
 expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])
})

it('[REL-019 REL-014] a mixed draft still requires Shipped roadmap targets and scheduled requests are rechecked at publication',async()=>{
 const g=await graph(2),input=await draftInput(g.operator,g.requests.map(request=>request.id))
 const release=await releaseGraph(2,false,g)
 await release.transition('planned')
 const mixed={...input,targetIds:release.input.targetIds,markLinkedRequestsShipped:true}
 const draft=await json<{slug:string}>(await call('/api/operator/releases',mixed,g.operator),201)
 const path=`/api/operator/releases/${draft.slug}`
 expect((await call(`${path}/publish`,{},g.operator)).status).toBe(422)
 await expectStatuses(g.requests.map(request=>request.slug),'planned')
 // Make the two requests directly Open on their already-approved roadmap item.
 for(const request of g.requests)await json(await call(`/api/operator/requests/${request.slug}/status-updates`,{status:'open'},g.operator))
 const due=Date.now()+120*60_000,localTime=new Date(due).toISOString().slice(0,16),dueMinute=Date.parse(`${localTime}Z`)
 const direct={...input,markLinkedRequestsShipped:true}
 await json(await call(path,direct,g.operator,'PATCH'))
 await json(await call(`${path}/schedule`,{localTime},g.operator))
 await cron(dueMinute-1)
 expect((await call(`/api/public/releases/${draft.slug}`)).status).toBe(404)
 await expectStatuses(g.requests.map(request=>request.slug),'open')
 await json(await call(`${path}/schedule/cancel`,{},g.operator))
 await cron(dueMinute)
 await expectStatuses(g.requests.map(request=>request.slug),'open')
 await json(await call(`${path}/schedule`,{localTime},g.operator))
 // The author can withdraw a target after the release was scheduled.
 expect((await call(`/api/public/requests/${g.requests[1].slug}/withdraw`,{},g.person)).status).toBe(204)
 await cron(dueMinute);await cron(dueMinute)
 expect(await json(await call(`${path}/schedule`,undefined,g.operator))).toMatchObject({schedule:{state:'failed',lastError:expect.stringContaining('still be public')}})
 expect(await json(await call('/api/operator/discussion/mentions',undefined,g.operator))).toMatchObject({mentions:[expect.objectContaining({kind:'publication'})]})
 await expectStatuses([g.requests[0].slug],'open')
 expect(await rows('notification_outbox')).toEqual([])
 await json(await call(path,{...direct,requestIds:[g.requests[0].id]},g.operator,'PATCH'))
 await json(await call(`${path}/schedule`,{localTime},g.operator))
 await Promise.all([cron(dueMinute),cron(dueMinute)]);await cron(dueMinute)
 await expectStatuses([g.requests[0].slug],'shipped')
 expect(await json(await call(`${path}/schedule`,undefined,g.operator))).toMatchObject({schedule:{state:'published'}})
 expect((await rows('notification_outbox')).filter(row=>row.event_type==='release_version')).toHaveLength(1)
 const statuses=await rows('request_status_updates')
 const alreadyShipped=await json<{slug:string}>(await call('/api/operator/releases',{...input,requestIds:[g.requests[0].id]},g.operator),201)
 await json(await call(`/api/operator/releases/${alreadyShipped.slug}/publish`,{},g.operator))
 expect(await rows('request_status_updates')).toEqual(statuses)
})
