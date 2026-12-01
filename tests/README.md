# Tests

The seed cap is 200 tests, as recorded in `test-budget.json`. Count one framework
registration per test, including imported registrations and each executable browser
journey; a data-driven matrix asserting one behavior counts once. Exclude helpers
and repeated screenshots or viewports. Keep tests through routes, Worker exports, commands and built pages,
with provider fixtures at the network edge.

Run `node scripts/check-test-budget.mjs` after installing dependencies to get
the same count Verify enforces. Standalone journeys are the browser and runtime
entry points in the verification plan and package scripts. Distinct modes count
when they exercise different flows through the same entry point.

Run the relevant explicit package commands after a change:

- `pnpm run test:base` for native Worker/API flows.
- `pnpm run test:data:commands` for hosted archive and erasure commands.
- `pnpm run test:installer` for local export, restore and reset.
- `pnpm run test:mail-runtime` for persisted mail delivery after restart.
- `pnpm run test:browser:readme` and `test:browser:dev-credentials` for fresh-clone
  setup, native sign-in and checkout-only development authority.
- The named `test:browser:*` commands for affected browser journeys.

Coverage includes native owner claims and mail sign-in, session revocation and
same-origin admission, no-mail operation, feedback moderation, private evidence,
accountable commitments, approved roadmap and release publication, notification
consent, integration authority, exact original files, empty-target restore,
erasure replay fences, interrupted recovery and populated upgrades.

Run tests explicitly in verification. Build, setup and deploy must not run them.

Clause behavior runs once at 1440px in `moderation-runtime.mjs`;
`route-review.mjs` keeps the shared 390px smoke for every mounted route in
empty and populated states, with accessibility and horizontal-overflow checks.
