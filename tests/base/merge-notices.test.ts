import {applyD1Migrations,createScheduledController,reset} from 'cloudflare:test'
import {beforeEach,afterEach,expect,inject,it,vi} from 'vitest'
import {createPennyRuntime} from '@/core/app/runtime'
import {pennyAgentDoor} from '@/core/features/agent-door'
import {pennyBusiness} from '@/core/features/agent-door/business'
import {exportArchive,planErasure} from '@/core/features/data/archive'
import {drainNotifications} from '@/core/features/notifications/delivery'
import {runNotificationSchedule} from '@/core/features/notifications/scheduled'
import {heldAnswer,heldLetter,listStops,takeStops} from '@/core/features/notifications/stops'
import {applyUnsubscribe,unsubscribeUrl} from '@/core/features/notifications/unsubscribe'
import type {AppBindings} from '@/core/shared/bindings'
import {accessToken,autonomousPolicy,policyEnvelope,signJws} from './agent-signing'
import {graph as letters,rows,start} from './notification-regression-fixture'
import {messages,mockMail,origin} from './support'
import {accepted,graph,body,call,env,requester} from './subscription-fixture'

beforeEach(async()=>{await reset();await applyD1Migrations(env.DB,inject('migrations'));mockMail()})
afterEach(()=>vi.restoreAllMocks())
const notices=()=>env.DB.prepare("SELECT * FROM notification_events WHERE kind='merge'").all()

it('[NOTIFY-012] previews and delivers only duplicate subscribers absent from the canonical request, once, with opt-out and silent unmerge',async()=>{
 const g=await graph(),source=await g.submit(),target=await g.submit();await g.publish(source);await g.publish(target)
 await accepted(call('/api/public/requester/notifications',{muted:true},g.author,'PATCH'))
 const first=await requester('Finance lead'),overlap=await requester('Already following both')
 for(const person of [first,overlap])await accepted(call(`/api/public/requests/${source}/follow`,{},person),204)
 await accepted(call(`/api/public/requests/${source}/vote`,{subscriptionVersion:g.disclosure.version},g.voter),204)
 await accepted(call(`/api/public/requests/${target}/follow`,{},overlap),204)
 await g.flush();g.sent.length=0
 const preview=await accepted(call(`/api/operator/requests/${source}/merge-preview?targetSlug=${target}`,undefined,g.operator))
 expect(await preview.json()).toEqual({recipientCount:2})
 await accepted(call(`/api/operator/requests/${source}/merge`,{targetSlug:target,notifySubscribers:true},g.operator))
 expect((await notices()).results).toHaveLength(1)
 await g.flush();expect(g.sent).toHaveLength(2)
 expect(g.sent.map(mail=>mail.personalizations[0].to[0].email).sort()).toEqual((await env.DB.prepare("SELECT a.email FROM requester_addresses a JOIN requesters r ON r.id=a.requester_id WHERE r.display_name IN ('Finance lead','Voter') ORDER BY a.email").all<{email:string}>()).results.map(row=>row.email))
 for(const mail of g.sent){expect(body(mail)).toContain('Request merged');expect(body(mail)).toContain('Improve feedback');expect(body(mail)).toContain(`/portal/feedback/${target}`);expect(body(mail)).toContain('Unsubscribe from all requester email');expect(body(mail)).toContain('1 Test Street')}
 await g.flush();expect(g.sent).toHaveLength(2)
 expect((await call(`/api/operator/requests/${source}/merge`,{targetSlug:target},g.operator)).status).toBe(404)
 await accepted(call(`/api/operator/requests/${source}/unmerge`,{},g.operator));await g.flush();expect(g.sent).toHaveLength(2)
 await accepted(call(`/api/operator/requests/${source}/merge`,{targetSlug:target,notifySubscribers:false},g.operator));await g.flush();expect(g.sent).toHaveLength(2)
 expect((await notices()).results).toHaveLength(1)
 const audits=(await env.DB.prepare("SELECT details_json FROM audit_entries WHERE action='request.merged' ORDER BY rowid").all<{details_json:string}>()).results.map(row=>JSON.parse(row.details_json))
 expect(audits).toMatchObject([{notifySubscribers:1,noticeRecipients:2},{notifySubscribers:0,noticeRecipients:0}])
})

