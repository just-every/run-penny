import {applyD1Migrations,reset} from 'cloudflare:test'
import {beforeEach,afterEach,expect,inject,it,vi} from 'vitest'
import {createPennyApi} from '@/core/app/api'
import {env,origin,owner} from './support'
import {observeD1} from './review-race-storage'
const api=createPennyApi()
function request(path:string,body?:unknown,headers:Record<string,string>={},method=body===undefined?'GET':'POST',db=env.DB){
 return api.fetch(new Request(origin+path,{method,headers:{Origin:origin,...headers,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})}),{...env,DB:db})
}
async function key(operator:Record<string,string>,scopes:string[]){
 const response=await request('/api/operator/integrations/keys',{name:'Native integration',scopes},operator)
 expect(response.status,await response.clone().text()).toBe(201)
 const result=await response.json() as {token:string;credential:{id:string}}
 return {...result,headers:{Authorization:'Bearer '+result.token}}
}
beforeEach(async()=>{await reset();await applyD1Migrations(env.DB,inject('migrations'))})
afterEach(()=>vi.restoreAllMocks())
it("[API-001 API-002 BASE-ACCESS-002] scoped keys reveal once and lose authority on expiry, revocation or issuer removal",async()=>{
 const operator=await owner(),issued=await key(operator,['requests:read'])
 // Issue the key and prove that only the selected routes accept it.
 {
  const unknown={Authorization:'Bearer int_'+'0'.repeat(64)}
  expect(await env.DB.prepare('SELECT token_hash FROM integration_tokens').first('token_hash')).not.toBe(issued.token)
  const listed=await request('/api/operator/integrations/keys',undefined,operator),listing=await listed.text()
  expect(listing).not.toContain(issued.token);expect(listing).not.toContain('token_hash')
  expect((await request('/api/v1/requests',undefined,issued.headers)).status).toBe(200)
  for(const path of ['/api/operator/requests','/api/operator/data/export','/api/editor/config'])expect((await request(path,undefined,issued.headers)).status).toBe(401)
  for(const headers of [{},{Authorization:'Bearer wrong'},unknown,issued.headers])expect((await request('/api/v1/requests',{title:'Attempt',description:'Body',boardSlug:'missing'},headers)).status).toBe(401)
  expect((await request('/api/v1/releases',undefined,issued.headers)).status).toBe(401)
  expect((await request('/api/v1/requests',{resource:'releases'},issued.headers)).status).toBe(401);for(let attempt=0;attempt<3;attempt++)expect((await request('/api/v1/requests',undefined,unknown)).status).toBe(401)
  const usage=(await env.DB.prepare('SELECT token_id,resource,required_scopes,allowed FROM integration_token_usage').all()).results
  expect(usage.some(row=>row.resource==='requests'&&row.allowed===1)).toBe(true)
  expect(usage.some(row=>row.resource==='requests'&&row.allowed===0)).toBe(true);expect(usage.every(row=>row.token_id===issued.credential.id),'a made-up key leaves no usage record').toBe(true)
  expect(await env.DB.prepare('SELECT count(*) n FROM requests').first('n')).toBe(0)
  expect(await env.DB.prepare('SELECT count(*) n FROM penny_api_issuance').first('n')).toBe(0)
  expect(await env.DB.prepare('SELECT count(*) n FROM penny_integration_guards').first('n')).toBe(0)
 }
 // Verify the same key after restart, then exercise each way it stops working.
 {
  const restarted=createPennyApi()
  expect((await restarted.fetch(new Request(origin+'/api/v1/requests',{headers:issued.headers}),env)).status).toBe(200)
  await env.DB.prepare('UPDATE integration_tokens SET expires_at=1').run();expect((await request('/api/v1/requests',undefined,issued.headers)).status).toBe(401)
  await env.DB.prepare('UPDATE integration_tokens SET expires_at=NULL').run()
  expect((await request('/api/operator/integrations/keys/'+issued.credential.id,{},operator,'DELETE')).status).toBe(200)
  expect((await request('/api/v1/requests',undefined,issued.headers)).status).toBe(401)
  const next=await key(operator,['requests:read'])
  let failed=false
  const db=observeD1(env.DB,{before:async sql=>{if(sql.some(s=>s.includes('INSERT INTO integration_token_usage'))){failed=true;throw Error('Test-only durable usage failure')}}})
  expect((await request('/api/v1/requests',undefined,next.headers,'GET',db)).status).toBe(503);expect(failed).toBe(true)
  await env.DB.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,version,created_at) VALUES('other-owner','other@example.test','Other','owner','active',1,1)").run()
  await env.DB.prepare("UPDATE oa_operators SET status='inactive',version=version+1 WHERE email='owner@penny.invalid'").run()
  expect((await request('/api/v1/requests',undefined,next.headers)).status).toBe(401)
  await env.DB.prepare("UPDATE oa_operators SET status='active',version=version+1 WHERE email='owner@penny.invalid'").run()
  expect((await request('/api/v1/requests',undefined,next.headers)).status).toBe(401)
 }
})

it('[API-002 BASE-ACCESS-002] fences issuance and business writes against native revocation in their D1 transaction',async()=>{
 const operator=await owner()
 let changed=false
 const issueDb=observeD1(env.DB,{before:async sql=>{if(!changed&&sql.some(s=>s.includes('INSERT INTO integration_tokens'))){changed=true;await env.DB.prepare('UPDATE oa_sessions SET revoked_at=1').run()}}})
 expect((await request('/api/operator/integrations/keys',{name:'Race',scopes:['requests:write']},operator,'POST',issueDb)).status).toBe(401)
 expect(changed).toBe(true);expect(await env.DB.prepare('SELECT count(*) n FROM integration_tokens').first('n')).toBe(0)
 await env.DB.prepare('UPDATE oa_sessions SET revoked_at=NULL').run()
 const issued=await key(operator,['requests:write']),stamp=new Date().toISOString()
 await env.DB.prepare("INSERT INTO boards(id,slug,name,visibility,position,created_at,updated_at) VALUES('board','feedback','Feedback','public',0,?,?)").bind(stamp,stamp).run()
 changed=false
 const audited=await env.DB.prepare('SELECT count(*) n FROM audit_entries').first('n')
 const businessDb=observeD1(env.DB,{before:async sql=>{if(!changed&&sql.some(s=>s.includes('INSERT INTO requests'))){changed=true;await env.DB.prepare('UPDATE integration_tokens SET revoked_at=1').run()}}})
 const result=await request('/api/v1/requests',{title:'New request',description:'Original body',boardSlug:'feedback'},issued.headers,'POST',businessDb)
 expect(result.status).toBe(401);expect(changed).toBe(true)
 expect(await env.DB.prepare('SELECT count(*) n FROM requests').first('n')).toBe(0)
 expect(await env.DB.prepare('SELECT count(*) n FROM audit_entries').first('n')).toBe(audited)
 expect(await env.DB.prepare("SELECT count(*) n FROM audit_entries WHERE action='integration.key_issued'").first('n')).toBe(1)
 expect(await env.DB.prepare('SELECT count(*) n FROM penny_integration_guards').first('n')).toBe(0)
})
