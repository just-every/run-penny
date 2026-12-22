import type { SupportCase } from './support-case'
import {redactCaptured,redactionFence} from '../redaction/settings'
import { MutationError } from '@/core/app/operator-mutations'
import { capturedEvidenceOwner, captureOwnerFailure } from '../ownership/capture'
import { createUlid } from '@/core/shared/ulid'
import { audit,exists,refreshReadiness,validObservedTime } from '../decisions/write-support'

export interface RecordEvidence {
 sourceType:'browser_extension'|'survey'|'discord'|'sales_call'|'support_conversation'|'interview'|'email'|'free_text'
 sourceLabel?:string|null;wording:string;observedAt:string;namedSpeaker?:string|null;accountId?:string|null
 supportCase?:SupportCase
 boardSlug?:string|null
 requestLinks?:{id:string;stance:'supporting'|'contradicting'}[];betLinks?:{id:string;stance:'supporting'|'contradicting'}[];releaseId?:string|null
}
export async function recordEvidence(db:D1Database,input:RecordEvidence,actor:string|null,now:string,messageDigest?:string,admittedSender?:string,custody?:{systemActor:string;statements:(id:string,versionId:string)=>D1PreparedStatement[]}) {
 if(input.supportCase && input.sourceType!=='support_conversation')throw new MutationError(422,'A case reference requires support conversation evidence.')
 if(!validObservedTime(input.observedAt))throw new MutationError(422,'Observed time must include a valid date, time and timezone offset.')
 if(input.sourceType==='free_text'&&!input.sourceLabel?.trim())throw new MutationError(422,'Source label is required for free text.')
 await exists(db,'accounts',input.accountId)
 for(const link of input.requestLinks??[])await exists(db,'requests',link.id)
 for(const link of input.betLinks??[])await exists(db,'candidate_bets',link.id)
 if(input.releaseId&&!await db.prepare('SELECT id FROM releases WHERE id=?').bind(input.releaseId).first())throw new MutationError(422,'Release not found.')
 const captured=await redactCaptured(db,{...input},['wording']),fence=redactionFence(db,captured.revision);input=captured.input
 const id=createUlid(),versionId=createUlid()
 try { await db.batch([fence.before,fence.after,
  ...(messageDigest?[db.prepare('INSERT INTO penny_email_capture_messages(message_digest) VALUES(?)').bind(messageDigest)]:[]),
  db.prepare(`INSERT INTO evidence_items(id,source_type,source_label,named_speaker,account_id,requester_id,recorded_by_operator_id,observed_at,release_id,review_state,created_at,updated_at,admitted_sender) VALUES(?,?,?,?,?,NULL,?,?,?,'unreviewed',?,?,?)`).bind(id,input.sourceType,input.sourceLabel??null,input.namedSpeaker??null,input.accountId??null,actor,input.observedAt,input.releaseId??null,now,now,admittedSender??null),
  ...(input.supportCase ? [db.prepare('INSERT INTO penny_support_cases(evidence_id,source,case_ref) VALUES(?,?,?)')
    .bind(id,input.supportCase.source,input.supportCase.caseRef)] : []),
  ...capturedEvidenceOwner(db,id,input.boardSlug,now),
  db.prepare(`INSERT INTO evidence_versions(id,evidence_id,version_number,wording,edited_by_operator_id,created_at,updated_at) VALUES(?,?,1,?,?,?,?)`).bind(versionId,id,input.wording,actor,now,now),
  ...(custody?.statements(id,versionId)??[]),
  ...(input.requestLinks??[]).flatMap(link=>[
   db.prepare('INSERT INTO request_evidence_links(request_id,evidence_id,stance,created_at) VALUES(?,?,?,?)').bind(link.id,id,link.stance,now),
   db.prepare('INSERT INTO request_evidence_contributions(request_id,evidence_id,created_at) VALUES(?,?,?)').bind(link.id,id,now),
  ]),
  ...(input.betLinks??[]).flatMap(link=>[
   db.prepare('INSERT INTO candidate_bet_evidence_links(candidate_bet_id,evidence_id,stance,created_at) VALUES(?,?,?,?)').bind(link.id,id,link.stance,now),refreshReadiness(db,link.id,true),
  ]),
  actor?audit(db,actor,'evidence',id,'evidence.recorded',now):db.prepare("INSERT INTO audit_entries(id,actor_type,actor_id,action,entity_type,entity_id,occurred_at,created_at,updated_at) VALUES(?,'system',?,'evidence.recorded','evidence',?,?,?,?)").bind(createUlid(),custody?.systemActor??'email-capture',id,now,now,now),
 ]) } catch(error) { captureOwnerFailure(error) }
 return {id,versionId}
}
export async function reviewEvidence(db:D1Database,id:string,reviewed:boolean,reason:string|null,actor:string,now:string) {
 await exists(db,'evidence_items',id)
 if(reviewed&&!reason?.trim())throw new MutationError(422,'Review reason is required.')
 await db.batch([db.prepare('UPDATE evidence_items SET review_state=?,review_reason=?,updated_at=? WHERE id=?').bind(reviewed?'reviewed':'unreviewed',reviewed?reason:null,now,id),audit(db,actor,'evidence',id,reviewed?'evidence.reviewed':'evidence.unreviewed',now)])
}
export async function linkEvidence(db:D1Database,id:string,target:'request'|'bet',targetId:string,stance:'supporting'|'contradicting',unlink:boolean,actor:string,now:string) {
 await Promise.all([exists(db,'evidence_items',id),exists(db,target==='request'?'requests':'candidate_bets',targetId)])
 const table=target==='request'?'request_evidence_links':'candidate_bet_evidence_links',column=target==='request'?'request_id':'candidate_bet_id'
 const statements=[unlink?db.prepare(`DELETE FROM ${table} WHERE ${column}=? AND evidence_id=?`).bind(targetId,id):db.prepare(`INSERT INTO ${table}(${column},evidence_id,stance,created_at) VALUES(?,?,?,?) ON CONFLICT(${column},evidence_id) DO UPDATE SET stance=excluded.stance`).bind(targetId,id,stance,now)]
 if(target==='request')statements.push(unlink?db.prepare('DELETE FROM request_evidence_contributions WHERE request_id=? AND evidence_id=?').bind(targetId,id):db.prepare('INSERT INTO request_evidence_contributions(request_id,evidence_id,created_at) VALUES(?,?,?) ON CONFLICT DO NOTHING').bind(targetId,id,now))
 if(target==='bet')statements.push(refreshReadiness(db,targetId,true))
 if(target==='bet')statements.push(db.prepare(`INSERT INTO audit_entries(id,actor_type,actor_id,action,entity_type,entity_id,details_json,occurred_at,created_at,updated_at) SELECT ?,'operator',?,'decision.evidence_changed','decision',decision_id,json_object('evidenceId',?,'state',(SELECT state FROM decisions WHERE id=decision_id)),?,?,? FROM candidate_bets WHERE id=?`).bind(createUlid(),actor,id,now,now,now,targetId))
 statements.push(audit(db,actor,'evidence',id,unlink?'evidence.unlinked':'evidence.linked',now,{target,targetId,stance}))
 await db.batch(statements)
}

