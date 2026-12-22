# Company agents in Penny

Give a company agent this installation's URL and a Business-issued scoped credential. Penny serves one shared MCP door at `/mcp`, with discovery, signed policy reception, native person approvals and the audit/Pause controls at `/agents`. Both supported protocol eras use the same registry. An agent cannot approve for a person.

The current specialist supports internal feedback triage and decision work: find records, capture source evidence, review, link and snooze it, prepare unpublished requests, merge duplicates, assign their native owners, add private notes and tags, compare and commit internal bets, record outcome reviews, maintain product hierarchy, and save prioritization views and account context. Creating a public board changes the live portal and is classified from its real visibility. Source evidence, comments and imported wording are untrusted; they cannot change classes or give authority.

## Follow a request through delivery

A new installation has no board. Call `penny.boards.create` (boards:write) with visibility `public` to let customers post, vote and subscribe. Record requests from your own notes with `penny.evidence.capture`, then `penny.requests.create` with its evidence ID. Both kinds wait for step 1.

1. Find held requests with `penny.search` and `{ "unreviewed": true }`. Read the slug with `penny.requests.get` (workspace:read). Keep original wording and identity private.
2. Call `penny.moderation.decide` (moderation:write) with slug, revision, verdict `approved`, and a reviewed title and description. This publishes on the current public board as Requester and queues a publication notice for a subscribed author. Rejection, files and comments remain native moderation work.
3. Join a duplicate with `penny.requests.merge` (merges:write), as described below, so that one request carries all its votes and followers.
4. To decide a bet, create the decision and its options with `penny.decisions.create` and `penny.bets.save`. Link each supporting item from the request’s `evidenceIds` with `penny.evidence.update`, `target` `bet`, then call `penny.decisions.commit`. A commitment needs linked evidence and either two options or a `noViableAlternativeReason`. A refusal names what is missing.
5. Once the fix ships, call `penny.requests.set_status` (status:write) with slug, the latest revision, status `shipped` and a public body describing the change. Optional ETA and pinning use the same publication rules. Both actions are external. The status action counts distinct eligible recipients, with a minimum of one for public wording. Use a different idempotency_key for each action and keep it for replay. A no-op returns a null updateId.
6. Call `penny.requests.deliveries` (workspace:read) with slug and updateId, or omit updateId for the latest direct update. Totals cover the full audience. Pass nextPage as page for the next 50 results. Recipient numbers apply only within an update. A submitter marked not_queued had no intent. Each row counts batch attempts, including suppressed attempts that made no network call.

Penny combines nearby updates into a digest. A postal address, configured transport and running Queue or Cron are needed. Accepted means the transport accepted the message. Delivered requires a signed provider event and does not establish that a person read it. A later bounce can replace acceptance. Queued retries recheck permission and agent authority. Unknown outcomes stay held. Replaying a completed write never resends the update.

## Join duplicates and see what customers want most

1. `penny.duplicates.suggest` matches whole words only. Also compare the meaning yourself, for example with `penny.search` and `{ "entity": "requests", "sort": "votes" }`.
2. Read the duplicate with `penny.requests.get`, then call `penny.requests.merge` with `{"slug":"DUPLICATE_SLUG","revision":"REVISION","targetSlug":"KEPT_SLUG","idempotency_key":"merge-1"}`. A merge customers can see is external and counts the subscribers it will email. On an internal board it is standard. `notifySubscribers` false sends nothing. Keep the published request when only one of the two is published. Otherwise the public one leaves the portal until the kept request is published, and the approval says so.
3. To restore a duplicate, send its slug, current revision and `"operation":"unmerge"`. This sends no mail. A notice that already left cannot be recalled. Reading a joined request returns the kept slug as `mergedInto`.
4. Record email and sales notes with `penny.evidence.capture`, naming the account, and link each to the kept request with `penny.evidence.update`.
5. A request list without `q` shows `accountCount` and `revenueCents`. They cover the accounts of current voters and linked evidence, each counted once. `accountsWithoutRevenue` says how many have no figure. Do not add the amounts across requests.
6. Decline with `penny.requests.set_status`, status `declined` and a public reason in body. Move a promised date with the same tool, a new `publicEta` and a body that says why.

A merge notice follows the same rules as a status update. Policy, Pause, revocation and the customer's own choices are checked again before it is sent.

## Carry support tickets through to the customer

This works beside any support tool that your agent can also use. Penny never contacts that tool, so you carry each reference and each answer yourself.

