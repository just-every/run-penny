import {z} from 'zod'
import type {Hono} from 'hono'
import type {OperatorMutationEnvironment} from '@/core/app/operator-mutations'
import type {PennyRuntime} from '@/core/app/runtime'
import {sendSenderTest} from '@/base-mail'
import {integrationOperator} from '../integrations/destinations'
import {guardedDatabase} from '../integrations/guarded-database'
import {sessionGuard} from '../integrations/keys'
import {providerMail} from '../auth/mail'
import {NativeError,digest} from '../auth/native-tokens'
import {parseInput} from '../auth/native-routes'
import {createUlid} from '@/core/shared/ulid'
import {installationIdentityInput,identityHeaders,mailIdentity,mailIdentityInput,type MailIdentityInput} from './mail-identity'
import {companyName} from './company-name'
async function owner(runtime:Parameters<typeof integrationOperator>[0],request:Request){
 const {session,actor}=await integrationOperator(runtime,request)
 if(session.operator.role!=='owner')throw new NativeError('owner_required',403)
 const guard=sessionGuard(session);guard.sql+=" AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner')";guard.params.push(session.operatorId)
 return {session,actor,db:guardedDatabase(runtime.database.binding,guard)}
}
const audit=(db:D1Database,actor:string,action:string,now:string)=>db.prepare(`INSERT INTO audit_entries(id,actor_type,actor_id,action,entity_type,entity_id,occurred_at,created_at,updated_at) VALUES(?,'operator',?,?,'settings','mail-identity',?,?,?)`).bind(createUlid(),actor,action,now,now,now)

function senderTestTransport(runtime:PennyRuntime){
 const {mailProvider:provider,demo,environment}=runtime.configuration
 if(!provider||demo||environment==='local')return undefined
 const sender=providerMail(runtime,'transactional')
 return sender?{provider,sender}:undefined
}

function configuredFrom(runtime:PennyRuntime){
 const from=runtime.configuration.mailFrom??''
 return (from.match(/<([^<>]+)>$/u)?.[1]??from).trim().toLowerCase()
}

function senderTestHash(runtime:PennyRuntime,input:MailIdentityInput){
 const {mailProvider:provider,mailApiKey:key,mailRelayUrl}=runtime.configuration
 return digest(JSON.stringify({input,provider,key,...(provider==='rer'?{mailRelayUrl,from:configuredFrom(runtime)}:{})}))
}

