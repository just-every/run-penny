-- A draft version becomes the original publication version when sealed.
ALTER TABLE releases ADD COLUMN mark_linked_requests_shipped INTEGER NOT NULL DEFAULT 0 CHECK(mark_linked_requests_shipped IN (0,1));
CREATE TABLE release_request_targets (
 version_id TEXT NOT NULL REFERENCES release_versions(id), request_id TEXT NOT NULL REFERENCES requests(id),
 PRIMARY KEY(version_id,request_id)
);
CREATE TABLE release_request_contexts (
 snapshot_id TEXT NOT NULL REFERENCES release_recipient_snapshots(id), request_id TEXT NOT NULL REFERENCES requests(id),
 title TEXT NOT NULL, slug TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 PRIMARY KEY(snapshot_id,request_id)
);
CREATE TABLE release_request_outcomes (
 id TEXT PRIMARY KEY NOT NULL, snapshot_id TEXT NOT NULL, request_id TEXT NOT NULL,
 outcome TEXT NOT NULL CHECK(outcome IN ('adopted','partly_adopted','not_yet')),
 revision_number INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 FOREIGN KEY(snapshot_id,request_id) REFERENCES release_request_contexts(snapshot_id,request_id) ON DELETE CASCADE,
 UNIQUE(snapshot_id,request_id,revision_number)
);
CREATE INDEX release_request_targets_request ON release_request_targets(request_id);
CREATE INDEX release_request_contexts_request ON release_request_contexts(request_id);

CREATE VIEW penny_release_contexts AS
 SELECT snapshot_id,request_id,roadmap_item_id,title,slug FROM release_recipient_contexts
 UNION ALL SELECT snapshot_id,request_id,NULL,title,slug FROM release_request_contexts;

CREATE VIEW penny_release_outcomes AS
 SELECT id,release_version_id,requester_id,roadmap_item_id AS target_id,outcome,revision_number,created_at,updated_at FROM release_outcomes
 UNION ALL
 SELECT o.id,s.release_version_id,s.requester_id,'request:'||o.request_id,o.outcome,o.revision_number,o.created_at,o.updated_at
 FROM release_request_outcomes o JOIN release_recipient_snapshots s ON s.id=o.snapshot_id;

-- The release email carries these changes. The status history itself is still public.
ALTER TABLE request_status_updates ADD COLUMN notify_requesters INTEGER NOT NULL DEFAULT 1 CHECK(notify_requesters IN (0,1));
DROP TRIGGER notification_status_intent;
CREATE TRIGGER notification_status_intent AFTER INSERT ON request_status_updates
WHEN NEW.notify_requesters=1 AND (SELECT phase FROM data_state WHERE singleton=1)='idle'
BEGIN
 INSERT INTO notification_events(id,request_id,kind,subject_id,body,created_at,updated_at)
 VALUES(NEW.id,NEW.request_id,'status',NEW.id,NEW.body,NEW.published_at,NEW.published_at);
END;

CREATE TRIGGER data_guard_release_request_targets_insert BEFORE INSERT ON release_request_targets
WHEN (SELECT phase FROM data_state WHERE singleton=1)='locked' BEGIN SELECT RAISE(ABORT,'data maintenance in progress'); END;
CREATE TRIGGER feedback_native_release_request_targets_insert AFTER INSERT ON release_request_targets
BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER release_request_targets_immutable_insert BEFORE INSERT ON release_request_targets
WHEN (SELECT phase FROM data_state WHERE singleton=1)='idle' AND (EXISTS(SELECT 1 FROM release_versions v WHERE v.id=NEW.version_id AND v.snapshot_sealed_at IS NOT NULL))
BEGIN SELECT RAISE(ABORT,'published release snapshot is immutable'); END;

CREATE TRIGGER data_guard_release_request_targets_update BEFORE UPDATE ON release_request_targets
WHEN (SELECT phase FROM data_state WHERE singleton=1)='locked' BEGIN SELECT RAISE(ABORT,'data maintenance in progress'); END;
CREATE TRIGGER feedback_native_release_request_targets_update AFTER UPDATE ON release_request_targets
BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER release_request_targets_immutable_update BEFORE UPDATE ON release_request_targets
WHEN (SELECT phase FROM data_state WHERE singleton=1)='idle' AND (EXISTS(SELECT 1 FROM release_versions v WHERE v.id=OLD.version_id AND v.snapshot_sealed_at IS NOT NULL) OR EXISTS(SELECT 1 FROM release_versions v WHERE v.id=NEW.version_id AND v.snapshot_sealed_at IS NOT NULL))
BEGIN SELECT RAISE(ABORT,'published release snapshot is immutable'); END;

