-- A deleted parent keeps its thread hidden, including in restored archives.
ALTER TABLE request_comments ADD COLUMN parent_comment_id TEXT;
ALTER TABLE attachments ADD COLUMN comment_id TEXT;
ALTER TABLE request_attachment_uploads ADD COLUMN comment_id TEXT;
CREATE INDEX request_comments_by_request ON request_comments(request_id);
CREATE INDEX attachments_by_comment ON attachments(comment_id) WHERE comment_id IS NOT NULL;

-- Requester replies notify only the parent author with current permission.
DROP TRIGGER notification_recipient_intent;
CREATE TRIGGER notification_recipient_intent AFTER INSERT ON notification_events
WHEN (SELECT phase FROM data_state WHERE singleton=1)='idle' AND NEW.roadmap_update_version_id IS NULL AND NEW.kind<>'merge'
BEGIN
 INSERT INTO notification_intents(event_id,requester_id,address_id,created_at,updated_at)
 SELECT NEW.id,f.requester_id,a.id,NEW.created_at,NEW.created_at
 FROM request_follows f JOIN requesters person ON person.id=f.requester_id
 JOIN requester_addresses a ON a.requester_id=person.id
 JOIN requests r ON r.id=f.request_id JOIN boards b ON b.id=r.board_id
 LEFT JOIN requesters author ON author.id=r.author_requester_id
 WHERE f.request_id=NEW.request_id AND (NEW.id NOT LIKE 'publication:%' OR person.id=r.author_requester_id) AND f.muted_at IS NULL AND person.blocked_at IS NULL
 AND (NEW.kind<>'comment' OR NOT EXISTS(
   SELECT 1 FROM request_comments reply WHERE reply.id=NEW.subject_id AND reply.parent_comment_id IS NOT NULL
   AND reply.requester_id IS NOT NULL AND NOT EXISTS(
     SELECT 1 FROM request_comments parent WHERE parent.id=reply.parent_comment_id AND parent.request_id=reply.request_id
       AND parent.requester_id=person.id AND parent.requester_id<>reply.requester_id)))
 AND NOT EXISTS(SELECT 1 FROM requester_identity_merges retired WHERE retired.source_requester_id=person.id)
 AND a.verified_at IS NOT NULL AND a.suppressed_at IS NULL
 AND r.moderation_state='approved' AND r.published_at IS NOT NULL AND r.withdrawn_at IS NULL
 AND r.merged_into_request_id IS NULL AND b.visibility='public' AND (author.id IS NULL OR author.blocked_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM requester_notification_preferences p WHERE p.requester_id=person.id AND p.muted_at IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM request_notification_mutes m JOIN request_canonical_roots root ON root.origin_id=m.request_id WHERE m.requester_id=person.id AND root.canonical_id=r.id)
 AND a.id=(SELECT candidate.id FROM requester_addresses candidate
   JOIN requester_update_permissions permission ON permission.requester_address_id=candidate.id
   JOIN request_canonical_roots root ON root.origin_id=permission.request_id
   WHERE candidate.requester_id=person.id AND candidate.verified_at IS NOT NULL AND candidate.suppressed_at IS NULL
   AND permission.requester_id=person.id AND permission.revoked_at IS NULL AND permission.suppressed_at IS NULL AND root.canonical_id=r.id
   ORDER BY permission.granted_at,candidate.id LIMIT 1);
END;
