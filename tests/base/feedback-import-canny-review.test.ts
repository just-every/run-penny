import { Buffer } from 'node:buffer'
import { applyD1Migrations, reset } from 'cloudflare:test'
import { beforeEach, expect, inject, it } from 'vitest'
import { apply, importPath } from './feedback-import-fixture'
import { call, env, owner } from './support'
import type { FeedbackReceipt } from '@/core/features/imports/receipt'
import type { SavedFeedbackInput } from '@/core/features/imports/types'
import { exportArchive } from '@/core/features/data/archive'
import { validateFeedbackArchive } from '@/core/features/imports/archive-custody'
import { canonicalJson } from '../../base/modules/import-kit/src/provenance/identity'

beforeEach(async () => { await reset(); await applyD1Migrations(env.DB, inject('migrations')) })

const created = '2024-08-18T11:22:33.456Z'
const base64 = (text:string) => Buffer.from(text).toString('base64')
function classic(rows:string[]):SavedFeedbackInput {
 const headings = 'Post Title,Post Detail,Date created,Post Status,Post URL,Post Author,Associated MRR,Owner'
 return {namespace:'review', statuses:{open:'open'}, boards:[{id:'board',name:'Customer feedback',isPrivate:true,created}],
  files:[{name:'board.csv',boardId:'board',kind:'posts',version:'classic-csv',base64:base64([headings,...rows].join('\r\n'))}]}
}
const csvRow = (id:string,mrr:string,body='Description',author='Contributor') =>
 ['Title '+id,body,created,'open','https://feedback.example.test/p/'+id,author,mrr,'Product owner'].join(',')
async function review(source:SavedFeedbackInput,operator:Record<string,string>){
 const response=await call(importPath+'/preview',source,operator)
 expect(response.status).toBe(200)
 return await response.json() as {fingerprint:string;receipt:FeedbackReceipt;counts:{rejected:number}}
}

it('keeps an explicitly empty classic description and deleted author on the held request and evidence', async () => {
 const operator=await owner(),source=classic([csvRow('title-only','0','','')])
 const job=await apply(source,operator)
 expect(await env.DB.prepare('SELECT description,author_requester_id,moderation_state FROM requests').first()).toEqual({description:'',author_requester_id:null,moderation_state:'awaiting_review'})
 expect(await env.DB.prepare('SELECT wording FROM evidence_versions').first('wording')).toBe('')
 expect(await env.DB.prepare('SELECT COUNT(*) FROM requesters').first('COUNT(*)')).toBe(0)
 expect((await apply(source,operator)).id).toBe(job.id)
})

it('reports exact source-currency decimal totals on preview and on a saved receipt', async () => {
 const operator=await owner(),source=classic([csvRow('a','0.10'),csvRow('b','0.20')])
 const plan=await review(source,operator)
 expect(plan.receipt.aggregates).toContainEqual({field:'Associated MRR',category:'revenue',total:0.3,rows:2})
 const job=await apply(source,operator)
 const receipt=await (await call(importPath+'/jobs/'+job.id+'/receipt',undefined,operator)).json() as FeedbackReceipt
 expect(receipt.aggregates).toEqual(plan.receipt.aggregates)
 const wide=await review(classic([csvRow('wide','9007199254740992.01')]),operator)
 expect(wide.receipt.aggregates[0].total).toBe('9007199254740992.01')
})

it('counts source cells and omissions from overlapping pages when the plan spans multiple jobs', async () => {
 const operator=await owner(),row=csvRow('repeat','2.50'),source=classic([row,row])
 const small=(await review(source,operator)).receipt
 source.files.push({name:'companies.json',kind:'companies',version:'v2',base64:base64(JSON.stringify({companies:Array.from({length:200},(_,i)=>({id:'company-'+i,name:'Company '+i}))}))})
 const large=(await review(source,operator)).receipt
 expect(large.aggregates).toEqual(small.aggregates)
 expect(large.omissions.filter(item=>item.kind==='posts')).toEqual(small.omissions.filter(item=>item.kind==='posts'))
 expect(large.skippedRows.filter(item=>item.kind==='posts')).toEqual(small.skippedRows)
 const job=await apply(source,operator)
 const receipt=await (await call(importPath+'/jobs/'+job.id+'/receipt',undefined,operator)).json() as FeedbackReceipt
 expect(receipt.aggregates).toEqual(small.aggregates)
 expect(await env.DB.prepare('SELECT COUNT(*) FROM requests').first('COUNT(*)')).toBe(1)

 // Before the receipt correction, a stream sealed only the first occurrence's
 // aggregate cells and a single unnamed omission for each unsupported company.
 const {archive}=await exportArchive(env.DB,env.FILES)
 const bundle=archive.tables.feedback_import_bundles[0]
 const sealed=JSON.parse(String(bundle.receipt_json)) as Omit<FeedbackReceipt,'skippedRows'>
 const company=sealed.omissions.find(item=>item.kind==='companies')!
 for(const item of sealed.omissions)if(item.kind==='posts')item.count=1
 sealed.omissions=sealed.omissions.filter(item=>item.kind!=='companies')
 sealed.omissions.push({...company,field:'(source row)'})
 sealed.aggregates[0]={...sealed.aggregates[0],rows:1,total:2.5}
 bundle.receipt_json=canonicalJson(sealed)
 expect(()=>validateFeedbackArchive(archive.tables)).not.toThrow()
 sealed.aggregates[0].total=99
 bundle.receipt_json=canonicalJson(sealed)
 expect(()=>validateFeedbackArchive(archive.tables)).toThrow()

})

