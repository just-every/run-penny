import { applyD1Migrations,reset } from 'cloudflare:test'
import { afterEach,beforeEach,expect,inject,it,vi } from 'vitest'
import { call,env,owner } from './support'
beforeEach(async()=>{await reset();await applyD1Migrations(env.DB,inject('migrations'))})
afterEach(()=>{vi.restoreAllMocks()})

it('[BASE-SECRET-001] an unexpected storage failure answers the standard error and logs no secret or personal value',async()=>{
 const operator=await owner(),person='private.person@example.test',secret='synthetic-base-auth-secret-for-worker-tests',logged:string[]=[]
 for(const level of ['error','warn','log','info'] as const)vi.spyOn(console,level).mockImplementation((...args:unknown[])=>{logged.push(args.map(arg=>arg instanceof Error?`${arg.message} ${arg.stack}`:String(arg)).join(' '))})
 // The storage edge fails with a message carrying an address and a secret.
 const batch=vi.spyOn(env.DB,'batch').mockRejectedValue(new Error(`D1 refused ${person} for ${secret}`)),bodies:string[]=[]
 const refused=async()=>{const response=await call('/api/operator/catalog/tags',{name:'Private tag'},operator);bodies.push(await response.text());expect(response.status).toBe(503)}
 await refused()
 expect(logged.length).toBeGreaterThan(0)
 // It can also fail with nothing but a resource name, shaped like a code and an error class of Penny's own.
 const resource='private_customer_exports_bucket'
 batch.mockRejectedValue(Object.assign(new Error(resource),{name:'PrivateBucketError'}))
 await refused()
 batch.mockRestore()
 // The same store failing under a page and under an import: a page to read, a reason to act on, and nothing of the store.
 const prepare=env.DB.prepare.bind(env.DB),pages=['/','/signin','/app','/app/decisions'],read=async(path:string,status:number)=>{const response=await call(path,undefined,operator),text=await response.text();expect(response.status,path).toBe(status);return text}
 for(const message of [resource,resource.toUpperCase(),`D1 refused ${person} for ${secret}`]){
  const down=vi.spyOn(env.DB,'prepare').mockImplementation(sql=>{if(/penny_mail_identity|ik_jobs/.test(sql))throw Object.assign(new Error(message),{name:'PrivateBucketError'});return prepare(sql)})
  for(const path of pages){const text=await read(path,500);expect(text).toContain('This page did not load.');bodies.push(text)}
  const refusal=await read('/api/operator/feedback-import/jobs',409);expect(JSON.parse(refusal).reason).toBe('SOURCE_OR_STORAGE_FAILURE');bodies.push(refusal)
  down.mockRestore()
 }
 expect(logged.join('\n')).toContain('Penny page read failed {"read":"page_frame"')
 for(const path of pages)expect(await read(path,200)).not.toContain('This page did not load.')
 for(const text of [...bodies,...logged])for(const value of [person,secret,resource,resource.toUpperCase(),'PrivateBucketError'])expect(text).not.toContain(value)
})

