# Upgrade an adapted copy of Penny

Record the exact Penny commit used for your business branch. Start from a release
tag when you want predictable upgrades, and keep the tag's Git history. Keep a
record of your intended settings and any source changes in your own commits. If
the copy already tracks Penny as `origin`, use that remote in the steps below.
If `origin` is your company repository, add Penny once as `penny-upstream` and
substitute that name.

## Rehearse the release

1. Read [release notes](../RELEASE.md), [migration notes](../RELEASE.json) and
   [the changelog](../CHANGELOG.md) at the incoming tag. Check the minimum version,
   new installation settings, pinned tools and any special migration steps.
2. Take a product archive and its current erasure journal before changing source.
   For a local copy, stop the Worker and use `pnpm exec rer export --output exports/penny.rer`.
   For a hosted copy, sign in as the installation owner by email or with
   `rer signin` if mail is off, then use **Data → Export workspace**.
   Keep the current source revision, archive and journal, and
   your private configuration and deployment receipts separately. Record the source
   timezone and quiet hours so you can apply them to the rehearsal installation. A product
   archive carries business data and saved product settings. Keep any full
   instance recovery materials under your own infrastructure's access controls.
   [Backup formats and restore order](data-ownership.md#choose-a-format)
3. Create an isolated worktree from your business branch. Stop other local Workers
   or assign this rehearsal a different loopback port. Install dependencies at
   your **current** business revision and restore the archive into that
   worktree before setup. Claim a rehearsal owner there, complete first-run
   setup with the recorded clock values, and check the restored data with mail
   suppressed. Stop dev before replacing the source.

   ```bash
   git worktree add -b upgrade/penny-review ../penny-review HEAD
   cd ../penny-review
   pnpm install --frozen-lockfile
   pnpm exec rer import --input /absolute/private/path/penny.rer --yes
   pnpm exec rer setup --owner-email reviewer@example.test --port 8790
   pnpm exec rer dev
   # After checking the restored baseline:
   pnpm exec rer dev --stop
   ```

4. Fetch the intended tag. Set `previous` to the exact seed revision recorded
   for your copy and `incoming` to the tag you intend to adopt. Inspect the
   incoming changes to the paths your business changed before merging.

   ```bash
   git fetch origin tag v0.2.2
   previous=v0.2.1
   incoming=v0.2.2
   git merge-base --is-ancestor "$previous" HEAD
   git merge-base --is-ancestor "$previous" "$incoming"
   git diff --name-status "$previous" HEAD
   git diff --name-status "$previous" "$incoming"
   git merge --no-ff --no-commit "$incoming"
   ```

   Run the merge only when both ancestry checks succeed. If your distribution
   came as a flat export or the incoming release has separate history, obtain
   both exact upstream revisions and review their delta against your copy. Apply
   and review that delta on the rehearsal branch, or start at the incoming tag
   and replay your business commits. Do not join unrelated histories just to
   clear Git's error.

## Resolve and verify

- Business files under `examples/<business-slug>/` merge independently when the
  release leaves those paths alone. Your saved portal branding, board categories,
  and workspace clock are in the database. A Git merge cannot update their values.
  Compare them to your intended settings after setup. A saved portal accent,
  description, and logo visibility take precedence over their source defaults.
- If you changed `src/branding.json` and the release touched it too, reconcile
  its keys against the new release and keep your intentional business values.
  Review a clean merge of any core patch as well so a change elsewhere in the
  release does not break the patch's assumptions.
- Resolve `package.json` and `pnpm-lock.yaml` as a pair. With no local dependency
  changes, keep the incoming pair and use `pnpm install --frozen-lockfile`. If
  you added dependencies, reapply those additions with the incoming release's
  pinned pnpm and review the lockfile diff before the frozen install.
- Preserve every applied migration byte. If a downstream migration collides
  with an upstream number or touches the same schema, stop and design a tested
  forward migration that accounts for databases that already applied either
  history. Keep copied Base files aligned with the release and put product
  adaptations in Penny's product files. Review `edition.json`,
  `base-copies.json` and the retained snapshots together.
- Resolve `CONTRACT.md` first if it changed and regenerate the views with
  `node src/base/contract-docs.mjs write` and check them with
  `node src/base/contract-docs.mjs check`. Use the incoming `sources.lock.json`
  as a temporary resolution if it conflicts. Stage the reviewed inputs, then
  regenerate the lock even if Git could merge it.

  ```bash
  pnpm run source:lock
  git add sources.lock.json
  pnpm run source:check
  pnpm run verify:base-source
  ```

In the Fernleaf 0.2.1 to 0.2.2 rehearsal, the example files and the applied
`src/branding.json` merged cleanly. An intentional edit to the README release
paragraph conflicted with the upstream paragraph and its `sources.lock.json`
entry. Taking the incoming README and regenerating the source lock preserved
the standalone business files and passed the source and Base custody checks.

If the merge changed the tool pins or dependencies, switch to the incoming pins
and run `pnpm install --frozen-lockfile` before continuing. With dev stopped,
run `pnpm exec rer setup` **twice** in the rehearsal. The first
run applies the new migrations in place. The second confirms that repeating setup
keeps the owner, saved settings and data. Start dev again. Verify a known record
and original attachment, the public portal and a representative teammate
operation. Take a fresh export and test its restore in another empty worktree.
Stop dev, run your changed-flow checks and `pnpm exec rer verify`, then commit the reviewed
merge and record the incoming tag or commit for the next upgrade.

Once the rehearsal passes, follow the incoming release's operation sequence for
the live installation using the reviewed source and a current backup. Pausing
the previous runtime prevents two versions from writing while the schema changes.
An older Git revision still sees the expanded schema after a source rollback.
Keep the pre-upgrade archive and journal for a separate recovery installation and
consult the release notes before running old code against the upgraded store.