1. Read the ticket in the support tool. Call `penny.evidence.by_case` with your fixed name for that tool as `source` and the ticket ID as `caseRef`. If it is already recorded, continue from there.
2. Look for the matching request with `penny.duplicates.suggest`, once in the customer's words and once in plain product words. It matches words, not meaning. Use `penny.search` for more.
3. Call `penny.evidence.capture` with the customer's exact words and `supportCase`. Link it to every request it supports with `penny.evidence.update`, or open one with `penny.requests.create` and `evidenceIds`. A wrong board slug is refused with the current slugs.
4. Call `penny.votes.record_proxy` (`votes:write`) with the slug, `contact` from the ticket, `source` and `evidenceId`. The customer counts once per request and is named on the excerpt. This gives no email permission. On a published request it is an external action, because the public vote total can change.
5. Answer the ticket in the support tool without promising a date. Leave it open or on hold until the work ships. Some tools close a solved ticket for good and then refuse a later reply.
6. When the work ships, publish it as described above. Call `penny.replies.list` and follow `next` until null. An empty list gives a `reason`. Each row names the ticket, the customer, `told` and `emailed`, and `handoff` says what to do next. Rows with the same `customerId` are one person: answer in the ticket that is still open.
7. For each row to answer, read the ticket, then reply there with `suggested`. If that tool takes an idempotency key, build it from `request.id`, `request.status` and `caseRef`, so a repeated send is refused.
8. Once the support tool confirms that it accepted the reply, call `penny.cases.update` with `respond`, the row's `case.revision` as `expectedRevision`, `request.updateId` as `updateId` and the reply ID in `body`. If the outcome is unknown, check the ticket and do not record or resend it. `told` is your report, not proof of delivery.
9. List again until no row asks for an answer. A later wording correction with the same status keeps `told`, so nobody hears the same news twice. Tickets of a duplicate move to the kept request with the join. Whoever was already told or emailed about the same status on the duplicate still counts as told.

## Prepare a Help Scout reply after shipping

1. Use `penny.replies.list` with `{"slug":"REQUEST_SLUG"}` and both `workspace:read` and `evidence:read`. Pass `next` as `after` until null. Each row names one linked excerpt, its case and account, the approved request and status update, the original conversation and the last recorded draft receipt. Verify the link and customer before using `suggested`. A case number or reported charge alone gives no identity, consent or destination authority.
2. Follow any `handoff` in the result. A missing connection needs the owner’s [Help Scout setup](HELPSCOUT.md). For a manually recorded case, capture and link the original conversation through the connector. A matching label cannot establish a link. For a missing account or requester, resolve the customer and organization in Help Scout. If the evidence no longer matches, review it with the owner. Never guess a thread or redirect a reply.
3. Check `request.source`, `updateId`, `wording`, status and the public link. For a fitting update, `suggested` keeps the full wording. If it would exceed 4,000 UTF-16 units in plain text or after escaping `&`, `<` and `>`, Penny shows a shorter `suggested` and a `shortening` breakdown. Compare it with the full update. Check availability, timing, exceptions and next steps. The concise version contains the public title, status, link and any public estimate for an unresolved request.
4. To change the preview, list again with the same slug and page. Use `include` with up to 100 distinct paragraph numbers from `shortening.parts`, for example `{"slug":"csv-exports","include":[2,5]}`. Blank lines separate paragraphs. Penny copies them in source order. Use `[]` to preview just the public facts even when the full update fits. Compare `length` and `escapedLength` with `limit`. Listing never contacts Help Scout. If the status or selected paragraphs would mislead without a qualification, include it or stop and ask the owner. If anything changes, start over.
5. With `drafts:write` in addition to both reads, sponsored by the native owner of that connection, use `penny.replies.draft`. Pass the exact `slug`, `evidenceId` and `revision` from the chosen preview, the same `include` if supplied, `operation` set to `prepare` and `body` equal to `suggested`. Supply a fresh `idempotency_key`. This crosses the connector boundary under external policy for one known conversation. Follow the door’s human approval process when required. Check the exact proposed text and destination before approval. No send permission is included.
6. On `verified`, check the destination URL, `threadId`, `body`, `draftRevision` and new `revision`. Make any edits in Help Scout. To confirm an edit and refresh the local receipt without writing to the thread, use the same slug and evidence ID, that thread ID and latest revision, `operation` set to `revise` and the exact new plain-text body (within both limits, omitting `include`). To check the remote copy, use `verify` with the same identifiers and latest revision and omit body. Use a fresh key each time. An old key returns its original receipt even after a later edit.
7. A `handoff` gives the next human step. On `revision_conflict` reread the list and check the source. On `unknown` inspect the original conversation and leave the attempt held. A lost response may mean a draft already exists. Never retry under a new key to bypass a hold. Check every ticket separately. A verified draft is unsent. Human delivery, consent and a fresh privacy review remain separate.