export function registerMailIdentityRoutes(app:Hono<OperatorMutationEnvironment>){
 app.get('/api/operator/settings/mail',async c=>{
  const runtime=c.get('runtime'),{session}=await integrationOperator(runtime,c.req.raw),identity=await mailIdentity(runtime)
  const managedSender=runtime.configuration.mailProvider==='rer'
  return c.json({
   identity:{companyName:identity?.companyName??await companyName(runtime),senderName:'',postalAddress:'',...identity,
    fromAddress:managedSender?configuredFrom(runtime):identity?.fromAddress??configuredFrom(runtime),replyTo:managedSender?null:identity?.replyTo??null},
   owner:session.operator.role==='owner',providerTestAvailable:Boolean(senderTestTransport(runtime)),managedSender,postalAddressRequired:!identity?.postalAddress,
  })
 })
 // Recording the postal address remains possible while delivery is unconfigured.
 app.put('/api/operator/settings/business',async c=>{
  const runtime=c.get('runtime'),input=await parseInput(c.req.raw,installationIdentityInput.extend({confirmPostalAddress:z.literal(true).optional()})),{db,actor}=await owner(runtime,c.req.raw),now=new Date().toISOString()
  await db.batch([db.prepare(`INSERT INTO penny_mail_identity(singleton,company_name,postal_address,updated_at) VALUES(1,?,?,?) ON CONFLICT(singleton) DO UPDATE SET company_name=excluded.company_name,postal_address=COALESCE(NULLIF(excluded.postal_address,''),penny_mail_identity.postal_address),updated_at=excluded.updated_at`).bind(input.companyName,input.postalAddress,now),audit(db,actor.id,input.postalAddress?'business.postal_address_confirmed':'business.identity_saved',now)])
  return c.json({saved:true})
 })
 app.post('/api/operator/settings/mail/test',async c=>{
  const runtime=c.get('runtime'),input=await parseInput(c.req.raw,mailIdentityInput),{db,session,actor}=await owner(runtime,c.req.raw)
  const transport=senderTestTransport(runtime)
  if(!transport)throw new NativeError('provider_sender_test_unavailable',409,'Configure a mail provider before testing your sender.')
  const {provider,sender}=transport
  if(provider==='rer'&&(input.fromAddress!==configuredFrom(runtime)||input.replyTo!==null))throw new NativeError('managed_sender_required',409,'The managed relay uses its configured sender address. Leave reply-to empty.')
  const id=createUlid(),hash=await senderTestHash(runtime,input),now=Date.now()
  await db.prepare('INSERT INTO penny_mail_identity_tests(id,operator_id,operator_version,input_hash,provider,outcome,tested_at) VALUES(?,?,?,?,?,\'unknown\',?)').bind(id,session.operatorId,session.operator.version,hash,provider,now).run()
  let result:{status:string}
  try{result=await sendSenderTest(sender,session.operator.email,{
   deliveryId:id,...identityHeaders(input,input.fromAddress),subject:`Confirm sender identity for ${input.companyName}`,
   text:`This is a sender identity test for ${input.companyName}.\n\nConfirm receipt in settings before saving.\n\n${input.postalAddress}`,
  })}catch{result={status:'uncertain'}}
  await db.batch([db.prepare('UPDATE penny_mail_identity_tests SET outcome=? WHERE id=?').bind(result.status,id),audit(db,actor.id,'mail.sender_tested',new Date().toISOString())])
  const accepted=result.status==='accepted'
  const message=accepted?'Provider accepted the test. Confirm you received it before saving.'
   :result.status==='rejected'?'Provider refused the test. Settings have not been saved.'
   :result.status==='rate_limited'?'Provider rate-limited the test. Settings have not been saved.'
   :'Could not confirm provider acceptance. Check your inbox before trying again.'
  return c.json({testId:id,provider,result:result.status,accepted,message})
 })
 app.put('/api/operator/settings/mail',async c=>{
  const runtime=c.get('runtime'),body=await parseInput(c.req.raw,mailIdentityInput.extend({testId:z.string().min(1).max(128),acceptProviderResult:z.literal(true)})),{db,session,actor}=await owner(runtime,c.req.raw)
  if(await runtime.database.binding.prepare('SELECT 1 FROM penny_email_capture_settings WHERE capture_address IN(?,?)').bind(body.fromAddress,body.replyTo).first())throw new NativeError('capture_sender_collision',409,'The sender and reply-to must differ from the capture address.')
  const {testId,acceptProviderResult:_,...input}=body,hash=await senderTestHash(runtime,input),guard=createUlid(),now=new Date().toISOString()
  // A receipt belongs to this exact configuration and native operator version; a
  // changed setting or concurrent save cannot reuse it, and rejection never saves.
  try{await db.batch([
   db.prepare(`INSERT INTO requester_write_guards(id,permitted) VALUES(?,CASE WHEN EXISTS(SELECT 1 FROM penny_mail_identity_tests WHERE id=? AND operator_id=? AND operator_version=? AND input_hash=? AND outcome='accepted' AND tested_at>? AND consumed_at IS NULL) AND NOT EXISTS(SELECT 1 FROM penny_email_capture_settings WHERE capture_address IN(?,?)) THEN 1 ELSE 0 END)`).bind(guard,testId,session.operatorId,session.operator.version,hash,Date.now()-1800000,input.fromAddress,input.replyTo),
   db.prepare(`INSERT INTO penny_mail_identity(singleton,company_name,sender_name,from_address,reply_to,postal_address,updated_at) VALUES(1,?,?,?,?,?,?) ON CONFLICT(singleton) DO UPDATE SET company_name=excluded.company_name,sender_name=excluded.sender_name,from_address=excluded.from_address,reply_to=excluded.reply_to,postal_address=COALESCE(NULLIF(excluded.postal_address,''),penny_mail_identity.postal_address),updated_at=excluded.updated_at`).bind(input.companyName,input.senderName,input.fromAddress,input.replyTo,input.postalAddress,now),
   db.prepare('UPDATE penny_mail_identity_tests SET consumed_at=? WHERE id=?').bind(Date.now(),testId),audit(db,actor.id,'mail.identity_saved',now),db.prepare('DELETE FROM requester_write_guards WHERE id=?').bind(guard),
  ])}catch(error){if(String(error).includes('requester_write_admitted'))throw new NativeError('accepted_sender_test_required',409);throw error}
  return c.json({saved:true})
 })
}
