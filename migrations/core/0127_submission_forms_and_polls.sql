CREATE TABLE penny_board_submission_forms (
 board_id TEXT PRIMARY KEY NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
 revision TEXT NOT NULL,
 questions_json TEXT NOT NULL CHECK (json_valid(questions_json)),
 updated_at TEXT NOT NULL
);

CREATE TABLE penny_submission_answers (
 evidence_id TEXT PRIMARY KEY NOT NULL REFERENCES evidence_items(id) ON DELETE CASCADE,
 answers_json TEXT NOT NULL CHECK (json_valid(answers_json))
);

CREATE TABLE penny_polls (
 id TEXT PRIMARY KEY NOT NULL,
 request_id TEXT REFERENCES requests(id) ON DELETE CASCADE,
 release_id TEXT REFERENCES releases(id) ON DELETE CASCADE,
 prompt TEXT NOT NULL,
 choices_json TEXT NOT NULL CHECK (json_valid(choices_json)),
 created_at TEXT NOT NULL,
 closed_at TEXT,
 CHECK ((request_id IS NULL) <> (release_id IS NULL))
);
CREATE INDEX penny_polls_request ON penny_polls(request_id, created_at) WHERE request_id IS NOT NULL;
CREATE INDEX penny_polls_release ON penny_polls(release_id, created_at) WHERE release_id IS NOT NULL;
CREATE UNIQUE INDEX penny_open_request_poll ON penny_polls(request_id) WHERE request_id IS NOT NULL AND closed_at IS NULL;
CREATE UNIQUE INDEX penny_open_release_poll ON penny_polls(release_id) WHERE release_id IS NOT NULL AND closed_at IS NULL;

CREATE TABLE penny_poll_answers (
 poll_id TEXT NOT NULL REFERENCES penny_polls(id) ON DELETE CASCADE,
 requester_id TEXT NOT NULL REFERENCES requesters(id) ON DELETE CASCADE,
 choice INTEGER NOT NULL CHECK (choice BETWEEN 0 AND 4),
 updated_at TEXT NOT NULL,
 PRIMARY KEY(poll_id, requester_id)
);
CREATE INDEX penny_poll_answers_requester ON penny_poll_answers(requester_id);