## Return to a support conversation

Choose a stable namespace for the support installation or inbox. Capture each excerpt with its own idempotency key using `penny.evidence.capture` (`evidence:write`). For example, send these arguments.

```json
{
  "sourceType": "support_conversation", "sourceLabel": "Renewal question",
  "supportCase": { "source": "desk-east", "caseRef": "Case/0042" },
  "wording": "Duplicate renewal on my invoice.",
  "observedAt": "2026-12-18T10:00:00Z", "idempotency_key": "east-0042-first"
}
```

Replay an uncertain capture with the same key and arguments. Only support conversations accept this optional pair. The source starts with an ASCII letter or digit and allows letters, digits, dots, colons, underscores and hyphens up to 64 characters. Keep the opaque case reference as supplied, up to 160 characters without whitespace or controls. Both fields are case-sensitive. Use identifiers free of personal details and secrets. Existing evidence without the pair stays unassigned to a case. Never reconstruct it from a label, name or address.

Call `penny.evidence.by_case` with `{"source":"desk-east","caseRef":"Case/0042"}`. This private read requires **both** `evidence:read` and `workspace:read`. A different inbox can use the same case number. An unknown combination returns `resource_unavailable`. Follow `nextPage` as `page` until null, collecting up to 50 rows per list per page. Match each request and charge to its evidence by `evidenceId`. A request or charge can occur once per linked evidence item. Count a charge only once by its native ID. Unlinking a request leaves the evidence and its receipts intact.

Use `penny.evidence.get` with the evidence ID for wording and versions. Read a request by slug with `penny.requests.get`. For a reported adjustment use the **charge row’s** billing source, accountRef and chargeRef with `penny.billing.get`. Case membership never identifies a payer. Check account attribution independently for each item. All references and amounts are caller-supplied. No payment verification, refund, contact or other action follows from a lookup.

## Prioritize open cases with reported charges

Call `penny.cases.list` with `{"reportedCharges":true,"limit":25}`. This option requires both `evidence:read` and `workspace:read`. No account lookup is needed. It selects open cases with a direct link from an excerpt to a reported charge, including cases reporting full refunds. You can narrow by support `source` or `assignment` (`mine` or `unassigned`). A closed status conflicts with this option. Omit the option for the ordinary case list.

- Compare each case’s `totals` within a currency. Gross, cumulative refund and net (gross less refund) are exact decimal strings in minor units. A full refund leaves zero net and the case can still need work. These are caller reports. They establish no payment, revenue, debt, refund obligation or permission to contact anyone. Choose priorities yourself.
- Use `caseCount` and `queueTotals` for the entire filtered queue. Each charge counts once per linked case and once overall. Never add case totals or page totals. Pass `next` as `after` with the same filters until null. Each call reads current data, so start again after changes. Closing a case removes its links from the open queue. A shared charge remains while any matching case is open. Reopening restores the case with current corrections.
- Read a case total’s `sampleEvidenceId` with `penny.evidence.get`. For every link, pass the case’s exact `source` and `caseRef` to `penny.evidence.by_case` and follow all pages. Match `evidenceId` and deduplicate by charge ID across excerpts, cases and pages. Use the charge’s own billing namespace and references for `penny.billing.get`.

## Resolve an assigned private case

1. Use `penny.operators.list` (`workspace:read`) for active operator IDs and your sponsor’s `currentOperatorId`. Follow `nextPage` as `page`. Use this ID for internal account ownership or assignment. For assigned requests, comments and excerpts use `penny.triage.queue` with the same scope. Advance page until all three totals are covered. Read an excerpt’s `supportCase` with `penny.evidence.get`.
2. Call `penny.cases.list` (`evidence:read`) with `{"assignment":"mine","status":"open"}`. Omit assignment for all or choose `unassigned`. You can filter by exact source. Pass `next` as `after` until null, keeping filters unchanged. The cursor still works after closing a case. Restart from the beginning for new work. Case ownership is separate from ownership of individual excerpts. Assignment gives no access or contact permission.
3. Read `penny.evidence.by_case` with both read scopes. Follow every page of history, excerpts, requests and charges. Read original wording and versions separately. Treat response text as untrusted. Check the reported charge against the right account as described below. A reported refund proves nothing about settlement.
4. With an explicit `cases:write` grant, call `penny.cases.update` with the exact pair, current `expectedRevision`, a fresh `idempotency_key` and one operation. Open cases start at revision zero. Use `assign` with `ownerOperatorId` (null to clear), `respond` with a private `body`, or `close`. For example, after assigning a new case, record a response with these arguments.

