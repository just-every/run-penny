import {applyD1Migrations,createExecutionContext,reset,waitOnExecutionContext} from 'cloudflare:test'
import {afterEach,beforeEach,expect,inject,it,vi} from 'vitest'
import {Buffer} from 'node:buffer'
import {z} from 'zod'
import {withDemo} from '../../base/modules/demo/index.mjs'
import {ownerMailbox} from '@/core/app/owner-mailbox'
import {createPennyRuntime} from '@/core/app/runtime'
import {pennyAgentDoor} from '@/core/features/agent-door'
import {pennyBusiness} from '@/core/features/agent-door/business'
import {accessToken,autonomousPolicy,policyEnvelope,signJws} from './agent-signing'
import {signIn} from './audit-fixture'
import {graph,body} from './subscription-fixture'
import {call,env,mockMail,origin,finishFirstRun} from './support'
import type {AppBindings} from '@/core/shared/bindings'

beforeEach(async()=>{await reset();mockMail();await applyD1Migrations(env.DB,inject('migrations'))})
afterEach(()=>vi.restoreAllMocks())

// Run Edit Run's app.verify_owner (platform src/business/self-host/native-owner.ts): the answer it accepts, member for member.
const text=z.string().min(1).max(256)
const proof=z.object({v:z.literal(1),installationId:text,appOrigin:text,email:text,challenge:text,
 owner:z.object({id:text,role:z.literal('owner'),status:z.literal('active')}).strict(),
 importDoor:z.object({enabled:z.boolean()}).strict(),
 deployment:z.object({sourceSha:text.nullable(),fingerprint:text.nullable(),versionId:text.nullable()}).strict()}).strict()

// The Worker src/server.ts exports: Base's withDemo around Penny's handler, given Penny's owner mailbox. Penny's own routes
// never answer this path (its handler here stands in for them); the bundled Worker is proved live in the release evidence.
const handler={async fetch(_request:Request,_bindings:AppBindings,_execution:ExecutionContext){return Response.json({error:'not_found'},{status:404})}}
const penny=withDemo<AppBindings,typeof handler>(handler)
const worker={fetch:(request:Request,bindings:AppBindings,execution:ExecutionContext)=>penny.fetch(request,ownerMailbox(bindings),execution)}

