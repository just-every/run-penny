import { MutationError } from '@/core/app/operator-mutations'
import { savedAddresses } from '../imports/erasure-people'
import { joinStops } from '../notifications/stops'
import { joinAdmission, movingLetter, planJoin, type JoinPlan } from './identity-join-plan'
import { markActions, markRecords, ownAction } from './joined-records'
import { createRequestId } from './lifecycle-ids'

// Every statement binds ?1 the operator, ?2 the time, ?3 the record that ends, ?4 the person who stays.
const direct = (person: string) => `EXISTS(SELECT 1 FROM request_vote_contributions c WHERE c.request_id=penny_proxy_votes.request_id AND c.requester_id=${person}
  AND NOT EXISTS(SELECT 1 FROM penny_proxy_votes p WHERE p.request_id=c.request_id AND p.requester_id=c.requester_id AND p.direct_vote_at IS NULL))`
const directVote = (person: string, other: string) => `UPDATE penny_proxy_votes SET direct_vote_at=COALESCE(direct_vote_at,?2),updated_at=?2 WHERE requester_id=${person} AND ${direct(other)}`

const marks = [
  ...['requester_addresses', 'request_comments', 'request_content_submissions', 'request_comment_edits', 'request_moderation_appeals'].map(table => markRecords(table)),
  markRecords('requests', 'author_requester_id'), markActions('vote'), markActions('follow'),
]
const votes = [
  directVote('?3', '?4'), directVote('?4', '?3'),
  // A direct vote of either is the vote that counts, so it is shown as one.
  `UPDATE request_vote_supporter_types SET supporter_type='unmarked' WHERE requester_id=?4 AND EXISTS(SELECT 1 FROM request_vote_contributions c WHERE c.request_id=request_vote_supporter_types.request_id AND c.requester_id=?3
    AND NOT EXISTS(SELECT 1 FROM request_vote_supporter_types t WHERE t.request_id=c.request_id AND t.requester_id=?3 AND t.supporter_type='proxy'))`,
  'DELETE FROM request_vote_supporter_types WHERE requester_id=?3 AND EXISTS(SELECT 1 FROM request_vote_contributions c WHERE c.request_id=request_vote_supporter_types.request_id AND c.requester_id=?4)',
  `INSERT INTO request_vote_contributions(request_id,requester_id,created_at,updated_at) SELECT request_id,?4,created_at,updated_at FROM request_vote_contributions WHERE requester_id=?3
    ON CONFLICT(request_id,requester_id) DO UPDATE SET created_at=MIN(created_at,excluded.created_at)`,
  // Where both voted, the vote of the person who stays keeps its own importance: they read it as theirs.
  `INSERT OR IGNORE INTO penny_vote_importance(request_id,requester_id,importance,created_at,updated_at) SELECT request_id,?4,importance,created_at,updated_at FROM penny_vote_importance WHERE requester_id=?3
    AND NOT EXISTS(SELECT 1 FROM request_vote_contributions kept WHERE kept.request_id=penny_vote_importance.request_id AND kept.requester_id=?4 AND ${ownAction('vote', 'kept')})`,
  `INSERT OR IGNORE INTO penny_proxy_votes(request_id,requester_id,recorder_operator_id,source,source_url,evidence_id,direct_vote_at,created_at,updated_at)
    SELECT request_id,?4,recorder_operator_id,source,source_url,evidence_id,direct_vote_at,created_at,updated_at FROM penny_proxy_votes WHERE requester_id=?3`,
  'INSERT INTO request_vote_supporter_types(request_id,requester_id,supporter_type,created_at) SELECT request_id,?4,supporter_type,created_at FROM request_vote_supporter_types WHERE requester_id=?3',
  'DELETE FROM request_vote_contributions WHERE requester_id=?3',
  `INSERT INTO request_votes(request_id,requester_id,created_at,updated_at) SELECT request_id,?4,created_at,updated_at FROM request_votes WHERE requester_id=?3
    ON CONFLICT(request_id,requester_id) DO UPDATE SET created_at=MIN(created_at,excluded.created_at),updated_at=MAX(updated_at,excluded.updated_at)`,
  'DELETE FROM request_votes WHERE requester_id=?3',
]
const follow = (table: string) => [
  `INSERT INTO ${table}(request_id,requester_id,permission_granted_at,muted_at,created_at,updated_at) SELECT request_id,?4,permission_granted_at,muted_at,created_at,updated_at FROM ${table} WHERE requester_id=?3
    ON CONFLICT(request_id,requester_id) DO UPDATE SET permission_granted_at=MIN(permission_granted_at,excluded.permission_granted_at),muted_at=COALESCE(muted_at,excluded.muted_at),created_at=MIN(created_at,excluded.created_at)`,
  `DELETE FROM ${table} WHERE requester_id=?3`,
]
const follows = [
  // Quiet for one of the two stays quiet for the person.
  `INSERT OR IGNORE INTO request_notification_mutes(requester_id,request_id,created_at,updated_at) SELECT ?4,own.request_id,?2,?2 FROM request_follows own JOIN request_follows kept ON kept.request_id=own.request_id AND kept.requester_id=?4
    WHERE own.requester_id=?3 AND COALESCE(own.muted_at,kept.muted_at) IS NOT NULL`,
  'INSERT OR IGNORE INTO request_notification_mutes(requester_id,request_id,created_at,updated_at) SELECT ?4,request_id,created_at,?2 FROM request_notification_mutes WHERE requester_id=?3',
  ...follow('request_follow_contributions'), ...follow('request_follows'),
]
const belongings = [
  'INSERT OR IGNORE INTO requester_account_links(requester_id,account_id,created_at) SELECT ?4,account_id,created_at FROM requester_account_links WHERE requester_id=?3',
  'DELETE FROM requester_account_links WHERE requester_id=?3',
  'UPDATE requests SET author_requester_id=?4 WHERE author_requester_id=?3',
  ...['request_comments', 'request_content_submissions', 'request_comment_edits', 'request_moderation_appeals', 'evidence_items', 'penny_browser_captures', 'requester_update_permissions', 'requester_addresses']
    .map(table => `UPDATE ${table} SET requester_id=?4 WHERE requester_id=?3`),
  "UPDATE request_notes SET body=replace(body,?3,?4),updated_at=?2 WHERE instr(body,?3)>0",
  'UPDATE OR IGNORE custom_field_values SET entity_id=?4,updated_at=?2 WHERE entity_id=?3',
]
const letters = [
  ...['notification_intents', 'notification_batches'].map(table => `UPDATE ${table} SET requester_id=?4,updated_at=?2 WHERE requester_id=?3`),
  'UPDATE OR IGNORE penny_merge_notice_recipients SET requester_id=?4 WHERE requester_id=?3',
  `UPDATE notification_outbox SET requester_id=?4,updated_at=?2 WHERE requester_id=?3 AND ${movingLetter('?4')}`,
  `INSERT INTO requester_notification_preferences(requester_id,muted_at,created_at,updated_at) SELECT ?4,muted_at,created_at,updated_at FROM requester_notification_preferences WHERE requester_id=?3
    ON CONFLICT(requester_id) DO UPDATE SET muted_at=COALESCE(muted_at,excluded.muted_at),updated_at=MAX(updated_at,excluded.updated_at)`,
  `INSERT INTO penny_weekly_choices(requester_id,address_id,subscribed,verification_epoch,granted_at,revoked_at,created_at,updated_at)
    SELECT ?4,address_id,subscribed,verification_epoch,granted_at,revoked_at,created_at,?2 FROM penny_weekly_choices WHERE requester_id=?3
    ON CONFLICT(requester_id) DO UPDATE SET subscribed=0,revoked_at=COALESCE(revoked_at,excluded.revoked_at,?2),updated_at=?2 WHERE excluded.subscribed=0 OR excluded.revoked_at IS NOT NULL`,
  'DELETE FROM penny_weekly_choices WHERE requester_id=?3',
]
const moves = [
  // Nobody gains a sign-in: the open ones of the record that ends stop instead of moving.
  'UPDATE native_requester_sessions SET revoked_at=?2,updated_at=?2 WHERE requester_id=?3 AND revoked_at IS NULL',
  ...marks, ...votes, ...follows, ...belongings, ...letters,
]

