import {proveSuggestionReview,proveFullWordingMatch,proveSuggestionCustody} from './evidence-request-suggestions-flow'
import { proveAuditReadExport } from './audit-read-export'
import {proveRoadmapPublication} from './roadmap-update-publication'
import {proveInternalBoardExclusion} from './internal-board-exclusion'
import './custom-field-races'
import { applyD1Migrations,reset } from 'cloudflare:test'
import { beforeEach,afterEach,vi, expect,inject,it } from 'vitest'
import { call,env,owner,requester,mockMail,origin,uploadRequestAttachment,requestMergeCustody } from './support'
import type { RequestContext } from '@/core/features/requests/operator-context'
import type { PublicRequestDetail } from '@/core/shared/api/public'
import type { exportArchive } from '@/core/features/data/archive'
import { exports } from 'cloudflare:workers'
import {explicitConsentBoard} from './explicit-consent-board'
beforeEach(async()=>{await reset();await applyD1Migrations(env.DB,inject('migrations'));mockMail()});afterEach(()=>vi.restoreAllMocks())
async function graph(){
 const operator=await owner(),person=await requester()
 expect((await call('/api/operator/boards',{name:'Product feedback',slug:'product',visibility:'public',moderationMode:'hold'},operator)).status).toBe(201)
 await explicitConsentBoard('product',(path,method,body)=>call(path,body,operator,method))
 async function submit(title:string){const r=await call('/api/public/requests',{title,description:'Private first-post wording',boardSlug:'product',idempotencyKey:crypto.randomUUID()},person);expect(r.status).toBe(201);return (await r.json() as {slug:string}).slug}
 async function approve(slug:string,title:string){expect((await call(`/api/operator/moderation/${slug}`,{verdict:'approved',title,description:'Approved public wording',boardSlug:'product',displayName:'Public requester'},operator)).status).toBe(200)}
 return {operator,person,submit,approve}
}