it('counts an unmapped company once when another import includes it again',async()=>{
 const operator=await owner(),source=classic([csvRow('a','1')])
 source.files.push({name:'companies.json',kind:'companies',version:'v2',base64:base64(JSON.stringify({companies:[{id:'company-a',name:'Company A'}]}))})
 await apply(source,operator)
 source.files.push({name:'entries.json',kind:'entries',version:'v1',base64:base64(JSON.stringify({entries:[{id:'entry-a',title:'Release'}]}))})
 const job=await apply(source,operator)
 const receipt=await(await call(importPath+'/jobs/'+job.id+'/receipt',undefined,operator)).json() as FeedbackReceipt
 for(const row of receipt.sources)expect(row.applied+row.reused+row.skipped.reduce((sum,skip)=>sum+skip.count,0),row.kind).toBe(row.read+row.generated)
 expect(receipt.skippedRows.map(item=>item.sourceId).sort()).toEqual(['company-a','entry-a'])
})

it('refuses inconsistent board references before importing historical comments or votes',async()=>{
 const operator=await owner(),source=classic([csvRow('a','1')])
 source.boards!.push({id:'other',name:'Other feedback',isPrivate:false,created})
 const post='https://feedback.example.test/p/a',user='csv-author:'+post
 for(const kind of ['comments','votes'] as const){
  const item=kind==='comments'?{author:user,value:'A reply',private:false,internal:false}:{voter:user}
  source.files.push({name:kind+'.json',kind,version:'v2',base64:base64(JSON.stringify({items:[{id:kind+'-1',board:{id:'other'},post,created,...item}]}))})
 }
 const plan=await review(source,operator)
 expect(plan.receipt.unresolved).toEqual(expect.arrayContaining(['comments','votes'].map(kind=>({kind,sourceId:kind+'-1',field:'board',target:'other'}))))
 expect((await call(importPath+'/apply',{source,fingerprint:plan.fingerprint},operator)).status).toBe(422)
 expect(await env.DB.prepare('SELECT COUNT(*) FROM requests').first('COUNT(*)')).toBe(0)
})

it('reuses unchanged rows from a re-exported page and refuses changes to the same post',async()=>{
 const operator=await owner(),first=classic([csvRow('a','0.50')])
 await apply(first,operator)
 const next=classic([csvRow('b','0.25'),csvRow('a','0.50')])
 next.files[0].name='updated-board.csv'
 const job=await apply(next,operator)
 const receipt=await(await call(importPath+'/jobs/'+job.id+'/receipt',undefined,operator)).json() as FeedbackReceipt
 expect(receipt.sources.find(row=>row.kind==='posts')).toMatchObject({read:2,applied:1,reused:1})
 expect(await env.DB.prepare('SELECT COUNT(*) FROM requests').first('COUNT(*)')).toBe(2)
 const originals=await(await call(importPath+'/jobs/'+job.id+'/originals',undefined,operator)).json() as {name:string;original:{base64:string}}[]
 expect(originals.find(file=>file.name==='updated-board.csv')?.original.base64).toBe(next.files[0].base64)
 expect((await apply(next,operator)).id).toBe(job.id)
 const changed=classic([csvRow('a','0.50','Edited contents')]),plan=await review(changed,operator)
 expect((await call(importPath+'/apply',{source:changed,fingerprint:plan.fingerprint},operator)).status).toBe(422)
 expect(await env.DB.prepare('SELECT COUNT(*) FROM requests').first('COUNT(*)')).toBe(2)
})

it('names the fields on skipped records and reports when privacy settings withhold their originals',async()=>{
 const operator=await owner()
 const settings=await call('/api/operator/settings/redaction',{enabled:true,kinds:['email'],patterns:[]},operator,'PUT')
 expect(settings.status).toBe(200)
 const source:SavedFeedbackInput={namespace:'private-companies',statuses:{},files:[{name:'companies.json',kind:'companies',version:'v2',base64:base64(JSON.stringify({companies:[{id:'co',name:'Customer',monthlySpend:14.35}]}))}]}
 const {receipt}=await review(source,operator)
 expect(receipt.originalsRetained).toBe(false)
 expect(receipt.omissions.filter(field=>field.kind==='companies').map(item=>item.field)).toEqual(expect.arrayContaining(['name','monthlySpend']))
 expect(receipt.skippedRows[0].reason).toMatch(/withheld/i)
 const job=await apply(source,operator)
 const saved=await(await call(importPath+'/jobs/'+job.id+'/receipt',undefined,operator)).json() as FeedbackReceipt
 expect(saved.skippedRows).toEqual(receipt.skippedRows)
 expect(saved.omissions).toEqual(receipt.omissions)
})

it('reads one consistent receipt when a native import reversal commits during the read',async()=>{
 const {observeD1}=await import('./review-race-storage')
 const {createPennyApi}=await import('@/core/app/api')
 const {origin}=await import('./support')
 const {complete}=await import('./feedback-import-fixture')
 const operator=await owner(),job=await apply(classic([csvRow('a','1')]),operator)
 const path=importPath+'/jobs/'+job.id
 let reversed=false
 const db=observeD1(env.DB,{after:async statements=>{
  if(reversed||!statements.some(sql=>sql.includes('SELECT c.job_id,c.revision')))return
  reversed=true
  const undo=await call(path+'/undo',{},operator)
  expect(undo.status).toBe(200)
  await complete(await undo.json() as typeof job,operator)
 }})
 const result=await createPennyApi().fetch(new Request(origin+path+'/receipt',{headers:operator}),{...env,DB:db})
 expect(reversed).toBe(true)
 expect(result.status,await result.clone().text()).toBe(200)
 const receipt=await result.json() as FeedbackReceipt
 expect(receipt.phase).toBe('undone')
 expect(receipt.destinations.find(row=>row.table==='requests')).toMatchObject({created:1,removed:1,retained:0})
})
