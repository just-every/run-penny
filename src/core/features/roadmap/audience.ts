// The same predicate gates directory, settings, list and detail reads. A removed
// segment leaves a restricted roadmap with no eligible audience.
export const audienceAccess = `(n.audience='public' OR EXISTS (
 SELECT 1 FROM penny_segments seg
 JOIN accounts a ON a.internal_owner_id=seg.internal_owner_id
 JOIN requester_account_links link ON link.account_id=a.id
 JOIN requesters person ON person.id=link.requester_id AND person.blocked_at IS NULL
 JOIN native_requester_sessions session ON session.requester_id=person.id
 JOIN requester_addresses address ON address.id=session.address_id AND address.requester_id=person.id
 WHERE seg.id=n.segment_id AND session.token_hash=? AND session.expires_at>? AND session.revoked_at IS NULL
  AND address.verified_at IS NOT NULL
))`