CREATE TRIGGER data_guard_release_request_targets_delete BEFORE DELETE ON release_request_targets
WHEN (SELECT phase FROM data_state WHERE singleton=1)='locked' BEGIN SELECT RAISE(ABORT,'data maintenance in progress'); END;
CREATE TRIGGER feedback_native_release_request_targets_delete AFTER DELETE ON release_request_targets
BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER release_request_targets_immutable_delete BEFORE DELETE ON release_request_targets
WHEN (SELECT phase FROM data_state WHERE singleton=1)='idle' AND (EXISTS(SELECT 1 FROM release_versions v WHERE v.id=OLD.version_id AND v.snapshot_sealed_at IS NOT NULL))
BEGIN SELECT RAISE(ABORT,'published release snapshot is immutable'); END;

CREATE TRIGGER data_guard_release_request_contexts_insert BEFORE INSERT ON release_request_contexts
WHEN (SELECT phase FROM data_state WHERE singleton=1)='locked' BEGIN SELECT RAISE(ABORT,'data maintenance in progress'); END;
CREATE TRIGGER feedback_native_release_request_contexts_insert AFTER INSERT ON release_request_contexts
BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER penny_redaction_release_request_contexts_insert AFTER INSERT ON release_request_contexts
BEGIN UPDATE penny_redaction_content SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER release_request_contexts_immutable_insert BEFORE INSERT ON release_request_contexts
WHEN (SELECT phase FROM data_state WHERE singleton=1)='idle' AND (EXISTS(SELECT 1 FROM release_versions v WHERE v.id=(SELECT release_version_id FROM release_recipient_snapshots WHERE id=NEW.snapshot_id) AND v.snapshot_sealed_at IS NOT NULL))
BEGIN SELECT RAISE(ABORT,'published release snapshot is immutable'); END;

CREATE TRIGGER data_guard_release_request_contexts_update BEFORE UPDATE ON release_request_contexts
WHEN (SELECT phase FROM data_state WHERE singleton=1)='locked' BEGIN SELECT RAISE(ABORT,'data maintenance in progress'); END;
CREATE TRIGGER feedback_native_release_request_contexts_update AFTER UPDATE ON release_request_contexts
BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER penny_redaction_release_request_contexts_update AFTER UPDATE ON release_request_contexts
BEGIN UPDATE penny_redaction_content SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER release_request_contexts_immutable_update BEFORE UPDATE ON release_request_contexts
WHEN (SELECT phase FROM data_state WHERE singleton=1)='idle' AND (EXISTS(SELECT 1 FROM release_versions v WHERE v.id=(SELECT release_version_id FROM release_recipient_snapshots WHERE id=OLD.snapshot_id) AND v.snapshot_sealed_at IS NOT NULL) OR EXISTS(SELECT 1 FROM release_versions v WHERE v.id=(SELECT release_version_id FROM release_recipient_snapshots WHERE id=NEW.snapshot_id) AND v.snapshot_sealed_at IS NOT NULL))
BEGIN SELECT RAISE(ABORT,'published release snapshot is immutable'); END;

CREATE TRIGGER data_guard_release_request_contexts_delete BEFORE DELETE ON release_request_contexts
WHEN (SELECT phase FROM data_state WHERE singleton=1)='locked' BEGIN SELECT RAISE(ABORT,'data maintenance in progress'); END;
CREATE TRIGGER feedback_native_release_request_contexts_delete AFTER DELETE ON release_request_contexts
BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER penny_redaction_release_request_contexts_delete AFTER DELETE ON release_request_contexts
BEGIN UPDATE penny_redaction_content SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER release_request_contexts_immutable_delete BEFORE DELETE ON release_request_contexts
WHEN (SELECT phase FROM data_state WHERE singleton=1)='idle' AND (EXISTS(SELECT 1 FROM release_versions v WHERE v.id=(SELECT release_version_id FROM release_recipient_snapshots WHERE id=OLD.snapshot_id) AND v.snapshot_sealed_at IS NOT NULL))
BEGIN SELECT RAISE(ABORT,'published release snapshot is immutable'); END;

CREATE TRIGGER data_guard_release_request_outcomes_insert BEFORE INSERT ON release_request_outcomes
WHEN (SELECT phase FROM data_state WHERE singleton=1)='locked' BEGIN SELECT RAISE(ABORT,'data maintenance in progress'); END;
CREATE TRIGGER feedback_native_release_request_outcomes_insert AFTER INSERT ON release_request_outcomes
BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;

CREATE TRIGGER data_guard_release_request_outcomes_update BEFORE UPDATE ON release_request_outcomes
WHEN (SELECT phase FROM data_state WHERE singleton=1)='locked' BEGIN SELECT RAISE(ABORT,'data maintenance in progress'); END;
CREATE TRIGGER feedback_native_release_request_outcomes_update AFTER UPDATE ON release_request_outcomes
BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;

CREATE TRIGGER data_guard_release_request_outcomes_delete BEFORE DELETE ON release_request_outcomes
WHEN (SELECT phase FROM data_state WHERE singleton=1)='locked' BEGIN SELECT RAISE(ABORT,'data maintenance in progress'); END;
CREATE TRIGGER feedback_native_release_request_outcomes_delete AFTER DELETE ON release_request_outcomes
BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;
