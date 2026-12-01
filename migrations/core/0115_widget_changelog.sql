-- Retain the audience ID if the rule is erased so a private release stays private.
ALTER TABLE releases ADD COLUMN widget_segment_id TEXT;

CREATE TABLE release_widget_engagement (
  requester_id TEXT NOT NULL REFERENCES requesters(id),
  release_id TEXT NOT NULL REFERENCES releases(id),
  seen_at TEXT,
  reaction TEXT CHECK (reaction IN ('helpful', 'love', 'not_for_me')),
  PRIMARY KEY (requester_id, release_id)
);

CREATE INDEX release_widget_reactions ON release_widget_engagement(release_id, reaction) WHERE reaction IS NOT NULL;

CREATE TRIGGER data_guard_release_widget_engagement_insert BEFORE INSERT ON release_widget_engagement
 WHEN (SELECT phase FROM data_state WHERE singleton=1)<>'idle' AND NOT EXISTS(SELECT 1 FROM data_apply_claims c JOIN data_state s ON s.lock_id=c.operation_id WHERE s.phase='applying')
 BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;
CREATE TRIGGER data_guard_release_widget_engagement_update BEFORE UPDATE ON release_widget_engagement
 WHEN (SELECT phase FROM data_state WHERE singleton=1)<>'idle' AND NOT EXISTS(SELECT 1 FROM data_apply_claims c JOIN data_state s ON s.lock_id=c.operation_id WHERE s.phase='applying')
 BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;
CREATE TRIGGER data_guard_release_widget_engagement_delete BEFORE DELETE ON release_widget_engagement
 WHEN (SELECT phase FROM data_state WHERE singleton=1)<>'idle' AND NOT EXISTS(SELECT 1 FROM data_apply_claims c JOIN data_state s ON s.lock_id=c.operation_id WHERE s.phase='applying')
 BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;

DROP TRIGGER penny_event_release;
CREATE TRIGGER penny_event_release AFTER UPDATE OF state ON releases
 WHEN (SELECT phase FROM data_state WHERE singleton=1)='idle' AND NOT EXISTS(SELECT 1 FROM penny_effect_suppression) AND OLD.state='draft' AND NEW.state='published'
 AND NEW.widget_segment_id IS NULL
 AND EXISTS(SELECT 1 FROM release_versions WHERE id=NEW.current_version_id AND snapshot_sealed_at IS NOT NULL)
 BEGIN INSERT OR IGNORE INTO penny_integration_events(id,event,release_id,version_id,created_at) VALUES('release:'||NEW.current_version_id,'release.published',NEW.id,NEW.current_version_id,unixepoch()*1000); END;
