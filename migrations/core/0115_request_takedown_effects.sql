-- Keep takedowns effective when an older application build is rolled back.
CREATE TRIGGER request_takedown_publication_guard BEFORE UPDATE OF published_at ON requests
WHEN NEW.published_at IS NOT NULL AND (NEW.removed_publication_at IS NOT NULL OR NEW.permanently_deleted_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'request_takedown_publication_guard'); END;

-- A restore reopens an existing publication without announcing a new one.
DROP TRIGGER penny_event_request;
CREATE TRIGGER penny_event_request AFTER UPDATE OF published_at ON requests
 WHEN (SELECT phase FROM data_state WHERE singleton=1)='idle' AND NOT EXISTS(SELECT 1 FROM penny_effect_suppression) AND OLD.published_at IS NULL AND OLD.removed_publication_at IS NULL AND NEW.published_at IS NOT NULL AND NEW.moderation_state='approved'
 AND NEW.withdrawn_at IS NULL AND NEW.merged_into_request_id IS NULL AND EXISTS(SELECT 1 FROM boards WHERE id=NEW.board_id AND visibility='public')
 BEGIN INSERT OR IGNORE INTO penny_integration_events(id,event,request_id,created_at) VALUES('request:'||NEW.id,'request.published',NEW.id,unixepoch()*1000); END;

DROP TRIGGER notification_author_publication;
CREATE TRIGGER notification_author_publication AFTER UPDATE OF published_at ON requests
WHEN OLD.published_at IS NULL AND OLD.removed_publication_at IS NULL AND NEW.published_at IS NOT NULL AND NEW.moderation_state='approved'
 AND NEW.author_requester_id IS NOT NULL
 AND EXISTS(SELECT 1 FROM requester_update_permissions p WHERE p.request_id=NEW.id AND p.requester_id=NEW.author_requester_id
  AND p.source='submission' AND p.revoked_at IS NULL AND p.suppressed_at IS NULL)
 AND (SELECT phase FROM data_state WHERE singleton=1)='idle'
BEGIN
 INSERT OR IGNORE INTO notification_events(id,request_id,kind,subject_id,body,created_at,updated_at)
 VALUES('publication:'||NEW.id,NEW.id,'status',NEW.id,'Your request is now public.',NEW.published_at,NEW.published_at);
END;