it('[NOTIFY-012] holds private canonical notices until publication and rechecks opt-outs, reversal and authority before delivery',async()=>{
 const g=await graph(),source=await g.submit(),target=await g.submit();await g.publish(source)
 await accepted(call('/api/public/requester/notifications',{muted:true},g.author,'PATCH'))
 await accepted(call(`/api/public/requests/${source}/follow`,{},g.voter),204)
 await g.flush();g.sent.length=0
 expect((await call(`/api/operator/requests/${source}/merge-preview?targetSlug=${target}`)).status).toBe(401)
 expect((await call(`/api/operator/requests/${source}/merge`,{targetSlug:target},{...g.operator,Origin:'https://elsewhere.test'})).status).toBe(403)
 await env.DB.exec("CREATE TRIGGER fail_merge_audit BEFORE INSERT ON audit_entries WHEN NEW.action='request.merged' BEGIN SELECT RAISE(ABORT,'merge audit failure'); END")
 try{expect((await call(`/api/operator/requests/${source}/merge`,{targetSlug:target},g.operator)).status).toBe(503)}finally{await env.DB.exec('DROP TRIGGER fail_merge_audit')}
 expect((await env.DB.prepare('SELECT * FROM penny_merge_notices').all()).results).toEqual([])
 expect((await env.DB.prepare('SELECT * FROM request_merges').all()).results).toEqual([])
 await accepted(call(`/api/operator/requests/${source}/merge`,{targetSlug:target},g.operator))
 await g.flush();expect(g.sent).toHaveLength(0);expect((await notices()).results).toHaveLength(0)
 await g.publish(target);await g.flush();expect(g.sent).toHaveLength(1);expect(body(g.sent[0])).toContain(`/portal/feedback/${target}`)
 await accepted(call(`/api/operator/requests/${source}/unmerge`,{},g.operator))
 await accepted(call(`/api/operator/requests/${source}/merge`,{targetSlug:target},g.operator))
 await accepted(call('/api/public/requester/notifications',{muted:true},g.voter,'PATCH'))
 await g.flush();expect(g.sent).toHaveLength(1)
 // Reversing a new, unsent merge invalidates its event without producing an unmerge message.
 await accepted(call('/api/public/requester/notifications',{muted:false},g.voter,'PATCH'))
 await accepted(call(`/api/operator/requests/${source}/unmerge`,{},g.operator))
 await accepted(call(`/api/operator/requests/${source}/merge`,{targetSlug:target},g.operator))
 await accepted(call(`/api/operator/requests/${source}/unmerge`,{},g.operator))
 await g.flush();expect(g.sent).toHaveLength(1)
})

