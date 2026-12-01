-- Pending comment images have no comment row until their bytes are committed.
ALTER TABLE request_attachment_uploads ADD COLUMN requester_id TEXT REFERENCES requesters(id);
