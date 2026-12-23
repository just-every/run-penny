# Move saved Canny feedback into Penny

Use saved files, an existing Penny installation and a current operator session.
No Canny login, token, trial or live API call is part of this importer. Support is
**documented format, synthetic-only**. No real owner export has been tested;
`seed.json.replaces` stays empty. The seed-local registry is not global admission
or evidence that the intended public source repository has been published.

## Let an agent do the move

An agent can do everything here except the steps marked for the owner. Keep Canny
running until the last step.

1. **Ask the owner once for four things.** A folder with the saved API responses
   (boards, tags, posts, users, companies, votes, comments, and `status_changes`, `entries`
   and `categories` for reference), 100 records per page. The five
   participation settings of each board, the public roadmap's columns and whether customers
   could see estimated dates, read off the Canny screens, because no export carries them.
   The list of people who unsubscribed from Canny mail. Any promises kept outside Canny.
2. **Write `source.json`** as [MOVE-IN](MOVE-IN.md#files-and-explicit-mapping) shows, one entry per
   saved page, with `statuses`, `internalStatuses`, `boardPolicies` and `roadmap`. Add
   `"publicEta": true` only if Canny showed customers the estimated dates.
3. **Run `check`** and resolve everything it refuses. Read `voteTotals`, `notes` and
   `heldValues`, and tell the owner what will not come across.
4. **Run `prepare`** and give the owner `prepared.json`. *Owner:* open **Data**, choose
   **A bundle prepared with the command line**, read the preview and apply. An import can
   add thousands of people and records, so this one decision stays with a signed-in owner.
5. **Compare the receipt** with the file counts. Repeating the same files changes nothing.
   *Owner:* undo from **Data** works only until step 6. Publishing, or any other work on the
   records, makes undo refuse, so ask the owner to accept the receipt first.
6. **Publish what was public** with `penny.moderation.publish_imported`, up to 50 requests per
   call, listed with `penny.search` and `{"moderation":"awaiting_review"}`. Requests on
   internal boards stay private. Each call can need one approval from the owner: send
   the link you are given. Pressing **Approve** there does the work, so do not call again, and
   the link stops working after seven days. Ask first whether
   Canny showed who wrote what: `"names": true` keeps the authors' names, otherwise everyone is
   shown as Requester. `"comments": true` brings back the comments that were public, under their
   own dates. Staff-only and private comments stay private.
   **Bring in what came later.** Customers keep using Canny until its boards are closed. Ask the
   owner to close them, then save again and put only the new posts, votes and comments in extra
   pages beside the *first* files, in the same namespace. `prepare` and apply as in step 4: the
   finished records stay as they are here, published or not, and only the new ones are added.
   Do not replace the first files: Canny changes a post's totals with every vote, and a changed
   record is refused.
7. **Record promises** kept outside Canny with `penny.notes.add` on each request. Do not publish
   an old date or status again to copy it over: `penny.requests.set_status` is news to customers.
8. **When something ships**, publish the status. Penny emails only people who subscribed
   in Penny. Read `penny.requests.waiting` for the imported voters and authors and find each
   address by `userId` in the saved users file. Leave out `emailedByPenny`, everyone with
   `stopped` and everyone who unsubscribed in Canny, tell the rest from the company's own tool, and note who was told with the
   `updateId`. Penny cannot know what Canny already told them, so it reports nothing about
   statuses set before the move. Someone who voted in Canny and later signs in to Penny is a new
   person there and can vote on the same request again. Read `penny.people.join_preview` for the two
   and ask the owner to [join them](DATA.md#two-records-of-one-person), so that the vote counts once.

**If someone asks to be forgotten**, bring in what came late first. Erasing them on **Data** withdraws the
saved files of the whole move, so those files cannot be applied again. If Canny held them under two
accounts, erase both, unless the owner joined them: then one erasure covers both ([how erasing works](DATA.md#erase-personal-data)).

*Owner, before customers arrive:* sending domain and postal address ([email](EMAIL.md)), whether voting
subscribes people on each board, and the link on the company's site.

**Switch Canny off** when the receipt matches, the public requests are visible, open promises
are noted, and the images customers added are saved: Penny keeps their Canny links, not the files.
Turn off Canny's own status email before the first status update in Penny, so nobody hears twice.
Not carried: changelog entries, status history and closing reasons, categories, company custom
fields, proxy-voter names and old post links. Keep the saved responses for those.

## Which Canny export do I have?

| Saved source | What Penny can carry | What it cannot reconstruct |
| --- | --- | --- |
| Classic board CSV (`classic-csv`) | One held request and exact-wording evidence per row; explicit status, board visibility and whole-cell tag mappings | Individual votes/comments, matched author identity, follows/consent, revenue, attachments or prior status history from aggregate cells |
| Ideas view CSV (`ideas-csv`) | One held request and exact-wording evidence per idea, with an operator-mapped supplied idea ID/URL, status and destination board | Individual insights, voters/comments or companies from totals; hierarchy, owner authority, scoring behavior, custom-field semantics or linked portal history |
| Saved API responses | Supplied boards/posts/tags v1 and users/votes/comments v2, complete-post merge history or explicit relationship sidecars; saved companies v2 with their monthly spend, linked to the people who name them | Missing pagination pages, absent relationships, a spend Canny did not hold, live verification/consent or subscriptions |

### Official references, read 2026-10-13 (Australia/Brisbane)

The current [Exporting feedback](https://help.canny.io/en/articles/3889198-exporting-feedback)
page (shown as updated that week) now carries the Ideas export itself, with a
separate classic section. The two articles earlier readings relied on,
[Exporting feedback — Ideas](https://help.canny.io/en/articles/14728321-exporting-feedback-ideas)
(P3, June 5, 2026) and [Exporting Ideas](https://help.canny.io/en/articles/14666898-exporting-ideas),
both answer 404 now. The [API reference](https://developers.canny.io/api-reference)
is authority for saved response objects, not Ideas CSV headings.

The Ideas export documents the following **data categories**, not literal CSV headings:

| Documented Ideas category | Penny treatment |
| --- | --- |
| Idea wording (title and description) | Request candidate and exact-provenance evidence; supplied wording preserved |
| Current status | Explicit manifest mapping; no status history invented |
| Group and sub-group | Private omission; not guessed as Penny board membership |
| Counts of insights, users and companies | Named aggregate-only totals; no individual records created |
| Score fields and formula field values | Private omissions; no ranking or scoring implementation copied |
| Any custom field visible in the view | Explicit named aggregate/omission mapping only; unknown headings refused |
| Owner and created date | Ownership omitted without authority; supplied timezone-qualified date used |

The export depends on the chosen view, and fields hidden in the view are absent.
It is limited to 10,000 records at a time, is a point-in-time snapshot and holds
only aggregate counts: insight notes and source URLs are not supplied. Do not treat
it as full feedback history, and split a larger workspace into several views.
The page does not guarantee an idea identifier/URL, a literal `Votes` or a
`Comment Count` heading in Ideas CSV. The
[scoring guide](https://help.canny.io/en/articles/12591059-scores-and-formulas-in-canny-ideas)
discusses votes as scoring input, which is not an export-heading guarantee.

The classic section now states its column names, "as they appear in the exported
file": Post Title, Post Detail, Score (Total Votes), Comment Count, Date created,
Image URLs, Post Status, Post URL, Tags, Post Author, Category, Owner and Associated
MRR. Penny maps the first nine as before. Image URLs, Category, Owner and Associated MRR
stay in the private original and are named as omissions; Associated MRR must be a plain
number. A users or voters export (an idea's Impact Overview, or the classic voter list)
lists up to 10 companies per user, with a Company Count and MRR/ARR column. Penny reads
neither: supply individual votes through saved API JSON. The API reference now also
documents Ideas, Groups, Insights and Opportunities objects, which the saved API reader
does not read; it keeps reading boards, posts and tags (v1) and companies, users, votes and
comments (v2).
If the supplied Ideas file has no stable idea ID/URL, stop:
Penny refuses it rather than inventing a key from title, position or count.

## Choose the saved source family

**Saved API JSON:** supply boards/posts/tags v1, and companies/users/votes/comments v2.
The collection fields are `boards`, `posts`, `tags`, `companies`, `users`, and `items` for both
votes and comments. Root arrays also work. Save all pages; a kind whose last page is
missing produces a partial-history warning. Remove credential/share-token
fields in a safe copy before import; Penny retains that copy exactly.

Each saved company becomes a private account under **Customers**, and each person is linked to
the companies their saved user object names. A request then shows how many accounts asked for it
and what they pay. `monthlySpend` becomes the account's revenue as it stands: Canny keeps a
monthly amount without a currency and Penny shows US dollars, so keep later figures monthly too.
A company without a spend stays unknown, never zero, and Canny's figure can be older than your
billing: check the accounts that matter against it. These links give nobody a login. If you
moved without companies, prepare the same files again with `companies` added, in the same
namespace: only the accounts and links are new.

A post's `mergeHistory` supplies entries with `created` and a `post` summary. Penny
imports each as a merge into the containing post when both complete post
records exist. [After a merge only the kept post remains](https://help.canny.io/en/articles/5776649-merging-and-unmerging-posts)
and it already holds the moved votes and comments. The summary's exact wording and date then
become evidence on the kept request, with an unknown author. Its board and status are not
invented. A missing post with no summary, repeated merge sources, cycles and
cross-privacy merges refuse. Do not also supply the same relationship in a
sidecar. There is no inferred duplicate discovery.

**Classic CSV plus supplemental JSON:** put each board's CSV in a separate file,
with explicit `boardId`. Supply board metadata as `boards` JSON or the manifest's
`boards` array, including visibility and original date. An all-board CSV without
board membership needs owner-reviewed separation first. Post URL is the source
post ID; saved supplemental votes/comments and merge relationships must reference
that exact URL. CSV authors remain distinct historical attributions per row;
matching names never links identities.

Classic CSV is not a complete account export. Score and Comment Count are
aggregates; they never create people, votes or comments. To include those resources,
supply individual saved vote/comment JSON with contributor IDs, original dates
and comment privacy. For known export merge relationships, supply a **Penny
sidecar**, `kind: "merges", version: "relationships-v1"`, containing an array
(or `merges` collection) of `{id, sourcePostId, targetPostId, created}` records.
This is explicit owner-supplied relationship data, not a Canny API response.

Map each nonempty CSV Tags cell to saved tag IDs explicitly. For example, this
file entry maps the whole cell; punctuation is not guessed as a separator:

```json
{
  "name": "ideas.csv", "path": "ideas.csv", "kind": "posts",
  "version": "classic-csv", "boardId": "ideas-board",
  "tagMapping": { "Accessibility, Mobile": ["tag-access", "tag-mobile"] }
}
```

Supply the referenced tag definitions separately (`kind: "tags", version: "v1"`,
with id, name and original created time). Missing or empty mappings for nonempty
cells refuse. Tags and assignments stay private. Penny preserves tag identities
but has no board-scoped tag namespace. Current status requires an explicit
manifest mapping; status-change history is not reconstructed. Images, revenue,
category/owner metadata and other unmapped fields remain in private originals.

### Ideas CSV: explicit operator mapping

Choose one destination board for the saved view. Supply that board's ID, name,
original date and explicit visibility in `boards` or saved board JSON. Ideas are
internal source records; choosing a public board still does not publish requests.
Review every status mapping. Do not infer visibility from a group, owner or count.

The Ideas manifest entry is `kind: "posts", version: "ideas-csv"`, with `boardId`
and explicit column mappings; use the concrete manifest in
[MOVE-IN](MOVE-IN.md#ideas-csv). Map the exact headings in your actual saved file,
including its own stable idea ID or credential-free HTTPS idea URL. Labels in
that example illustrate operator choices, not a guaranteed Canny schema.
A missing required mapped heading or an unknown heading refuses preview by name.
Known unmapped categories stay in exact private originals with named omissions.
Every count and company-level column appears as aggregate only with its total;
this creates no individual voter, commenter, follower, account or commercial field.
An owner label is source metadata, not an author identity or new operator.
If an author was not supplied, requester attribution stays unknown; no person or
initial submission is manufactured. Re-applying after a completed undo creates
a fresh job generation; use the same source/namespace and a fresh preview,
never a new namespace to evade an erasure fence.

## Review, apply and reverse

Follow [MOVE-IN](MOVE-IN.md#files-and-explicit-mapping) to create the private
manifest and run its exact prepare/preview/apply/status/resume/originals/undo
commands, or upload the prepared bundle at **Workspace data**. All supported source
families use the same native routes and Base import-kit journal. Review per-kind
counts, aggregate totals, omissions, rejections, individual unresolved relationships
and partial-history warnings before applying. Read the move-in receipt before and
after apply and after undo; its job-created mail and notification counts must be
zero. Receipt commands are in MOVE-IN and the [owner trial](TRIAL.md).
Keep one namespace for repeats of the same history. Never change namespace to
bypass a conflict or erasure fence.

For an existing Penny 4 installation, stop old workers before upgrading and
apply the complete numbered migration inventory before using this importer.
Migration 0026 installed maintained import-kit custody tables; apply all later
numbered migrations too, including 0030–0035. Migration 0034 appends move-in
receipt/bundle metadata and chunked private original storage; it does not rewrite
prior jobs, plans or applied SQL. Migration 0035 adds the private-original withdrawal
state, installation-owned resumable erasure work and revision-bound reversal
scan progress. Keep expanded schema on source rollback.
The populated-upgrade proof must
preserve existing rows, jobs and saved plans,
original files, native owner and settings. Before archive restore, obtain and
review the latest separate erasure journal. Resume existing jobs by their saved
ID and plan; do not re-preview retained legacy files or rewrite applied SQL.
Classic CSV, Ideas CSV and saved API imports remain supported. New jobs divide the saved plan into bounded stream pages when it
exceeds 512 KiB or 200 normalized records. Original files remain in their declared
private custody until erasure; mapping input is not retained as an extra copy. A pre-upgrade flat plan over 512 KiB
is erased in bounded steps: its private erasure stage continues across resume
requests until it publishes. Penny compiles every step before reserving erasure
or deleting native rows or files, and returns HTTP 409
`feedback_legacy_erasure_upgrade_required` only for a step that cannot fit one
request (legacy plans near the 24 MiB plan limit complete). See [MOVE-IN](MOVE-IN.md#privacy-erasure-and-boundaries) for the tested
boundary and its refusal limits.

Apply stops at a durable checkpoint; reopen the saved job and resume by job ID.
Repeat adds no records. Undo removes unchanged imported effects and keeps the
originals; later native work blocks reversal. Erasure takes precedence over
original retention and refuses resurrection from old source data. Existing
persisted jobs resume from their saved plan. Older hand-prepared comments v1
files need conversion to the documented v2 saved format for a new preview;
this does not rewrite existing jobs or SQL migrations.

Imported people gain no email verification, consent, session or operator access.
Requests/comments remain held. No import sends mail, queues integrations or
publishes anything. Internal boards, historical private comments, addresses,
tags and commercial material stay outside public projections even after explicit
approval of a public request.

## Whole Penny archive handoff

This is separate from importing saved Canny files. The authenticated archive
format uses `data:export` and `data:journal` over HTTPS at the source, then
`data:import` only into an empty isolated local/test destination; see the exact
commands in [Archive and restoration](data-ownership.md#archive-and-restoration).
The native local portability format instead uses:

```sh
pnpm run export -- --output exports/penny.rer
pnpm run import -- --input exports/penny.rer --yes
```

Carry the source's latest separate
`exports/penny.rer.erasure-journal.json` unchanged for local portability.
Keep each archive paired with its command family. Preserve exact original bytes;
the destination keeps its own native authority, and restored effects stay held
for explicit reconciliation.

## What a first real export must show

Support stays documented format, synthetic-only until every row below passes on a real file of yours, checked on a separate local installation ([trial](TRIAL.md)).

| Check | How | Passes when |
|---|---|---|
| Counts, source against Penny | Count CSV rows (classic) or ideas (Ideas view) and the sums of Score (Total Votes), Comment Count, Associated MRR or the view's count columns | One held request and one evidence item per row; the receipt's aggregate totals equal the file's sums; no vote, comment, person or revenue record is created from a total |
| Headings refused by name | Add an invented heading to an Ideas file; remove the mapped idea ID/URL heading; use a file with no stable key | An unknown or missing Ideas heading and a missing key are refused by name before any write. A classic file keeps extra headings as named private omissions, so the owner reads the omission list instead |
| Value sets | Read the real status names, the tag cells, the date form and the Score and Owner headings | Every status and every non-empty tag cell has an explicit mapping; a date without a timezone is refused; confirm whether the file says `Score (Total Votes)` and `Owner` as Canny documents, or `Score` and `Post Owner` as one third-party guide lists |
| Omissions that matter | Read the omission list: Image URLs, Category, Owner, Associated MRR, group and sub-group, scores, custom fields | Each is named as kept private; the owner records what the real decisions need |
| Size | Ideas views export at most 10,000 records | An export at the cap is split into views; Penny's 4 MiB per-file limit is checked against the real size |
| Undo and re-apply | As UserVoice | As UserVoice |
| Erasure of one named person | A classic CSV author or a saved-API voter | As UserVoice: preview lists their records, the journal holds counts only, replay is refused |
| Export and restore | As UserVoice | As UserVoice |

## Synthetic fixtures and proof boundary

Saved fixtures and generated histories exercise the formats through native routes,
with originals, non-authorizing identities, replay, resumable batches, private
receipts, guarded reversal and erasure fences. Current passing checks and exact
heads belong in [ACCEPTANCE](../ACCEPTANCE.md), not an inferred promise from this
format guide. Import and archive limits are in [MOVE-IN](MOVE-IN.md#privacy-erasure-and-boundaries).

No real owner export, live Canny acceptance, hosted capacity, deployed provider
behavior, registry admission or public release is established by synthetic proof.
Run the [reversible local trial](TRIAL.md) with one owner-supplied export before
judging suitability. Keep your current tool if it works.

## Keep custom status names

In **Data → Move saved feedback in**, map each Canny status to a public status,
then choose **Keep source status names as internal statuses**. Preview the
mapping before applying. The imported requests remain held for moderation;
approval preserves the mapped status. The names are private until the owner
chooses **Show this internal name publicly** in Feedback settings. Changing a
mapping there moves all requests using it without publishing an update or
sending mail.

For saved API bundles, add `internalStatuses` beside `statuses` in the private
manifest, keyed by the exact source status:

```json
{"statuses":{"researching":"under_review"},"internalStatuses":{"researching":{"name":"Researching","showPublicLabel":false}}}
```

Each definition must name a status in the supplied posts. Definitions and
request links share reviewed source custody: identical replay creates nothing,
undo removes unchanged imported definitions, and later native edits or references
refuse reversal. Historical people gain no identity or email permission.

## Rebuild the status roadmap

For a public CSV destination board, choose **Rebuild the public status roadmap
from this board** before preview. It replaces the installation's current roadmap
selection with that board and the four standard status columns, showing all
Shipped requests. Importing still holds requests for moderation; approval keeps
the imported Planned or Shipped status. Feedback settings can then hide or rename
columns and limit Shipped to 30, 90 or 365 days.

Prepared bundles can copy the source's exact board and column choices in a
`roadmap` mapping: `boardIds` lists supplied public source-board IDs, `columns`
contains each of `under_review`, `planned`, `in_progress` and `shipped` with a
`label` and `visible` flag, and `shippedDays` is `null`, `30`, `90` or `365`:

```json
"roadmap": {
  "boardIds": ["SOURCE_BOARD_ID"],
  "columns": [
    { "status": "under_review", "label": "Under review", "visible": true },
    { "status": "planned", "label": "Planned", "visible": true },
    { "status": "in_progress", "label": "In progress", "visible": true },
    { "status": "shipped", "label": "Shipped", "visible": false }
  ],
  "shippedDays": null
}
```

The preview binds the current settings; a later change invalidates approval.
Replay changes nothing. Undo restores the earlier settings before removing the
imported boards, and refuses if the roadmap or imported records changed later.
This saved-file path does not acquire live Canny data (MIG-001).
