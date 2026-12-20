-- One optional caller-supplied provenance record per evidence item.
-- Separate comments may belong to the same conversation.
CREATE TABLE penny_support_cases (
 evidence_id TEXT PRIMARY KEY NOT NULL REFERENCES evidence_items(id),
 source TEXT NOT NULL CHECK(length(source) BETWEEN 1 AND 64),
 case_ref TEXT NOT NULL CHECK(length(case_ref) BETWEEN 1 AND 160)
);
CREATE INDEX penny_support_case_lookup ON penny_support_cases(source, case_ref, evidence_id);
CREATE INDEX penny_requests_by_evidence ON request_evidence_links(evidence_id, request_id);
