import { moderationHold, moderationState, publicRequesterName } from './moderation-policy'
import { finishedInitialUpload, initialUploadRecord, publishCompletedImage, reserveInitialUpload, storeInitialUpload, type InitialAttachment } from './submission-attachment'
import type { PublicMutationResult } from './lifecycle-types'
import {redactCaptured,redactionFence} from '../redaction/settings'
import { submissionBoard, submissionBoardAdmission } from '../categories/category-policy'
import {boardConsent,consentScope,grantRequestPermission} from './subscription-consent'
import {projectContributions} from './contributions'
import { requesterWrite } from './write-admission'
import type { DatabaseConnection } from '@/core/platform/database'
import type { RequesterIdentity } from '@/core/features/auth/native-service'
import { digest, NativeError, takeRateLimit } from '@/core/features/auth/native-tokens'
import { createUlid } from '@/core/shared/ulid'
export interface Submission {categoryId?:string|null;title:string;description:string;boardSlug:string;proposedSolution?:string;impactStatement?:string;idempotencyKey:string;emailUpdates?:boolean;subscriptionVersion?:number}
export async function submitNativeRequest(database:DatabaseConnection,identity:RequesterIdentity,input:Submission,attachment?:InitialAttachment):Promise<PublicMutationResult> {
  const db=database.binding,now=new Date().toISOString()
  const captured=await redactCaptured(db,{...input},['title','description','proposedSolution','impactStatement']),fence=redactionFence(db,captured.revision);input=captured.input
  const canonicalInput={...input,emailUpdates:input.emailUpdates??false}
  const keyHash=await digest(`${identity.id}:${input.idempotencyKey}`)
  const fileIdentity=attachment?{hash:attachment.hash,filename:attachment.file.name,type:attachment.file.type}:undefined
  const bodyHash=await digest(JSON.stringify({...canonicalInput,idempotencyKey:undefined,...(fileIdentity?{attachment:fileIdentity}:{})}))
  const previous=()=>db.prepare(`SELECT k.body_hash AS bodyHash,r.id,r.slug,r.moderation_state AS moderationState,r.hold_reason AS holdReason
    FROM request_submission_keys k JOIN requests r ON r.id=k.request_id WHERE k.key_hash=? AND k.expires_at>?`)
    .bind(keyHash,now).first<PublicMutationResult&{bodyHash:string;id:string;holdReason:string|null}>()
  const requester={requesterId:identity.id,verifiedEmail:identity.email,addressId:identity.addressId,sessionId:identity.sessionId,verifiedAt:identity.verifiedAt,verificationSessions:identity.verificationSessions,hostEmailHash:identity.hostEmailHash,hostClaimHash:identity.hostClaimHash,displayName:identity.displayName}
  const replay=async(row:NonNullable<Awaited<ReturnType<typeof previous>>>)=>{
    if(row.bodyHash!==bodyHash && (attachment || row.bodyHash!==await digest(JSON.stringify({...input,idempotencyKey:undefined}))))throw new NativeError('idempotency_conflict',409)
    if(attachment){
      if(await db.prepare('SELECT id FROM request_attachment_uploads WHERE id=? AND request_id=?').bind(row.id,row.id).first())throw new NativeError('attachment_upload_pending',409)
      if(attachment.image && row.holdReason==='image_pending' && await finishedInitialUpload(db,row.id)){
        await publishCompletedImage(database,requester,row.id,now)
        row=(await previous())!
      }
    }
    return {slug:row.slug,moderationState:row.moderationState}
  }
  const saved=await previous();if(saved)return replay(saved)
  await takeRateLimit(db,'submissions',identity.id,10,3600000)
  const board=await submissionBoard(database,input.boardSlug,input.categoryId)
  const consent=await boardConsent(db,board.id,input.subscriptionVersion),scope=consentScope(consent)
  const requestId=createUlid(),evidenceId=createUlid(),slug=`feedback-${requestId.toLowerCase()}`
  const upload=attachment?initialUploadRecord(requestId,attachment,now):undefined
  const name=publicRequesterName(identity.displayName,identity.email)
  const policy=moderationHold('b',attachment&&!attachment.image?"'non_image_attachment'":'NULL')
  const reason=attachment?.image?`COALESCE(${policy},'image_pending')`:policy
  // Each statement and the key reservation are one atomic D1 batch. A concurrent
  // duplicate's unique key violation rolls back its complete graph.
  try {
    await requesterWrite(database,requester,[
      fence.before,fence.after,
      db.prepare('DELETE FROM request_submission_keys WHERE key_hash=? AND expires_at<=?').bind(keyHash,now),
      db.prepare(`WITH decision AS (SELECT ${reason} AS reason FROM boards b WHERE b.id=?)
        INSERT INTO requests(id,slug,board_id,category_id,author_requester_id,title,description,proposed_solution,impact_statement,
          moderation_state,hold_reason,not_screened,public_state,public_title,public_description,approved_author_name,public_author_display_name,published_at,created_at,updated_at)
        SELECT ?,?,?,?,?,?,?,?,?,${moderationState},reason,reason IS NULL,CASE WHEN reason IS NULL THEN 'open' ELSE 'unpublished' END,
          CASE WHEN reason IS NULL THEN ? END,CASE WHEN reason IS NULL THEN ? END,CASE WHEN reason IS NULL THEN ? END,
          CASE WHEN reason IS NULL THEN ? END,CASE WHEN reason IS NULL THEN ? END,?,? FROM decision`)
        .bind(board.id,requestId,slug,board.id,input.categoryId??null,identity.id,input.title,input.description,input.proposedSolution??null,input.impactStatement??null,
          input.title,input.description,name,name,now,now,now),
      ...(upload?[reserveInitialUpload(db,upload)]:[]),
      db.prepare(`INSERT INTO evidence_items(id,source_type,requester_id,observed_at,review_state,created_at,updated_at) VALUES(?,'portal_request',?,?,'unreviewed',?,?)`).bind(evidenceId,identity.id,now,now,now),
      db.prepare('INSERT INTO evidence_versions(id,evidence_id,version_number,wording,created_at,updated_at) VALUES(?,?,1,?,?,?)').bind(createUlid(),evidenceId,[input.title,input.description,input.proposedSolution,input.impactStatement].filter(Boolean).join('\n\n'),now,now),
      db.prepare('INSERT INTO request_evidence_links(request_id,evidence_id,created_at) VALUES(?,?,?)').bind(requestId,evidenceId,now),
      db.prepare('INSERT INTO request_evidence_contributions(request_id,evidence_id,created_at) VALUES(?,?,?)').bind(requestId,evidenceId,now),
      db.prepare('INSERT INTO request_submission_keys(key_hash,body_hash,request_id,evidence_id,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').bind(keyHash,bodyHash,requestId,evidenceId,new Date(Date.now()+30*86400000).toISOString(),now,now),
      db.prepare(`INSERT INTO request_content_submissions(id,request_id,requester_id,title,description,proposed_solution,impact_statement,moderation_state,hold_reason,not_screened,is_initial,approved_at,created_at,updated_at)
        SELECT ?,id,author_requester_id,title,description,proposed_solution,impact_statement,moderation_state,hold_reason,not_screened,1,published_at,?,? FROM requests WHERE id=?`)
        .bind(createUlid(),now,now,requestId),
      db.prepare('INSERT INTO request_vote_contributions(request_id,requester_id,created_at,updated_at) VALUES(?,?,?,?)').bind(requestId,identity.id,now,now),
      ...(input.emailUpdates?grantRequestPermission(db,requestId,{requesterId:identity.id,verifiedEmail:identity.email,displayName:identity.displayName},identity.addressId,'submission','explicit',now):[]),
      ...(consent.enabled?grantRequestPermission(db,requestId,{requesterId:identity.id,verifiedEmail:identity.email,displayName:identity.displayName},identity.addressId,'submission','author_subscription',now,consent):[]),
      ...projectContributions(database,[requestId]),
      db.prepare("INSERT INTO audit_entries(id,actor_type,action,entity_type,entity_id,occurred_at,created_at,updated_at) VALUES(?,'system','request.submitted','request',?,?,?,?)").bind(createUlid(),requestId,now,now,now),
    ],{sql:`(${submissionBoardAdmission}) AND (${scope.sql})`,values:[board.id,input.categoryId??null,input.categoryId??null,input.categoryId??null,...scope.values]})
  }catch(error){const winner=await previous();if(winner)return replay(winner);throw error}
  if(attachment&&upload){
    await storeInitialUpload(database,attachment,upload)
  }
  return replay((await previous())!)
}
