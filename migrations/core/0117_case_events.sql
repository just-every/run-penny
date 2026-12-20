-- One private timeline per exact support namespace and reference. Existing
-- conversations start open and unassigned without inventing a historical actor.
CREATE TABLE penny_case_events (
 id TEXT PRIMARY KEY NOT NULL,
 source TEXT NOT NULL,
 case_ref TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision > 0),
 operation TEXT NOT NULL CHECK(operation IN ('assign','respond','close','reopen')),
 status TEXT NOT NULL CHECK(status IN ('open','closed')),
 owner_id TEXT REFERENCES operators(id),
 body TEXT,
 actor_id TEXT NOT NULL REFERENCES operators(id),
 occurred_at TEXT NOT NULL,
 CHECK((operation='respond' AND body IS NOT NULL AND length(body)>0)
    OR (operation!='respond' AND body IS NULL)),
 UNIQUE(source,case_ref,revision)
);
