# Penny: agent instructions

Penny is a Run Edit Run seed at just-every/run-penny with the run site run-penny.com.
Run commands from the seed root. Use the exact `@runeditrun/rer` version in
`package.json` for package-mode seeds. For example, run
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN dev` with the recorded pin.

## Launch for review

Run `rer dev` for a local look. It sets up a fresh checkout on its own.
Share the ready address and keep `RER_OPEN`, a sign-in credential, private to
the owner. Stop with `rer dev --stop` before building or verifying.

## Set up for a company

Run `rer install`, then `rer setup --answers PATH --non-interactive` with
a private mode-0600 JSON file keyed by `rer-setup.json`. Use the company's
approved details and owner mailbox. Keep answers, credentials and sign-in
links out of Git and logs. Use `rer dev` to check setup and sign-in locally.
Follow [bring-it-up](https://github.com/runeditrun/agent-harness/blob/main/skills/bring-it-up/SKILL.md)
for handover and owner approvals.

## Change, deploy and prove

Read `CONTRACT.md` and the seed notes below. Change the UI, rules, schema or
infrastructure to meet the company’s requirements. Run typecheck, the affected
journeys and `rer build`. Use the owner-approved account and settings for
`rer deploy`. After an authorized deployment, run `rer smoke` against that
environment and check the declared job and its cleanup. Use synthetic records
and local mail sinks during development. The owner handles provider sign-in
and payments.

## Take an update

Follow [take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md)
to merge the release tag and rehearse schema changes on restored data.
For a rer pin move, run `node /path/to/base/foundation/pin-move.mjs --to VERSION`
from the seed root. Review the reported migrations and run the door tests.
Regenerate the edition source lock after the last source or documentation change.

## Agent door and data

Keep the shared [agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md)
and its declared conformance journey current with the rer pin. Enforce live
authority, scoped grants and consent at the server. Require native human
approval when the door declares it. Preserve audit and erasure guarantees.

Keep applied migrations byte-for-byte and put schema changes in new numbered
files. Back up before destructive work and rehearse restore in an empty
destination. Use the product’s signed-in move-in flow to review and reconcile
incoming records. Keep exports private and follow
[backup-and-restore](https://github.com/runeditrun/agent-harness/blob/main/skills/backup-and-restore/SKILL.md).
List new Markdown in `docs/site.json` as a page or GitHub-only file.

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Work on Penny

Penny tracks customer feedback, private evidence, decisions, and approved
roadmap and release wording. Use native owner/operator sessions for private
routes. Require requester verification and moderation for public submissions.
Keep evidence, customer identity and draft wording out of public projections.

Use the answers in `rer-setup.json`. Optional company content in
`src/first-run.json` opens the feedback board at `/` and gives staff the supplied
product names in Features. The company name and about text are public. Discuss
which postal and contact details may be committed in the company's checkout.
Setup completes automatically after native owner claim with a name and time zone;
the postal address is optional and customer mail waits for it. Use `/setup` for interactive completion. Local mail is suppressed.

The catalogue ID is `penny`, the MCP specialist is `feedback-triager`, and
`agent-surface.json` declares tools. See [company agent access](docs/AGENTS.md).
Keep Business grants paired with current native people and revocable consent.

Use [data ownership](docs/data-ownership.md) for archives and restores. Preserve
original files, the newest erasure journal and every applied migration. Hold
restored pending effects for reconciliation. Mail delivery with an unknown
outcome stays held under REL-006 and REL-007.

Read [authoring](docs/AUTHORING.md) and `OPERATIONS.md`. Use local fixtures
at paid edges. Run affected command and Worker journeys. Regenerate contract
documents from `CONTRACT.md`, then stage intentional files and run
`pnpm source:lock`, `pnpm source:check` and `pnpm verify:base-source`.

Lander-Regenerate: node src/base/contract-docs.mjs write