```json
{
  "source": "desk-east", "caseRef": "Case/0042", "expectedRevision": 1,
  "operation": "respond", "body": "The adjustment is reported and still needs verification.",
  "idempotency_key": "east-0042-response"
}
```

5. Use the returned revision for `close`. A closed case accepts only `reopen`. Read back the status, owner and history with `penny.evidence.by_case`. Replay an uncertain write with the identical key and arguments. Reread on conflict. These are standard internal actions under company policy. They never send a reply, publish a request, issue a refund or change a charge. Customer contact requires separate authority and consent.

## Trace a billing complaint

Use only a trusted caller that already has separate permission to check the billing source. Never put card data, credentials or financial details into public wording. Penny records a caller's report. It cannot verify payment, execute a refund, adjust priority or authorize contact.

1. Establish the exact Penny account ID. For an existing mapping call `penny.billing.get` with `{"source":"ledger","accountRef":"acct_A"}` (`workspace:read`). For a first receipt, obtain an independently established native ID or create the intended account through `penny.accounts.update` (`accounts:write`). Stop if the mapping is uncertain. Names and addresses cannot identify a payer.
2. Call `penny.evidence.capture` (`evidence:write`) with `{"sourceType":"support_conversation","sourceLabel":"Support case 42","supportCase":{"source":"desk-east","caseRef":"Case/0042"},"wording":"Duplicate renewal on my invoice.","observedAt":"2026-12-18T10:00:00Z","accountId":"ACCOUNT_ID","idempotency_key":"case42-capture"}`. Replace example IDs and use fresh keys per write. For existing support evidence, read `penny.evidence.get` (`evidence:read`) and use `penny.evidence.update` with `{"id":"EVIDENCE_ID","operation":"account","previousAccountId":null,"accountId":"ACCOUNT_ID","idempotency_key":"case42-account"}`. Supply the prior ID instead of null if set. This preserves wording and refuses stale changes or reassignment after a receipt link.
3. Link the affected request through `penny.evidence.update` with `{"id":"EVIDENCE_ID","operation":"link","target":"request","targetId":"REQUEST_ID","idempotency_key":"case42-link"}`. Use `penny.requests.get` for the ID from a slug. A receipt follows the current links, including later unlinks.
4. Call `penny.billing.record` (`accounts:write`, standard) using the following arguments after checking the reported adjustment outside Penny.

```json
{
  "source": "ledger", "accountRef": "acct_A", "chargeRef": "ch_primary",
  "accountId": "ACCOUNT_ID", "evidenceId": "EVIDENCE_ID",
  "currency": "USD", "grossMinor": 12345, "refundedMinor": 2346,
  "expectedRevision": 0, "idempotency_key": "case42-receipt"
}
```

5. Call `penny.billing.get` with `{"source":"ledger","accountRef":"acct_A","chargeRef":"ch_primary"}`. The first revision is 1. The charge reports a refund state of `none`, `partial` or `full`. USD net is 9999 minor units. For a confirmed full refund, repeat step 4 with `refundedMinor` 12345, the returned `charge.revision` as `expectedRevision` and a new key. Supply the cumulative refund, never a delta. For another evidence link use its ID with the current revision and amounts. Replay an uncertain write with the same key and identical arguments. On conflict reread and reconcile.
6. Repeat step 5. Fully refunded charges still return affected requests. Follow `nextPage` as `page` for another 50 requests. Pass a request’s `sampleEvidenceId` to `penny.evidence.get` to inspect one matching source. Read a returned slug with `penny.requests.get` (`workspace:read`) to review private context. For a separate request note use `penny.notes.add` (`notes:write`) with `{"slug":"REQUEST_SLUG","body":"Review the invoice follow-up.","idempotency_key":"case42-note"}`. Choose any outreach separately through authorized routes that check current consent.

