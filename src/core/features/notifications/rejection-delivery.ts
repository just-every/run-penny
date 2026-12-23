import {requesterMailFooter,mailIdentity,identityHeaders,type MailIdentity} from '../settings/mail-identity'
import type { PennyRuntime } from '@/core/app/runtime'
import { providerMail, mailUnsubscribe, mailMissingReason } from '../auth/mail'
import { createUlid } from '@/core/shared/ulid'
import {requesterQuietHours} from '../settings/workspace-clock'
import { retryState, retryWindowMs, safeValidationCode } from './attempt-policy'
import { unsubscribeUrl } from './unsubscribe'
import { heldLetter, refusedLetter } from './stops'
import { admitRejection, authorNoticeTypes, rejectionContext, type RejectionContext } from './rejection-admission'
import { recoverRejections, rejectionAudit, settleRejection, type RejectionIntent } from './rejection-attempt'

/** A separate private-author queue, never a public notification event/batch. */
export async function drainRejectionNotices(runtime:PennyRuntime,clock=Date.now){
 const db=runtime.database.binding,now=new Date(clock()).toISOString()
 if((await db.prepare('SELECT phase FROM data_state WHERE singleton=1').first<{phase:string}>())?.phase!=='idle')return
 await recoverRejections(db,now,new Date(clock()-300000).toISOString())
 const identity=await mailIdentity(runtime)
 if(!identity?.postalAddress)return
 if(await requesterQuietHours(runtime,new Date(clock())))return
 const rows=await db.prepare(`SELECT id,attempt_count AS attemptCount,first_attempt_at AS firstAttemptAt FROM notification_outbox
  WHERE event_type IN${authorNoticeTypes} AND delivery_state='queued' AND claim_id IS NULL AND available_at<=?
  ORDER BY available_at,id LIMIT 50`).bind(now).all<RejectionIntent>()
 for(const row of rows.results)await deliver(runtime,row,identity,clock)
}
async function deliver(runtime:PennyRuntime,row:RejectionIntent,identity:MailIdentity,clock:()=>number){
 const db=runtime.database.binding,now=new Date(clock()).toISOString(),claim=createUlid(),provider=runtime.configuration.mailProvider??'unconfigured'
 const [owned]=await db.batch([
  db.prepare(`UPDATE notification_outbox SET claim_id=?,attempt_count=attempt_count+1,provider=?,updated_at=?
   WHERE id=? AND event_type IN${authorNoticeTypes} AND delivery_state='queued' AND claim_id IS NULL AND available_at<=? AND attempt_count=?
   AND (SELECT phase FROM data_state WHERE singleton=1)='idle' RETURNING 1 AS affected`).bind(claim,provider,now,row.id,now,row.attemptCount),
  db.prepare(`INSERT INTO notification_outbox_attempts(id,outbox_id,provider,state,created_at,updated_at)
   SELECT ?,id,?,'sending',?,? FROM notification_outbox WHERE id=? AND claim_id=?`).bind(claim,provider,now,now,row.id,claim),
  rejectionAudit(db,row.id,claim,now,'sending',null),
 ])
 if(owned.results.length!==1)return
 const finish=settleRejection(db,row,claim,clock)
 try{
  if(row.firstAttemptAt&&clock()-Date.parse(row.firstAttemptAt)>=retryWindowMs){await finish('failed','retry_window_exhausted');return}
  const initial=await rejectionContext(db,row.id)
  if(!initial||initial.suppressionReason||!initial.email||!initial.addressId||!initial.requesterId){await finish('suppressed',initial?.suppressionReason??'recipient_no_longer_eligible');return}
  const sender=providerMail(runtime)
  if(!sender){await finish('failed',mailMissingReason(runtime));return}
  const mailHeaders=identityHeaders(initial.sender?{...identity,senderName:initial.sender}:identity,runtime.configuration.mailFrom!)
  const footer=await requesterMailFooter(runtime,identity,initial.requesterId,initial.addressId,initial.requestId??undefined)
  const globalLink=await unsubscribeUrl(runtime,{email:initial.email,addressId:initial.addressId,requesterId:initial.requesterId},'all')
  if(await requesterQuietHours(runtime,new Date(clock()))){await finish('queued','quiet_hours',null,'suppressed',true);return}
  const held=await heldLetter(runtime,initial.email)
  if(held){await finish('suppressed',held);return}
  // Admission snapshots the current verified recipient atomically with content
  // and permission checks. No storage await separates admission from transport.
  const admission=await admitRejection(db,row.id,claim,initial.email,new Date(clock()).toISOString()),recipient=admission.context
  if(!admission.owned||!recipient?.email){await finish('suppressed',recipient?.suppressionReason??'eligibility_changed');return}
  const message=authorMessage(recipient,runtime.configuration.appOrigin!)
  const result=await sender.send({...(provider==='sendgrid'?{customArgs:{rer_product:'penny',rer_penny_attempt:claim}}:{}),deliveryId:row.id,
   ...mailHeaders,to:[recipient.email],subject:message.subject,
   text:`${message.text}\n\nThis notice is private to you.\n\nUnsubscribe from all requester email: ${globalLink}${footer}`,
   unsubscribe:mailUnsubscribe(runtime,globalLink),headers:{'Auto-Submitted':'auto-generated'}})
  if(result.status==='accepted'||result.status==='development'){await finish('accepted',null,result.providerMessageId);return}
  const refused=await refusedLetter(runtime,recipient.email,result)
  if(refused){await finish('suppressed',refused,null,'rejected');return}
  if(result.status==='rejected'||result.status==='rate_limited'){await finish(retryState(row.attemptCount),result.code??result.status,null,result.status);return}
  await finish('unknown',result.code??'provider_outcome_unknown')
 }catch(error){
  const code=safeValidationCode(error)
  await finish(code?retryState(row.attemptCount):'unknown',code??'attempt_outcome_unknown_review_required',null,code?'rejected':'unknown')
 }
}
function authorMessage({eventType,reason}:RejectionContext,origin:string){
 return eventType==='reporter_question'
  ?{subject:'A question about your feedback',text:`We have a question about the feedback you sent.\n\n${reason}\n\nTo answer, open your feedback and edit the request with the missing detail. Replies to this email are not read.\n${new URL('/portal/feedback/activity',origin).href}`}
  :{subject:'Your feedback was reviewed',text:`An operator reviewed your feedback and did not approve it.\n\nReason:\n${reason}`}
}
