import {askNetwork} from '../fixtures/ai/ask-network'
import {proveEvidenceResources} from './agent-resources'
import {proveOperatorPublication} from './operator-request-publication'
import {proveRedaction,proveCapturedRedaction} from './redaction-fixture'
import {incomingEmail,proveEmailCapture} from './email-capture-fixture'
import {draftNetwork} from '../fixtures/ai/draft-network'
import {providerMessages} from './provider-messages'
import {mockMail} from './support'
import {explicitConsentBoard} from './explicit-consent-board'
import { applyD1Migrations,reset } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeEach,afterEach,expect,inject,it,vi } from 'vitest'
import { createPennyApi } from '@/core/app/api'
import { createPennyRuntime } from '@/core/app/runtime'
import { drainNotifications } from '@/core/features/notifications/delivery'
import { drainReleaseDeliveries } from '@/core/features/releases/delivery'
import { call as builtCall } from './support'
import type { Archive,ErasureJournal } from '@/core/features/data/archive'
import type { EvidenceVersion,EvidenceAttachments,RequestSuggestion } from '@/core/features/evidence/types'
import type { OperatorAccountDetail,OperatorDecisionBrief } from '@/core/shared/api/operator'
const app=createPennyApi(),origin='https://127.0.0.1:8787'
const devKey='synthetic-evidence-checkout-key-for-local-outbox-tests'
let slackPosts:{url:string;body:string}[]=[],askPrompts:unknown[]=[]
let ai=false,onModel:()=>Promise<void>=async()=>{}
const modelEdge={send:async(wire:{url:string;body:string})=>{
 expect(wire.url).toBe('https://api.anthropic.com/v1/messages')
 const input=JSON.parse(JSON.parse(wire.body).messages[0].content)
 for(const value of input.task==='ask'?['987654321','Private renewal risk']:['Secret Acme account','987654321','Private operator request note'])expect(JSON.stringify(input)).not.toContain(value)
 if(input.task==='ask')askPrompts.push(input)
 await onModel()
 return {status:200,headers:{},body:JSON.stringify({content:[{type:'text',text:JSON.stringify(input.task==='ask'?askNetwork(input):draftNetwork(input))}],stop_reason:'end_turn',usage:{input_tokens:103,output_tokens:211}})}
}}
const bindings=()=>({...env,...(ai?{PENNY_AI:JSON.stringify({anthropic:{apiKey:'synthetic-draft-network-key',models:[{id:'fixture-claude',inputMicrosPerToken:0.1,outputMicrosPerToken:0.5,maxOutputTokens:600}]}}),PENNY_LEARNING_EGRESS:modelEdge,PENNY_EGRESS:{send:async(wire:{url:string;body:string})=>{slackPosts.push(wire);return {status:200,headers:{},body:'ok'}}}}:{}),RER_DEV_KEY:devKey,PENNY_ENVIRONMENT:'test',APP_ORIGIN:origin,MAIL_PROVIDER:'sendgrid',MAIL_FROM:'penny@localhost.test',MAIL_API_KEY:'synthetic-provider-test-key',WORKSPACE_TIMEZONE:'UTC'})
let ip=0
function call(path:string,body?:unknown,headers:Record<string,string>={},method=body===undefined?'GET':'POST'){
 return app.fetch(new Request(origin+path,{method,redirect:'manual',headers:{Host:'127.0.0.1:8787',Origin:origin,'CF-Connecting-IP':`192.0.2.${++ip}`,...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})}),bindings())
}
async function json<T>(response:Response|Promise<Response>,status=200):Promise<T>{const r=await response;expect(r.status,await r.clone().text()).toBe(status);return r.json() as Promise<T>}
beforeEach(async()=>{ai=false;slackPosts=[];askPrompts=[];onModel=async()=>{};await reset();await applyD1Migrations(env.DB,inject('migrations'));mockMail()})
afterEach(()=>vi.restoreAllMocks())
async function fixture(){
 const boot=await call('/auth/bootstrap',{token:'synthetic-base-setup-token-for-worker-tests',displayName:'Owner'});expect(boot.status).toBe(303)
 const operator={Cookie:boot.headers.get('set-cookie')!.split(';')[0]},actor=(await env.DB.prepare('SELECT id FROM operators').first<{id:string}>())?.id
 // Map the native actor using a private route, as on the first operator visit.
 await call('/api/operator/evidence',undefined,operator)
 const ownerId=actor??(await env.DB.prepare('SELECT id FROM operators').first<{id:string}>())?.id
 await json(call('/api/operator/boards',{name:'Feedback',slug:'feedback',visibility:'public'},operator),201)
 await explicitConsentBoard('feedback',async(path,method,body)=>call(path,body,operator,method))
 const request=await json<{id:string;slug:string}>(call('/api/operator/requests',{title:'Export project reports',description:'CSV workspace reports',boardSlug:'feedback',evidenceIds:[]},operator),201)
 const id=ownerId??(await env.DB.prepare('SELECT id FROM operators').first<{id:string}>())!.id
 const decision=await json<{id:string;slug:string}>(call('/api/operator/decisions',{question:'How should reports improve?',ownerOperatorId:id},operator),201)
 const bet=await json<{id:string}>(call(`/api/operator/decisions/${decision.id}/bets`,{title:'CSV exports',summary:'Allow report exports'},operator),201)
 const account=await json<{id:string;slug:string}>(call('/api/operator/accounts',{name:'Secret Acme account',internalOwnerId:id,revenueCents:987654321,renewalDate:'2027-09-21',health:'Private renewal risk'},operator),201)
 const evidenceInput={sourceType:'free_text',sourceLabel:'Private sales call attribution',namedSpeaker:'Private speaker',wording:'Private evidence wording',observedAt:'2026-10-10T10:00:00Z',accountId:account.id,requestLinks:[{id:request.id,stance:'supporting'}],betLinks:[{id:bet.id,stance:'supporting'}]}
 const evidence=await json<{id:string;versionId:string}>(call('/api/operator/evidence',evidenceInput,operator),201)
 return {operator,actor:id,request,decision,bet,account,evidence,evidenceInput}
}
async function person(){
 await json(call('/api/public/identity/email',{email:'requester@example.test',displayName:'Requester'}),202)
 const message=(await providerMessages().list())[0].message
 const token=new URL(message.text.match(/https?:\/\/\S+/)![0]).hash.slice(7)
 const result=await json<{token:string}>(call('/api/public/identity/email/verify',{token}))
 return {Authorization:`Bearer ${result.token}`}
}
async function publish(g:Awaited<ReturnType<typeof fixture>>){
 await env.DB.prepare("UPDATE requests SET public_title='Export project reports',public_description='CSV workspace reports',public_state='open',moderation_state='approved',published_at=? WHERE id=?").bind(new Date().toISOString(),g.request.id).run()
}
async function proveEvidenceCapture(g:Awaited<ReturnType<typeof fixture>>){
 for(const sourceType of ['sales_call','support_conversation','interview','email','free_text']){
  const sourceLabel=sourceType==='free_text'?'synthetic-penny-1':null
  const item=await json<{id:string}>(call('/api/operator/evidence',{sourceType,sourceLabel,wording:'Synthetic captured words',observedAt:'2026-10-22T10:00:00Z'},g.operator),201)
  const page=await json<{items:{id:string;sourceType:string;sourceLabel:string|null}[]}>(call('/api/operator/evidence',undefined,g.operator))
  expect(page.items.find(row=>row.id===item.id)).toMatchObject({sourceType,sourceLabel})
  expect(await env.DB.prepare('SELECT e.*,v.wording FROM evidence_items e JOIN evidence_versions v ON v.evidence_id=e.id WHERE e.id=?').bind(item.id).first()).toMatchObject({source_type:sourceType,source_label:sourceLabel,wording:'Synthetic captured words',observed_at:'2026-10-22T10:00:00Z',recorded_by_operator_id:g.actor,named_speaker:null,requester_id:null,account_id:null})
 }
 const count=()=>env.DB.prepare('SELECT count(*) n FROM evidence_items').first('n'),before=await count()
 expect((await call('/api/operator/evidence',{sourceType:'free_text',wording:'Missing source',observedAt:'2026-10-22T10:00:00Z'},g.operator)).status).toBe(422)
 expect(await count()).toBe(before)
 const requester=await person(),requests=await env.DB.prepare('SELECT * FROM requests ORDER BY id').all()
 await env.DB.exec("CREATE TRIGGER synthetic_penny_capture_failure BEFORE INSERT ON evidence_items BEGIN SELECT RAISE(ABORT,'synthetic capture failure'); END")
 try{expect((await call('/api/public/requests',{title:'synthetic-penny-2',description:'Atomic submission',boardSlug:'feedback',idempotencyKey:crypto.randomUUID()},requester)).status).toBe(503)}finally{await env.DB.exec('DROP TRIGGER synthetic_penny_capture_failure')}
 expect((await env.DB.prepare('SELECT * FROM requests ORDER BY id').all()).results).toEqual(requests.results)
 expect(await count()).toBe(before)
 expect(await env.DB.prepare('SELECT e.*,v.wording FROM evidence_items e JOIN evidence_versions v ON v.evidence_id=e.id WHERE e.id=?').bind(g.evidence.id).first()).toMatchObject({source_type:g.evidenceInput.sourceType,source_label:g.evidenceInput.sourceLabel,wording:g.evidenceInput.wording,observed_at:g.evidenceInput.observedAt,recorded_by_operator_id:g.actor,named_speaker:g.evidenceInput.namedSpeaker,requester_id:null,account_id:g.account.id})
 const associated=await env.DB.prepare('SELECT requester_id FROM native_requester_sessions ORDER BY created_at DESC LIMIT 1').first<string>('requester_id')
 await env.DB.prepare('INSERT INTO requester_account_links(requester_id,account_id,created_at) VALUES(?,?,?)').bind(associated,g.account.id,new Date().toISOString()).run()
 const submitted=await json<{id:string;slug:string}>(call('/api/public/requests',{title:'synthetic-penny-3',description:'Original requester words',boardSlug:'feedback',idempotencyKey:crypto.randomUUID()},requester),201)
 const captured=await env.DB.prepare('SELECT e.*,v.wording,r.author_requester_id FROM evidence_items e JOIN evidence_versions v ON v.evidence_id=e.id JOIN request_evidence_links l ON l.evidence_id=e.id JOIN requests r ON r.id=l.request_id WHERE r.slug=?').bind(submitted.slug).first<{requester_id:string;author_requester_id:string;observed_at:string}>()
 expect(captured).toMatchObject({source_type:'portal_request',wording:'synthetic-penny-3\n\nOriginal requester words',recorded_by_operator_id:null,named_speaker:null,account_id:null})
 expect(captured!.requester_id).toBe(captured!.author_requester_id)
 expect(Number.isFinite(Date.parse(captured!.observed_at))).toBe(true)
}
it('[EVID-005] account writes require an owner and context includes transaction-linked requests and decisions in observed-time order',async()=>{
 const g=await fixture()
 const accountCount=await env.DB.prepare('SELECT count(*) n FROM accounts').first('n')
 for(const owner of [{internalOwnerId:null},{},{internalOwnerId:''},{internalOwnerId:'   '},{internalOwnerId:'absent'}]){
  const status=owner.internalOwnerId==='absent'?422:400
  expect((await call('/api/operator/accounts',{name:'Unowned account',...owner},g.operator)).status).toBe(status)
  expect((await call(`/api/operator/accounts/${g.account.id}`,{name:'Unowned account',...owner},g.operator,'PATCH')).status).toBe(status)
 }
 expect(await env.DB.prepare('SELECT count(*) n FROM accounts').first('n')).toBe(accountCount)
 expect(await env.DB.prepare('SELECT name,internal_owner_id AS owner FROM accounts WHERE id=?').bind(g.account.id).first()).toEqual({name:'Secret Acme account',owner:g.actor})
 // Historical nullable ownership remains readable, but editing must assign an owner.
 await env.DB.prepare('UPDATE accounts SET internal_owner_id=NULL WHERE id=?').bind(g.account.id).run()
 const historical=await json<OperatorAccountDetail>(call(`/api/operator/accounts/${g.account.slug}`,undefined,g.operator))
 expect(historical.owner).toBeNull()
 expect((await call(`/api/operator/accounts/${g.account.id}`,{name:historical.name,internalOwnerId:null},g.operator,'PATCH')).status).toBe(400)
 const minimal=await json<{slug:string}>(call('/api/operator/accounts',{name:'Owned without commercial fields',internalOwnerId:g.actor},g.operator),201)
 expect(await json<OperatorAccountDetail>(call(`/api/operator/accounts/${minimal.slug}`,undefined,g.operator))).toMatchObject({owner:{id:g.actor},revenueCents:null,renewalDate:null,health:null})
 await person()
 const requester=await env.DB.prepare('SELECT r.id,r.display_name AS displayName,a.email FROM requesters r JOIN requester_addresses a ON a.requester_id=r.id WHERE a.email=? AND a.verified_at IS NOT NULL').bind('requester@example.test').first<{id:string;displayName:string;email:string}>()
 expect(requester).toMatchObject({displayName:'Requester',email:'requester@example.test'})
 await env.DB.prepare('INSERT INTO requester_account_links(requester_id,account_id,created_at) VALUES(?,?,?)').bind(requester!.id,g.account.id,new Date().toISOString()).run()
 await json(call(`/api/operator/accounts/${g.account.id}`,{name:'Secret Acme account',internalOwnerId:g.actor,revenueCents:987654321,renewalDate:'2027-09-21',health:'Private renewal risk'},g.operator,'PATCH'))
 const earlier=await json<{id:string}>(call('/api/operator/evidence',{...g.evidenceInput,observedAt:'2026-10-09T10:00:00+10:00'},g.operator),201)
 const account=await json<OperatorAccountDetail>(call(`/api/operator/accounts/${g.account.slug}`,undefined,g.operator))
 expect(account).toMatchObject({name:'Secret Acme account',owner:{id:g.actor},revenueCents:987654321,renewalDate:'2027-09-21',health:'Private renewal risk',requests:[{id:g.request.id}],decisions:[{slug:g.decision.slug}]})
 expect(account.requesters).toEqual([requester])
 expect(account.requesterCount).toBe(1)
 expect(account.evidence.map(e=>e.id)).toEqual([g.evidence.id,earlier.id])
 const decision=await json<OperatorDecisionBrief>(call(`/api/operator/decisions/${g.decision.slug}`,undefined,g.operator))
 expect(decision.bets[0].evidence.map(e=>e.id)).toContain(g.evidence.id)
 const links=await json<{target:string;targetId:string}[]>(call(`/api/operator/evidence/${g.evidence.id}/links`,undefined,g.operator));expect(links).toEqual(expect.arrayContaining([expect.objectContaining({target:'request',targetId:g.request.id}),expect.objectContaining({target:'bet',targetId:g.bet.id})]))
 const before=await env.DB.prepare('SELECT count(*) n FROM evidence_items').first('n')
 expect((await call('/api/operator/evidence',{...g.evidenceInput,betLinks:[{id:'absent',stance:'supporting'}]},g.operator)).status).toBe(422)
 expect(await env.DB.prepare('SELECT count(*) n FROM evidence_items').first('n')).toBe(before)
 const now=new Date().toISOString()
 await env.DB.prepare("INSERT INTO releases(id,slug,state,author_operator_id,created_at,updated_at) VALUES('release','release','draft',?,?,?)").bind(g.actor,now,now).run()
 const outcome=await json<{id:string}>(call('/api/operator/evidence',{...g.evidenceInput,releaseId:'release'},g.operator),201)
 expect(await env.DB.prepare('SELECT release_id FROM evidence_items WHERE id=?').bind(outcome.id).first('release_id')).toBe('release')
})
it('[AI-008] every capture door stores marked excerpts in D1, search and the archive',async()=>{await proveCapturedRedaction(call,fixture,person)})
it('[AI-008 EVID-010] edits retain wording versions and reject stale authority; explicit owner redaction irreversibly removes sensitive wording',async()=>{
 const g=await fixture(),path=`/api/operator/evidence/${g.evidence.id}`
 const edited=await json<{id:string;versionId:string}>(call(path+'/wording',{wording:'A revised private quotation',expectedVersionId:g.evidence.versionId},g.operator,'PATCH'))
 expect(edited.id).toBe(g.evidence.id)
 expect((await call(path+'/wording',{wording:'Stale overwrite',expectedVersionId:g.evidence.versionId},g.operator,'PATCH')).status).toBe(409)
 const versions=await json<EvidenceVersion[]>(call(path+'/versions',undefined,g.operator));expect(versions.map(v=>v.wording)).toEqual(['A revised private quotation','Private evidence wording'])
 for(const headers of [{},await person()])expect((await call(path+'/versions',undefined,headers)).status).toBe(401)
 expect((await call(path+'/wording',{wording:'Foreign origin',expectedVersionId:edited.versionId},{...g.operator,Origin:'https://foreign.test'},'PATCH')).status).toBe(403)
 await env.DB.prepare('UPDATE oa_sessions SET revoked_at=?').bind(Date.now()).run()
 expect((await call(path+'/wording',{wording:'Revoked',expectedVersionId:edited.versionId},g.operator,'PATCH')).status).toBe(401)
 expect(await env.DB.prepare('SELECT count(*) n FROM evidence_versions WHERE evidence_id=?').bind(g.evidence.id).first('n')).toBe(2)
 await proveRedaction(call,fixture,person)
})
it('[EVID-007][REQ-004] deterministic published-only suggestions rank lexical overlap within 500ms without linking, merging or creating drafts',async()=>{
 const g=await fixture();await publish(g)
 const board=(await env.DB.prepare("SELECT id FROM boards WHERE slug='feedback'").first<{id:string}>())!.id,now=new Date().toISOString()
 await env.DB.batch(Array.from({length:320},(_,index)=>env.DB.prepare(`INSERT INTO requests(id,slug,board_id,title,description,public_title,public_description,moderation_state,public_state,published_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'approved','open',?,?,?)`).bind(`extra-${index}`,`extra-${String(index).padStart(3,'0')}`,board,index<6?'Project reports':'Unrelated item',index<6?'CSV exporting workspace':'Other topic',index<6?'Project reports':'Unrelated item',index<6?'CSV exporting workspace':'Other topic',now,now,now)))
 await env.DB.prepare("UPDATE requests SET moderation_state='awaiting_review',public_title='Export project reports',public_description='CSV workspace reports' WHERE id='extra-0'").run()
 await env.DB.prepare("INSERT INTO boards(id,slug,name,visibility,position,archived_at,created_at,updated_at) VALUES('archived','archived','Archived','public',1,?,?,?)").bind(now,now,now).run()
 await env.DB.prepare("UPDATE requests SET board_id='archived' WHERE id='extra-1'").run()
 await env.DB.batch([
  env.DB.prepare("UPDATE requests SET title='PrOjEcT [REPORTS] CSV',public_title='PrOjEcT [REPORTS] CSV',description='Exporting workspaces',public_description='Exporting workspaces' WHERE id='extra-2'"),
  env.DB.prepare("UPDATE requests SET title='Project reports — CSV',public_title='Project reports — CSV' WHERE id='extra-3'"),
  env.DB.prepare("UPDATE requests SET title='Projector reporting CSVexport',public_title='Projector reporting CSVexport',description='No exact overlap',public_description='No exact overlap' WHERE id='extra-9'"),
  env.DB.prepare("UPDATE requests SET title='NAÏVE résumé',public_title='NAÏVE résumé',description='International wording',public_description='International wording' WHERE id='extra-10'"),
  env.DB.prepare("UPDATE requests SET title='A list for my club',public_title='A list for my club',description='Print it for the people in the hall',public_description='Print it for the people in the hall' WHERE id='extra-12'"),
  env.DB.prepare("INSERT INTO requesters(id,display_name,blocked_at,created_at,updated_at) VALUES('synthetic-penny-2','Blocked requester',?,?,?)").bind(now,now,now),
  env.DB.prepare("UPDATE requests SET author_requester_id='synthetic-penny-2',title='Export project reports CSV',public_title='Export project reports CSV' WHERE id='extra-11'"),
 ])
 const requester=await person()
 await json(call('/api/operator/requests/extra-006/merge',{targetSlug:'extra-007',notifySubscribers:false},g.operator))
 await env.DB.prepare(`INSERT INTO request_content_submissions(id,request_id,requester_id,title,description,moderation_state,created_at,updated_at)
 VALUES('synthetic-penny-1',?,(SELECT id FROM requesters LIMIT 1),'Synthetic pending edit','Unapproved wording','awaiting_review',?,?)`).bind(g.request.id,now,now).run()
 const suggestionState=async()=>{
  const queries={
   requestLinks:'SELECT * FROM request_evidence_links ORDER BY request_id,evidence_id',
   requestEvidenceContributions:'SELECT * FROM request_evidence_contributions ORDER BY request_id,evidence_id',
   betLinks:'SELECT * FROM candidate_bet_evidence_links ORDER BY candidate_bet_id,evidence_id',
   merges:'SELECT * FROM request_merges ORDER BY id',
   mergeTargets:'SELECT id,merged_into_request_id,merged_at FROM requests ORDER BY id',
   requests:'SELECT * FROM requests ORDER BY id',
   evidence:'SELECT * FROM evidence_items ORDER BY id',
   wording:'SELECT * FROM evidence_versions ORDER BY evidence_id,version_number',
   submissions:'SELECT * FROM request_content_submissions ORDER BY id',
  }
  const rows=await env.DB.batch(Object.values(queries).map(query=>env.DB.prepare(query)))
  return Object.fromEntries(Object.keys(queries).map((name,index)=>[name,rows[index].results]))
 }
 const beforeSuggestions=await suggestionState(),outboundCalls=vi.mocked(fetch).mock.calls.length
 expect(beforeSuggestions.requestLinks).toContainEqual(expect.objectContaining({request_id:g.request.id,evidence_id:g.evidence.id}))
 expect(beforeSuggestions.betLinks).toContainEqual(expect.objectContaining({candidate_bet_id:g.bet.id,evidence_id:g.evidence.id}))
 expect(beforeSuggestions.merges).toContainEqual(expect.objectContaining({source_request_id:'extra-6',target_request_id:'extra-7',unmerged_at:null}))
 expect(beforeSuggestions.mergeTargets).toContainEqual(expect.objectContaining({id:'extra-6',merged_into_request_id:'extra-7'}))
 expect(beforeSuggestions.submissions).toContainEqual(expect.objectContaining({id:'synthetic-penny-1',moderation_state:'awaiting_review'}))
 const start=performance.now(),suggestions=await json<RequestSuggestion[]>(call('/api/public/requests/suggestions?title=export%20project%20reports%20CSV')),elapsed=performance.now()-start
 expect(elapsed).toBeLessThan(500);console.log(`EVID-007: 321 requests, ${elapsed.toFixed(1)}ms`)
 expect(suggestions).toHaveLength(5);expect(suggestions[0]).toMatchObject({slug:g.request.slug,matchedTerms:['export','project','reports','csv']})
 expect(suggestions.some(s=>['extra-000','extra-001','extra-011'].includes(s.slug))).toBe(false)
 expect(suggestions.slice(1).every(s=>!s.matchedTerms.includes('export'))).toBe(true)
 expect(suggestions.map(s=>s.slug)).toEqual([g.request.slug,'extra-002','extra-003','extra-004','extra-005'])
 expect(await suggestionState()).toEqual(beforeSuggestions)
 expect(await json(call('/api/public/requests/suggestions?title=export%20project%20reports%20CSV'))).toEqual(suggestions)
 expect(await suggestionState()).toEqual(beforeSuggestions)
 expect(await json(call('/api/public/requests/suggestions?title=export%20project%20reports%20CSV',undefined,requester))).toEqual(suggestions)
 expect(await suggestionState()).toEqual(beforeSuggestions)
 const internal=await json<RequestSuggestion[]>(call('/api/operator/requests/suggestions?title=project%20reports',undefined,g.operator));expect(internal).toHaveLength(5);expect(internal.every(s=>s.id)).toBe(true)
 expect(await suggestionState()).toEqual(beforeSuggestions)
 expect(await json(call('/api/operator/requests/suggestions?title=project%20reports',undefined,g.operator))).toEqual(internal)
 expect(await suggestionState()).toEqual(beforeSuggestions)
 // Filler words match nothing: a shared "for the" is not a shared wish.
 const publicly=(title:string)=>json<RequestSuggestion[]>(call('/api/public/requests/suggestions?title='+encodeURIComponent(title)))
 expect(await publicly('reports for the project in my')).toEqual((await publicly('reports project')))
 expect(await publicly('for the')).toEqual([])
 for(const [path,headers] of [['/api/public/requests/suggestions',requester],['/api/operator/requests/suggestions',g.operator]] as const){
  const unicode=await json<RequestSuggestion[]>(call(path+'?title='+encodeURIComponent('naïve résumé'),undefined,headers))
  expect(unicode).toEqual([expect.objectContaining({slug:'extra-010',matchedTerms:['naïve','résumé']})])
  expect(await suggestionState()).toEqual(beforeSuggestions)
 }
 expect(vi.mocked(fetch)).toHaveBeenCalledTimes(outboundCalls)
 const before=await env.DB.batch(['requests','evidence_items','request_content_submissions'].map(table=>env.DB.prepare(`SELECT count(*) n FROM ${table}`)))
 expect((await call(`/api/public/requests/${g.request.slug}/vote`,{emailUpdates:false},requester)).status).toBe(204)
 expect((await call(`/api/public/requests/${g.request.slug}/follow`,{},requester)).status).toBe(204)
 const after=await env.DB.batch(['requests','evidence_items','request_content_submissions'].map(table=>env.DB.prepare(`SELECT count(*) n FROM ${table}`)))
 expect(after.map(r=>r.results)).toEqual(before.map(r=>r.results));expect(await env.DB.prepare('SELECT count(*) n FROM request_votes').first('n')).toBe(1);expect(await env.DB.prepare('SELECT count(*) n FROM request_follows').first('n')).toBe(1)
})
it('[EVID-001 CAP-009 EVID-008] captures source provenance atomically and keeps originals private with durable replay and upload custody',async()=>{
 const migrations=inject('migrations') as {name:string;queries:string[]}[]
 for(const cutoff of [88,91]){
 await reset();await applyD1Migrations(env.DB,migrations.filter(m=>Number(m.name.slice(0,4))<cutoff))
 await env.DB.prepare("INSERT INTO evidence_items(id,source_type,source_label,observed_at,review_state,created_at,updated_at) VALUES('synthetic-penny-upgrade','free_text','Prior capture','2026-10-01','unreviewed','2026-10-01','2026-10-01')").run()
 const previous=(await env.DB.prepare('SELECT * FROM evidence_items').all()).results
 await applyD1Migrations(env.DB,migrations);await applyD1Migrations(env.DB,migrations)
 expect((await env.DB.prepare('SELECT * FROM evidence_items').all()).results).toEqual(previous.map(row=>({...row,admitted_sender:null})))
 }
 const g=await fixture();await publish(g)
 await proveEvidenceCapture(g)
 const second=await json<{id:string}>(call('/api/operator/evidence',{sourceType:'interview',wording:'Private evidence wording',observedAt:'2026-10-22T10:00:00Z'},g.operator),201)
 await proveOperatorPublication(call,env.DB,g.operator,[g.evidence.id,second.id],g.actor)
 const mailBefore=(await providerMessages().list()).length
 await proveEmailCapture(call,env.DB,g.operator)
 expect((await providerMessages().list()).length).toBe(mailBefore)
 const file=new File(['original evidence bytes'],'source.pdf',{type:'application/pdf'})
 async function upload(path:string,headers:Record<string,string>,value:File=file){const form=new FormData();form.append('file',value);return app.fetch(new Request(origin+path,{method:'POST',headers:{Host:'127.0.0.1:8787',Origin:origin,...headers},body:form}),bindings())}
 const attachment=await json<{id:string}>(upload(`/api/operator/evidence/${g.evidence.id}/attachments`,g.operator),201)
 const download=`/api/operator/evidence-attachments/${attachment.id}`
 const original=await call(download,undefined,g.operator);expect(original.status).toBe(200)
 expect(new Uint8Array(await original.arrayBuffer())).toEqual(new Uint8Array(await file.arrayBuffer()))
 for(const headers of [{},await person()])expect((await call(download,undefined,headers)).status).toBe(401)
 expect((await call(`/api/public/attachments/${attachment.id}`)).status).toBe(404)
 expect((await upload(`/api/operator/evidence/${g.evidence.id}/attachments`,g.operator,new File(['x'],'bad.txt',{type:'text/plain'}))).status).toBe(400)
 const bundle=await json<{archive:Archive;journal:ErasureJournal}>(call('/api/operator/data/export',undefined,g.operator));expect(bundle.archive.files.map(f=>atob(f.bytes))).toContain('original evidence bytes')
 // An interrupted R2 write has durable custody and refuses export until recovered.
 const now=new Date().toISOString(),bytes=await file.arrayBuffer(),hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('')
 await env.DB.prepare("INSERT INTO evidence_attachment_uploads(id,evidence_id,storage_key,original_filename,content_type,byte_size,sha256,writing,created_at,updated_at) VALUES('interrupted',?,'evidence/interrupted','source.pdf','application/pdf',?,?,1,?,?)").bind(g.evidence.id,file.size,hash,now,now).run()
 expect((await call('/api/operator/data/export',undefined,g.operator)).status).toBe(409)
 expect((await call('/api/operator/evidence-uploads/interrupted/recover',{},g.operator)).status).toBe(409)
 await json(call('/api/operator/evidence-uploads/interrupted/release-writer',{confirmPriorWriterStopped:true},g.operator))
 expect((await call('/api/operator/data/export',undefined,g.operator)).status).toBe(409)
 expect((await upload('/api/operator/evidence-uploads/interrupted/recover',g.operator,new File(['different'],'source.pdf',{type:'application/pdf'}))).status).toBe(409)
 await json(upload('/api/operator/evidence-uploads/interrupted/recover',g.operator))
 const list=await json<EvidenceAttachments>(call(`/api/operator/evidence/${g.evidence.id}/attachments`,undefined,g.operator));expect(list.files).toHaveLength(2);expect(list.uploads).toHaveLength(0)
 await env.DB.prepare("UPDATE data_state SET phase='locked',lock_id='maintenance' WHERE singleton=1").run()
 expect((await upload(`/api/operator/evidence/${g.evidence.id}/attachments`,g.operator)).status).toBe(409)
 await env.DB.prepare("UPDATE data_state SET phase='idle',lock_id=NULL WHERE singleton=1").run()
 const capturedEmail='synthetic-penny-1@example.test'
 const forwarder='operator@example.test'
 await json(call('/api/public/identity/email',{email:forwarder,displayName:'Synthetic admitted forwarder'}),202)
 const forwardMail=(await providerMessages().list()).find(row=>row.message.to.includes(forwarder))!.message
 await json(call('/api/public/identity/email/verify',{token:new URL(forwardMail.text!.match(/https?:\/\/\S+/)![0]).hash.slice(7)}))
 await json(call('/api/public/identity/email',{email:capturedEmail,displayName:'Synthetic captured customer'}),202)
 const sent=(await providerMessages().list()).find(row=>row.message.to.includes(capturedEmail))!
 const verification=new URL(sent.message.text!.match(/https?:\/\/\S+/)![0]).hash.slice(7)
 await json(call('/api/public/identity/email/verify',{token:verification}))
 const portable=await json<{archive:Archive;journal:ErasureJournal}>(call('/api/operator/data/export',undefined,g.operator))
 expect(portable.archive.tables.penny_email_capture_messages).toHaveLength(4)
 for(const item of portable.archive.tables.evidence_items.filter(row=>row.source_type==='email'&&row.admitted_sender!==null))expect(item.admitted_sender).toBe('operator@example.test')
 expect(JSON.stringify(portable)).not.toContain('<synthetic-penny-message-1@example.test>')
 await reset();await applyD1Migrations(env.DB,inject('migrations'))
 const boot=await call('/auth/bootstrap',{token:'synthetic-base-setup-token-for-worker-tests',displayName:'Owner'})
 expect(boot.status).toBe(303)
 const destination={Cookie:boot.headers.get('set-cookie')!.split(';')[0]}
 const complete=async(path:string,body:unknown)=>{
  let response=await call(path,body,destination);expect([200,202],await response.clone().text()).toContain(response.status)
  let result=await response.json() as {status:string;operationId:string}
  for(let step=0;result.status!=='complete'&&step<50;step++){response=await call(`/api/operator/data/operations/${result.operationId}/resume`,{},destination);expect([200,202],await response.clone().text()).toContain(response.status);result=await response.json() as typeof result}
  expect(result.status).toBe('complete')
 }
 await complete('/api/operator/data/import',portable)
 expect((await env.DB.prepare('SELECT * FROM penny_email_capture_messages ORDER BY message_digest').all()).results).toEqual([...portable.archive.tables.penny_email_capture_messages].sort((a,b)=>String(a.message_digest).localeCompare(String(b.message_digest))))
 expect((await env.DB.prepare("SELECT * FROM evidence_items WHERE source_type='email' ORDER BY id").all()).results).toEqual(portable.archive.tables.evidence_items.filter(row=>row.source_type==='email').sort((a,b)=>String(a.id).localeCompare(String(b.id))))
 const restoredCount=await env.DB.prepare('SELECT count(*) n FROM evidence_items').first('n')
 await incomingEmail();expect(await env.DB.prepare('SELECT count(*) n FROM evidence_items').first('n')).toBe(restoredCount)
 const requester=await env.DB.prepare('SELECT requester_id FROM requester_addresses WHERE email=?').bind(capturedEmail).first<string>('requester_id')
 const preview=await json<{planHash:string;blockedCopies:unknown[]}>(call('/api/operator/data/erasure/preview',{table:'requesters',id:requester},destination))
 expect(preview.blockedCopies).toEqual([])
 await complete('/api/operator/data/erasure',{table:'requesters',id:requester,planHash:preview.planHash})
 const erased=await json<{archive:Archive}>(call('/api/operator/data/export',undefined,destination))
 expect(JSON.stringify(erased)).not.toContain(capturedEmail)
 expect(erased.archive.tables.penny_email_capture_messages).toHaveLength(4)
 const erasedCount=await env.DB.prepare('SELECT count(*) n FROM evidence_items').first('n')
 await incomingEmail();expect(await env.DB.prepare('SELECT count(*) n FROM evidence_items').first('n')).toBe(erasedCount)
 const forwarderId=await env.DB.prepare('SELECT requester_id FROM requester_addresses WHERE email=?').bind(forwarder).first('requester_id')
 const forwardPreview=await json<{planHash:string;counts:Record<string,number>;blockedCopies:unknown[]}>(call('/api/operator/data/erasure/preview',{table:'requesters',id:forwarderId},destination))
 expect(forwardPreview.counts.evidence_items).toBe(3);expect(forwardPreview.blockedCopies).toEqual([])
 await complete('/api/operator/data/erasure',{table:'requesters',id:forwarderId,planHash:forwardPreview.planHash})
 expect(await env.DB.prepare('SELECT count(*) n FROM evidence_items WHERE admitted_sender=?').bind(forwarder).first('n')).toBe(0)
 expect(await env.DB.prepare('SELECT count(*) n FROM penny_email_capture_messages').first('n')).toBe(4)
 await proveEvidenceResources()
})
it('[AI-009 AI-006 EVID-006] answers and drafts resolve citations, enforce cost and role privacy, and send only to the chosen destination while keeping private records out of publication and requester mail',async()=>{
 const g=await fixture();await publish(g)
 const note='Private operator request note',rationale='Private commercial commitment rationale',alternative='Private alternative rejection'
 await json(call(`/api/operator/requests/${g.request.slug}/notes`,{body:note},g.operator),201)
 const commitment=await json<{itemId:string;slug:string}>(call(`/api/operator/decisions/${g.decision.id}/commit`,{selectedCandidateBetId:g.bet.id,rationale,ownerOperatorId:g.actor,confidence:'medium',reviewAt:'2026-11-01',noViableAlternativeReason:alternative},g.operator))
 const privateRoadmap={title:'Private delivery title',summary:'Private delivery summary',targetWindow:'Private target window',deliveryNotes:'Private delivery notes',accountImpact:'Private account impact'}
 await json(call(`/api/operator/roadmap/${commitment.itemId}`,{...privateRoadmap,ownerOperatorId:g.actor,confidence:'medium',decisionId:g.decision.id,candidateBetId:g.bet.id,publicTitle:null,publicSummary:null,evidenceIds:[g.evidence.id]},g.operator,'PATCH'))
 const {settings}=await json<{settings:Record<string,unknown>}>(call('/api/operator/settings/status-roadmap',undefined,g.operator))
 await json(call('/api/operator/settings/status-roadmap',{...settings,source:'approved_items'},g.operator,'PUT'))
 const roadmapCopy={title:'Downloadable project reports',summary:'Save your reports as a CSV file'}
 await json(call(`/api/operator/roadmap/${commitment.itemId}/approve`,{publicTitle:roadmapCopy.title,publicSummary:roadmapCopy.summary,boardSlug:'feedback',requestIds:[g.request.id]},g.operator))
 const transitionReason='Private shipment rationale'
 await json(call(`/api/operator/roadmap/${commitment.itemId}/move`,{status:'shipped',reason:transitionReason,idempotencyKey:'privacy-proof-shipment'},g.operator))
 const roadmapSlug=await env.DB.prepare('SELECT public_slug FROM roadmap_publications WHERE roadmap_item_id=?').bind(commitment.itemId).first<string>('public_slug')
 expect(roadmapSlug).toBeTypeOf('string')
 await env.DB.prepare("INSERT INTO tags(id,name,created_at,updated_at) VALUES('privacy-release-tag','Reporting',?,?)").bind(new Date().toISOString(),new Date().toISOString()).run()
 const releaseCopy={title:'Report downloads are available',body:'You can now download reports from your workspace.'}
 const release=await json<{id:string;slug:string}>(call('/api/operator/releases',{...releaseCopy,releaseType:'improved',tagIds:['privacy-release-tag'],publicationDate:'2026-10-11',targetIds:[commitment.itemId],authorOperatorId:g.actor},g.operator),201)
 const requester=await person();expect((await call(`/api/public/requests/${g.request.slug}/follow`,{},requester)).status).toBe(204)
 await json(call(`/api/operator/releases/${release.slug}/publish`,{},g.operator))
 // Post-release evidence retains the same commercial account and source attribution.
 const outcome=await json<{id:string}>(call('/api/operator/evidence',{...g.evidenceInput,releaseId:release.id},g.operator),201)
 const markers=['Secret Acme account','987654321','2027-09-21','Private renewal risk','Private sales call attribution','Private speaker','Private evidence wording','internalOwnerId','revenueCents','sourceLabel','namedSpeaker','sourceType','free_text','2026-10-10T10:00:00','renewalDate','accountImpact','deliveryNotes','targetWindow','ownerOperatorId','accountId',g.account.id,g.account.slug,g.actor,g.evidence.id,outcome.id,g.decision.id,g.decision.slug,g.bet.id,commitment.itemId,commitment.slug,'How should reports improve?','CSV exports','Allow report exports',note,rationale,alternative,transitionReason,...Object.values(privateRoadmap)]
 const safeRoadmap={slug:roadmapSlug,...roadmapCopy,status:'shipped',requests:[{slug:g.request.slug,title:'Export project reports'}]},safeRelease={slug:release.slug,...releaseCopy}
 const surfaces:[string,number,unknown?][]=[['/api/public/requests',200],[`/api/public/requests/${g.request.slug}`,200],['/api/public/requests/suggestions?title=reports',200],['/api/public/roadmap',200,[safeRoadmap]],[`/api/public/roadmap/${roadmapSlug}`,200,safeRoadmap],['/api/public/releases',200,[safeRelease]],[`/api/public/releases/${release.slug}`,200,safeRelease],[`/api/operator/accounts/${g.account.slug}`,401],[`/api/operator/evidence/${g.evidence.id}/versions`,401]]
 for(const [path,status,expected] of surfaces){const response=await call(path);expect(response.status,path).toBe(status);const body=await response.text();if(expected)expect(JSON.parse(body),path).toMatchObject(expected);for(const marker of markers)expect(body,path).not.toContain(marker)}
 const documents:[string,number,string[]?][]=[[`/portal/feedback/${g.request.slug}`,200],['/portal',302],['/portal/feedback',200],['/portal/roadmap',200,Object.values(roadmapCopy)],[`/portal/roadmap/${roadmapSlug}`,200,Object.values(roadmapCopy)],['/portal/updates',200,Object.values(releaseCopy)],[`/portal/updates/${release.slug}`,200,Object.values(releaseCopy)],['/sitemap.xml',404]]
 // Scan the complete built response, including metadata and serialized hydration data.
 for(const [path,status,approvedCopy] of documents){const response=await builtCall(path);expect(response.status,path).toBe(status);const html=await response.text();for(const text of approvedCopy??[])expect(html,path).toContain(text);for(const marker of markers)expect(html,path).not.toContain(marker)}
 await json(call(`/api/operator/requests/${g.request.slug}/status-updates`,{status:'under_review',body:'Reports are being reviewed',pinned:false},g.operator))
 // Subscriber mail waits for a postal address; record one so the requester's updates send.
 expect((await call('/api/operator/settings/business',{companyName:'Penny',postalAddress:'42 Synthetic Street, Brisbane QLD 4000'},g.operator,'PUT')).status).toBe(200)
 const nextDay=new Date();nextDay.setUTCDate(nextDay.getUTCDate()+1);nextDay.setUTCHours(12,0,0,0)
 await drainNotifications(createPennyRuntime(bindings()),()=>nextDay.getTime())
 await drainReleaseDeliveries(createPennyRuntime(bindings()),()=>nextDay.getTime())
 expect(await env.DB.prepare("SELECT count(*) n FROM notification_batches WHERE state='accepted'").first('n')).toBe(1)
 const deliveries=await env.DB.prepare("SELECT n.id,n.delivery_state AS state FROM notification_outbox n JOIN release_versions v ON v.id=n.subject_id WHERE n.event_type='release_version' AND v.release_id=?").bind(release.id).all<{id:string;state:string}>()
 expect(deliveries.results).toHaveLength(1);expect(deliveries.results[0].state).toBe('accepted')
 const messages=await providerMessages().list()
 expect(messages.length).toBeGreaterThan(1)
 expect((await call('/__dev/outbox',undefined,{'x-rer-dev-key':devKey})).status).toBe(404)
 const releaseMessages=messages.map(row=>row.message).filter(message=>message.deliveryId===deliveries.results[0].id)
 expect(releaseMessages).toHaveLength(1)
 expect(releaseMessages[0]).toMatchObject({to:['requester@example.test'],subject:releaseCopy.title})
 for(const approved of [releaseCopy.title,releaseCopy.body,`Export project reports: ${origin}/portal/feedback/${g.request.slug}`,`${origin}/portal/updates/${release.slug}`])expect(releaseMessages[0].text).toContain(approved)
 for(const message of messages)for(const marker of markers)expect(JSON.stringify(message.message)).not.toContain(marker)
 ai=true
 await json(call('/api/operator/settings/ai',{monthlyBudgetMicros:1000000,includePrivate:false,choices:[]},g.operator,'PUT'))
 const comment=await json<{id:string}>(call(`/api/operator/requests/${g.request.slug}/comments`,{body:'Can reports include a date filter?'},g.operator),201)
 const beforeDraft=await env.DB.prepare('SELECT count(*) n FROM request_comments').first('n')
 const notificationCount=await env.DB.prepare('SELECT count(*) n FROM notification_outbox').first('n')
 for(const [kind,id] of [['request',g.request.id],['decision',g.decision.id],['account',g.account.id],['comment',comment.id],['inbox',g.evidence.id]]){
  const result=await json<{text:string;citations:{id:string;href:string}[];flags:string[];notices:string[];costMicros:number}>(call('/api/operator/ai/drafts',{kind,id},g.operator))
  expect(result.citations.length).toBeGreaterThan(0);expect(result.citations.every(c=>c.id!=='evidence:missing-record')).toBe(true)
  expect(result.notices.some(n=>n.includes('unresolvable'))).toBe(true)
  expect(result.costMicros).toBe(116)
  for(const citation of result.citations){
   if(citation.id.startsWith('evidence:')){const versions=await json<{id:string}[]>(call(citation.href,undefined,g.operator));expect(versions.some(v=>`evidence:${v.id}`===citation.id)).toBe(true)}
   else {const stored=await json<{requestId:string;comments:{id:string}[]}>(call(`/api/operator/requests/${g.request.slug}/context`,undefined,g.operator));expect(citation.id===`request:${stored.requestId}`||stored.comments.some(c=>`comment:${c.id}`===citation.id)||citation.id===`decision:${g.decision.id}`||citation.id===`bet:${g.bet.id}`).toBe(true)}
  }
  if(kind==='comment'||kind==='inbox'){
   expect(result.flags).toContain('Account name')
   expect((await call(`/api/operator/requests/${g.request.slug}/comments`,{body:result.text,aiDraft:true},g.operator)).status).toBe(422)
  }
 }
 expect(await env.DB.prepare('SELECT count(*) n FROM request_comments').first('n')).toBe(beforeDraft)
 expect(await env.DB.prepare('SELECT count(*) n FROM notification_outbox').first('n')).toBe(notificationCount)
 for(const headers of [{},requester])expect((await call('/api/operator/ai/drafts',{kind:'request',id:g.request.id},headers)).status).toBe(401)
 await json(call(`/api/operator/requests/${g.request.slug}/comments`,{body:'Thank you. We are reviewing the report export evidence; no delivery date is committed.',aiDraft:true},g.operator),201)
 expect(await env.DB.prepare('SELECT count(*) n FROM request_comments').first('n')).toBe(Number(beforeDraft)+1)
 // AI-009 money first: refusing a run cannot call the edge or stop manual work.
 await json(call('/api/operator/settings/ai',{monthlyBudgetMicros:0,includePrivate:false,choices:[]},g.operator,'PUT'))
 const question='What does the report export evidence say about CSV date filters?'
 expect((await call('/api/operator/ai/ask',{question},g.operator)).status).toBe(409)
 expect(askPrompts).toHaveLength(0)
 expect((await call('/api/public/requests/suggestions?title=export')).status).toBe(200)
 expect((await call('/api/operator/triage',undefined,g.operator)).status).toBe(200)
 const askEvidence=await json<{id:string}>(call('/api/operator/evidence',{sourceType:'free_text',sourceLabel:'synthetic-penny-4',wording:'Report exports need a date filter for CSV reporting.',observedAt:'2026-10-21T10:00:00Z',accountId:g.account.id},g.operator),201)
 await json(call('/api/operator/settings/ai',{monthlyBudgetMicros:1000000,includePrivate:true,choices:[]},g.operator,'PUT'))
 // A native member is the current no-commercial role; custom roles inherit ROLE-001.
 await env.DB.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,'synthetic-penny-member@example.test','Fixture member','member','active',?)").bind(crypto.randomUUID(),Date.now()).run()
 await json(call('/api/auth/magic-link',{email:'synthetic-penny-member@example.test',returnTo:'/app/ask'}),202)
 // The link leaves after the answer.
 const memberMail=await vi.waitFor(async()=>{const mail=(await providerMessages().list()).map(row=>row.message).findLast(m=>m.to.includes('synthetic-penny-member@example.test'));expect(mail).toBeDefined();return mail!})
 const memberToken=new URL(memberMail.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')
 const memberSignIn=await call('/auth/confirm',{token:memberToken});expect(memberSignIn.status).toBe(303)
 const member={Cookie:memberSignIn.headers.get('set-cookie')!.split(';')[0]}
 const businessState=async()=> (await env.DB.batch([env.DB.prepare('SELECT public_state,moderation_state,published_at,public_title,public_description FROM requests ORDER BY id'),...['request_votes','decisions','decision_revisions','roadmap_publications','penny_integration_events'].map(table=>env.DB.prepare(`SELECT * FROM ${table} ORDER BY rowid`))])).map(r=>r.results)
 const beforeAnswer=await businessState()
 const answer=await json<{id:string;text:string;paragraphs:{text:string;citationIds:string[]}[];citations:{id:string;href:string}[];notices:string[];costMicros:number}>(call('/api/operator/ai/ask',{question},member))
 expect(await businessState()).toEqual(beforeAnswer)
 const commercial=['987654321','9876543.21','9,876,543.21','Private renewal risk','revenueCents','renewalDate','health']
 for(const value of commercial){expect(JSON.stringify(answer)).not.toContain(value);expect(JSON.stringify(askPrompts)).not.toContain(value)}
 expect(answer.citations.some(c=>c.id.startsWith('account:'))).toBe(true)
 expect(answer.citations.some(c=>c.id.startsWith('request:'))).toBe(true)
 expect(answer.citations.some(c=>c.id.startsWith('evidence:'))).toBe(true)
 expect(answer.notices.some(n=>n.includes('unresolvable'))).toBe(true)
 expect(answer.paragraphs.every(p=>p.citationIds.every(id=>answer.citations.some(c=>c.id===id)))).toBe(true)
 for(const c of answer.citations){
  if(c.id.startsWith('evidence:'))expect((await json<{id:string}[]>(call(c.href,undefined,g.operator))).some(v=>'evidence:'+v.id===c.id)).toBe(true)
  if(c.id.startsWith('request:'))expect((await json<{requestId:string}>(call(`/api/operator/requests/${g.request.slug}/context`,undefined,g.operator))).requestId).toBe(c.id.slice(8))
  if(c.id.startsWith('account:'))expect((await json<{id:string}>(call('/api/operator/accounts/'+g.account.slug,undefined,g.operator))).id).toBe(c.id.slice(8))
 }
 expect(answer.costMicros).toBe(116)
 expect(slackPosts).toHaveLength(0)
 expect(await env.DB.prepare('SELECT count(*) n FROM request_comments').first('n')).toBe(Number(beforeDraft)+1)
 expect(await env.DB.prepare('SELECT count(*) n FROM notification_outbox').first('n')).toBe(notificationCount)
 expect((await call(`/api/operator/ai/ask/${answer.id}`,undefined,g.operator)).status).toBe(404)
 const destinations=[]
 for(const endpoint of ['https://hooks.slack.com/services/synthetic-penny-1/synthetic-penny-2/synthetic-penny-3','https://hooks.slack.com/services/synthetic-penny-4/synthetic-penny-5/synthetic-penny-6'])destinations.push(await json<{id:string}>(call('/api/operator/integrations/destinations',{name:destinations.length?'Other team':'Product feedback',kind:'slack',endpoint,events:['status.published']},g.operator),201))
 expect((await json<{destinations:unknown[]}>(call('/api/operator/ai/ask/destinations',undefined,g.operator))).destinations).toHaveLength(2)
 expect((await json<{state:string}>(call(`/api/operator/ai/ask/${answer.id}/slack`,{destinationId:destinations[0].id},member))).state).toBe('accepted')
 expect((await json<{state:string}>(call(`/api/operator/ai/ask/${answer.id}/slack`,{destinationId:destinations[0].id},member))).state).toBe('accepted')
 expect((await call(`/api/operator/ai/ask/${answer.id}/slack`,{destinationId:destinations[1].id},member)).status).toBe(409)
 expect(slackPosts).toHaveLength(1);expect(slackPosts[0].url).toBe('https://hooks.slack.com/services/synthetic-penny-1/synthetic-penny-2/synthetic-penny-3')
 const portableAnswer=await json<{archive:Archive;journal:ErasureJournal}>(call('/api/operator/data/export',undefined,g.operator))
 expect(portableAnswer.archive.tables.penny_ai_answers.some(row=>row.id===answer.id)).toBe(true)
 for(const headers of [{},requester])for(const [path,body] of [['/api/operator/ai/ask',{question}],[`/api/operator/ai/ask/${answer.id}/slack`,{destinationId:destinations[0].id}] ] as const)expect((await call(path,body,headers)).status).toBe(401)
 ai=false;expect((await call('/api/operator/ai/ask',{question},g.operator)).status).toBe(503);ai=true
 await json(call('/api/operator/settings/ai',{monthlyBudgetMicros:1000000,includePrivate:false,choices:[]},g.operator,'PUT'))
 onModel=async()=>{await env.DB.prepare('UPDATE oa_sessions SET revoked_at=?').bind(Date.now()).run()}
 expect((await call('/api/operator/ai/drafts',{kind:'request',id:g.request.id},g.operator)).status).toBe(401)
 expect(await env.DB.prepare("SELECT count(*) n FROM penny_ai_runs WHERE state='metered'").first('n')).toBe(7)
 await env.DB.prepare('UPDATE oa_sessions SET revoked_at=NULL').run()
 const savedAnswers=await env.DB.prepare('SELECT count(*) n FROM penny_ai_answers').first('n')
 expect((await call('/api/operator/ai/ask',{question},g.operator)).status).toBe(401)
 expect(await env.DB.prepare('SELECT count(*) n FROM penny_ai_answers').first('n')).toBe(savedAnswers)
 await env.DB.prepare('UPDATE oa_sessions SET revoked_at=NULL').run()
 const preview=await json<{planHash:string;counts:Record<string,number>;blockedCopies:unknown[]}>(call('/api/operator/data/erasure/preview',{table:'evidence_items',id:askEvidence.id},g.operator))
 expect(preview.counts.penny_ai_answers).toBeGreaterThan(0)
 // Upgrade/restore uses the existing archive door; authority and credentials never travel.
 await reset();await applyD1Migrations(env.DB,inject('migrations'))
 const restored=await call('/auth/bootstrap',{token:'synthetic-base-setup-token-for-worker-tests',displayName:'Owner'})
 const restoreOperator={Cookie:restored.headers.get('set-cookie')!.split(';')[0]}
 const complete=async(path:string,body:unknown)=>{const response=await call(path,body,restoreOperator);expect([200,202],await response.clone().text()).toContain(response.status);return response.json() as Promise<{status:string;operationId:string}>}
 let imported=await complete('/api/operator/data/import',portableAnswer)
 for(let step=0;imported.status!=='complete'&&step<50;step++)imported=await complete(`/api/operator/data/operations/${imported.operationId}/resume`,{})
 expect(imported.status).toBe('complete')
 expect((await env.DB.prepare('SELECT * FROM penny_ai_answers').all()).results).toEqual(portableAnswer.archive.tables.penny_ai_answers)
 expect(slackPosts).toHaveLength(1)



 const restoredPreview=await json<{planHash:string;counts:Record<string,number>;blockedCopies:unknown[]}>(call('/api/operator/data/erasure/preview',{table:'evidence_items',id:askEvidence.id},restoreOperator))
 expect(restoredPreview.counts.penny_ai_answers).toBe(1);expect(restoredPreview.blockedCopies).toEqual([])
 let erased=await complete('/api/operator/data/erasure',{table:'evidence_items',id:askEvidence.id,planHash:restoredPreview.planHash})
 for(let step=0;erased.status!=='complete'&&step<50;step++)erased=await complete(`/api/operator/data/operations/${erased.operationId}/resume`,{})
 expect(erased.status).toBe('complete')
 expect(await env.DB.prepare('SELECT count(*) n FROM penny_ai_answers').first('n')).toBe(0)
 expect(await env.DB.prepare("SELECT count(*) n FROM integration_deliveries WHERE namespace='penny-ask'").first('n')).toBe(0)

})
