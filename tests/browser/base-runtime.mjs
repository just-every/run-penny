import { createRequire } from 'node:module'
import { resolve,join } from 'node:path'
import { readdir,readFile,mkdtemp,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { freshLocalPort } from './fresh-local-port.mjs'
const require=createRequire(import.meta.resolve('@cloudflare/vitest-plugin'))
const {Miniflare,convertV4MiniflareOptions}=require('miniflare')
const {readD1Migrations}=await import('@cloudflare/vitest-plugin')
/** Execute the exact emitted production modules. External mail and an optional source/model RPC edge are test fixtures. */
export async function startBrowserRuntime({bindings={},https=false,port,networkWorker,mailService,networkBinding='PENNY_LEARNING_EGRESS'}={}){
 let ownerLink=null
 port??=await freshLocalPort()
 const origin=`${https?'https':'http'}://127.0.0.1:${port}`,outbox=[],state=await mkdtemp(join(tmpdir(),'penny-base-browser-'))
 const modules=[];for(const path of await readdir('dist/server',{recursive:true}))if(/\.(js|mjs)$/.test(path))modules.push({type:'ESModule',path:resolve('dist/server',path),contents:await readFile(join('dist/server',path),'utf8')})
 modules.sort((a,b)=>a.path.endsWith('/index.js')?-1:b.path.endsWith('/index.js')?1:0)
 const configuration={port,host:'127.0.0.1',https:Boolean(https),...(https?.key?{httpsKey:https.key,httpsCert:https.cert}:{}),cf:false,resourcePersistencePath:state,
  modules,modulesRoot:resolve('dist/server'),
  compatibilityDate:'2026-08-31',compatibilityFlags:['nodejs_compat'],
  d1Databases:{DB:'browser-db'},r2Buckets:{FILES:'browser-files'},queueProducers:{JOBS:'browser-jobs'},
  assets:{directory:resolve('dist/client'),binding:'ASSETS',run_worker_first:true,routerConfig:{has_user_worker:true}},
  bindings:{PENNY_ENVIRONMENT:'test',APP_ORIGIN:origin,AUTH_SECRET:'synthetic-base-browser-auth-secret-12345',SETUP_TOKEN:'synthetic-base-browser-setup-token-12345',OPERATOR_EMAIL:'owner@penny.invalid',MAIL_PROVIDER:'sendgrid',MAIL_FROM:'penny@example.test',MAIL_API_KEY:'synthetic-browser-provider-key',...bindings},
  outboundService:async request=>{
   if(ownerLink&&request.url==='https://api.sendgrid.com/v3/mail/send'){
    const body=await request.clone().json(),url=body.content.find(c=>c.type==='text/plain').value.match(/https?:\/\/[^\s]+\/auth\/confirm\?token=[^\s]+/)?.[0]
    if(url&&body.personalizations[0].to[0].email===ownerLink.email){ownerLink.url=url;return new Response(null,{status:202,headers:{'x-message-id':'synthetic-owner-link'}})}
   }
   return (mailService??standardMail)(request)
  },
 }
 async function standardMail(request){
   if(request.url!=='https://api.sendgrid.com/v3/mail/send'||request.method!=='POST'||request.headers.get('Authorization')!=='Bearer synthetic-browser-provider-key')throw new Error('Unexpected provider request')
   const body=await request.json(),text=body.content.find(c=>c.type==='text/plain').value
   outbox.push({email:body.personalizations[0].to[0].email,from:body.from,subject:body.subject,url:text.match(/https?:\/\/[^\s]+/)[0]})
   return new Response(null,{status:202,headers:{'x-message-id':'synthetic-browser-message'}})
 }
 const runtimeOptions=()=>{const opts=convertV4MiniflareOptions({...configuration,...(networkWorker?{serviceBindings:{[networkBinding]:networkWorker.name}}:{})});if(networkWorker)opts.workers.push(...convertV4MiniflareOptions(networkWorker).workers);return opts}
 let options=runtimeOptions()
 let mf=new Miniflare(options)
 try{
  console.log("browser-runtime: waiting for workerd");await mf.ready;console.log("browser-runtime: ready")
  let db=await mf.getD1Database('DB');console.log('browser-runtime: D1 ready')
  for(const migration of await readD1Migrations(resolve('migrations/core'))){console.log('browser-runtime: migration',migration.name);await db.batch(migration.queries.map(sql=>db.prepare(sql)))}
  // A sign-in link leaves after the answer: ask for it, then wait for its mail.
  const signInMail=async(email,ask)=>{const before=outbox.length;await ask()
   for(let tries=0;tries<100;tries++){const mail=outbox.slice(before).find(m=>m.email===email);if(mail)return mail;await new Promise(done=>setTimeout(done,50))}
   throw new Error('No sign-in mail arrived')}
  // The owner signs in by the mailed link, which shows who they are. The mail is handed over here, outside a journey's own count.
  const signInByLink=async email=>{
   const post=(path,body)=>fetch(origin+path,{method:'POST',redirect:'manual',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}),link=ownerLink={email,url:null}
   try{
    const asked=await post('/api/auth/magic-link',{email});if(asked.status!==202)throw new Error('Sign-in link refused: '+asked.status);await asked.body?.cancel()
    for(let tries=0;tries<100&&!link.url;tries++)await new Promise(done=>setTimeout(done,50))
    if(!link.url)throw new Error('No sign-in mail arrived')
   }finally{ownerLink=null}
   const signedIn=await post('/auth/confirm',{token:new URL(link.url).searchParams.get('token')});if(signedIn.status!==303)throw new Error('Sign-in link not accepted: '+signedIn.status)
   return signedIn.headers.getSetCookie().map(value=>value.split(';',1)[0]).join('; ')
  }
  return {origin,outbox,signInMail,signInByLink,email:async({from,to,raw})=>{const worker=await mf.getWorker();const split=raw.indexOf('\r\n\r\n'),headers=new Headers(raw.slice(0,split).split('\r\n').map(line=>{const at=line.indexOf(':');return [line.slice(0,at),line.slice(at+1).trim()]}));return worker.email({from,to,headers,rawSize:new TextEncoder().encode(raw).length,raw:new Blob([raw]).stream()})},get db(){return db},configure:async(patch,network)=>{configuration.bindings={...configuration.bindings,...patch};if(network){networkWorker=network.worker;networkBinding=network.binding??networkBinding}options=runtimeOptions();await mf.setOptions(options);await mf.ready;db=await mf.getD1Database('DB')},schedule:async(clock=Date.now())=>{const worker=await mf.getWorker();const result=await worker.scheduled({cron:'* * * * *',scheduledTime:clock});if(result.outcome!==undefined&&result.outcome!=='ok')throw new Error('Native Worker scheduled event did not complete');return result},restart:async()=>{await mf.dispose();mf=new Miniflare(options);await mf.ready;db=await mf.getD1Database('DB')},close:async()=>{await mf.dispose();await rm(state,{recursive:true,force:true})}}
 }catch(error){await mf.dispose();await rm(state,{recursive:true,force:true});throw error}
}