/** Joins two records of one person. The owner has seen `planHash`; anything that changed since asks again. */
export async function joinRequesters(db: D1Database, personId: string, otherId: string, planHash: string, operatorId: string): Promise<JoinPlan> {
  const plan = await planJoin(db, personId, otherId)
  if (plan.planHash !== planHash) throw new MutationError(409, 'These records changed since you looked. Read again what will move, then confirm.')
  const id = createRequestId(), now = new Date().toISOString(), staysId = plan.stays.id, leavesId = plan.leaves.id
  const emails = (await db.prepare('SELECT email FROM requester_addresses WHERE requester_id IN (?,?)').bind(leavesId, staysId).all<{ email: string }>()).results
  const saved = await savedAddresses(db, [leavesId, staysId])
  try {
    await db.batch([
      db.prepare(`INSERT INTO requester_write_guards(id,permitted) VALUES(?3,CASE WHEN ${joinAdmission} THEN 1 ELSE 0 END)`).bind(leavesId, staysId, id, JSON.stringify(plan.moves)),
      ...await joinStops(db, { emails: emails.map(row => row.email), saved: [...saved.values()].flat(), stays: staysId, operatorId, now }),
      ...moves.map(sql => db.prepare(sql).bind(...[operatorId, now, leavesId, staysId].slice(0, Math.max(...[...sql.matchAll(/\?(\d)/g)].map(match => Number(match[1])))))),
      db.prepare('INSERT INTO requester_identity_merges(id,source_requester_id,target_requester_id,actor_operator_id,created_at,updated_at) VALUES(?,?,?,?,?,?)').bind(id, leavesId, staysId, operatorId, now, now),
      db.prepare(`INSERT INTO audit_entries(id,actor_type,actor_id,action,entity_type,entity_id,occurred_at,details_json,created_at,updated_at) VALUES(?,'operator',?,'requester.merged','requester',?,?,?,?,?)`)
        .bind(createRequestId(), operatorId, leavesId, now, JSON.stringify({ survivorRequesterId: staysId, moves: plan.moves }), now, now),
      db.prepare('DELETE FROM requester_write_guards WHERE id=?').bind(id),
    ])
  } catch (error) {
    if (String(error).includes('identity_merge_notification_active')) throw new MutationError(409, 'A letter to one of them is leaving right now. Try again in a minute.')
    if (String(error).includes('requester_write_admitted')) throw new MutationError(409, 'These records changed since you looked. Read again what will move, then confirm.')
    throw error
  }
  return plan
}