it('[NOTIFY-012] migration preserves populated event, intent and delivery custody and restored pending notices stay held',async()=>{
 await reset();const migrations=inject('migrations');await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0077'));mockMail()
 const g=await graph(),source=await g.submit(),target=await g.submit();await g.publish(source)
 // The row a mute left behind in that version; this version's own mute also reads tables added later.
 await env.DB.prepare('INSERT INTO requester_notification_preferences(requester_id,muted_at,created_at,updated_at) SELECT author_requester_id,created_at,created_at,created_at FROM requests WHERE slug=?').bind(source).run()
 await accepted(call(`/api/public/requests/${source}/follow`,{},g.voter),204)
 await g.status(source,'planned')
 const {prepareBatches}=await import('@/core/features/notifications/batches');await prepareBatches(env.DB,new Date().toISOString())
 const batches=(await env.DB.prepare('SELECT * FROM notification_batches ORDER BY rowid').all()).results
 const events=(await env.DB.prepare('SELECT * FROM notification_events ORDER BY rowid').all()).results
 const intents=(await env.DB.prepare('SELECT * FROM notification_intents ORDER BY rowid').all()).results
 await applyD1Migrations(env.DB,migrations);await applyD1Migrations(env.DB,migrations)
 expect((await env.DB.prepare('SELECT * FROM notification_events ORDER BY rowid').all()).results).toEqual(events)
 expect((await env.DB.prepare('SELECT * FROM notification_intents ORDER BY rowid').all()).results).toEqual(intents)
 expect((await env.DB.prepare('SELECT * FROM notification_batches ORDER BY rowid').all()).results).toEqual(batches)
 await g.flush();g.sent.length=0
 await accepted(call(`/api/operator/requests/${source}/merge`,{targetSlug:target},g.operator))
 const archive=await (await accepted(call('/api/operator/data/export',undefined,g.operator))).json() as {archive:{tables:Record<string,Record<string,unknown>[]>};journal:unknown}
 expect(archive.archive.tables.penny_merge_notices[0].restoration_hold_at).toBeTruthy()
 expect(archive.archive.tables.penny_merge_notice_recipients).toHaveLength(1)
 expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])
 const restore=archive as unknown as {archive:unknown;journal:unknown}
 await reset();await applyD1Migrations(env.DB,migrations)
 const {owner}=await import('./support'),operator=await owner()
 const imported=await call('/api/operator/data/import',restore,operator);expect([200,202]).toContain(imported.status)
 let result=await imported.json() as {status:string;operationId:string}
 for(let step=0;step<80&&result.status!=='complete';step++){const response=await call(`/api/operator/data/operations/${result.operationId}/resume`,{},operator);expect([200,202]).toContain(response.status);result=await response.json() as typeof result}
 expect(result.status).toBe('complete')
 await accepted(call(`/api/operator/moderation/${target}`,{verdict:'approved',title:'Safe canonical',description:'Safe canonical problem',boardSlug:'subscriptions',displayName:'Author'},operator))
 await g.flush();expect(g.sent).toHaveLength(0);expect((await notices()).results).toHaveLength(0)
 const targetPerson={table:'requesters',id:archive.archive.tables.penny_merge_notice_recipients[0].requester_id}
 const preview=await (await accepted(call('/api/operator/data/erasure/preview',targetPerson,operator))).json() as {planHash:string}
 const erased=await call('/api/operator/data/erasure',{...targetPerson,planHash:preview.planHash},operator);expect([200,202]).toContain(erased.status)
 let erasure=await erased.json() as {status:string;operationId:string}
 for(let step=0;step<80&&erasure.status!=='complete';step++)erasure=await (await accepted(call(`/api/operator/data/operations/${erasure.operationId}/resume`,{},operator))).json() as typeof erasure
 expect(erasure.status).toBe('complete');expect((await env.DB.prepare('SELECT * FROM penny_merge_notice_recipients').all()).results).toEqual([])
 expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])
})

const relayOrigin='https://mail.rer.example',relayUrl=relayOrigin+'/api/managed-mail/send'
const source={operatorAllowlist:['owner@penny.invalid'],workspaceTimezone:'UTC',publicOriginAllowlist:[origin]}
const bindings={...env,PENNY_ENVIRONMENT:'production',WORKSPACE_TIMEZONE:'UTC',MAIL_PROVIDER:'rer',MAIL_RELAY_URL:relayUrl,MAIL_API_KEY:'synthetic-managed-mail-credential'} as AppBindings
const runtime=()=>createPennyRuntime(bindings,source)
interface Told {email:string;at:string}
/** The company's mail relay at the network edge: what it was told, asked and given to send. */
function relay(){
 const edge={down:false,refuse:false,odd:undefined as unknown,known:new Map<string,string>(),told:[] as Told[][],asked:[] as string[][],letters:[] as Record<string,unknown>[]}
 vi.mocked(fetch).mockImplementation(async(input,init)=>{
  const url=new URL(String(input)),body=JSON.parse(String(init?.body)) as Record<string,unknown>
  if(url.origin!==relayOrigin)throw new Error('Unexpected outbound request')
  if(edge.down)return new Response(null,{status:503})
  if(url.pathname==='/api/managed-mail/outside/opt-outs'){edge.told.push(body.opt_outs as Told[]);return Response.json({invalid:[]})}
  if(url.pathname==='/api/managed-mail/outside/status'){
   const emails=body.emails as string[];edge.asked.push(emails)
   const stopped=emails.filter(email=>edge.known.has(email))
   if(edge.odd!==undefined)return Response.json({opted_out:edge.odd,opt_outs:[]})
   return Response.json({opted_out:stopped,opt_outs:stopped.map(email=>({email,at:edge.known.get(email)}))})
  }
  edge.letters.push(body)
  return edge.refuse?Response.json({error:'business_mail_recipient_opted_out'},{status:403}):Response.json({accepted:true},{status:202})
 })
 return edge
}
const cron=(minute:number)=>runNotificationSchedule(createScheduledController({scheduledTime:new Date(Date.UTC(2026,9,7,12,minute)),cron:'* * * * *'}),bindings)
const unsubscribe=async(recipient:Parameters<typeof unsubscribeUrl>[1],scope:string)=>applyUnsubscribe(runtime(),new URL(await unsubscribeUrl(runtime(),recipient,scope)).searchParams.get('token')!)

