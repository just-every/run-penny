-- Keep address-level outreach withdrawal when a requester later resumes ordinary mail.
ALTER TABLE requester_addresses ADD COLUMN captured_mail_unsubscribed_at TEXT;
WITH withdrawals AS (
 SELECT a.id,MIN(p.muted_at) AS withdrawn_at FROM requester_addresses a
 JOIN requester_notification_preferences p ON p.requester_id=a.requester_id AND p.muted_at IS NOT NULL GROUP BY a.id
 UNION ALL
 SELECT a.id,MIN(m.created_at) FROM requester_addresses a
 JOIN request_notification_mutes m ON m.requester_id=a.requester_id GROUP BY a.id
 UNION ALL
 SELECT requester_address_id,MIN(revoked_at) FROM requester_update_permissions
 WHERE source='subscription' AND revoked_at IS NOT NULL GROUP BY requester_address_id
), first_withdrawal AS (
 SELECT id,MIN(withdrawn_at) AS withdrawn_at FROM withdrawals GROUP BY id
)
UPDATE requester_addresses SET captured_mail_unsubscribed_at=first_withdrawal.withdrawn_at
FROM first_withdrawal WHERE requester_addresses.id=first_withdrawal.id;
