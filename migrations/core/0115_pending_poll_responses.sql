-- Widen the held-action kinds using the portability reader's preserving CHECK
-- rebuild. Copy the rowids and every column so an earlier archive can bridge it.
CREATE TABLE requester_pending_actions_previous AS
 SELECT rowid,id,pending_token_hash,action_type,payload_json,expires_at,claimed_at,created_at,updated_at
 FROM requester_pending_actions;
DROP TABLE requester_pending_actions;

CREATE TABLE requester_pending_actions (
  id TEXT PRIMARY KEY NOT NULL,
  pending_token_hash TEXT NOT NULL,
  action_type TEXT NOT NULL CHECK (action_type IN ('submission', 'vote', 'follow', 'comment', 'poll')),
  payload_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  claimed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(pending_token_hash, action_type)
);

INSERT INTO requester_pending_actions (rowid,id,pending_token_hash,action_type,payload_json,expires_at,claimed_at,created_at,updated_at)
 SELECT rowid,id,pending_token_hash,action_type,payload_json,expires_at,claimed_at,created_at,updated_at
 FROM requester_pending_actions_previous;
DROP TABLE requester_pending_actions_previous;
CREATE INDEX requester_pending_actions_expiry_idx ON requester_pending_actions(expires_at, claimed_at);

CREATE TRIGGER data_guard_requester_pending_actions_insert BEFORE INSERT ON requester_pending_actions
WHEN (SELECT phase FROM data_state WHERE singleton=1)='locked'
BEGIN SELECT RAISE(ABORT,'data maintenance in progress'); END;
CREATE TRIGGER data_guard_requester_pending_actions_update BEFORE UPDATE ON requester_pending_actions
WHEN (SELECT phase FROM data_state WHERE singleton=1)='locked'
BEGIN SELECT RAISE(ABORT,'data maintenance in progress'); END;
CREATE TRIGGER data_guard_requester_pending_actions_delete BEFORE DELETE ON requester_pending_actions
WHEN (SELECT phase FROM data_state WHERE singleton=1)='locked'
BEGIN SELECT RAISE(ABORT,'data maintenance in progress'); END;

CREATE TRIGGER feedback_native_requester_pending_actions_insert AFTER INSERT ON requester_pending_actions
BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER feedback_native_requester_pending_actions_update AFTER UPDATE ON requester_pending_actions
BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER feedback_native_requester_pending_actions_delete AFTER DELETE ON requester_pending_actions
BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;

CREATE TRIGGER penny_redaction_requester_pending_actions_insert AFTER INSERT ON requester_pending_actions
BEGIN UPDATE penny_redaction_content SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER penny_redaction_requester_pending_actions_update AFTER UPDATE ON requester_pending_actions
BEGIN UPDATE penny_redaction_content SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER penny_redaction_requester_pending_actions_delete AFTER DELETE ON requester_pending_actions
BEGIN UPDATE penny_redaction_content SET revision=revision+1 WHERE singleton=1; END;

CREATE TRIGGER penny_submission_answers_redaction_insert AFTER INSERT ON penny_submission_answers
BEGIN UPDATE penny_redaction_content SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER penny_submission_answers_redaction_update AFTER UPDATE ON penny_submission_answers
BEGIN UPDATE penny_redaction_content SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER penny_submission_answers_redaction_delete AFTER DELETE ON penny_submission_answers
BEGIN UPDATE penny_redaction_content SET revision=revision+1 WHERE singleton=1; END;
