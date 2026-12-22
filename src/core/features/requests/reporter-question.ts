import { createUlid } from '@/core/shared/ulid'
import { authorReachSql, questionPrefix } from '../notifications/rejection-admission'
import { RequestLifecycleError } from './lifecycle-types'

/** Queue one private question to the author. The note, the message and its audit entry are written only while
 * the request is unchanged and the author can still be emailed. Final admission checks both again. */
export async function askReporter(db: D1Database, input: { slug: string; revision: string; question: string; operatorId: string; now: string }) {
  const id = createUlid(), noted = 'EXISTS(SELECT 1 FROM request_notes WHERE id=?)'
  const [note] = await db.batch([
    db.prepare(`INSERT INTO request_notes(id,request_id,operator_id,body,parent_note_id,created_at,updated_at)
      SELECT ?,r.id,?,?,NULL,?,? FROM requests r WHERE r.slug=? AND r.updated_at=?
      AND EXISTS(SELECT 1 FROM (${authorReachSql}) WHERE suppressionReason IS NULL) RETURNING 1 AS affected`)
      .bind(id, input.operatorId, questionPrefix + input.question, input.now, input.now, input.slug, input.revision, input.slug),
    db.prepare(`INSERT INTO notification_outbox
      (id,event_type,subject_id,event_version,requester_id,address_id,dedupe_key,payload_json,delivery_state,attempt_count,available_at,created_at,updated_at)
      SELECT ?,'reporter_question',?,1,reach.requesterId,reach.addressId,?,json_object('requestId',reach.requestId,'addressEpoch',a.verification_epoch),'queued',0,?,?,?
      FROM (${authorReachSql}) reach JOIN requester_addresses a ON a.id=reach.addressId WHERE ${noted}`)
      .bind(createUlid(), id, 'reporter-question:' + id, input.now, input.now, input.now, input.slug, id),
    db.prepare(`INSERT INTO audit_entries(id,actor_type,actor_id,action,entity_type,entity_id,occurred_at,created_at,updated_at)
      SELECT ?,'operator',?,'request.question_asked','request',request_id,?,?,? FROM request_notes WHERE id=?`)
      .bind(createUlid(), input.operatorId, input.now, input.now, input.now, id),
  ])
  if (note.results.length !== 1) throw new RequestLifecycleError(409, 'revision_conflict', 'The request or its author changed before the question was queued.')
  return { id }
}
