import { proveAuditReadExport } from './audit-read-export'
import {proveRoadmapPublication} from './roadmap-update-publication'
import {proveInternalBoardExclusion} from './internal-board-exclusion'
import './custom-field-races'
import { applyD1Migrations,reset } from 'cloudflare:test'
import { beforeEach,afterEach,vi, expect,inject,it } from 'vitest'
import { call,env,owner,requester,mockMail,origin,uploadRequestAttachment,requestMergeCustody } from './support'
import type { RequestContext } from '@/core/features/requests/operator-context'
import type { PublicRequestDetail } from '@/core/shared/api/public'
import { exports } from 'cloudflare:workers'
import {explicitConsentBoard} from './explicit-consent-board'
beforeEach(async()=>{await reset();await applyD1Migrations(env.DB,inject('migrations'));mockMail()});afterEach(()=>vi.restoreAllMocks())
async function graph(){
 const operator=await owner(),person=await requester()
 expect((await call('/api/operator/boards',{name:'Product feedback',slug:'product',visibility:'public'},operator)).status).toBe(201)
 await explicitConsentBoard('product',(path,method,body)=>call(path,body,operator,method))
 async function submit(title:string){const r=await call('/api/public/requests',{title,description:'Private first-post wording',boardSlug:'product',idempotencyKey:crypto.randomUUID()},person);expect(r.status).toBe(201);return (await r.json() as {slug:string}).slug}
 async function approve(slug:string,title:string){expect((await call(`/api/operator/moderation/${slug}`,{verdict:'approved',title,description:'Approved public wording',boardSlug:'product',displayName:'Public requester'},operator)).status).toBe(200)}
 return {operator,person,submit,approve}
}
it('[REQ-003/006/007/008/009/010/015] Base-signed operator moderates first posts, comments, status and merge reversal with real requester mail',async()=>{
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
 // REQ-008/009: begin with the survivor, as the merged request has left the queue.
 expect(context.mergeHistory).toEqual([expect.objectContaining({
  sourceId,sourceSlug:a,sourceTitle:'Private source',sourceBoard:'Product feedback',
  targetId,canonicalId:targetId,unmergedAt:null,
 })])
 const firstMerge=context.mergeHistory[0].id
 expect(sourceContext.mergeHistory).toMatchObject([{id:firstMerge,groupVotes:1,restoredVotes:1,remainingVotes:1}])
 expect(sourceContext.mergeEvidence.map(item=>item.linkedRequests).sort()).toEqual([1,1,2])
 const page=await call(`/app/moderation?item=${targetId}`,undefined,g.operator)
 expect(page.status).toBe(200)
 expect((await page.text()).includes(`href="/app/moderation?item=${sourceId}`)).toBe(true)
 const report=await call('/api/operator/evidence',{sourceType:'free_text',sourceLabel:'Offline review',wording:'These needs differ.',observedAt:'2026-11-02T10:00:00Z',requestLinks:[{id:targetId,stance:'contradicting'}]},g.operator)
 expect(report.status).toBe(201)
 const lateEvidence=(await report.json() as {id:string}).id
 const links=async(id=lateEvidence)=>await (await call(`/api/operator/evidence/${id}/links`,undefined,g.operator)).json() as {targetId:string;stance:string}[]
 expect((await call(`/api/operator/discussion/requests/${b}/notes`,{body:'Keep the target observation separate.'},g.operator)).status).toBe(201)
 expect((await call(`/api/operator/requests/${a}/unmerge`,{},g.operator)).status).toBe(200)
 const restored=await requestMergeCustody()
 for(const table of ['request_votes','request_follows','request_comments','attachments'])expect(restored[table],table).toEqual(beforeMerge[table])
 expect(restored.request_evidence_links.filter(row=>row.evidence_id!==lateEvidence)).toEqual(beforeMerge.request_evidence_links)
 expect(await links()).toMatchObject([{targetId,stance:'contradicting'}])
 const read=async(slug:string)=>(await (await call(`/api/operator/requests/${slug}/context`,undefined,g.operator)).json()) as RequestContext
 expect((await read(b)).notes).toMatchObject([{body:'Keep the target observation separate.'}])
 expect((await read(a)).mergeHistory).toMatchObject([{id:firstMerge,unmergedAt:expect.any(String)}])
 const published=await (await call(`/api/public/requests/${a}`)).text();expect(published).toContain('Held comment');expect(published).toContain('Reviewing this request.');expect(published).not.toContain('Private first-post wording')

 // A second merge carries the pair into a third idea. Review a sibling via the old slug.
 async function idea(title:string) {
  const response=await call('/api/operator/requests',{title,description:'Compare these separate needs.',boardSlug:'product'},g.operator)
  expect(response.status).toBe(201)
  return await response.json() as {id:string;slug:string}
 }
 const c=await idea('Translate captions'),d=await idea('Caption languages')
 const merge=(source:string,targetSlug:string,reviewedTargetId?:string)=>call(`/api/operator/requests/${source}/merge`,{targetSlug,reviewedTargetId,notifySubscribers:false},g.operator)
 const undo=(slug:string,mergeId:string,reviewedMergeIds?:string[])=>call(`/api/operator/requests/${slug}/unmerge`,{mergeId,reviewedMergeIds},g.operator)
 const shared=originalEvidence.find(row=>row.request_id===sourceId)!.evidence_id
 expect((await call(`/api/operator/evidence/${shared}/links`,{target:'request',targetId:d.id,stance:'contradicting'},g.operator,'PUT')).status).toBe(200)
 expect((await call(`/api/operator/evidence/${lateEvidence}/links`,{target:'request',targetId:sourceId,stance:'supporting'},g.operator,'PUT')).status).toBe(200)
 expect((await merge(a,b)).status).toBe(200)
 expect((await merge(b,c.slug)).status).toBe(200)
 expect((await undo(a,firstMerge)).status).toBe(409)
 expect((await merge(d.slug,a,targetId!)).status).toBe(409)
 const preview=await call(`/api/operator/requests/${d.slug}/merge-preview?targetSlug=${a}&includeTarget=true`,undefined,g.operator)
 expect(await preview.json()).toMatchObject({target:{id:c.id,slug:c.slug,title:'Translate captions'}})
 expect((await merge(d.slug,a,c.id)).status).toBe(200)
 const group=(await read(c.slug)).mergeHistory
 expect(group.map(edge=>[edge.sourceId,edge.targetId]).sort()).toEqual([[sourceId,targetId],[targetId,c.id],[d.id,c.id]].sort())
 expect((await read(a)).mergeEvidence).toContainEqual(expect.objectContaining({id:lateEvidence,stance:'supporting'}))
 const pair=await read(b)
 expect(pair.mergeEvidence).toContainEqual(expect.objectContaining({id:lateEvidence,stance:'contradicting'}))
 expect(pair.mergeHistory.filter(row=>row.inRestoredGroup).map(row=>row.sourceId).sort()).toEqual([sourceId,targetId].sort())
 expect(pair.mergeHistory.find(row=>row.sourceId===targetId)).toMatchObject({groupVotes:1,restoredVotes:1,remainingVotes:0})
 expect((await read(c.slug)).mergeEvidence).toEqual([])
 expect(await links()).toMatchObject([{targetId:c.id,stance:'contradicting'}])
 expect(await links(shared)).toMatchObject([{targetId:c.id,stance:'supporting'}])
 const edge=group.find(row=>row.sourceId===sourceId)!
 const reviewed=group.map(row=>row.id)
 expect((await undo(a,edge.id,reviewed)).status).toBe(200)
 expect((await undo(a,edge.id)).status).toBe(409)
 expect((await undo(b,group.find(row=>row.sourceId===targetId)!.id,reviewed)).status).toBe(409)
 expect((await read(c.slug)).mergeHistory.map(row=>row.sourceId).sort()).toEqual([targetId,d.id].sort())
 expect((await links()).map(row=>[row.targetId,row.stance]).sort()).toEqual([[sourceId,'supporting'],[c.id,'contradicting']].sort())
 expect((await links(shared)).map(row=>[row.targetId,row.stance]).sort()).toEqual([[sourceId,'supporting'],[c.id,'contradicting']].sort())
 expect((await read(b)).notes).toMatchObject([{body:'Keep the target observation separate.'}])
 const actor=await env.DB.prepare('SELECT id FROM operators WHERE email=?').bind('owner@penny.invalid').first<{id:string}>();expect(actor!.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
 expect((await env.DB.prepare('SELECT count(*) AS n FROM operator_sessions').first<{n:number}>())!.n).toBe(0)
})
it('[EVID-003 REQ-008 REQ-009] a stale Feedback choice cannot write through a merge and a fresh correction survives voting and separation',async()=>{
 const g=await graph()
 async function publish(title:string){
  const response=await call('/api/operator/requests',{title,description:'Export a diagram.',boardSlug:'product'},g.operator)
  expect(response.status).toBe(201)
  const request=await response.json() as {id:string;slug:string}
  await g.approve(request.slug,title)
  return request
 }
 const png=await publish('Export PNG'),svg=await publish('Export SVG')
 const input={sourceType:'interview',wording:'We need a vector image.',observedAt:new Date().toISOString()}
 const created=await call('/api/operator/evidence',{...input,requestLinks:[{id:png.id,stance:'supporting'}]},g.operator)
 expect(created.status).toBe(201)
 const {id}=await created.json() as {id:string}
 const path=`/api/operator/evidence/${id}/links`
 const links=async()=>{
  const response=await call(path,undefined,g.operator)
  expect(response.status).toBe(200)
  const rows=await response.json() as {targetId:string;stance:string}[]
  return rows.map(row=>[row.targetId,row.stance]).sort()
 }
 const mark=(targetId:string)=>call(path,{target:'request',targetId,stance:'contradicting'},g.operator,'PUT')
 expect((await call(`/api/operator/requests/${png.slug}/merge`,{targetSlug:svg.slug,notifySubscribers:false},g.operator)).status).toBe(200)
 const merged=await requestMergeCustody()
 expect(merged.request_votes).toHaveLength(0)
 expect(merged.request_evidence_contributions).toMatchObject([{request_id:png.id,evidence_id:id}])
 expect(await links()).toEqual([[svg.id,'supporting']])
 const stale=await mark(png.id)
 expect(stale.status).toBe(409)
 expect(await stale.json()).toMatchObject({message:expect.any(String)})
 expect((await call(path,{target:'request',targetId:png.id},g.operator,'DELETE')).status).toBe(409)
 expect((await call('/api/operator/evidence',{...input,requestLinks:[{id:svg.id},{id:png.id,stance:'contradicting'}]},g.operator)).status).toBe(409)
 expect(await requestMergeCustody()).toEqual(merged)

 // Deliberately choosing the survivor creates its own link. It must not change PNG's mark.
 expect((await mark(svg.id)).status).toBe(200)
 expect((await call(`/api/public/requests/${svg.slug}/vote`,{},g.person)).status).toBe(204)
 expect(await links()).toEqual([[svg.id,'contradicting']])
 expect((await call(`/api/operator/requests/${png.slug}/unmerge`,{},g.operator)).status).toBe(200)
 const split=await requestMergeCustody()
 expect(split.request_votes).toMatchObject([{request_id:svg.id}])
 expect(split.evidence_versions).toEqual(merged.evidence_versions)
 expect(split.request_merges).toMatchObject([{id:merged.request_merges[0].id,unmerged_at:expect.any(String)}])
 expect(await links()).toEqual([[png.id,'supporting'],[svg.id,'contradicting']].sort())
 expect((await mark(png.id)).status).toBe(200)
 expect((await call(`/api/public/requests/${png.slug}/vote`,{},g.person)).status).toBe(204)
 expect(await links()).toEqual([[png.id,'contradicting'],[svg.id,'contradicting']].sort())
})
it('[EVID-003 REQ-008 REQ-009] an unlink either lasts through the next vote or is refused with the way to remove an inherited link',async()=>{
 const g=await graph()
 const ids=new Map<string,string>()
 async function publish(title:string){
  const response=await call('/api/operator/requests',{title,description:'Export a diagram.',boardSlug:'product'},g.operator)
  expect(response.status).toBe(201)
  const request=await response.json() as {id:string;slug:string}
  await g.approve(request.slug,title)
  ids.set(request.id,title)
  return request
 }
 const png=await publish('Export PNG'),bitmap=await publish('Export bitmap'),svg=await publish('Export SVG')
 type Link={targetId:string;stance:string;own?:boolean;inheritedFrom?:{title:string}[]}
 const record=async(wording:string,...requestLinks:{id:string;stance:string}[])=>{
  const response=await call('/api/operator/evidence',{sourceType:'interview',wording,observedAt:new Date().toISOString(),requestLinks},g.operator)
  expect(response.status).toBe(201)
  const {id}=await response.json() as {id:string},path=`/api/operator/evidence/${id}/links`
  return {
   links:async()=>(await (await call(path,undefined,g.operator)).json() as Link[]).map(link=>[ids.get(link.targetId),link.stance,...(link.inheritedFrom?[link.own,link.inheritedFrom.map(origin=>origin.title)]:[])]),
   unlink:(targetId:string)=>call(path,{target:'request',targetId},g.operator,'DELETE'),
  }
 }
 const inherited=await record('PNG only.',{id:png.id,stance:'supporting'})
 const shared=await record('Both formats.',{id:png.id,stance:'contradicting'},{id:svg.id,stance:'supporting'})
 const direct=await record('SVG only.',{id:svg.id,stance:'supporting'})
 const merge=(source:string,targetSlug:string)=>call(`/api/operator/requests/${source}/merge`,{targetSlug,notifySubscribers:false},g.operator)
 const vote=async(slug:string)=>expect((await call(`/api/public/requests/${slug}/vote`,{},g.person)).status).toBe(204)
 // PNG reaches SVG through another duplicate, so the refusal must name PNG itself.
 expect((await merge(png.slug,bitmap.slug)).status).toBe(200)
 expect((await merge(bitmap.slug,svg.slug)).status).toBe(200)
 const audits=async()=>(await env.DB.prepare('SELECT * FROM audit_entries ORDER BY id').all()).results
 const merged=await requestMergeCustody(),history=await audits()
 const refusal=await inherited.unlink(svg.id)
 expect(refusal.status).toBe(409)
 expect((await refusal.json() as {message:string}).message).toContain('“Export PNG”')
 expect(await requestMergeCustody()).toEqual(merged)
 expect(await audits()).toEqual(history)

 expect(await shared.links()).toEqual([['Export SVG','supporting',true,['Export PNG']]])
 const partial=await shared.unlink(svg.id)
 expect(partial.status).toBe(200)
 expect((await partial.json() as {notice:string}).notice).toContain('“Export PNG”')
 const only=await direct.unlink(svg.id)
 expect(await only.json()).toEqual({ok:true})
 const shown=(await requestMergeCustody()).request_evidence_links
 expect(await inherited.links()).toEqual([['Export SVG','supporting',false,['Export PNG']]])
 expect(await shared.links()).toEqual([['Export SVG','contradicting',false,['Export PNG']]])
 expect(await direct.links()).toEqual([])
 await vote(svg.slug)
 expect((await requestMergeCustody()).request_evidence_links).toEqual(shown)

 expect((await call(`/api/operator/requests/${png.slug}/unmerge`,{},g.operator)).status).toBe(200)
 expect((await inherited.unlink(png.id)).status).toBe(200)
 await vote(png.slug)
 await vote(svg.slug)
 expect(await inherited.links()).toEqual([])
 expect(await shared.links()).toEqual([['Export PNG','contradicting']])
 expect((await requestMergeCustody()).evidence_versions).toEqual(merged.evidence_versions)
})
it('[REQ-011/018/019 EVID-009] Base-signed board/tag management preserves private tags, separate file approval and the per-request attachment total',async()=>{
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
})

it('[BASE-OPS-005 REQ-027] catalog destruction, board withdrawal and configuration revocation commit durable actor audits or roll back',async()=>{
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
})

it('[BASE-OPS-005] publication and real scheduled mail retain feature outcomes; an unavailable audit prevents publication',async()=>{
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
})
