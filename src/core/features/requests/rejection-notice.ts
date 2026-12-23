import type { DatabaseConnection } from '@/core/platform/database'
import { createUlid } from '@/core/shared/ulid'
import type { VerdictInput } from './moderation-claim'
import { authorAddress } from '../notifications/rejection-admission'

/** Only the winning verdict creates an intent. The address is fixed now and all
 * permissions are checked again at send time; a merge never moves this audience. */
export function rejectionNotice(database: DatabaseConnection, input: VerdictInput,
  subjectType: 'request'|'comment'|'request_edit'|'comment_edit', subjectId: string,
  requesterId: string|null, eventId: string): D1PreparedStatement[] {
  if (!input.notifyAuthor || input.verdict!=='rejected') return []
  return [database.binding.prepare(`INSERT OR IGNORE INTO notification_outbox
    (id,event_type,subject_id,event_version,requester_id,address_id,dedupe_key,payload_json,delivery_state,attempt_count,available_at,created_at,updated_at)
    SELECT ?,'moderation_rejected',?,1,?,selected.id,
      ?,json_object('subjectType',?,'eventId',event.id,'requestId',event.request_id,'addressEpoch',selected.verification_epoch),'queued',0,?,?,?
    FROM request_moderation_events event LEFT JOIN requester_addresses selected ON selected.id=${authorAddress('?','event.request_id','event.subject_id')} WHERE event.id=? AND event.verdict='rejected'`)
    .bind(createUlid(),subjectId,requesterId,`moderation-rejected:${subjectType}:${subjectId}:${eventId}`,
      subjectType,input.now,input.now,input.now,requesterId,eventId)]
}
