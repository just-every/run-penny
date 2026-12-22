import type { PennyRuntime } from '../../app/runtime'
import { customerMail, mailMissingReason } from '../auth/mail'
import { eligibleRecipient } from '../notifications/eligibility'
import { authorNoticeTypes, authorReachSql, type RejectionContext } from '../notifications/rejection-admission'
import { mergeNoticeAudienceSql } from '../requests/merge-notices'
import { postalAddressConfigured } from '../settings/mail-identity'

const shown = 50
type Person = { requesterId: string; displayName: string }
const audience = (rows: D1Result<Person>) => ({ count: rows.results.length, people: rows.results.slice(0, shown) })
const named = (ids: string) => `SELECT person.id AS requesterId,person.display_name AS displayName FROM requesters person WHERE person.id IN(${ids}) ORDER BY person.display_name,person.id`

/** Everyone a new status on this published request would be emailed to. */
const statusPeople = `SELECT n.requester_id FROM request_follows n JOIN requests r ON r.id=n.request_id JOIN boards b ON b.id=r.board_id
 LEFT JOIN requesters author ON author.id=r.author_requester_id JOIN requester_addresses a ON a.requester_id=n.requester_id
 WHERE n.request_id=?1 AND ${eligibleRecipient}`
/** Whoever took part, whether or not Penny may email them. */
const takingPart = `SELECT requester_id FROM request_follows WHERE request_id=?1 UNION SELECT requester_id FROM request_votes WHERE request_id=?1
 UNION SELECT author_requester_id FROM requests WHERE id=?1 AND author_requester_id IS NOT NULL`
/** Customers told about a merge into this request once it is public. */
const heldMergePeople = `SELECT held.requester_id FROM penny_merge_notice_recipients held JOIN penny_merge_notices notice ON notice.merge_id=held.merge_id
 JOIN request_merges merged ON merged.id=notice.merge_id JOIN request_canonical_roots root ON root.origin_id=merged.target_request_id
 WHERE root.canonical_id=?1 AND notice.enabled=1 AND notice.queued_at IS NULL AND notice.restoration_hold_at IS NULL AND merged.unmerged_at IS NULL`

export type MailState = 'ready' | 'owner_only' | 'postal_address_missing' | 'mail_off' | 'mail_configuration_missing'
/** Whether customer mail can leave this installation at all. */
export async function mailState(runtime: PennyRuntime): Promise<MailState> {
  const customer = customerMail(runtime)
  if (customer === 'unavailable') return mailMissingReason(runtime)
  if (customer === 'owner_only') return customer
  return await postalAddressConfigured(runtime) ? 'ready' : 'postal_address_missing'
}
/** The author, and why a private message cannot reach them. Null when no customer posted the request. */
export async function authorReach(db: D1Database, slug: string) {
  const reach = await db.prepare(authorReachSql).bind(slug).first<RejectionContext>()
  if (!reach?.requesterId) return null
  return { requesterId: reach.requesterId, displayName: reach.displayName, reachable: reach.suppressionReason === null, reason: reach.suppressionReason }
}
/** Who gets an email when a request is approved: its subscribed author the first time, and customers waiting on duplicates joined to it. */
export async function approvalAudience(db: D1Database, request: { id: string; slug: string }) {
  const author = await authorReach(db, request.slug)
  return audience(await db.prepare(named(`SELECT p.requester_id FROM requester_update_permissions p JOIN requests r ON r.id=p.request_id
      WHERE ?2=1 AND r.id=?1 AND r.published_at IS NULL AND p.requester_id=r.author_requester_id AND p.source='submission' AND p.revoked_at IS NULL AND p.suppressed_at IS NULL
      AND EXISTS(SELECT 1 FROM request_follows f WHERE f.request_id=r.id AND f.requester_id=p.requester_id AND f.muted_at IS NULL)
      UNION ${heldMergePeople}`)).bind(request.id, author?.reachable ? 1 : 0).all<Person>())
}
/** Who an action on this request would email, read before anyone acts. */
export async function requestAudience(runtime: PennyRuntime, db: D1Database, request: { id: string; slug: string }, targetId?: string) {
  const state = await db.prepare(`SELECT moderation_state='approved' AND published_at IS NOT NULL AND withdrawn_at IS NULL AND merged_into_request_id IS NULL AS live
    FROM requests WHERE id=?`).bind(request.id).first<{ live: number }>()
  const [status, notEmailed] = await db.batch<Person>([
    db.prepare(named(statusPeople)).bind(request.id),
    db.prepare(named(`SELECT * FROM (${takingPart}) EXCEPT ${statusPeople}`)).bind(request.id),
  ])
  const notices = await db.prepare(`SELECT CASE n.event_type WHEN 'reporter_question' THEN 'question' ELSE 'rejection' END AS kind,n.delivery_state AS state,n.failure_reason AS reason,n.created_at AS createdAt,n.accepted_at AS acceptedAt
    FROM notification_outbox n WHERE n.event_type IN${authorNoticeTypes} AND json_extract(n.payload_json,'$.requestId')=? ORDER BY n.created_at DESC,n.id DESC LIMIT 10`).bind(request.id).all()
  return {
    mail: await mailState(runtime),
    approve: state?.live ? null : await approvalAudience(db, request),
    status: state?.live ? { ...audience(status), notEmailed: audience(notEmailed) } : null,
    ...(targetId ? { merge: audience(await db.prepare(named(`SELECT requesterId FROM (${mergeNoticeAudienceSql})`)).bind(request.id, targetId).all<Person>()) } : {}),
    author: await authorReach(db, request.slug),
    authorMessages: notices.results,
  }
}
