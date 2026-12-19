/** Aliases: batch n, request r, board b, request author author, address a. */
export const eligibleRecipient = `a.requester_id=n.requester_id AND a.verified_at IS NOT NULL AND a.suppressed_at IS NULL
 AND EXISTS(SELECT 1 FROM requesters person WHERE person.id=n.requester_id AND person.blocked_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM requester_identity_merges retired WHERE retired.source_requester_id=n.requester_id)
 AND r.moderation_state='approved' AND r.published_at IS NOT NULL AND r.withdrawn_at IS NULL
 AND r.merged_into_request_id IS NULL AND b.visibility='public' AND (author.id IS NULL OR author.blocked_at IS NULL)
 AND EXISTS(SELECT 1 FROM request_follows f WHERE f.request_id=r.id AND f.requester_id=n.requester_id AND f.muted_at IS NULL)
 AND EXISTS(SELECT 1 FROM requester_update_permissions p JOIN request_canonical_roots root ON root.origin_id=p.request_id
   WHERE p.requester_id=n.requester_id AND p.requester_address_id=a.id AND p.revoked_at IS NULL AND p.suppressed_at IS NULL AND root.canonical_id=r.id)
 AND NOT EXISTS(SELECT 1 FROM requester_notification_preferences p WHERE p.requester_id=n.requester_id AND p.muted_at IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM request_notification_mutes m JOIN request_canonical_roots root ON root.origin_id=m.request_id WHERE m.requester_id=n.requester_id AND root.canonical_id=r.id)`

// Use the same address-bound permission as final admission. A requester with
// several eligible addresses gets one intent from the publication trigger.
export const statusAudience = `SELECT COUNT(DISTINCT n.requester_id)
 FROM request_follows n JOIN requester_addresses a ON a.requester_id=n.requester_id
 WHERE n.request_id=r.id AND ${eligibleRecipient}`

export const visibleEvent = `(e.kind='merge' AND EXISTS(SELECT 1 FROM request_merges merge_row
 JOIN penny_merge_notices notice ON notice.merge_id=merge_row.id AND notice.enabled=1
 JOIN penny_merge_notice_recipients recipient ON recipient.merge_id=notice.merge_id
 JOIN request_canonical_roots root ON root.origin_id=merge_row.target_request_id
 WHERE merge_row.id=e.subject_id AND merge_row.unmerged_at IS NULL AND root.canonical_id=e.request_id
 AND recipient.requester_id=n.requester_id AND recipient.address_id=n.address_id)) OR (e.kind='status' AND e.id='publication:'||e.request_id AND e.subject_id=e.request_id AND EXISTS(SELECT 1 FROM requests published_request WHERE published_request.id=e.request_id AND published_request.author_requester_id=n.requester_id))
 OR (e.kind='status' AND EXISTS(SELECT 1 FROM request_status_updates s WHERE s.id=e.subject_id AND s.request_id=e.request_id))
 OR (e.kind='comment' AND EXISTS(SELECT 1 FROM request_comments c LEFT JOIN requesters person ON person.id=c.requester_id
   WHERE c.id=e.subject_id AND c.request_id=e.request_id AND c.moderation_state='approved' AND c.published_at IS NOT NULL
   AND c.requester_id IS NOT n.requester_id
   AND (c.requester_id IS NULL OR person.blocked_at IS NULL)))`

/** Identity merges can bring two address-specific queues together. A terminal
 * delivery fact keeps custody of its event; moving an identity never resends it. */
export const unmailedEvent = `NOT EXISTS(SELECT 1 FROM notification_intents prior
 JOIN notification_batches delivered ON delivered.id=prior.batch_id
 WHERE prior.event_id=i.event_id AND delivered.requester_id=n.requester_id
 AND delivered.id!=n.id AND delivered.state IN('accepted','unknown','failed'))`
