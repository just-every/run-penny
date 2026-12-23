import {applyD1Migrations,reset} from 'cloudflare:test'
import {exports} from 'cloudflare:workers'
import {beforeEach,afterEach,vi,expect,inject,it} from 'vitest'
import {mockMail,owner} from './support'
import {proveDomainMailAccess} from './domain-mail-journey'
import {proveReleaseMailIdentity} from './release-mail-identity'
import {accepted,body,graph,call,env,origin} from './subscription-fixture'
import {createPennyApi} from '@/core/app/api'
import type {CloudflareEmailMessage} from '@/base-mail'
import type {AppBindings} from '@/core/shared/bindings'
import {opaqueToken} from '@/core/features/auth/native-tokens'
import {sign} from '@/core/features/auth/tokens'
beforeEach(async()=>{await reset();await applyD1Migrations(env.DB,inject('migrations'));mockMail()});afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks()})
it('[NOTIFY-013][OPS-005] subscriber updates wait for a postal address and a tested sender reaches follower and release transport',async()=>{
 const operator=await owner({finishSetup:false})
 await accepted(exports.default.fetch(new Request(origin+'/setup',{method:'POST',redirect:'manual',headers:{...operator,Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:'timezone=UTC'})),303)
 expect(await env.DB.prepare('SELECT postal_address FROM penny_mail_identity').first('postal_address')).toBe('')
 expect(await (await accepted(call('/health'))).json()).toMatchObject({status:'ok',subscriberMailWaitsForPostalAddress:true})
 expect(await (await accepted(call('/api/operator/overview',undefined,operator))).json()).toMatchObject({subscriberMailWaitsForPostalAddress:true})
 const g=await graph(operator),slug=await g.submit();await g.publish(slug);await g.flush()
 await accepted(call(`/api/public/requests/${slug}/follow`,{},g.voter),204)
 const attemptsBefore=await env.DB.prepare('SELECT COUNT(*) AS n FROM notification_attempts').first('n')
 await g.status(slug,'under_review');await g.flush()
 expect(g.sent).toHaveLength(0)
 expect(await env.DB.prepare("SELECT state,attempt_count FROM notification_batches WHERE state='queued'").first()).toMatchObject({state:'queued',attempt_count:0})
 expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM notification_attempts').first('n')).toBe(attemptsBefore)
 const input={companyName:'Example Company',senderName:'Customer team',fromAddress:'updates@example.test',replyTo:'team@example.test',postalAddress:'14 Example Street, Brisbane QLD 4000'}
 vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({errors:[{message:'Sender identity rejected'}]}),{status:403}))
 const rejected=await (await accepted(call('/api/operator/settings/mail/test',input,g.operator))).json() as {testId:string;accepted:boolean};expect(rejected.accepted).toBe(false)
 expect((await call('/api/operator/settings/mail',{...input,testId:rejected.testId,acceptProviderResult:true},g.operator,'PUT')).status).toBe(409)
 expect(await env.DB.prepare('SELECT from_address FROM penny_mail_identity').first('from_address')).toBeNull()
 const tested=await (await accepted(call('/api/operator/settings/mail/test',input,g.operator))).json() as {testId:string;accepted:boolean};expect(tested.accepted).toBe(true)
 await accepted(call('/api/operator/settings/mail',{...input,testId:tested.testId,acceptProviderResult:true},g.operator,'PUT'))
 await g.flush()
 const update=g.sent.at(-1)!;expect(update.from).toEqual({email:input.fromAddress,name:input.senderName});expect(update.reply_to?.email).toBe(input.replyTo);expect(body(update)).toContain(`\n${input.companyName}\n${input.postalAddress}`)
 // A legacy installation may have finished setup without a postal address.
 await env.DB.prepare('DELETE FROM penny_mail_identity').run()
 const custody=async():Promise<Record<string,Record<string,unknown>[]>>=>Object.fromEntries(await Promise.all(['penny_mail_identity','penny_weekly_summary','audit_entries','requester_update_permissions','notification_events','notification_intents','notification_batches','notification_attempts','notification_outbox','notification_outbox_attempts','notification_delivery_facts','penny_weekly_choices','penny_weekly_publications'].map(async table=>[table,(await env.DB.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()).results])))
 const beforeWeekly=await custody(),mailBeforeWeekly=structuredClone(g.sent)
 const refused=await call('/api/operator/settings/weekly-summary',{enabled:true},g.operator,'PUT')
 expect(refused.status).toBe(409)
 expect(await refused.json()).toMatchObject({error:'postal_address_required'})
 expect(await custody()).toEqual(beforeWeekly)
 expect(g.sent).toEqual(mailBeforeWeekly)
 expect(await (await accepted(call('/api/operator/settings/weekly-summary',undefined,g.operator))).json()).toMatchObject({enabled:false})
 expect(g.disclosure.enabled).toBe(false)
 expect((await call('/api/operator/boards/subscriptions/vote-subscriptions',{enabled:true,version:g.disclosure.version},g.operator,'PUT')).status).toBe(409)
 const before=g.sent.length;await g.status(slug,'planned');await g.flush();expect(g.sent).toHaveLength(before)
 await accepted(call('/api/operator/settings/business',{companyName:input.companyName,postalAddress:input.postalAddress},g.operator,'PUT'))
 await g.flush()
 expect(g.sent).toHaveLength(before+1)
 expect(body(g.sent.at(-1)!)).toContain(input.postalAddress)
 expect(await (await accepted(call('/health'))).json()).toMatchObject({status:'ok',subscriberMailWaitsForPostalAddress:false})
 const {penny_weekly_summary:priorSetting,audit_entries:priorAudit,...priorEffects}=await custody(),mailBeforeEnable=structuredClone(g.sent)
 expect(priorSetting).toEqual(beforeWeekly.penny_weekly_summary)
 expect(await (await accepted(call('/api/operator/settings/weekly-summary',{enabled:true},g.operator,'PUT'))).json()).toEqual({enabled:true,canConfigure:true})
 const {penny_weekly_summary:savedSetting,audit_entries:savedAudit,...savedEffects}=await custody()
 expect(savedEffects).toEqual(priorEffects)
 expect(g.sent).toEqual(mailBeforeEnable)
 expect(savedSetting).toMatchObject([{singleton:1,enabled:1,enabled_at:expect.any(String),updated_at:expect.any(String)}])
 expect(savedAudit.filter(row=>priorAudit.some(prior=>prior.id===row.id))).toEqual(priorAudit)
 const actor=await env.DB.prepare("SELECT p.id FROM operators p JOIN oa_operators o ON o.email=p.email WHERE o.role='owner'").first('id')
 expect(savedAudit.filter(row=>!priorAudit.some(prior=>prior.id===row.id))).toEqual([expect.objectContaining({actor_type:'operator',actor_id:actor,action:'notifications.weekly_setting',entity_type:'settings',entity_id:'weekly-summary',details_json:JSON.stringify({enabled:true})})])
 expect(await (await accepted(call('/api/operator/settings/weekly-summary',undefined,g.operator))).json()).toEqual({enabled:true,canConfigure:true})
 await proveHostedSenderTests(await proveReleaseMailIdentity())
},120_000)

