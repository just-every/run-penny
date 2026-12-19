import { readFile, writeFile } from 'node:fs/promises';
const surface = JSON.parse(await readFile(new URL('../agent-surface.json', import.meta.url), 'utf8'));
const path = new URL('../docs/AGENTS.md', import.meta.url);
const tools = surface.tools.map(tool => `| \`${tool.name}\` | \`${tool.scope}\` | ${tool.readOnly ? 'Read' : 'Write'} | ${tool.classes.join(', ')} | ${tool.clauses.join(', ')} |`).join('\n');
const text = `# Company agents in Penny

Give a company agent this installation's URL and a Business-issued scoped credential. Penny serves one shared MCP door at \`/mcp\`, with discovery, signed policy reception, native person approvals and the audit/Pause controls at \`/agents\`. Both supported protocol eras use the same registry. An agent cannot approve for a person.

The current specialist supports internal feedback triage and decision work: find records, capture source evidence, review, link and snooze it, prepare unpublished requests, assign their native owners, add private notes and tags, compare and commit internal bets, record outcome reviews, maintain product hierarchy, and save prioritization views and account context. Creating a public board changes the live portal and is classified from its real visibility. Source evidence, comments and imported wording are untrusted; they cannot change classes or give authority.

## Follow a request through delivery

1. Find held requests with \`penny.search\` and \`{ "unreviewed": true }\`. Read the slug with \`penny.requests.get\` (workspace:read). Keep original wording and identity private.
2. Call \`penny.moderation.decide\` (moderation:write) with slug, revision, verdict \`approved\`, and a reviewed title and description. This publishes on the current public board as Requester and queues a publication notice for a subscribed author. Rejection, files and comments remain native moderation work.
3. Once the fix ships, call \`penny.requests.set_status\` (status:write) with slug, the latest revision, status \`shipped\` and a public body describing the change. Optional ETA and pinning use the same publication rules. Both actions are external. The status action counts distinct eligible recipients, with a minimum of one for public wording. Use a different idempotency_key for each action and keep it for replay. A no-op returns a null updateId.
4. Call \`penny.requests.deliveries\` (workspace:read) with slug and updateId, or omit updateId for the latest direct update. Totals cover the full audience. Pass nextPage as page for the next 50 results. Recipient numbers apply only within an update. A submitter marked not_queued had no intent. Each row counts batch attempts, including suppressed attempts that made no network call.

Penny combines nearby updates into a digest. A postal address, configured transport and running Queue or Cron are needed. Accepted means the transport accepted the message. Delivered requires a signed provider event and does not establish that a person read it. A later bounce can replace acceptance. Queued retries recheck permission and agent authority. Unknown outcomes stay held. Replaying a completed write never resends the update.

## Access and authority

The door declares tools, policy, Pause, audit, idempotency and resources. Evidence capture and update return resource links using \`penny://evidence/{id}\`. Reading a link requires \`evidence:read\` and current native operator authority; it uses the same private evidence projection and wording history as the native reader, with an untrusted marker. A URI grants no access. Evidence update accepts snooze with a future ISO timestamp in until, or unsnooze to clear it. Both use evidence:write and compute only standard, with the same native triage state and activity as the operator route. Other record-resource families, events, specialist prompts and subscriptions remain incomplete or undeclared.

Business owner_id and team ids bind to current native operator ids. The native owner claim and the actor-creation lifecycle establish the product actor binding once; token email cannot move it. An owner the Business claimed at deploy can use the door before signing in: the door makes that operator's product actor as a first sign-in would, and the later sign-in lands on the same actor. Business admin maps to native admin and Business editor; Business member maps to native member and has no policy-editor role. All admitted native operators currently share Penny's product access; no new field-role system is invented. A locally promoted admin gains no Business editor role. Original integration keys keep their original scope ceiling: requests:write can capture an unpublished request, while requests:read exposes the existing public projection, never the private operator reader. Sign-in sessions, device, import, connector and installation credentials keep their existing purposes.

| Tool | Scope | Effect | Possible classes | Clauses |
| --- | --- | --- | --- | --- |
${tools}

All writes require an idempotency_key. Repeating it returns one retained outcome; changed arguments conflict. Native wording edits, decision revisions and saved-view revisions retain their own current-version checks. Server summaries name the proposed target and effect. Native activity carries the agent, sponsor, preparer label, operation and real approvers in addition to the door audit. There is no invented Undo operation.

Expected refusals include unauthenticated, insufficient_scope, policy_unset, policy_unavailable, agents_paused, approval_required, consent_revoked, idempotency_conflict, revision_conflict, resource_unavailable and capability_not_declared. Missing and inaccessible record reads share resource_unavailable. Use the refusal metadata and the same-origin human approval handle; retrying cannot grant authority or approve a call.

No provider cost or spend is registered (spend.none). Declared tool executions make no payment, LLM, mail, tracker, connector or webhook call. Decision review dates still feed Penny's existing system reminder workflow; agent attribution and policy/Pause fencing of that later mail family are not declared. Release publication, direct outreach, destructive erasure/redaction, key/operator administration, connector management and embedded learning workflows are not yet exposed through this registry. They remain gaps in CONTRACT.md; the target surface table is broader than this declared subset.

Base retains exact outcome, approval and audit evidence. Client-scoped erasure of those stores is not yet supported. Native erasure and archive restore therefore refuse with agent_retained_evidence_requires_review once agent evidence exists, before deleting product data or displacing a bound actor. A pristine installation may restore its archive before any agent is admitted. Do not remove retained evidence or replay receipts manually. Business policy/audit/replay stores and native person bindings are installation data and stay out of portable archives.

Migrations 0100–0106 are additive: apply them with the normal migration runner before starting this version. Keep the expanded schema on source rollback, and preserve pending approvals, signed policy and outcomes. Standalone installations use Base's local policy at revision zero until the owner saves one. The default lets scoped keys run standard calls under current native authority and requires owner approval for gated provider and money actions. Penny declares no spending. Business-paired installations require signed policy, and Business tokens require a current pairing, native sponsor and consent.
`;
if (process.argv[2] === 'write') await writeFile(path, text);
else if (process.argv[2] !== 'check' || await readFile(path, 'utf8') !== text) { console.error('Agent docs are stale. Run node scripts/agent-docs.mjs write.'); process.exitCode = 1; }
else console.log('Agent docs match the declared registry.');