it.each([
 ['[REQ-037] public comment routes keep reply scope, original image custody and the notification audience', async()=>{
 const g=await graph(),slug=await g.submit('Thread'),other=await g.submit('Other thread')
 await g.approve(slug,'Thread');await g.approve(other,'Other thread')
 const commenter=await requester('Reply writer'),follower=await requester('Another follower')
 const detail=async()=>(await (await call(`/api/public/requests/${slug}`)).json()) as PublicRequestDetail
 const publicPath=`/api/public/requests/${slug}/comments`,operatorPath=`/api/operator/requests/${slug}/comments`
 async function create(response:Promise<Response>){
  const posted=await response
  expect(posted.status,await posted.clone().text()).toBe(201)
  return (await posted.json() as {id:string}).id
 }
 for(const person of [g.person,follower])expect((await call(`/api/public/requests/${slug}/follow`,{},person)).status).toBe(204)
 const parentId=await create(call(publicPath,{body:'The original comment'},g.person))
 const reply={parentId,body:'A reply with an image'}
 expect((await call(publicPath,reply,commenter)).status).toBe(404)
 const approve=(id:string)=>call(`/api/operator/comments/${id}/moderate`,{verdict:'approved',publicAuthorDisplayName:'Approved requester'},g.operator)
 expect((await approve(parentId)).status).toBe(200)
 expect((await call(publicPath,reply)).status).toBe(401)
 expect((await call(`/api/public/requests/${other}/comments`,reply,commenter)).status).toBe(404)
 expect((await call(`/api/operator/requests/${other}/comments`,reply,g.operator)).status).toBe(404)
 const bytes=new Uint8Array([137,80,78,71,42])
 const upload=(type:string,requestOrigin=origin,identity:Record<string,string>=commenter)=>{
  const body=new FormData()
  body.set('body',reply.body);body.set('parentId',parentId);body.set('file',new File([bytes],'preview.png',{type}))
  return exports.default.fetch(new Request(origin+publicPath,{method:'POST',headers:{Origin:requestOrigin,...identity},body}))
 }
 expect((await upload('application/pdf')).status).toBe(400)
 expect((await upload('application/pdf',origin,{})).status).toBe(401)
 expect((await upload('image/png','https://other.example')).status).toBe(403)
 const replyId=await create(upload('image/png'))
 const context=await (await call(`/api/operator/requests/${slug}/context`,undefined,g.operator)).json() as RequestContext
 const image=context.attachments.find(file=>file.comment_id===replyId)!
 const imagePath=`/api/public/attachments/${image.id}`
 expect(image).toMatchObject({original_filename:'preview.png',public_state:'operator_only'})
 expect(await detail()).toMatchObject({commentCount:1,attachments:[],comments:[{id:parentId}]})
 expect((await call(imagePath)).status).toBe(404)
 expect((await call(`/api/operator/attachments/${image.id}/moderate`,{verdict:'approved'},g.operator)).status).toBe(404)

 const intents=async(id:string)=>(await env.DB.prepare('SELECT requester_id FROM notification_intents WHERE event_id=? ORDER BY requester_id').bind(id).all<string>()).results
 expect(await intents(replyId)).toEqual([])
 expect((await approve(replyId)).status).toBe(200)
 expect((await approve(replyId)).status).toBe(409)
 const parent=(await env.DB.prepare('SELECT requester_id FROM request_comments WHERE id=?').bind(parentId).first())!
 expect(await intents(replyId)).toEqual([parent])
 const live=await call(imagePath)
 expect(live.headers.get('Content-Type')).toBe('image/png')
 expect(live.headers.get('Content-Disposition')).toContain('inline;')
 expect(new Uint8Array(await live.arrayBuffer())).toEqual(bytes)
 expect((await call(publicPath,{...reply,parentId:replyId},commenter)).status).toBe(404)
 const operatorId=await create(call(operatorPath,{parentId,body:'An immediate operator reply'},g.operator))
 expect(await intents(operatorId)).toHaveLength(2)
 expect(await detail()).toMatchObject({commentCount:3,attachments:[],comments:[{id:parentId,replies:[
  {id:replyId,images:[{id:image.id,filename:'preview.png'}]},
  {id:operatorId,body:'An immediate operator reply'},
 ]}]})
 expect((await call(`/api/operator/comments/${parentId}/moderate`,{verdict:'rejected',reason:'Hide this thread'},g.operator)).status).toBe(200)
 expect(await detail()).toMatchObject({commentCount:0,attachments:[],comments:[]})
 expect((await call(imagePath)).status).toBe(404)
 expect((await call(publicPath,reply,commenter)).status).toBe(404)
 expect((await call(operatorPath,reply,g.operator)).status).toBe(404)

 const operatorImage=new FormData()
 operatorImage.set('body','Another top-level comment')
 operatorImage.set('file',new File([bytes],'operator.png',{type:'image/png'}))
 const topLevelId=await create(exports.default.fetch(new Request(origin+operatorPath,{
  method:'POST',headers:{Origin:origin,...g.operator},body:operatorImage,
 })))
 const topLevel=await detail()
 expect(topLevel).toMatchObject({commentCount:1,attachments:[],comments:[{id:topLevelId,images:[{filename:'operator.png'}]}]})
 expect((await call(`/api/public/attachments/${topLevel.comments[0].images?.[0].id}`)).status).toBe(200)

 expect((await approve(parentId)).status).toBe(200)
 const heldOnMerge=await create(upload('image/png'))
 expect((await call(`/api/operator/requests/${slug}/merge`,{targetSlug:other,notifySubscribers:false},g.operator)).status).toBe(200)
 const merged=await (await call(`/api/public/requests/${other}`)).json() as PublicRequestDetail
 expect(merged.comments.find(comment=>comment.id===parentId)?.replies?.[0].images?.[0].id).toBe(image.id)
 const mergedContext=await (await call(`/api/operator/requests/${other}/context`,undefined,g.operator)).json() as RequestContext
 const heldImage=mergedContext.attachments.find(file=>file.comment_id===heldOnMerge)
 expect(heldImage).toMatchObject({public_state:'operator_only'})
 expect((await approve(heldOnMerge)).status).toBe(200)
 expect((await call(`/api/public/attachments/${heldImage?.id}`)).status).toBe(200)
 expect((await call(`/api/operator/requests/${slug}/unmerge`,{},g.operator)).status).toBe(200)
 expect((await detail()).comments.find(comment=>comment.id===parentId)?.replies?.[0].images?.[0].id).toBe(image.id)

 const exported=await call('/api/operator/data/export',undefined,g.operator)
 expect(exported.status,await exported.clone().text()).toBe(200)
 const snapshot=await exported.json() as Awaited<ReturnType<typeof exportArchive>>
 const published=await detail()
 await reset();await applyD1Migrations(env.DB,inject('migrations'))
 const destination=await owner()
 const restored=await call('/api/operator/data/import',snapshot,destination)
 expect(restored.status,await restored.clone().text()).toBe(200)
 expect(await detail()).toEqual(published)
 expect(new Uint8Array(await (await call(imagePath)).arrayBuffer())).toEqual(bytes)
}],
 ['[REQ-037 DATA-001/003] interrupted comment images can be discarded without creating orphan attachments', async()=>{
 const g=await graph(),slug=await g.submit('Interrupted reply')
 await g.approve(slug,'Interrupted reply')
 const requestId=await env.DB.prepare('SELECT id FROM requests WHERE slug=?').bind(slug).first<string>('id')
 const path='/api/operator/attachment-uploads'
 const bytes=new TextEncoder().encode('Interrupted original')
 const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),byte=>byte.toString(16).padStart(2,'0')).join('')
 const stamp=new Date().toISOString()
 async function reserve(requesterId:string|null,writing:number){
  const id=crypto.randomUUID(),key=`requests/${requestId}/${id}`
  await env.DB.prepare(`INSERT INTO request_attachment_uploads
   (id,request_id,storage_key,original_filename,content_type,byte_size,sha256,created_at,updated_at,comment_id,writing,requester_id)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,requestId,key,'interrupted.png','image/png',bytes.length,sha256,stamp,stamp,crypto.randomUUID(),writing,requesterId).run()
  await env.FILES.put(key,bytes)
  return {id,key}
 }
 const {id,key}=await reserve(null,1)
 expect((await call(`${path}/${id}/discard`,{})).status).toBe(401)
 expect((await call(`${path}/${id}/discard`,{},{...g.operator,Origin:'https://other.example'})).status).toBe(403)
 expect((await call(`${path}/${id}/discard`,{},g.operator)).status).toBe(409)
 expect((await call(`${path}/${id}/recover`,{},g.operator)).status).toBe(409)
 expect((await call(`${path}/${id}/release-writer`,{priorWriterStopped:true},g.operator)).status).toBe(200)
 expect((await call(`${path}/${id}/recover`,{},g.operator)).status).toBe(409)
 expect((await call('/api/operator/data/export',undefined,g.operator)).status).toBe(409)
 expect((await call(`${path}/${id}/discard`,{},g.operator)).status).toBe(204)
 expect(await env.FILES.get(key)).toBeNull()
 expect(await env.DB.prepare('SELECT id FROM attachments WHERE id=?').bind(id).first()).toBeNull()
 expect(await env.DB.prepare('SELECT id FROM request_attachment_uploads WHERE id=?').bind(id).first()).toBeNull()
 expect(await env.DB.prepare("SELECT COUNT(*) FROM audit_entries WHERE action='attachment.upload_discarded' AND entity_id=?").bind(id).first('COUNT(*)')).toBe(1)
 expect((await call('/api/operator/data/export',undefined,g.operator)).status).toBe(200)

 await requester('Erased commenter')
 const requesterId=(await env.DB.prepare("SELECT id FROM requesters WHERE display_name='Erased commenter'").first<string>('id'))!
 const erased=await reserve(requesterId,0)
 const target={table:'requesters',id:requesterId}
 const preview=await call('/api/operator/data/erasure/preview',target,g.operator)
 expect(preview.status,await preview.clone().text()).toBe(200)
 const proof=await preview.json() as {planHash:string;counts:Record<string,number>;fileCount:number}
 expect(proof).toMatchObject({counts:{request_attachment_uploads:1},fileCount:1})
 const erasure=await call('/api/operator/data/erasure',{...target,planHash:proof.planHash},g.operator)
 expect(erasure.status,await erasure.clone().text()).toBe(200)
 expect(await erasure.json()).toMatchObject({status:'complete'})
 expect(await env.FILES.get(erased.key)).toBeNull()
 expect(await env.DB.prepare('SELECT id FROM request_attachment_uploads WHERE id=?').bind(erased.id).first()).toBeNull()
 expect((await call(`/api/public/requests/${slug}`)).status).toBe(200)
}],
 ['[REQ-003/006/007/008/009/010/015] Base-signed operator moderates first posts, comments, status and merge reversal with real requester mail', async()=>{
 const g=await graph(),a=await g.submit('Private source'),b=await g.submit('Private target')
 expect((await call(`/api/public/requests/${a}`)).status).toBe(404)
 await g.approve(a,'Source');await g.approve(b,'Target')
 for(const slug of [a,b]){
  expect((await call(`/api/public/requests/${slug}/vote`,{},g.person)).status).toBe(204)
  expect((await call(`/api/public/requests/${slug}/vote`,{},g.person)).status).toBe(204)
  expect((await call(`/api/public/requests/${slug}/follow`,{},g.person)).status).toBe(204)
 }
 const comment=await call(`/api/public/requests/${a}/comments`,{body:'Held comment'},g.person);expect(comment.status).toBe(201)
 const {id}=await comment.json() as {id:string}
 expect(await (await call(`/api/public/requests/${a}`)).json()).toMatchObject({voteCount:1,comments:[]})
 // The review form offers the requester's verified name; an approval without any name is refused with its reason.
 const held=await (await call(`/api/operator/requests/${a}/context`,undefined,g.operator)).json() as {comments:{id:string;requester_display_name:string}[]}
 expect(held.comments.find(c=>c.id===id)?.requester_display_name).toBe('Private display')
 const unnamed=await call(`/api/operator/comments/${id}/moderate`,{verdict:'approved'},g.operator);expect(unnamed.status).toBe(400);expect(await unnamed.json()).toMatchObject({error:'public_author_name_required'})
 expect((await call(`/api/operator/comments/${id}/moderate`,{verdict:'approved',publicAuthorDisplayName:'Approved person'},g.operator)).status).toBe(200)
 expect(await (await call(`/api/public/requests/${a}`)).json()).toMatchObject({comments:[{body:'Held comment',author:{displayName:'Approved person'}}]})
 expect((await call(`/api/operator/requests/${a}/status-updates`,{status:'under_review',body:'Reviewing this request.',pinned:true},g.operator)).status).toBe(200)
 const sourceId=await env.DB.prepare('SELECT id FROM requests WHERE slug=?').bind(a).first<string>('id')
 const targetId=await env.DB.prepare('SELECT id FROM requests WHERE slug=?').bind(b).first<string>('id')
 const originalEvidence=(await env.DB.prepare('SELECT request_id,evidence_id FROM request_evidence_links ORDER BY request_id').all<{request_id:string;evidence_id:string}>()).results
 expect(originalEvidence.filter(row=>row.request_id===sourceId)).toHaveLength(1)
 expect(originalEvidence.filter(row=>row.request_id===targetId)).toHaveLength(1)
 const evidenceIds=originalEvidence.map(row=>row.evidence_id)
 for(const [label,requests] of [['Source evidence',[sourceId]],['Canonical evidence',[targetId]],['Shared evidence',[sourceId,targetId]]] as const){
  const created=await call('/api/operator/evidence',{sourceType:'free_text',sourceLabel:'synthetic-penny-1',wording:label,observedAt:'2026-11-01T10:00:00Z',requestLinks:requests.map(id=>({id,stance:'supporting'}))},g.operator)
  expect(created.status,await created.clone().text()).toBe(201);evidenceIds.push((await created.json() as {id:string}).id)
 }
 const sourceFollower=await requester('Source follower'),targetFollower=await requester('Canonical follower')
 for(const [slug,person] of [[a,sourceFollower],[b,targetFollower]] as const)expect((await call(`/api/public/requests/${slug}/follow`,{},person)).status).toBe(204)
 const followers=(await env.DB.prepare('SELECT id FROM requesters ORDER BY id').all<{id:string}>()).results.map(row=>row.id)
 expect(followers).toHaveLength(3)
 const sourceBytes=new Uint8Array([137,80,78,71,1]),heldBytes=new Uint8Array([137,80,78,71,2]),targetBytes=new Uint8Array([137,80,78,71,3])
 async function attach(slug:string,bytes:Uint8Array<ArrayBuffer>,name:string,approved:boolean){
  const response=await uploadRequestAttachment(slug,new File([bytes],name,{type:'image/png'}),g.person)
  expect(response.status).toBe(201);const file=(await response.json() as {id:string}).id
  expect((await call(`/api/public/attachments/${file}`)).status).toBe(404)
  if(approved)expect((await call(`/api/operator/attachments/${file}/moderate`,{verdict:'approved'},g.operator)).status).toBe(200)
  return file
 }
 const approved=await attach(a,sourceBytes,'source.png',true),privateFile=await attach(a,heldBytes,'held.png',false),canonicalFile=await attach(b,targetBytes,'canonical.png',true)
 const beforeMerge=await requestMergeCustody(),beforeFiles=beforeMerge.attachments
 for(const requestId of [sourceId,targetId]){
  expect(beforeMerge.request_evidence_links.filter(row=>row.request_id===requestId)).toHaveLength(3)
  expect(beforeMerge.request_follows.filter(row=>row.request_id===requestId)).toHaveLength(2)
 }
 expect(beforeMerge.requester_update_permissions).toHaveLength(4)
 for(const permission of beforeMerge.requester_update_permissions){expect(permission.id).toEqual(expect.any(String));expect(Number.isFinite(Date.parse(String(permission.granted_at)))).toBe(true)}
 const objectsBefore=await env.FILES.list()
 // Fail the final business write: every earlier transfer and projection must roll back with it.
 await env.DB.exec("CREATE TRIGGER refuse_merge_audit BEFORE INSERT ON audit_entries WHEN NEW.action='request.merged' BEGIN SELECT RAISE(ABORT,'merge audit unavailable'); END")
 const refused=await call(`/api/operator/requests/${a}/merge`,{targetSlug:b},g.operator)
 expect(refused.status).toBe(503)
 expect(await requestMergeCustody()).toEqual(beforeMerge)
 expect(await env.FILES.list()).toEqual(objectsBefore)
 expect((await call(`/api/public/requests/${a}`)).status).toBe(200)
 expect(new Uint8Array(await (await call(`/api/public/attachments/${approved}`)).arrayBuffer())).toEqual(sourceBytes)
 expect((await call(`/api/public/attachments/${privateFile}`)).status).toBe(404)
 await env.DB.exec('DROP TRIGGER refuse_merge_audit')
 expect((await call(`/api/operator/requests/${a}/merge`,{targetSlug:b},g.operator)).status).toBe(200)
 const redirect=await call(`/api/public/requests/${a}`)
 expect(redirect.status).toBe(301);expect(redirect.headers.get('Location')).toBe(`/api/public/requests/${b}`)
 expect(await (await call(`/api/public/requests/${b}`)).json()).toMatchObject({voteCount:1,comments:[{body:'Held comment'}]})
 const merged=await requestMergeCustody()
 expect(merged.request_evidence_links.map(row=>({requestId:row.request_id,evidenceId:row.evidence_id})).sort((x,y)=>String(x.evidenceId).localeCompare(String(y.evidenceId)))).toEqual(evidenceIds.sort().map(evidenceId=>({requestId:targetId,evidenceId})))
 expect(merged.request_follows.map(row=>({requestId:row.request_id,requesterId:row.requester_id})).sort((x,y)=>String(x.requesterId).localeCompare(String(y.requesterId)))).toEqual(followers.map(requesterId=>({requestId:targetId,requesterId})))
 for(const table of ['request_evidence_contributions','request_follow_contributions','request_vote_contributions','requester_update_permissions','requester_addresses','evidence_items','evidence_versions'])expect(merged[table],table).toEqual(beforeMerge[table])
 for(const file of beforeFiles)expect(merged.attachments.find(row=>row.id===file.id)).toEqual({...file,request_id:file.id===approved?targetId:file.request_id})
 expect(merged.request_merge_attachment_transfers.map(row=>row.attachment_id)).toEqual([approved])
 const contextResponse=await call(`/api/operator/requests/${b}/context`,undefined,g.operator)
 expect(contextResponse.status).toBe(200);const context=await contextResponse.json() as RequestContext
 expect(context.demand).toMatchObject({voteCount:1,evidenceCount:5})
 expect(context.attachments.map(row=>row.id).sort()).toEqual([approved,canonicalFile].sort())
 expect(context.attachments.find(row=>row.id===approved)).toMatchObject({request_id:targetId,origin_request_id:sourceId})
 const sourceContext=await (await call(`/api/operator/requests/${a}/context`,undefined,g.operator)).json() as RequestContext
 expect(sourceContext.attachments.map(row=>row.id)).toEqual([privateFile])
 for(const person of [g.person,sourceFollower,targetFollower]){
  const response=await call('/api/public/requester/activity',undefined,person);expect(response.status).toBe(200)
  expect((await response.json() as {follows:unknown[]}).follows).toEqual([{slug:b,title:'Target',mutedAt:null,available:1}])
 }
 const publicDetail=await (await call(`/api/public/requests/${b}`)).json() as PublicRequestDetail
 expect(publicDetail.attachments.slice().sort((x,y)=>x.id.localeCompare(y.id))).toEqual([{id:approved,filename:'source.png',contentType:'image/png'},{id:canonicalFile,filename:'canonical.png',contentType:'image/png'}].sort((x,y)=>x.id.localeCompare(y.id)))
 for(const [file,bytes] of [[approved,sourceBytes],[canonicalFile,targetBytes]] as const){const response=await call(`/api/public/attachments/${file}`);expect(response.status).toBe(200);expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes)}
 expect((await call(`/api/public/attachments/${privateFile}`)).status).toBe(404)
 expect(await env.FILES.list()).toEqual(objectsBefore)
 expect((await call(`/api/operator/requests/${a}/unmerge`,{},g.operator)).status).toBe(200)
 const published=await (await call(`/api/public/requests/${a}`)).text();expect(published).toContain('Held comment');expect(published).toContain('Reviewing this request.');expect(published).not.toContain('Private first-post wording')
 const actor=await env.DB.prepare('SELECT id FROM operators WHERE email=?').bind('owner@penny.invalid').first<{id:string}>();expect(actor!.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
 expect((await env.DB.prepare('SELECT count(*) AS n FROM operator_sessions').first<{n:number}>())!.n).toBe(0)
}],
 ['[REQ-011/018/019 EVID-009] Base-signed board/tag management preserves private tags, separate file approval and the per-request attachment total', async()=>{
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(vi.getRealSystemTime()).setUTCHours(12,0,0,0))
 try{
 const g=await graph(),slug=await g.submit('With attachment');await g.approve(slug,'Public attachment request')
 const tag=await call('/api/operator/catalog/tags',{name:'Private enterprise context'},g.operator);expect(tag.status).toBe(201)
 const tagId=(await tag.json() as {id:string}).id
 const requestId=(await env.DB.prepare('SELECT id FROM requests WHERE slug=?').bind(slug).first<{id:string}>())!.id
 expect((await call(`/api/operator/catalog/requests/${requestId}/tags/${tagId}`,{},g.operator,'PUT')).status).toBe(200)
 const attach=(file:File)=>{const form=new FormData();form.set('file',file);return exports.default.fetch(new Request(origin+`/api/public/requests/${slug}/attachments`,{method:'POST',headers:{...g.person,Origin:origin},body:form}))}
 const upload=await attach(new File([new Uint8Array([137,80,78,71])],'diagram.png',{type:'image/png'}));expect(upload.status).toBe(201)
 const file=(await upload.json() as {id:string}).id,{limits}=(await import('../../seed.json')).default,stored=async()=>Number(await env.DB.prepare('SELECT SUM(byte_size) n FROM attachments WHERE request_id=?').bind(requestId).first('n')),pdf=(size:number)=>attach(new File([new Uint8Array(size)],'large.pdf',{type:'application/pdf'}))
 expect((await call(`/api/public/attachments/${file}`)).status).toBe(404)
 expect((await call(`/api/operator/attachments/${file}/moderate`,{verdict:'approved'},g.operator)).status).toBe(200)
 expect(new Uint8Array(await (await call(`/api/public/attachments/${file}`)).arrayBuffer())).toEqual(new Uint8Array([137,80,78,71]))
 for(let room=Math.floor((limits.uploadBytesPerRequest-await stored())/limits.uploadBytesPerFile);room>0;room--)expect((await pdf(limits.uploadBytesPerFile)).status).toBe(201);const left=limits.uploadBytesPerRequest-await stored(),objects=(await env.FILES.list()).objects.length;expect((await Promise.all([pdf(left),pdf(left)])).map(r=>r.status).sort(),'a request keeps its files within the per-request total').toEqual([201,400]);expect(await stored()).toBe(limits.uploadBytesPerRequest);expect((await env.FILES.list()).objects.length).toBe(objects+1)
 expect(await (await call(`/api/public/requests/${slug}`)).text()).not.toContain('Private enterprise context')
 await proveInternalBoardExclusion({...g,slug,file})
 }finally{vi.useRealTimers()}
}],
 ['[BASE-OPS-005 REQ-027] catalog destruction, board withdrawal and configuration revocation commit durable actor audits or roll back', async()=>{
 const g=await graph(),slug=await g.submit('Audited request');await g.approve(slug,'Approved request')
 const requestId=await env.DB.prepare('SELECT id FROM requests WHERE slug=?').bind(slug).first<string>('id')
 const makeTag=async(name:string)=>{const response=await call('/api/operator/catalog/tags',{name},g.operator);expect(response.status).toBe(201);return (await response.json() as {id:string}).id}
 const source=await makeTag('Audit source'),target=await makeTag('Audit target')
 expect((await call(`/api/operator/catalog/requests/${requestId}/tags/${source}`,{},g.operator,'PUT')).status).toBe(200)
 expect((await call(`/api/operator/catalog/tags/${source}/merge`,{targetId:target},g.operator)).status).toBe(200)
 expect((await call(`/api/operator/catalog/requests/${requestId}/tags/${target}`,undefined,g.operator,'DELETE')).status).toBe(204)
 expect((await call(`/api/operator/catalog/tags/${target}`,undefined,{},'DELETE')).status).toBe(401)
 expect((await call(`/api/operator/catalog/tags/${target}`,undefined,g.operator,'DELETE')).status).toBe(204)
 expect((await call(`/api/operator/catalog/tags/${target}`,undefined,g.operator,'DELETE')).status).toBe(404)
 expect((await call('/api/operator/boards/product',{archived:true},g.operator,'PATCH')).status).toBe(200)
 expect((await call(`/api/public/requests/${slug}`)).status).toBe(200)
 expect(await(await call('/api/public/boards')).text()).not.toContain('Product feedback')
 const actor=await env.DB.prepare("SELECT id FROM operators WHERE email='owner@penny.invalid'").first<string>('id')
 const actions=(await env.DB.prepare("SELECT action,actor_id,entity_id,occurred_at FROM audit_entries WHERE action IN('tag.merged','tag.detached','tag.deleted','board.archived') ORDER BY occurred_at,id").all<{action:string;actor_id:string;entity_id:string;occurred_at:string}>()).results
 expect(actions.map(row=>row.action).sort()).toEqual(['board.archived','tag.deleted','tag.detached','tag.merged'])
 expect(actions.every(row=>row.actor_id===actor&&row.entity_id&&Number.isFinite(Date.parse(row.occurred_at)))).toBe(true)
 expect(await env.DB.prepare('SELECT id FROM tags WHERE id IN (?,?)').bind(source,target).first()).toBeNull()
 const held=await makeTag('Rollback tag')
 await env.DB.exec("CREATE TRIGGER refuse_destructive_audit BEFORE INSERT ON audit_entries BEGIN SELECT RAISE(ABORT,'audit unavailable'); END")
 expect((await call(`/api/operator/catalog/tags/${held}`,undefined,g.operator,'DELETE')).status).toBe(503)
 expect(await env.DB.prepare('SELECT id FROM tags WHERE id=?').bind(held).first()).toEqual({id:held})
 expect((await call('/api/operator/boards/product',{archived:false},g.operator,'PATCH')).status).toBe(503)
 expect(await env.DB.prepare("SELECT archived_at FROM boards WHERE slug='product'").first('archived_at')).toBeTruthy()
 expect((await call('/api/operator/settings/frames',{publicOriginAllowlist:['https://embed.example.test']},g.operator,'PUT')).status).toBe(503)
 expect(await env.DB.prepare('SELECT * FROM penny_frame_settings').first()).toBeNull()
 await env.DB.exec('DROP TRIGGER refuse_destructive_audit')
 expect((await call('/api/operator/boards/product',{archived:false},g.operator,'PATCH')).status).toBe(200)
 expect((await call(`/api/public/requests/${slug}/withdraw`,{},g.person)).status).toBe(204)
 expect(await env.DB.prepare("SELECT actor_id,entity_id,occurred_at FROM audit_entries WHERE action='request.withdrawn'").first()).toMatchObject({actor_id:expect.any(String),entity_id:requestId,occurred_at:expect.any(String)})
 // Revocation retains the acting operator as well as Base's feature receipt.
 const keyResponse=await call('/api/operator/integrations/keys',{name:'Revocable key',scopes:['requests:read']},g.operator)
 expect(keyResponse.status).toBe(201);const key=await keyResponse.json() as {credential:{id:string}}
 expect((await call(`/api/operator/integrations/keys/${key.credential.id}`,undefined,g.operator,'DELETE')).status).toBe(200)
 expect(await env.DB.prepare("SELECT actor_id,entity_id FROM audit_entries WHERE action='integration.key_revoked'").first()).toEqual({actor_id:actor,entity_id:key.credential.id})
 await proveAuditReadExport()
}],
 ['[BASE-OPS-005] publication and real scheduled mail retain feature outcomes; an unavailable audit prevents publication', async()=>{
 await proveRoadmapPublication()
 await reset();await applyD1Migrations(env.DB,inject('migrations'));mockMail()
 const {releaseGraph}=await import('./release-fixture'),g=await releaseGraph(1)
 await env.DB.exec("CREATE TRIGGER refuse_publication_audit BEFORE INSERT ON audit_entries WHEN NEW.action='release.published' BEGIN SELECT RAISE(ABORT,'audit unavailable'); END")
 expect((await call(`/api/operator/releases/${g.draft.slug}/publish`,{},g.operator)).status).toBe(503)
 expect(await env.DB.prepare('SELECT state FROM releases WHERE slug=?').bind(g.draft.slug).first('state')).toBe('draft')
 expect(await env.DB.prepare("SELECT id FROM notification_outbox WHERE event_type='release_version'").first()).toBeNull()
 await env.DB.exec('DROP TRIGGER refuse_publication_audit')
 expect((await call(`/api/operator/releases/${g.draft.slug}/publish`,{},g.operator)).status).toBe(200)
 expect((await call(`/api/operator/releases/${g.draft.slug}/publish`,{},g.operator)).status).toBe(200)
 const corrected=await call(`/api/operator/releases/${g.draft.slug}/corrections`,{expectedVersionId:g.draft.versionId,title:'Updated public title',body:'Updated public wording'},g.operator)
 expect(corrected.status).toBe(201);const version=(await corrected.json() as {versionId:string}).versionId
 expect((await call(`/api/operator/releases/${g.draft.slug}/versions/${version}/deliver`,{},g.operator)).status).toBe(200)
 const transition=await g.transition('shipped')
 expect((await call(`/api/operator/roadmap-updates/${transition}/publish`,{},g.operator)).status).toBe(200)
 const rows=(await env.DB.prepare("SELECT actor_id,action,entity_id,occurred_at FROM audit_entries WHERE action IN('release.published','release.corrected','release.delivery_requested','roadmap.update_published')").all<{actor_id:string;action:string;entity_id:string;occurred_at:string}>()).results
 expect(rows.map(row=>row.action).sort()).toEqual(['release.corrected','release.delivery_requested','release.published','roadmap.update_published'])
 expect(rows.every(row=>row.actor_id===g.actor&&row.entity_id&&Number.isFinite(Date.parse(row.occurred_at)))).toBe(true)
 const {runNotificationSchedule}=await import('@/core/features/notifications/scheduled'),{createScheduledController}=await import('cloudflare:test')
 const {providerMessages}=await import('./provider-messages'),{createPennyRuntime}=await import('@/core/app/runtime')
 const bindings={...env,PENNY_ENVIRONMENT:'test',APP_ORIGIN:'https://127.0.0.1:8787',WORKSPACE_TIMEZONE:'UTC',MAIL_PROVIDER:'sendgrid',MAIL_FROM:'auth@localhost.test',MAIL_API_KEY:'synthetic-provider-test-key'}
 const next=new Date();next.setUTCDate(next.getUTCDate()+1);next.setUTCHours(9,0,0,0);vi.spyOn(Date,'now').mockReturnValue(next.getTime())
 await runNotificationSchedule(createScheduledController({scheduledTime:Date.now(),cron:'* * * * *'}),bindings)
 expect((await providerMessages(createPennyRuntime(bindings))!.list()).length).toBeGreaterThan(0)
 const receipts=await env.DB.prepare("SELECT actor_id,action,entity_id,occurred_at FROM audit_entries WHERE action LIKE 'release_mail.attempt.%' OR action LIKE 'request_mail.attempt.%'").all<{actor_id:string;action:string;entity_id:string;occurred_at:string}>()
 expect(receipts.results.some(row=>row.action.endsWith('.accepted'))).toBe(true)
 expect(receipts.results.every(row=>row.actor_id&&row.entity_id&&Number.isFinite(Date.parse(row.occurred_at)))).toBe(true)
}],
 ['[AI-002] upgrades a populated inbox and keeps reviews private, idempotent and portable', proveSuggestionReview],
 ['[AI-002] ranks matches from the full captured wording', proveFullWordingMatch],
 ['[AI-002] a related portal submission keeps its own withdrawal and erasure custody', proveSuggestionCustody],
] as const)('%s', async (_name, run) => { await run() })