async function proveHostedSenderTests(operator:{Cookie:string}){
 vi.restoreAllMocks()
 mockMail()
 const app=createPennyApi()
 const input={companyName:'Quillmere Paper Co.',senderName:'Feedback team',fromAddress:'feedback@example.test',replyTo:'team@example.test',postalAddress:'14 Example Street, Brisbane QLD 4000'}
 const send=vi.fn(async (_message:CloudflareEmailMessage)=>({messageId:'synthetic-binding-receipt'}))
 const bindings={...env,MAIL_PROVIDER:'cloudflare',MAIL_API_KEY:undefined,MAIL_FROM:input.fromAddress,EMAIL:{send}}
 const request=async(path:string,method:string,value?:unknown,at:AppBindings=bindings)=>app.fetch(new Request(origin+path,{
  method,headers:{...operator,Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.29'},
  ...(value===undefined?{}:{body:JSON.stringify(value)}),
 }),at)
 const path='/api/operator/settings/mail'
 const configuration=await (await accepted(request(path,'GET'))).json()
 const tested=await request(path+'/test','POST',input)
 const result=await tested.json() as {testId:string;accepted:boolean;provider:string}
 expect({status:tested.status,configuration,result,sends:send.mock.calls.length}).toMatchObject({
  status:200,configuration:{providerTestAvailable:true},result:{accepted:true,provider:'cloudflare'},sends:1,
 })
 expect(send.mock.calls[0][0]).toMatchObject({from:{email:input.fromAddress,name:input.senderName},to:[env.OPERATOR_EMAIL],replyTo:input.replyTo})
 await accepted(request(path,'PUT',{...input,testId:result.testId,acceptProviderResult:true}))
 expect((await request(path+'/test','POST',{...input,to:'another@example.test'})).status).toBe(400)
 expect(send).toHaveBeenCalledTimes(1)
 await proveDomainMailAccess(bindings,()=>send.mock.calls.at(-1)![0])

 const unbound={...bindings,EMAIL:undefined}
 expect(await (await accepted(request(path,'GET',undefined,unbound))).json()).toMatchObject({providerTestAvailable:false})
 expect((await request(path+'/test','POST',input,unbound)).status).toBe(409)
 const relay={...env,MAIL_PROVIDER:'rer',MAIL_FROM:'owner-mail@example.test',MAIL_RELAY_URL:'https://relay.example.test/api/managed-mail/send'}
 const relayInput={...input,fromAddress:relay.MAIL_FROM,replyTo:null}
 const submitted:unknown[]=[]
 vi.mocked(fetch).mockImplementation(async (url,init)=>{
  expect(String(url)).toBe(relay.MAIL_RELAY_URL)
  submitted.push(JSON.parse(String(init?.body)))
  return submitted.length===1?new Response(null,{status:403}):Response.json({messageId:'<synthetic-relay-receipt@relay.example.test>'},{status:202})
 })
 expect(await (await accepted(request(path,'GET',undefined,relay))).json()).toMatchObject({
  managedSender:true,providerTestAvailable:true,identity:{fromAddress:relayInput.fromAddress,replyTo:null},
 })
 expect((await request(path+'/test','POST',input,relay)).status).toBe(409)
 expect(submitted).toHaveLength(0)
 const refused=await (await accepted(request(path+'/test','POST',relayInput,relay))).json() as {testId:string}
 expect(refused).toMatchObject({provider:'rer',accepted:false,result:'rejected'})
 expect((await request(path,'PUT',{...relayInput,testId:refused.testId,acceptProviderResult:true},relay)).status).toBe(409)
 const relayed=await (await accepted(request(path+'/test','POST',relayInput,relay))).json() as {testId:string}
 expect(relayed).toMatchObject({provider:'rer',accepted:true,result:'accepted'})
 expect(submitted).toEqual(Array.from({length:2},()=>({to:env.OPERATOR_EMAIL,subject:expect.any(String),text:expect.any(String),kind:'transactional'})))
 await accepted(request(path,'PUT',{...relayInput,testId:relayed.testId,acceptProviderResult:true},relay))

 const fingerprint='fixture-deployment',versionId='fixture-worker-version',nonce=opaqueToken(),expiresAt=Date.now()+30_000
 const proofPath='/auth/rer-mail-proof',protocol='rer-mail-proof/1'
 const recorder={...relay,MAIL_RELAY_URL:'https://127.0.0.1:38100/api/managed-mail/send',RER_DEPLOY_FINGERPRINT:fingerprint,RER_VERSION:{id:versionId}}
 vi.mocked(fetch).mockImplementation(async(url,init)=>{
  expect(String(url)).toBe(recorder.MAIL_RELAY_URL)
  submitted.push(JSON.parse(String(init?.body)))
  return Response.json({messageId:'<recorded-test@relay.example.test>'},{status:202})
 })
 for(const [provider,availability] of [['none','none'],['','unverifiable']]){
  const capability=await app.fetch(new Request(origin+proofPath,{method:'HEAD'}),{...recorder,MAIL_PROVIDER:provider})
  expect(capability.status).toBe(200)
  expect(capability.headers.get('rer-mail-proof-availability')).toBe(availability)
 }
 const proof=await accepted(Promise.resolve(app.fetch(new Request(origin+proofPath,{method:'HEAD'}),recorder)))
 expect(proof.headers.get('rer-mail-proof')).toBe(protocol)
 expect(proof.headers.get('rer-mail-proof-availability')).toBe('available')
 const signatureBytes=await sign(env.AUTH_SECRET!,`${protocol}\0${JSON.stringify([origin,fingerprint,versionId,nonce,expiresAt])}`)
 const signature=Array.from(signatureBytes,byte=>byte.toString(16).padStart(2,'0')).join('')
 const runProof=async()=>app.fetch(new Request(origin+proofPath,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({nonce,expiresAt,signature})}),recorder)
 expect(await (await accepted(runProof())).json()).toMatchObject({status:'accepted',mode:'recorder',versionId})
 expect((await runProof()).status).toBe(403)
 expect(submitted).toHaveLength(3)
 expect(submitted.at(-1)).toMatchObject({to:env.OPERATOR_EMAIL,messageKey:`rer-mail-proof:${nonce}`})
}
