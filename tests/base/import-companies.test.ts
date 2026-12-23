import {applyD1Migrations,reset} from 'cloudflare:test'
import {beforeEach,expect,inject,it} from 'vitest'
import {Buffer} from 'node:buffer'
import {call,env,owner} from './support'
import {apply,complete,importPath,preview} from './feedback-import-fixture'
import {stableFeedbackId} from '@/core/features/imports/mapping-support'
import {publishImported} from '@/core/features/imports/publish'
import {requestBusiness} from '@/core/features/requests/business'
import type {SavedFeedbackInput} from '@/core/features/imports/types'

beforeEach(async()=>{await reset();await applyD1Migrations(env.DB,inject('migrations'))})
const created='2024-07-08T09:10:11Z',namespace='companies'
const firms=[{id:'mill',name:'Mill & Co',monthlySpend:149.5},{id:'quay',name:'Quay',monthlySpend:null},{id:'barn',name:'Barn',monthlySpend:0}].map(firm=>({...firm,created,domain:'',memberCount:1}))
const person=(id:string,...companies:string[])=>({id,name:'Historical '+id,created,companies:companies.map(company=>({id:company,name:company,created}))})
const people=[person('ada','mill'),person('ben','mill','quay'),person('cyd','barn'),person('dee','gone'),person('eve')]
const saved=(name:string,kind:SavedFeedbackInput['files'][number]['kind'],version:'v1'|'v2',body:unknown)=>({name,kind,version,base64:Buffer.from(JSON.stringify(body)).toString('base64')})
function source(companies=true):SavedFeedbackInput {
 return {namespace,statuses:{open:'open'},boards:[{id:'board',name:'Ideas',isPrivate:false,created}],files:[
  saved('users.json','users','v2',{users:people,hasNextPage:false}),
  saved('posts.json','posts','v1',{posts:['paid','unknown','nobody'].map(id=>({id,title:'Post '+id,details:'Words',status:'open',board:'board',author:people[4],created}))}),
  saved('votes.json','votes','v2',{items:[['paid','ada'],['paid','ben'],['paid','cyd'],['unknown','eve'],['nobody','dee']].map(([post,voter])=>({id:post+'-'+voter,post,voter:people.find(row=>row.id===voter),created}))}),
  ...(companies?[saved('companies.json','companies','v2',{companies:firms,hasNextPage:false})]:[]),
 ]}
}
const accounts=async()=>(await env.DB.prepare('SELECT name,revenue_cents,internal_owner_id FROM accounts ORDER BY name').all()).results
const business=async(post:string)=>{const id=stableFeedbackId(namespace,'posts',post);return (await requestBusiness(env.DB,[id])).get(id)}

it('[REQ-035 IMP-002 EVID-005] saved companies tie the people who asked to what their company pays, and undo takes them back',async()=>{
 const operator=await owner(),plan=await preview(source(),operator)
 expect(plan.counts).toMatchObject({rejected:0,byKind:{companies:3,memberships:4}})
 const gaps=(kind:string)=>plan.rows.filter(row=>row.kind===kind).flatMap(row=>row.omissions.filter(item=>['companies','monthlySpend'].includes(item.field!)).map(item=>[item.field,item.reason]))
 expect(gaps('companies')).toEqual([['monthlySpend',expect.stringContaining('unknown, not zero')]])
 expect(gaps('users')).toEqual([['companies',expect.stringContaining('not in the saved companies')]])
 const job=await apply(source(),operator)
 expect(await accounts()).toEqual([{name:'Barn',revenue_cents:0,internal_owner_id:null},{name:'Mill & Co',revenue_cents:14950,internal_owner_id:null},{name:'Quay',revenue_cents:null,internal_owner_id:null}])
 // Two people at one company count its money once; a company without a figure is counted as unknown.
 expect(await business('paid')).toMatchObject({accountCount:3,revenueCents:14950,accountsWithoutRevenue:1})
 for(const post of ['unknown','nobody'])expect(await business(post)).toMatchObject({accountCount:0,revenueCents:null})
 for(const table of ['requester_addresses','requester_update_permissions','native_requester_sessions','notification_outbox'])expect(await env.DB.prepare(`SELECT COUNT(*) n FROM ${table}`).first('n')).toBe(0)
 await complete(await(await call(`${importPath}/jobs/${job.id}/undo`,{},operator)).json() as {id:string;state:string;checkpoint:number},operator)
 expect(await accounts()).toEqual([])
 expect(await env.DB.prepare('SELECT COUNT(*) n FROM requester_account_links').first('n')).toBe(0)
})

it('[REQ-035 IMP-004] after publishing, companies and what customers still did in the old service come in without a second copy of anyone',async()=>{
 const operator=await owner(),first=await apply(source(false),operator),slug=(post:string)=>'feedback-'+stableFeedbackId(namespace,'posts',post).toLowerCase()
 expect(await business('paid')).toMatchObject({accountCount:0,revenueCents:null})
 const actor=(await env.DB.prepare('SELECT id FROM operators').first<{id:string}>())!.id
 expect((await publishImported(env.DB,actor,[slug('paid')])).published).toEqual([slug('paid')])
 const published=()=>env.DB.prepare('SELECT public_title,moderation_state,published_at,updated_at FROM requests WHERE slug=?').bind(slug('paid')).first()
 const before=await published(),late=source()
 late.files.push(saved('late-votes.json','votes','v2',{items:[{id:'late',post:'paid',voter:people[4],created}],hasNextPage:false}),saved('late-posts.json','posts','v1',{posts:[{id:'new',title:'Written meanwhile',details:'Words',status:'open',board:'board',author:people[0],created}]}))
 expect(await preview(late,operator)).toMatchObject({alreadyHere:14,counts:{rejected:0,byKind:{companies:3,memberships:4,votes:1,posts:1}}})
 const second=await apply(late,operator)
 expect(await business('paid')).toMatchObject({accountCount:3,revenueCents:14950})
 expect(await published()).toEqual(before)
 const all=()=>env.DB.prepare('SELECT (SELECT COUNT(*) FROM requesters) people,(SELECT COUNT(*) FROM requests) requests,(SELECT COUNT(*) FROM request_votes) votes,(SELECT COUNT(*) FROM requester_account_links) links').first()
 expect(await all()).toEqual({people:5,requests:4,votes:6,links:4})
 // The same first files still name their own finished import, and the late import is undone by itself.
 expect((await call(`${importPath}/jobs/${first.id}/undo`,{},operator)).status).toBe(409)
 await complete(await(await call(`${importPath}/jobs/${second.id}/undo`,{},operator)).json() as {id:string;state:string;checkpoint:number},operator)
 expect(await all()).toEqual({people:5,requests:3,votes:5,links:0})
 expect(await published()).toEqual(before)
})