it('[NOTIFY-015] every way to stop all email is read with its day and place and told to the relay once, also after the relay was away',async()=>{
 const g=await letters(1),other=await requester('Other person'),old=await requester('Old mute'),edge=relay()
 const address=async(name:string)=>(await env.DB.prepare('SELECT a.email,a.requester_id AS id FROM requester_addresses a JOIN requesters r ON r.id=a.requester_id WHERE r.display_name=?').bind(name).first<{email:string;id:string}>())!
 // Muting one request is not a stop to the company.
 await unsubscribe(g.recipient,g.requests[0].id)
 expect(await listStops(env.DB)).toEqual({stops:[],mark:'0',more:false,address_unknown:0})
 await unsubscribe(g.recipient,'all')
 expect((await call('/api/public/requester/notifications',{muted:true},other,'PATCH')).status).toBe(200)
 const heard=await listStops(env.DB)
 expect(heard).toMatchObject({more:false,address_unknown:0,stops:[
  {email:g.recipient.email,said_to:'Penny, the stop link in a message'},{email:(await address('Other person')).email,said_to:'Penny, all email turned off in Your feedback'}]})
 for(const {at} of heard.stops)expect(Math.abs(Date.now()-Date.parse(at))).toBeLessThan(60_000)
 const told=heard.stops.map(({email,at})=>({email,at}))

 edge.down=true;await cron(1);expect(edge.told).toEqual([])
 edge.down=false;await cron(2);expect(edge.told).toEqual([told])
 await cron(3);expect(edge.told).toEqual([told])
 // The same link used again later is a stop said again: another tool may have had a yes since.
 await unsubscribe(g.recipient,'all');await cron(4)
 const again=(await listStops(env.DB,heard.mark))
 expect(again.stops).toEqual([{email:g.recipient.email,at:expect.any(String),said_to:'Penny, the stop link in a message'}])
 expect(again.stops[0].at>told[0].at).toBe(true)
 expect(edge.told).toEqual([told,[{email:g.recipient.email,at:again.stops[0].at}]])

 // Somebody who turned all email off before stops were kept is told once too, with that day.
 const before=await address('Old mute'),day='2026-03-31T08:00:00.000Z'
 expect(old).toBeDefined()
 await env.DB.prepare('INSERT INTO requester_notification_preferences(requester_id,muted_at,created_at,updated_at) VALUES(?1,?2,?2,?2) ON CONFLICT(requester_id) DO UPDATE SET muted_at=excluded.muted_at,updated_at=excluded.updated_at').bind(before.id,day).run()
 await cron(10);await cron(20)
 expect(edge.told.slice(2)).toEqual([[{email:before.email,at:day}]])
 expect((await listStops(env.DB,again.mark)).stops).toEqual([{email:before.email,at:day,said_to:'Penny, all email turned off'}])

 // The same person's other address is told too, each time they say it.
 const second='old.mute.home@example.test',later='2026-04-08T09:00:00.000Z'
 await env.DB.prepare('INSERT INTO requester_addresses(id,requester_id,email,verified_at,created_at,updated_at) VALUES(?1,?2,?3,?4,?4,?4)').bind(crypto.randomUUID(),before.id,second,day).run()
 await cron(30)
 await takeStops(env.DB,'agent',[{email:before.email,at:later,said_to:'Buoy, a reply to a letter'}])
 await cron(40);await cron(50)
 expect(edge.told.slice(3).flat()).toEqual([{email:second,at:day},{email:before.email,at:later},{email:second,at:later}])
})