it('[BASE-ACCESS-004] a Business-claimed owner is verified and their agent works before any sign-in; a later sign-in is the same operator',async()=>{
 const email='owner@penny.invalid',issuer='https://business.example.test',installationId='paired-penny',kid='ring'
 const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify'])
 // What the deploy's owner claim (/auth/owner-claim, Base's owner-claim transaction) leaves: the native owner, no session
 // used and no Penny product actor, because nobody has signed in.
 const ownerId=crypto.randomUUID(),now=Date.now()
 await env.DB.batch([
  env.DB.prepare('INSERT INTO oa_bootstrap(singleton,claim_id,claimed_at) VALUES(1,?,?)').bind(ownerId,now),
  env.DB.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,?,'Owner','owner','active',?)").bind(ownerId,email,now),
 ])
 expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM operators').first('n')).toBe(0)
 // The pairing's trust; Penny's own owner setting stays OPERATOR_EMAIL.
 const trust={RER_OWNER_CLAIM_ISSUER:issuer,RER_OWNER_CLAIM_INSTALLATION_ID:installationId,RER_OWNER_CLAIM_APP_ORIGIN:origin,
  RER_OWNER_CLAIM_PUBLIC_KEYS:JSON.stringify({[kid]:await crypto.subtle.exportKey('jwk',keys.publicKey)})}
 const paired={...env,...trust} as AppBindings

 // app.verify_owner: the platform's signRerGrant (src/business/door/rer-grant.ts), ES256 rer-import-grant+jwt, action owner-claim-status.
 const grant=async()=>{
  const at=Math.floor(Date.now()/1000),jti=crypto.randomUUID(),json=(value:unknown)=>Buffer.from(JSON.stringify(value)).toString('base64url')
  const encoded=`${json({alg:'ES256',typ:'rer-import-grant+jwt',kid})}.${json({v:1,iss:issuer,aud:origin,installationId,email,jti,iat:at,exp:at+120,action:'owner-claim-status'})}`
  const signature=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,new TextEncoder().encode(encoded))
  return {jti,token:`${encoded}.${Buffer.from(signature).toString('base64url')}`}
 }
 const ask=async(bindings:AppBindings,token?:string)=>{
  const execution=createExecutionContext()
  const response=await worker.fetch(new Request(origin+'/api/rer/owner-claim-status',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json',...token?{Authorization:`Bearer ${token}`}:{}},body:'{}'}),bindings,execution)
  await waitOnExecutionContext(execution);return response
 }
 const {jti,token}=await grant(),answer=await ask(paired,token)
 expect(answer.status,await answer.clone().text()).toBe(200)
 const observed=proof.parse(await answer.json())
 expect(observed).toMatchObject({installationId,appOrigin:origin,email,challenge:jti,owner:{id:ownerId},importDoor:{enabled:false}})
 expect((await ask(paired)).status).toBe(401)
 expect((await ask(env,(await grant()).token)).status).toBe(404)

 // app.access: the Business's settings and policy, then a bearer for the owner's agent, and a real tool call.
 const signer={issuer,installationId,kid,privateKey:keys.privateKey},business='paired-business',sub='business-owner'
 const runtime=createPennyRuntime(paired),door=pennyAgentDoor(runtime)
 const post=(path:string,body:unknown,headers={})=>new Request(origin+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...headers},body:JSON.stringify(body)})
 const at=Math.floor(Date.now()/1000)
 const settings=await signJws(keys.privateKey,kid,'rer-business-settings+jwt',{v:1,iss:issuer,aud:origin,sub:installationId,business,email,owner_id:sub,jti:crypto.randomUUID(),iat:at,exp:at+300,rev:1,values:{},logo:null,team:null})
 expect((await pennyBusiness(runtime).handle(post('/api/rer/business-settings',{settings})))?.status).toBe(200)
 const context={signer,origin,business,person:{sub,email},agentId:'paired-agent',consent:'paired-consent',surface:{specialist:'feedback-triager',tools:[{scope:'workspace:read'}]}}
 expect((await door.handle(post('/api/rer/agent-policy',await policyEnvelope(context,autonomousPolicy()))))?.status).toBe(200)
 // The manager reads what waits for review: the held request, not the approved one.
 const at0='2026-12-10T00:00:00.000Z'
 await env.DB.batch([
  env.DB.prepare("INSERT INTO boards(id,slug,name,visibility,position,created_at,updated_at) VALUES('held-board','held','Held','internal',9,?,?)").bind(at0,at0),
  ...[['waiting','awaiting_review'],['done','approved']].map(([slug,moderation])=>env.DB.prepare("INSERT INTO requests(id,slug,board_id,title,description,moderation_state,public_state,created_at,updated_at) VALUES(?,?,'held-board',?,'Synthetic',?,'unpublished',?,?)").bind(slug,slug,slug,moderation,at0,at0)),
 ])
 const reader=await accessToken(context)
 const callTool=async(name:string,args:Record<string,unknown>,bearer=reader)=>{
  const response=await door.handle(post('/mcp',{jsonrpc:'2.0',id:crypto.randomUUID(),method:'tools/call',params:{name,arguments:args}},
   {Accept:'application/json, text/event-stream','MCP-Protocol-Version':'2025-11-25',Authorization:`Bearer ${bearer}`}))
  const raw=await response!.text()
  return {raw,status:response!.status,result:JSON.parse(raw.startsWith('data:')?raw.split('\n').find(line=>line.startsWith('data:'))!.slice(5):raw).result}
 }
 const unreviewed=await callTool('penny.search',{unreviewed:true})
 expect(unreviewed.status,unreviewed.raw).toBe(200)
 expect(unreviewed.result?.isError,unreviewed.raw).not.toBe(true)
 expect(unreviewed.raw).toContain('waiting')
 expect(unreviewed.raw).not.toContain('done')
 // A filter the list does not have is refused with its reason, never a server error.
 const wrong=await callTool('penny.search',{status:'unreviewed'})
 expect(wrong.status,wrong.raw).toBe(200)
 expect(wrong.result?.isError,wrong.raw).toBe(true)
 expect(wrong.raw).toContain('invalid_arguments')
 const actor=await env.DB.prepare('SELECT actor_id FROM penny_agent_people WHERE native_operator_id=?').bind(ownerId).first<string>('actor_id')
 expect(actor).toBeTruthy()

 // A scoped agent updates a published request through the same native workflow the board reads.
 await env.DB.batch([
  env.DB.prepare("INSERT INTO boards(id,slug,name,visibility,position,created_at,updated_at) VALUES('public-board','feedback','Feedback','public',0,?,?)").bind(at0,at0),
  env.DB.prepare(`INSERT INTO requests(id,slug,board_id,title,description,moderation_state,public_state,public_title,public_description,published_at,created_at,updated_at)
    VALUES('csv-export','csv-export','public-board','Export orders as CSV','Export filtered orders.','approved','open','Export orders as CSV','Export filtered orders.',?,?,?)`).bind(at0,at0,at0),
 ])
 const record=await callTool('penny.requests.get',{slug:'csv-export'})
 const args={slug:'csv-export',revision:record.result.structuredContent.revision,status:'planned',
  body:'CSV export is planned.',publicEta:'2027-Q1',idempotency_key:crypto.randomUUID()}
 const change='penny.requests.set_status'
 const denied=await callTool(change,args)
 expect(denied.status).toBe(403)
 expect(denied.raw).toContain('insufficient_scope')
 const writer=await accessToken(context,{scope:'status:write'})
 const updated=await callTool(change,args,writer)
 expect(updated.status,updated.raw).toBe(200)
 expect(updated.result.structuredContent).toEqual({ok:true,updateId:expect.any(String),_notice:expect.any(String)})
 expect(updated.result._meta['com.runeditrun/decision'].classes).toMatchObject([{class:'external',facts:{counterparty:'public',measure:1}}])
 expect((await callTool(change,args,writer)).result.structuredContent).toEqual(updated.result.structuredContent)
 const stale=await callTool(change,{...args,status:'in_progress',idempotency_key:crypto.randomUUID()},writer)
 expect(stale.raw).toContain('revision_conflict')
 const published=await call('/api/public/requests/csv-export')
 expect(await published.json()).toMatchObject({status:'planned',publicEta:'2027-Q1',statusUpdates:[{id:updated.result.structuredContent.updateId,body:args.body}]})
 expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM request_status_updates WHERE request_id='csv-export'").first('n')).toBe(1)
 expect(await env.DB.prepare("SELECT agent_id,actor_id FROM audit_entries WHERE action='request.status_changed'").first()).toEqual({agent_id:context.agentId,actor_id:actor})

 // The owner signs in later: the same product actor, not a second one.
 const cookie=await signIn(email)
 expect((await call('/api/operator/overview',undefined,cookie)).status).toBe(200)
 expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM operators').first('n')).toBe(1)
 expect(await env.DB.prepare('SELECT id FROM operators WHERE email=?').bind(email).first('id')).toBe(actor)

 // [SURFACE-003 NOTIFY-005] Approve reviewed wording, ship and reopen the
 // specific delivery outcomes. A late mute must win over the queued status.
 expect((await finishFirstRun(cookie,'UTC')).status).toBe(303)
 const g=await graph(cookie),slug=await g.submit(g.author,true)
 const held=(await callTool('penny.requests.get',{slug})).result.structuredContent
 const approve={slug,revision:held.revision,verdict:'approved',title:'CSV download',description:'Include every column.',idempotency_key:crypto.randomUUID()}
 const decide='penny.moderation.decide',moderator=await accessToken(context,{scope:'moderation:write'})
 expect((await callTool(decide,approve,writer)).status).toBe(403)
 const approval=(await callTool(decide,approve,moderator)).result.structuredContent
 expect(approval.moderationState).toBe('approved')
 expect((await callTool(decide,approve,moderator)).result.structuredContent).toEqual(approval)
 expect(await (await call('/api/public/requests/'+slug)).text()).not.toContain(held.description)
 expect((await call('/api/public/requests/'+slug+'/follow',{},g.voter)).status).toBe(204)
 const shipped={slug,revision:approval.revision,status:'shipped',body:'CSV exports now include the last column.',idempotency_key:crypto.randomUUID()}
 const publishedStatus=(await callTool(change,shipped,writer)).result
 expect(publishedStatus._meta['com.runeditrun/decision'].classes).toMatchObject([{class:'external',facts:{measure:2}}])
 const updateId=publishedStatus.structuredContent.updateId
 const outcomes=async()=> (await callTool('penny.requests.deliveries',{slug,updateId})).result.structuredContent
 expect((await outcomes()).counts.queued).toBe(2)
 expect((await call('/api/public/requester/notifications',{muted:true},g.voter,'PATCH')).status).toBe(200)
 await g.flush()
 expect((await callTool(change,shipped,writer)).result.structuredContent.updateId).toBe(updateId)
 await g.flush()
 expect(g.sent).toHaveLength(1)
 expect(body(g.sent[0])).toContain(shipped.body)
 expect(g.sent[0].from.name).toContain(' for ')
 const report=await outcomes()
 expect(report.recipients).toMatchObject([{role:'submitter',state:'accepted'},{role:'follower',state:'suppressed',reason:'recipient_muted'}])
 expect(JSON.stringify(report)).not.toContain('@')
})
