import { publicRequest } from '../releases/publication-policy'

export const postalAddressRecorded = "EXISTS(SELECT 1 FROM penny_mail_identity WHERE singleton=1 AND trim(postal_address)!='')"

/** Captured addresses may be unverified. This admission grants no requester authority. */
export const capturedRecipientEligible = `a.requester_id=n.requester_id AND a.suppressed_at IS NULL
 AND a.captured_mail_unsubscribed_at IS NULL AND ${publicRequest}
 AND EXISTS(SELECT 1 FROM requesters person WHERE person.id=n.requester_id AND person.blocked_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM requester_identity_merges retired WHERE retired.source_requester_id=n.requester_id)
 AND NOT EXISTS(SELECT 1 FROM requester_notification_preferences p WHERE p.requester_id=n.requester_id AND p.muted_at IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM request_follows f WHERE f.request_id=r.id AND f.requester_id=n.requester_id AND f.muted_at IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM request_notification_mutes m JOIN request_canonical_roots root ON root.origin_id=m.request_id WHERE m.requester_id=n.requester_id AND root.canonical_id=r.id)`

export function capturedMailOptOut(db:D1Database,addressId:string,now:string){
 return db.prepare(`UPDATE requester_addresses SET captured_mail_unsubscribed_at=?,updated_at=?
  WHERE id=? AND captured_mail_unsubscribed_at IS NULL`).bind(now,now,addressId)
}
