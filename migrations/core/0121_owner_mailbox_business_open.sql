-- Operator sign-in upgrade to rer 0.2.282: Base's 0046, 0047 and 0050, in that order.
-- A verified mailbox belongs to this installation's original active owner.
-- Existing installations record proof on the next verified sign-in.
CREATE TABLE oa_owner_mailboxes (
 operator_id TEXT PRIMARY KEY REFERENCES oa_operators(id) ON DELETE CASCADE,
 operator_version INTEGER NOT NULL,
 email TEXT NOT NULL
);
CREATE TRIGGER oa_owner_mailbox_address_changed AFTER UPDATE OF email ON oa_operators
 WHEN NEW.email<>OLD.email
 BEGIN DELETE FROM oa_owner_mailboxes WHERE operator_id=NEW.id; END;
CREATE VIEW oa_mail_proof_owner AS
 SELECT o.id,o.version,o.email FROM oa_bootstrap b JOIN oa_operators o ON o.id=b.claim_id
 WHERE o.role='owner' AND o.status='active';
-- Installation-local proof of the current owner mailbox. Never backfill
-- this table from a consumed claim or grant ledger. Apply after owner-mailboxes.
CREATE TABLE IF NOT EXISTS oa_local_mail_authority (
 operator_id TEXT PRIMARY KEY REFERENCES oa_owner_mailboxes(operator_id) ON DELETE CASCADE,
 operator_version INTEGER NOT NULL
);
-- Installation-local, short-lived authorizations, never owner sign-in links.
-- Older erasure plans reject new FK dependents even when empty. Check the
-- owner in the redemption transaction and forget grants on owner deletion.
CREATE TABLE IF NOT EXISTS oa_business_opens (
 id TEXT PRIMARY KEY NOT NULL, token_hash TEXT NOT NULL UNIQUE,
 operator_id TEXT NOT NULL, operator_version INTEGER NOT NULL,
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER,
 issuer_origin TEXT NOT NULL, tool_origin TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS oa_business_opens_operator ON oa_business_opens(operator_id);
CREATE TRIGGER IF NOT EXISTS oa_forget_business_opens AFTER DELETE ON oa_operators
 BEGIN DELETE FROM oa_business_opens WHERE operator_id=OLD.id; END;
