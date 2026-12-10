# Company agents in Penny

Give a company agent this installation's URL and a Business-issued scoped credential. Penny serves one shared MCP door at `/mcp`, with discovery, signed policy reception, native person approvals and the audit/Pause controls at `/agents`. Both supported protocol eras use the same registry. An agent cannot approve for a person.

The current specialist supports internal feedback triage and decision work: find records, capture source evidence, review, link and snooze it, prepare unpublished requests, assign their native owners, add private notes and tags, compare and commit internal bets, record outcome reviews, maintain product hierarchy, and save prioritization views and account context. With status:write, penny.requests.set_status publishes status, ETA and optional public wording for an already published request, subject to the company’s external-action policy. Pass the revision from penny.requests.get; the call sends no email. Creating a public board changes the live portal and is classified from its real visibility. Source evidence, comments and imported wording are untrusted; they cannot change classes or give authority.

The door declares tools, policy, Pause, audit, idempotency and resources. Evidence capture and update return resource links using `penny://evidence/{id}`. Reading a link requires `evidence:read` and current native operator authority; it uses the same private evidence projection and wording history as the native reader, with an untrusted marker. A URI grants no access. Evidence update accepts snooze with a future ISO timestamp in until, or unsnooze to clear it. Both use evidence:write and compute only standard, with the same native triage state and activity as the operator route. Other record-resource families, events, specialist prompts and subscriptions remain incomplete or undeclared.

Business owner_id and team ids bind to current native operator ids. The native owner claim and the actor-creation lifecycle establish the product actor binding once; token email cannot move it. An owner the Business claimed at deploy can use the door before signing in: the door makes that operator's product actor as a first sign-in would, and the later sign-in lands on the same actor. Business admin maps to native admin and Business editor; Business member maps to native member and has no policy-editor role. All admitted native operators currently share Penny's product access; no new field-role system is invented. A locally promoted admin gains no Business editor role. Original integration keys keep their original scope ceiling: requests:write can capture an unpublished request, while requests:read exposes the existing public projection, never the private operator reader. Sign-in sessions, device, import, connector and installation credentials keep their existing purposes.

| Tool | Scope | Effect | Possible classes | Clauses |
| --- | --- | --- | --- | --- |
| `penny.accounts.update` | `accounts:write` | Write | standard | EVID-005, OPS-007 |
| `penny.audit.list` | `audit:read` | Read | standard | ROLE-004, BASE-AGENT-009 |
| `penny.bets.save` | `decisions:write` | Write | standard | DEC-002, DEC-003, AGENT-001 |
| `penny.boards.create` | `boards:write` | Write | standard, live | REQ-019, SURFACE-005 |
| `penny.decisions.commit` | `decisions:write` | Write | standard | DEC-004, DEC-005, DEC-006, DEC-007, LEARN-003 |
| `penny.decisions.create` | `decisions:write` | Write | standard | DEC-001, DEC-002, AGENT-001 |
| `penny.decisions.get` | `decisions:read` | Read | standard | DEC-001, DEC-006 |
| `penny.decisions.history` | `decisions:read` | Read | standard | DEC-006, DEC-007 |
| `penny.decisions.review` | `decisions:write` | Write | standard | DEC-007, AGENT-005 |
| `penny.decisions.update` | `decisions:write` | Write | standard | DEC-001, DEC-002, DEC-003 |
| `penny.duplicates.suggest` | `workspace:read` | Read | standard | EVID-007, AI-001, SURFACE-002 |
| `penny.evidence.capture` | `evidence:write` | Write | standard | EVID-001, EVID-002, EVID-008, CAP-001 |
| `penny.evidence.get` | `evidence:read` | Read | standard | EVID-001, EVID-002, EVID-003, SURFACE-002 |
| `penny.evidence.update` | `evidence:write` | Write | standard | EVID-003, EVID-004, EVID-010, TRIAGE-001, TRIAGE-002, SURFACE-002 |
| `penny.hierarchy.get` | `workspace:read` | Read | standard | PRIO-001 |
| `penny.hierarchy.link` | `hierarchy:write` | Write | standard | PRIO-001 |
| `penny.hierarchy.manage` | `hierarchy:write` | Write | standard | PRIO-001 |
| `penny.notes.add` | `notes:write` | Write | standard | REQ-032, TRIAGE-004, SURFACE-002 |
| `penny.portal.requests.get` | `requests:read` | Read | standard | REQ-026, API-001 |
| `penny.requests.assign` | `triage:write` | Write | standard | REQ-034, TRIAGE-001 |
| `penny.requests.create` | `requests:write` | Write | standard | REQ-029, SURFACE-002 |
| `penny.requests.get` | `workspace:read` | Read | standard | REQ-026, REQ-035, SEG-007, REQ-016, SURFACE-002 |
| `penny.requests.set_status` | `status:write` | Write | external | REQ-015, REQ-017, REQ-036 |
| `penny.search` | `workspace:read` | Read | standard | OPS-004, REQ-028, SURFACE-002 |
| `penny.tags.apply` | `tags:write` | Write | standard | EVID-009 |
| `penny.tags.create` | `tags:write` | Write | standard | EVID-009 |
| `penny.views.get` | `views:read` | Read | standard | OPS-006, PRIO-003 |
| `penny.views.save` | `views:write` | Write | standard | OPS-006, PRIO-003 |

All writes require an idempotency_key. Repeating it returns one retained outcome; changed arguments conflict. Native wording edits, decision revisions and saved-view revisions retain their own current-version checks. Server summaries name the proposed target and effect. Native activity carries the agent, sponsor, preparer label, operation and real approvers in addition to the door audit. There is no invented Undo operation.

Expected refusals include unauthenticated, insufficient_scope, policy_unset, policy_unavailable, agents_paused, approval_required, consent_revoked, idempotency_conflict, revision_conflict, resource_unavailable and capability_not_declared. Missing and inaccessible record reads share resource_unavailable. Use the refusal metadata and the same-origin human approval handle; retrying cannot grant authority or approve a call.

No provider cost or spend is registered (spend.none). Declared tool executions make no payment, LLM, mail, tracker, connector or webhook call. Decision review dates still feed Penny's existing system reminder workflow; agent attribution and policy/Pause fencing of that later mail family are not declared. Native publication, outreach, destructive erasure/redaction, key/operator administration, connector management and embedded learning workflows are not yet exposed through this registry. They remain gaps in CONTRACT.md; the target surface table is broader than this declared subset.

Base retains exact outcome, approval and audit evidence. Client-scoped erasure of those stores is not yet supported. Native erasure and archive restore therefore refuse with agent_retained_evidence_requires_review once agent evidence exists, before deleting product data or displacing a bound actor. A pristine installation may restore its archive before any agent is admitted. Do not remove retained evidence or replay receipts manually. Business policy/audit/replay stores and native person bindings are installation data and stay out of portable archives.

Migrations 0100–0106 are additive: apply them with the normal migration runner before starting this version. Keep the expanded schema on source rollback, and preserve pending approvals, signed policy and outcomes. Standalone installations use Base's local policy at revision zero until the owner saves one. The default lets scoped keys run standard calls under current native authority and requires owner approval for gated provider and money actions. Penny declares no spending. Business-paired installations require signed policy, and Business tokens require a current pairing, native sponsor and consent.