it('[NOTIFY-015] the door takes stops said elsewhere once, keeps a later yes and hands out every stop without a gap',async()=>{
 const g=await letters(1),email='owner@penny.invalid',signerId={issuer:'https://business.example.test',installationId:'paired-penny',kid:'ring'}
 const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify'])
 const paired=createPennyRuntime({...env,RER_OWNER_CLAIM_ISSUER:signerId.issuer,RER_OWNER_CLAIM_INSTALLATION_ID:signerId.installationId,RER_OWNER_CLAIM_APP_ORIGIN:origin,
  RER_OWNER_CLAIM_PUBLIC_KEYS:JSON.stringify({[signerId.kid]:await crypto.subtle.exportKey('jwk',keys.publicKey)})} as AppBindings)
 const door=pennyAgentDoor(paired),business='paired-business',sub='business-owner',at=Math.floor(Date.now()/1000)
 const post=(path:string,body:unknown,headers={})=>new Request(origin+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...headers},body:JSON.stringify(body)})
 const settings=await signJws(keys.privateKey,signerId.kid,'rer-business-settings+jwt',{v:1,iss:signerId.issuer,aud:origin,sub:signerId.installationId,business,email,owner_id:sub,jti:crypto.randomUUID(),iat:at,exp:at+300,rev:1,values:{},logo:null,team:null})
 expect((await pennyBusiness(paired).handle(post('/api/rer/business-settings',{settings})))?.status).toBe(200)
 const context={signer:{...signerId,privateKey:keys.privateKey},origin,business,person:{sub,email},agentId:'paired-agent',consent:'paired-consent',surface:{specialist:'feedback-triager',tools:[{scope:'stops:read'},{scope:'stops:write'}]}}
 expect((await door.handle(post('/api/rer/agent-policy',await policyEnvelope(context,autonomousPolicy()))))?.status).toBe(200)
 const bearer=await accessToken(context)
 interface Answer {taken:number;already:number;newer_yes:{email:string;yes_at:string}[];unreadable:{row:number;why:string}[];stops:(Told&{said_to:string})[];mark:string;more:boolean;address_unknown:number}
 const ask=async(method:string,params:unknown)=>{
  const response=await door.handle(post('/mcp',{jsonrpc:'2.0',id:crypto.randomUUID(),method,params},{Accept:'application/json, text/event-stream','MCP-Protocol-Version':'2025-11-25',Authorization:`Bearer ${bearer}`}))
  const raw=await response!.text()
  return JSON.parse(raw.startsWith('data:')?raw.split('\n').find(line=>line.startsWith('data:'))!.slice(5):raw).result
 }
 const tool=async(name:string,args:Record<string,unknown>)=>{
  const result=await ask('tools/call',{name,arguments:args})
  expect(result?.isError,JSON.stringify(result)).not.toBe(true)
  return result.structuredContent as Answer
 }
 const take=(stops:unknown[],since?:string)=>tool('penny.stops.take',{stops,...since===undefined?{}:{since},idempotency_key:crypto.randomUUID()})
 const read=(since?:string)=>tool('penny.stops.read',since===undefined?{}:{since})
 const {instructions}=await ask('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'synthetic',version:'1'}}) as {instructions:string}
 expect(instructions).toContain('This installation does not send through the company’s mail relay, so stops travel with you.')

 expect(await take([])).toMatchObject({taken:0,already:0,newer_yes:[],unreadable:[]})
 const stop={email:'Late Reader <Late.Reader@Example.test>',at:'2026-03-31',said_to:'Buoy, a reply to a letter'},kept={email:'late.reader@example.test',at:'2026-03-31T23:59:59.999Z',said_to:'Buoy, a reply to a letter'}
 expect(await take([stop],'')).toMatchObject({taken:1,already:0,stops:[],more:false,address_unknown:0})
 expect(await take([{...stop,email:'mailto:LATE.READER@example.test'}])).toMatchObject({taken:0,already:1})
 const first=await read();expect(first.stops).toEqual([kept])
 expect(await take([{...stop,email:'nobody'},{...stop,at:'yesterday'},{...stop,said_to:' '}])).toMatchObject({taken:0,unreadable:[{row:0,why:'address'},{row:1,why:'day'},{row:2,why:'said_to'}]})

 // The person followed a request with an email choice today: an older stop stays outside, a newer one counts.
 const follower={email:g.recipient.email,said_to:'Orbit, a reply to a letter'},yes=(await env.DB.prepare("SELECT granted_at AS at FROM requester_update_permissions WHERE grant_origin='explicit'").first<Told>())!.at
 expect(await take([{...follower,at:'2026-03-31'}])).toMatchObject({taken:0,newer_yes:[{email:follower.email,yes_at:new Date(yes).toISOString()}]})
 expect(await heldLetter(runtime(),follower.email)).toBeNull()
 const now=new Date().toISOString()
 expect(await take([{...follower,at:now}])).toMatchObject({taken:1,newer_yes:[]})
 // Turning all email on again is their own hand, so the letters go again.
 expect((await call('/api/public/requester/notifications',{muted:false},g.person,'PATCH')).status).toBe(200)
 expect(await heldLetter(runtime(),follower.email)).toBeNull()
 expect(await take([{...follower,at:now}])).toMatchObject({taken:0,newer_yes:[{email:follower.email}]})

 // A thousand old stops fit in one call. Marks hand out each stop once, also one with an early day that comes late.
 const many=Array.from({length:1000},(_,index)=>({email:`old-${index}@example.test`,at:'2025-01-02',said_to:'An old list'}))
 const round=await take(many,first.mark)
 expect(round).toMatchObject({taken:1000,more:true})
 const rest=await read(round.mark),seen=[...round.stops,...rest.stops]
 expect(round.stops.map(row=>row.email)).toEqual([follower.email])
 expect(rest).toMatchObject({more:false,address_unknown:0})
 expect(seen.map(row=>row.email)).toEqual([follower.email,'old-999@example.test'])
 await take([{email:'early@example.test',at:'2020-01-01',said_to:'Dial, by phone'}])
 const last=await read(rest.mark)
 expect(last.stops).toEqual([{email:'early@example.test',at:'2020-01-01T23:59:59.999Z',said_to:'Dial, by phone'}])
 expect(await read(last.mark)).toMatchObject({stops:[],mark:last.mark,more:false})
 const all=await read(),tail=await read(all.mark)
 expect([all.stops.length,all.more,tail.stops.length,tail.more]).toEqual([1000,true,3,false])

 // Ann stops here on the 1st, says yes to another tool on the 5th and says stop to it again on the 8th. The 8th comes
 // after every mark given out, so a third tool that still holds her yes hears of it. The 8th again, or the 3rd, is nothing new.
 const ann=(day:string)=>({email:'ann@example.test',at:`2026-04-${day}T09:00:00.000Z`,said_to:'Buoy, a reply to a letter'})
 expect(await take([ann('01')])).toMatchObject({taken:1})
 const held=await read(tail.mark);expect(held.stops).toEqual([ann('01')])
 expect(await take([ann('08')],held.mark)).toMatchObject({taken:1,already:0,stops:[]})
 expect(await take([ann('08')])).toMatchObject({taken:0,already:1})
 // Whoever gives only the 3rd is told of the 8th, which it does not have yet.
 expect(await take([ann('03')],held.mark)).toMatchObject({taken:0,already:1,stops:[ann('08')]})
 expect(await read(held.mark)).toMatchObject({stops:[ann('08')],more:false})
 expect(await heldAnswer(env.DB,[ann('08').email],'2026-04-05T00:00:00.000Z')).toBe('They said stop on 2026-04-08 (Buoy, a reply to a letter).')

 // Today without a time is one stop, however often the same row comes. Said somewhere else it is another one.
 const today={email:'today@example.test',at:new Date().toISOString().slice(0,10),said_to:'Dial, by phone'}
 expect(await take([today])).toMatchObject({taken:1,already:0})
 expect(await take([today])).toMatchObject({taken:0,already:1})
 expect(await take([{...today,said_to:'Buoy, by chat'}])).toMatchObject({taken:1,already:0})

 // An older support conversation gets no letter. A question asked after the stop gets its answer.
 expect(await heldAnswer(env.DB,['late.reader@example.test'],'2026-03-01T00:00:00.000Z')).toBe('They said stop on 2026-03-31 (Buoy, a reply to a letter).')
 expect(await heldAnswer(env.DB,['late.reader@example.test'],'2026-04-02T00:00:00.000Z')).toBeNull()

 // An apostrophe is part of an address.
 expect(await take([{...stop,email:"Pat.O'Brien@example.test"}])).toMatchObject({taken:1,unreadable:[]})
 expect(await heldLetter(runtime(),"pat.o'brien@example.test")).toBe('recipient_said_stop')
},120_000)

