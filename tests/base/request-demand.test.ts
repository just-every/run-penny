import {applyD1Migrations} from 'cloudflare:test'
import {beforeAll,afterAll,expect,inject,it,vi} from 'vitest'
import {call,env,requester} from './support'
import {graph} from './notification-regression-fixture'
import type {RequestContext} from '@/core/features/requests/request-context-read'
import type {OperatorAccountDetail} from '@/core/shared/api/operator'
import type {Archive} from '@/core/features/data/archive'

beforeAll(async()=>{await applyD1Migrations(env.DB,inject('migrations'))})
afterAll(()=>vi.restoreAllMocks())

it('[REQ-026 SEG-007] private demand keeps attribution and counts recorded revenue once per distinct account',async()=>{
 const g=await graph(),r=g.requests[0],second=await requester('Morgan Reed'),third=await requester('Sam Rivera')
 const actor=await env.DB.prepare('SELECT id FROM operators').first<string>('id')
 const json=async<T>(path:string,body?:unknown,headers:Record<string,string>=g.operator,status=200):Promise<T>=>{
  const response=await call(path,body,headers);expect(response.status,await response.clone().text()).toBe(status);return response.json() as Promise<T>
 }
 const harbor={name:'Harbor Analytics',internalOwnerId:actor,arrCents:91827364,mrrCents:7654321}
 const accounts:{id:string;slug:string}[]=[]
 for(const input of [harbor,{name:'Northstar Logistics',internalOwnerId:actor,arrCents:91827364},{name:'Cedar Health',internalOwnerId:actor,revenueCents:654329,mrrCents:0}]){
  accounts.push(await json<{id:string;slug:string}>('/api/operator/accounts',input,g.operator,201))
 }
 const accountPath=`/api/operator/accounts/${accounts[0].id}`
 const edit=async(body:unknown,headers:Record<string,string>=g.operator,status=200)=>{
  const response=await call(accountPath,body,headers,'PATCH');expect(response.status,await response.clone().text()).toBe(status)
 }
 for(const arrCents of [-1,10.5,Number.MAX_SAFE_INTEGER+1])await edit({...harbor,arrCents},g.operator,400)
 await edit({...harbor,mrrCents:99},{...g.operator,Origin:'https://other.example.test'},403)
 await edit({name:harbor.name,internalOwnerId:actor})
 expect(await json<OperatorAccountDetail>(`/api/operator/accounts/${accounts[0].slug}`)).toMatchObject({arrCents:91827364,mrrCents:7654321})
 for(const identity of [second,third])expect((await call(`/api/public/requests/${r.slug}/vote`,{},identity)).status).toBe(204)
 const people=(await env.DB.prepare('SELECT id,display_name FROM requesters ORDER BY created_at,id').all<{id:string;display_name:string}>()).results
 const author=people.find(person=>person.display_name==='Private display')!,morgan=people.find(person=>person.display_name==='Morgan Reed')!,sam=people.find(person=>person.display_name==='Sam Rivera')!
 const now=new Date().toISOString()
 // Associations are private fixture inputs; the votes and demand are read through real routes.
 for(const [person,account] of [[author,accounts[0]],[morgan,accounts[0]],[morgan,accounts[1]],[sam,accounts[1]]] as const)
  await env.DB.prepare('INSERT INTO requester_account_links(requester_id,account_id,created_at) VALUES(?,?,?)').bind(person.id,account.id,now).run()
 const address=await env.DB.prepare('SELECT * FROM requester_addresses WHERE requester_id=?').bind(morgan.id).first<Record<string,unknown>>()
 await env.DB.prepare('INSERT INTO requester_addresses(id,requester_id,email,verified_at,created_at,updated_at) VALUES(?,?,?,?,?,?)').bind(crypto.randomUUID(),morgan.id,'morgan.secondary@example.test',address!.verified_at,now,now).run()
 for(const account of [accounts[0],accounts[2]])await json('/api/operator/evidence',{sourceType:'sales_call',wording:'Finance exports prevent manual reconciliation.',observedAt:now,accountId:account.id,requestLinks:[{id:r.id,stance:'supporting'}]},g.operator,201)
 const context=()=>json<RequestContext>(`/api/operator/requests/${r.slug}/context`)
 const initial=await context()
 expect(initial.demand).toEqual({voteCount:3,evidenceCount:3,accountCount:3})
 expect(initial.recurringRevenue).toEqual({arr:{cents:'183654728',accountCount:2},mrr:{cents:'7654321',accountCount:2}})
 const {archive}=await json<{archive:Archive}>('/api/operator/data/export')
 expect(archive.tables.accounts.find(account=>account.id===accounts[0].id)).toMatchObject({arr_cents:91827364,mrr_cents:7654321})
 expect(archive.tables.accounts.find(account=>account.id===accounts[2].id)).toMatchObject({revenue_cents:654329,arr_cents:null,mrr_cents:0})
 expect(initial.votesByAccount.map(account=>[account.name,account.voteCount])).toEqual([['Harbor Analytics',2],['Northstar Logistics',2]])
 expect(initial.voters.filter(person=>person.id===morgan.id)).toHaveLength(4)
 expect(initial.voters).toEqual(expect.arrayContaining([expect.objectContaining({email:'morgan.secondary@example.test',accountName:'Harbor Analytics'}),expect.objectContaining({email:'morgan.secondary@example.test',accountName:'Northstar Logistics'})]))
 for(const identity of [{},second])expect((await call(`/api/operator/requests/${r.slug}/context`,undefined,identity)).status).toBe(401)
 expect((await call(`/api/operator/accounts/${accounts[0].slug}`,undefined,second)).status).toBe(401)
 for(const path of ['/api/public/requests',`/api/public/requests/${r.slug}`]){
  const response=await call(path);expect(response.status).toBe(200)
  const body=await response.text();expect(body).toContain(r.slug)
  for(const privateValue of ['morgan.secondary@example.test','Harbor Analytics','Northstar Logistics','Cedar Health','votesByAccount','evidenceCount','accountCount','recurringRevenue','arrCents','mrrCents','91827364','183654728','7654321'])expect(body).not.toContain(privateValue)
 }
 expect((await call(`/api/operator/requesters/${sam.id}/block`,{},g.operator)).status).toBe(200)
 expect((await call(`/api/public/requests/${r.slug}/vote`,undefined,second,'DELETE')).status).toBe(204)
 const changed=await context()
 expect(changed.demand).toEqual({voteCount:1,evidenceCount:3,accountCount:2})
 expect(changed.recurringRevenue).toEqual({arr:{cents:'91827364',accountCount:1},mrr:{cents:'7654321',accountCount:2}})
 expect(changed.votesByAccount).toMatchObject([{name:'Harbor Analytics',voteCount:1}])
 expect(changed.voters.map(person=>person.id)).toEqual([author.id])
 await edit({...harbor,arrCents:null,mrrCents:null})
 expect((await context()).recurringRevenue).toEqual({arr:{cents:null,accountCount:0},mrr:{cents:'0',accountCount:1}})
})