/** Name the customer who said it. A different customer already on the excerpt is never replaced. */
export async function attributeCustomer(db: D1Database, id: string, requesterId: string, actor: string, now: string) {
  await db.batch([
    db.prepare('UPDATE evidence_items SET requester_id=?,updated_at=? WHERE id=? AND requester_id IS NULL').bind(requesterId, now, id),
    db.prepare(`INSERT INTO audit_entries(id,actor_type,actor_id,action,entity_type,entity_id,details_json,occurred_at,created_at,updated_at)
      SELECT ?,'operator',?,'evidence.customer_attached','evidence',?,?,?,?,? WHERE changes()=1`)
      .bind(createUlid(), actor, id, JSON.stringify({ requesterId }), now, now, now),
  ])
  const current = await db.prepare('SELECT requester_id FROM evidence_items WHERE id=?').bind(id).first<string>('requester_id')
  if (current !== requesterId) throw new MutationError(409, 'This excerpt already names another customer.')
}

/** Only the supplied prior attribution may change. A receipt already linked to
 * this evidence pins its account, including during a concurrent correction. */
export async function attributeSupportEvidence(db: D1Database, id: string, previous: string | null, accountId: string, actor: string, now: string) {
  await exists(db, 'accounts', accountId)
  const [updated] = await db.batch([
    db.prepare(`UPDATE evidence_items SET account_id=?,updated_at=?
      WHERE id=? AND source_type='support_conversation' AND account_id IS ?
        AND NOT EXISTS (SELECT 1 FROM penny_billing_evidence WHERE evidence_id=evidence_items.id)
      RETURNING id`).bind(accountId, now, id, previous),
    db.prepare(`INSERT INTO audit_entries(id,actor_type,actor_id,action,entity_type,entity_id,details_json,occurred_at,created_at,updated_at)
      SELECT ?,'operator',?,'evidence.account_changed','evidence',?,?,?,?,? WHERE changes()=1`)
      .bind(createUlid(), actor, id, JSON.stringify({ previous, accountId }), now, now, now),
  ])
  if (!updated.results.length) throw new MutationError(409, 'Check the support evidence account and linked receipts.')
}