it('[NOTIFY-015] a letter already queued is held at sending and says when and where, while a sign-in code still goes',async()=>{
 const g=await letters(1),edge=relay(),day=new Date().toISOString().slice(0,10)
 const drain=async(offset:number)=>drainNotifications(runtime(),()=>start+offset)
 const batches=async()=>(await rows('notification_batches') as {state:string;failure_reason:string|null}[]).map(row=>[row.state,row.failure_reason])
 const explained=async()=>(await (await call('/api/operator/notifications',undefined,g.operator)).json() as {deliveries:{stopped?:string;email?:string}[]}).deliveries
 const release=async()=>expect((await call('/api/public/requester/notifications',{muted:false},g.person,'PATCH')).status).toBe(200)

 await g.publish(0,'Queued before the stop')
 await takeStops(env.DB,g.recipient.requesterId,[{email:g.recipient.email,at:new Date().toISOString(),said_to:'Buoy, a reply to a letter'}])
 await drain(60_000)
 expect(edge.letters).toEqual([])
 expect((await batches()).every(([state])=>state==='suppressed')).toBe(true)
 const [held]=await explained()
 expect(held.stopped).toBe(`They said stop on ${day} (Buoy, a reply to a letter). Nothing was sent.`)
 expect(held.email).toBeUndefined()

 // The relay knows a stop said to another tool. Penny keeps it with the relay's time and does not tell it back.
 await release()
 const said=new Date().toISOString()
 edge.known.set(g.recipient.email,said)
 await g.publish(0,'Known to the relay only',3_600_000);await drain(3_660_000)
 expect(edge.letters).toEqual([]);expect(edge.asked.at(-1)).toEqual([g.recipient.email])
 expect((await listStops(env.DB)).stops.at(-1)).toEqual({email:g.recipient.email,at:said,said_to:'The company’s mail relay'})
 await cron(1)
 expect(edge.told.flat().map(row=>row.at)).not.toContain(said)

 // The relay refuses a letter it was asked about in vain. The later yes stays, and Penny says why nothing went.
 await release();edge.known.clear();edge.refuse=true
 await g.publish(0,'Refused by the relay',7_200_000);await drain(7_260_000)
 expect(edge.letters).toHaveLength(1);expect(edge.letters[0]).not.toHaveProperty('kind')
 expect((await batches()).at(-1)).toEqual(['suppressed','relay_stop_after_yes'])
 expect((await explained()).map(row=>row.stopped)).toContain(`They said stop on ${day} (The company’s mail relay). Their later yes to Penny stays, but the relay cannot lift a stop and refuses the letter. Nothing was sent.`)

 // A stop the relay names in a form nobody can read is one too: the letter waits for a person, and no stop is made up from it.
 await release();edge.refuse=false
 const before=(await listStops(env.DB)).stops.length
 for(const [index,odd] of [[{address:g.recipient.email}],[42],'somebody'].entries()){
  edge.odd=odd
  await g.publish(0,'Named oddly '+index,(index+3)*3_600_000);await drain((index+3)*3_600_000+60_000)
  expect((await batches()).at(-1)).toEqual(['suppressed','relay_stop_unreadable'])
 }
 expect(edge.letters).toHaveLength(1)
 expect((await listStops(env.DB)).stops).toHaveLength(before)
 expect((await explained()).map(row=>row.stopped)).toContain('The company’s mail relay named a stop in a form Penny cannot read, so it may be theirs. Nothing was sent.')
 edge.odd=[];await g.publish(0,'Nobody named',21_600_000);await drain(21_660_000)
 expect(edge.letters).toHaveLength(2)

 await takeStops(env.DB,g.recipient.requesterId,[{email:g.recipient.email,at:new Date().toISOString(),said_to:'Buoy, a reply to a letter'}])
 mockMail()
 const count=messages.length
 expect((await call('/api/public/identity/email',{email:g.recipient.email,displayName:'Requester'})).status).toBe(202)
 expect(messages.slice(count).map(message=>message.to)).toEqual([g.recipient.email])
})

