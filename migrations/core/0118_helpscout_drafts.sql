-- Local sidebar delivery stays held once a remote draft might exist.
-- A receipt belongs to the same evidence, public revision and erasure graph.
ALTER TABLE penny_helpscout_replies ADD COLUMN remote_state TEXT NOT NULL DEFAULT 'none'
 CHECK(remote_state IN ('none','unknown','verified','refused','restored'));
ALTER TABLE penny_helpscout_replies ADD COLUMN remote_thread_id INTEGER CHECK(remote_thread_id>0);
ALTER TABLE penny_helpscout_replies ADD COLUMN draft_revision INTEGER NOT NULL DEFAULT 0 CHECK(draft_revision>=0);
ALTER TABLE penny_helpscout_replies ADD COLUMN draft_source TEXT;

-- Only the existing connector custody row establishes an original ticket.
INSERT INTO penny_support_cases(evidence_id,source,case_ref)
 SELECT h.evidence_id,'helpscout:'||h.connection_id,CAST(h.conversation_id AS TEXT)
 FROM penny_helpscout_captures h JOIN evidence_items e ON e.id=h.evidence_id
 WHERE e.source_type='support_conversation' AND h.source_state='current'
 AND NOT EXISTS(SELECT 1 FROM penny_support_cases k WHERE k.evidence_id=h.evidence_id);