it('[BASE-OPS-001 BASE-SECRET-001] /health names the part that failed beside a working site and API, says when it does not know, and recovers',async()=>{
 const person='private.person@example.test',secret='synthetic-base-auth-secret-for-worker-tests',logged:string[]=[],answers:string[]=[]
 for(const level of ['error','warn','log','info'] as const)vi.spyOn(console,level).mockImplementation((...args:unknown[])=>{logged.push(args.map(arg=>arg instanceof Error?`${arg.message} ${arg.stack}`:String(arg)).join(' '))})
 // Every edge fails with a message carrying an address and a secret.
 const broken=async()=>{throw new Error(`refused ${person} for ${secret}`)}
 // A provider can also answer with nothing but a resource name, shaped like a code of Penny's own.
 const resource='private_customer_exports_bucket',named=async()=>{throw Object.assign(new Error(resource),{name:'PrivateBucketError'})}
 const healthy=async()=>{const response=await call('/health');expect(response.status).toBe(200);expect(await response.json()).toMatchObject({ok:true,status:'ok'})}
 const failed=async(parts:string[],checks:Record<string,string>)=>{
  const response=await call('/health'),text=await response.text();answers.push(text)
  expect(response.status,text).toBe(503);expect(response.headers.get('cache-control')).toBe('no-store')
  const body=JSON.parse(text);expect(body).toMatchObject({ok:false,status:'unavailable',error:'service_unavailable',needsAttention:parts,checks})
  expect(Object.keys(body).sort()).toEqual(['checks','deployment','error','message','needsAttention','ok','status','version'])
  // rer deploy keeps this much of a failed answer.
  expect(text.slice(0,256)).toContain(JSON.stringify(body.checks))
 }
 const beside=async(status:number)=>{for(const path of ['/','/api/public/boards']){const response=await call(path);expect(response.status,path).toBe(status);await response.body?.cancel()}}
 await healthy()

 // Only /health asks these two, so everything else keeps working.
 const list=vi.spyOn(env.FILES,'list').mockImplementation(broken)
 await failed(['files'],{settings:'ok',database:'ok',files:'unavailable',queue:'ok'});await beside(200)
 const metrics=vi.spyOn(env.JOBS,'metrics').mockImplementation(named)
 await failed(['files','queue'],{settings:'ok',database:'ok',files:'unavailable',queue:'unavailable'});await beside(200)
 list.mockRestore()
 await failed(['queue'],{settings:'ok',database:'ok',files:'ok',queue:'unavailable'});await beside(200)
 metrics.mockRestore();await healthy()

 // A part that never answers is named too.
 const stuck=vi.spyOn(env.FILES,'list').mockImplementation(()=>new Promise(()=>{}))
 await failed(['files'],{settings:'ok',database:'ok',files:'unavailable',queue:'ok'})
 stuck.mockRestore();await healthy()

 // The database can fail at the door, before any check: no other part is asked while callers cannot be limited.
 const asked=vi.spyOn(env.FILES,'list'),batch=vi.spyOn(env.DB,'batch').mockImplementation(broken)
 await failed(['database'],{settings:'not_checked',database:'unavailable',files:'not_checked',queue:'not_checked'});await beside(503)
 expect(asked).not.toHaveBeenCalled()
 // A database that never answers at the door is named as well.
 batch.mockImplementation(()=>new Promise(()=>{}))
 await failed(['database'],{settings:'not_checked',database:'unavailable',files:'not_checked',queue:'not_checked'})
 batch.mockRestore();asked.mockRestore();await healthy()

 // The database can also fail in the last read, after its first answer.
 const prepare=env.DB.prepare.bind(env.DB),late=vi.spyOn(env.DB,'prepare').mockImplementation(sql=>{if(sql.startsWith('SELECT postal_address'))throw new Error(`refused ${person} for ${secret}`);return prepare(sql)})
 await failed(['database'],{settings:'ok',database:'unavailable',files:'ok',queue:'ok'});await beside(200)
 late.mockRestore();await healthy()

 const vars=env as unknown as Record<string,unknown>,change=async(name:string,value:unknown,check:()=>Promise<void>)=>{const before=vars[name],had=name in vars;vars[name]=value;try{await check()}finally{if(had)vars[name]=before;else delete vars[name]}}
 // Settings stop Penny before the checks; a management address stops it after them.
 await change('WORKSPACE_TIMEZONE',person,()=>failed(['settings'],{settings:'unavailable',database:'not_checked',files:'not_checked',queue:'not_checked'}))
 await change('RER_MANAGEMENT_ORIGIN',person,()=>failed(['settings'],{settings:'unavailable',database:'not_checked',files:'not_checked',queue:'not_checked'}))
 await change('FILES',undefined,()=>failed(['settings','files'],{settings:'unavailable',database:'not_checked',files:'unavailable',queue:'not_checked'}))
 // Something else fails once and every part answers when asked again: Penny does not guess.
 let left=1
 await change('RER_VERSION',{get id(){if(left-->0)throw Object.assign(new Error(resource),{name:'PrivateBucketError'});return null}},()=>failed([],{settings:'ok',database:'ok',files:'ok',queue:'ok'}))
 await healthy()

 expect(logged.join('\n')).toContain('Penny health part failed {"part":"files","reason":"timed_out"}')
 for(const text of [...answers,...logged]){expect(text).not.toContain(person);expect(text).not.toContain(secret);expect(text).not.toContain(resource);expect(text).not.toContain('PrivateBucketError')}
})