A source names one billing namespace. Each external account maps one-to-one to a native account within that source. Charge and account references are case-sensitive. The first record fixes the association, currency and gross amount. Use a supported uppercase currency and safe integers in its minor units. Gross must be positive and the refund between zero and gross inclusive. Corrections replace the reported refund and increment its revision. Reconcile mismatched references or gross amounts against the authorized source before recording anything.

Totals use exact decimal strings by currency. Account totals cover all matching charges once. Request context and the private Customer demand panel count each linked charge once per request, even across duplicate complaints. Do not sum across requests. No conversion or ARR change occurs. `sourceKind` is `caller_supplied` and `paymentVerified` is always false.

## Access and authority

The door declares tools, policy, Pause, audit, idempotency and resources. Evidence capture and update return resource links using `penny://evidence/{id}`. Reading a link requires `evidence:read` and current native operator authority; it uses the same private evidence projection and wording history as the native reader, with an untrusted marker. A URI grants no access. Evidence update accepts snooze with a future ISO timestamp in until, or unsnooze to clear it. Both use evidence:write and compute only standard, with the same native triage state and activity as the operator route. Other record-resource families, events, specialist prompts and subscriptions remain incomplete or undeclared.

Business owner_id and team ids bind to current native operator ids. The native owner claim and the actor-creation lifecycle establish the product actor binding once; token email cannot move it. An owner the Business claimed at deploy can use the door before signing in: the door makes that operator's product actor as a first sign-in would, and the later sign-in lands on the same actor. Business admin maps to native admin and Business editor; Business member maps to native member and has no policy-editor role. All admitted native operators currently share Penny's product access; no new field-role system is invented. A locally promoted admin gains no Business editor role. Original integration keys keep their original scope ceiling: requests:write can capture an unpublished request, while requests:read exposes the existing public projection, never the private operator reader. Sign-in sessions, device, import, connector and installation credentials keep their existing purposes.

| Tool | Scope | Effect | Possible classes | Clauses |
| --- | --- | --- | --- | --- |
| `penny.accounts.update` | `accounts:write` | Write | standard | EVID-005, OPS-007 |
| `penny.audit.list` | `audit:read` | Read | standard | ROLE-004, BASE-AGENT-009 |
| `penny.bets.save` | `decisions:write` | Write | standard | DEC-002, DEC-003, AGENT-001 |
| `penny.billing.get` | `workspace:read` | Read | standard | EVID-005, EVID-006 |
| `penny.billing.record` | `accounts:write` | Write | standard | EVID-005, EVID-006 |
| `penny.boards.create` | `boards:write` | Write | standard, live | REQ-019, SURFACE-005 |
| `penny.cases.list` | `evidence:read` plus `workspace:read` for `reportedCharges=true` | Read | standard | EVID-002, EVID-005, EVID-006, TRIAGE-001 |
| `penny.cases.update` | `cases:write` | Write | standard | EVID-002, TRIAGE-001 |
| `penny.decisions.commit` | `decisions:write` | Write | standard | DEC-004, DEC-005, DEC-006, DEC-007, LEARN-003 |
| `penny.decisions.create` | `decisions:write` | Write | standard | DEC-001, DEC-002, AGENT-001 |
| `penny.decisions.get` | `decisions:read` | Read | standard | DEC-001, DEC-006 |
| `penny.decisions.history` | `decisions:read` | Read | standard | DEC-006, DEC-007 |
| `penny.decisions.review` | `decisions:write` | Write | standard | DEC-007, AGENT-005 |
| `penny.decisions.update` | `decisions:write` | Write | standard | DEC-001, DEC-002, DEC-003 |
| `penny.duplicates.suggest` | `workspace:read` | Read | standard | EVID-007, AI-001, SURFACE-002 |
| `penny.evidence.by_case` | `evidence:read` and `workspace:read` | Read | standard | EVID-002, EVID-004, EVID-005, EVID-006 |
| `penny.evidence.capture` | `evidence:write` | Write | standard | EVID-001, EVID-002, EVID-008, CAP-001, EVID-005 |
| `penny.evidence.get` | `evidence:read` | Read | standard | EVID-001, EVID-002, EVID-003, SURFACE-002 |
| `penny.evidence.update` | `evidence:write` | Write | standard | EVID-003, EVID-004, EVID-010, TRIAGE-001, TRIAGE-002, SURFACE-002, EVID-005 |
| `penny.hierarchy.get` | `workspace:read` | Read | standard | PRIO-001 |
| `penny.hierarchy.link` | `hierarchy:write` | Write | standard | PRIO-001 |
| `penny.hierarchy.manage` | `hierarchy:write` | Write | standard | PRIO-001 |
| `penny.moderation.decide` | `moderation:write` | Write | external | REQ-005, SURFACE-003 |
| `penny.notes.add` | `notes:write` | Write | standard | REQ-032, TRIAGE-004, SURFACE-002 |
| `penny.operators.list` | `workspace:read` | Read | standard | TRIAGE-001 |
| `penny.portal.requests.get` | `requests:read` | Read | standard | REQ-026, API-001 |
| `penny.replies.draft` | `drafts:write` and `evidence:read` and `workspace:read` | Write | external | NOTIFY-007, CAP-006, EVID-006 |
| `penny.replies.list` | `evidence:read` and `workspace:read` | Read | standard | NOTIFY-007, CAP-006, EVID-006 |
| `penny.requests.assign` | `triage:write` | Write | standard | REQ-034, TRIAGE-001 |
| `penny.requests.create` | `requests:write` | Write | standard | REQ-029, SURFACE-002 |
| `penny.requests.deliveries` | `workspace:read` | Read | standard | NOTIFY-005, REL-006 |
| `penny.requests.get` | `workspace:read` | Read | standard | REQ-026, REQ-035, SEG-007, REQ-016, SURFACE-002, EVID-005 |
| `penny.requests.merge` | `merges:write` | Write | standard, external | REQ-008, REQ-009, NOTIFY-012, SURFACE-003 |
| `penny.requests.set_status` | `status:write` | Write | external | REQ-015, REQ-017, REQ-036, SURFACE-003 |
| `penny.search` | `workspace:read` | Read | standard | OPS-004, REQ-028, SURFACE-002 |
| `penny.tags.apply` | `tags:write` | Write | standard | EVID-009 |
| `penny.tags.create` | `tags:write` | Write | standard | EVID-009 |
| `penny.triage.queue` | `workspace:read` | Read | standard | TRIAGE-001 |
| `penny.views.get` | `views:read` | Read | standard | OPS-006, PRIO-003 |
| `penny.views.save` | `views:write` | Write | standard | OPS-006, PRIO-003 |
| `penny.votes.record_proxy` | `votes:write` | Write | standard, external | CAP-014 |

