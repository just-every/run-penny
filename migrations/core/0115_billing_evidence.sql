-- Caller-supplied references are opaque and case-sensitive within a billing source.
CREATE TABLE penny_billing_accounts (
 source TEXT NOT NULL,
 account_id TEXT NOT NULL REFERENCES accounts(id),
 account_ref TEXT NOT NULL,
 created_at TEXT NOT NULL,
 PRIMARY KEY(source, account_id),
 UNIQUE(source, account_ref)
);

CREATE TABLE penny_billing_charges (
 id TEXT PRIMARY KEY NOT NULL,
 source TEXT NOT NULL,
 account_id TEXT NOT NULL REFERENCES accounts(id),
 charge_ref TEXT NOT NULL,
 currency TEXT NOT NULL CHECK(currency GLOB '[A-Z][A-Z][A-Z]'),
 gross_minor INTEGER NOT NULL CHECK(typeof(gross_minor)='integer' AND gross_minor BETWEEN 1 AND 9007199254740991),
 refunded_minor INTEGER NOT NULL CHECK(typeof(refunded_minor)='integer' AND refunded_minor BETWEEN 0 AND gross_minor),
 revision INTEGER NOT NULL CONSTRAINT billing_revision CHECK(revision > 0),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 FOREIGN KEY(source, account_id) REFERENCES penny_billing_accounts(source, account_id),
 UNIQUE(source, charge_ref),
 UNIQUE(id, account_id)
);
CREATE INDEX penny_billing_by_account ON penny_billing_charges(account_id, source);

-- Both ends must belong to the very same native account, even across racing writes.
CREATE UNIQUE INDEX penny_evidence_account_pair ON evidence_items(id, account_id);
CREATE TABLE penny_billing_evidence (
 charge_id TEXT NOT NULL,
 evidence_id TEXT NOT NULL,
 account_id TEXT NOT NULL REFERENCES accounts(id),
 created_at TEXT NOT NULL,
 PRIMARY KEY(charge_id, evidence_id),
 FOREIGN KEY(charge_id, account_id) REFERENCES penny_billing_charges(id, account_id),
 FOREIGN KEY(evidence_id, account_id) REFERENCES evidence_items(id, account_id)
);
CREATE INDEX penny_billing_by_evidence ON penny_billing_evidence(evidence_id, charge_id);