it('[NOTIFY-015] after erasure only a one-way mark holds the letters, and a stop taken again does not bring the address back',async()=>{
 const g=await letters(1),{email,requesterId}=g.recipient
 await unsubscribe(g.recipient,'all')
 const mark=(await listStops(env.DB)).mark,{planHash}=await planErasure(env.DB,'requesters',requesterId)
 expect((await call('/api/operator/data/erasure',{table:'requesters',id:requesterId,planHash},g.operator)).status).toBe(200)
 const holds=async()=>(await env.DB.prepare('SELECT COUNT(*) AS n FROM audit_entries WHERE instr(COALESCE(details_json,\'\')||entity_id||id,?)').bind(email).first<number>('n'))
 expect(await listStops(env.DB)).toEqual({stops:[],mark,more:false,address_unknown:1})
 expect(await holds()).toBe(0)
 const actor=(await env.DB.prepare('SELECT id FROM operators').first<string>('id'))!
 expect((await takeStops(env.DB,actor,[{email,at:'2026-03-31',said_to:'Buoy, a reply to a letter'}])).answer).toEqual({taken:0,already:1,newer_yes:[],unreadable:[]})
 expect(await holds()).toBe(0)
 // Said again on a later day it counts, still without the address.
 expect((await takeStops(env.DB,actor,[{email,at:new Date().toISOString(),said_to:'Buoy, a reply to a letter'}])).answer).toMatchObject({taken:1,already:0})
 expect(await holds()).toBe(0)
 expect(await listStops(env.DB,mark)).toMatchObject({stops:[],address_unknown:1})
 expect(await heldLetter(runtime(),email)).toBe('recipient_said_stop')

 // Somebody who never said stop here and was erased does not come back through a stop another tool brings.
 const erase=async(table:string,id:string)=>{
  const plan=await (await call('/api/operator/data/erasure/preview',{table,id},g.operator)).json() as {id:string;planHash:string;blockedCopies:unknown[]}
  expect(plan.blockedCopies).toEqual([])
  expect((await call('/api/operator/data/erasure',{table,id:plan.id,planHash:plan.planHash},g.operator)).status).toBe(200)
  return plan
 }
 const person=async(name:string)=>{await requester(name);return (await env.DB.prepare('SELECT a.email,a.requester_id AS requesterId FROM requester_addresses a JOIN requesters r ON r.id=a.requester_id WHERE r.display_name=?').bind(name).first<{email:string;requesterId:string}>())!}
 const silent=await person('Never said stop'),bring=(who:string,day:string)=>takeStops(env.DB,actor,[{email:who,at:day,said_to:'Buoy, a reply to a letter'}])
 await erase('requesters',silent.requesterId)
 expect((await bring(silent.email,'2026-05-01')).answer).toMatchObject({taken:1})
 expect(await heldLetter(runtime(),silent.email)).toBe('recipient_said_stop')
 expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_entries WHERE instr(COALESCE(details_json,'')||entity_id||id,?)").bind(silent.email).first('n')).toBe(0)

 // An address known only from a stop is erased by itself. The stop holds, now and when it is said again.
 const only='known.only@example.test',older=await exportArchive(env.DB,env.FILES)
 await bring(only,'2026-05-02')
 expect((await call('/api/operator/data/erasure/preview',{table:'mail_stops',id:'nobody@example.test'},g.operator)).status).toBe(400)
 const plan=await erase('mail_stops',only)
 expect(plan.id).not.toContain(only)
 expect((await bring(only,'2026-05-03')).answer).toMatchObject({taken:1})
 expect(await heldLetter(runtime(),only)).toBe('recipient_said_stop')
 const {archive,journal}=await exportArchive(env.DB,env.FILES)
 expect(JSON.stringify([archive,journal])).not.toContain(only)
 expect(journal.epoch).toBe(older.journal.epoch+1)
 const known=await person('Known here');await bring(known.email,'2026-05-04')
 expect(await (await call('/api/operator/data/erasure/preview',{table:'mail_stops',id:known.email},g.operator)).json()).toMatchObject({error:'erasure_known_person'})
})