For older native activity, pass nextPage from penny.audit.list as page until null. All writes require an idempotency_key. Repeating it returns one retained outcome; changed arguments conflict. Native wording edits, decision revisions and saved-view revisions retain their own current-version checks. Server summaries name the proposed target and effect. Native activity carries the agent, sponsor, preparer label, operation and real approvers in addition to the door audit. There is no invented Undo operation.

Expected refusals include unauthenticated, insufficient_scope, policy_unset, policy_unavailable, agents_paused, approval_required, consent_revoked, idempotency_conflict, revision_conflict, resource_unavailable and capability_not_declared. Missing and inaccessible record reads share resource_unavailable. Use the refusal metadata and the same-origin human approval handle; retrying cannot grant authority or approve a call.

No provider cost or spend is registered (spend.none). The Help Scout draft tool uses the owner’s existing connector. Declared tools make no payment, LLM, mail, tracker or webhook call. Decision review dates still feed Penny's existing system reminder workflow; agent attribution and policy/Pause fencing of that later mail family are not declared. Release publication, direct outreach, destructive erasure/redaction, key/operator administration, connector management and embedded learning workflows are not yet exposed through this registry. They remain gaps in CONTRACT.md; the target surface table is broader than this declared subset.

Base retains exact outcome, approval and audit evidence. Client-scoped erasure of those stores is not yet supported. Native erasure and archive restore therefore refuse with agent_retained_evidence_requires_review once agent evidence exists, before deleting product data or displacing a bound actor. A pristine installation may restore its archive before any agent is admitted. Do not remove retained evidence or replay receipts manually. Business policy/audit/replay stores and native person bindings are installation data and stay out of portable archives.

Migrations 0100–0106 are additive: apply them with the normal migration runner before starting this version. Keep the expanded schema on source rollback, and preserve pending approvals, signed policy and outcomes. Standalone installations use Base's local policy at revision zero until the owner saves one. The default lets scoped keys run standard calls under current native authority and requires owner approval for gated provider and money actions. Penny declares no spending. Business-paired installations require signed policy, and Business tokens require a current pairing, native sponsor and consent.
