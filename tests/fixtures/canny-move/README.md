# Fernlight, an invented company that leaves Canny

Fernlight sells booking software to climbing gyms. Every person, gym, address and
number is made up, and every address ends in `.example`. The script writes its whole
Canny account as files, in the shapes Canny documents. The same script always writes
the same bytes, so the files themselves stay out of Git.

```sh
node tests/fixtures/canny-move/generate.mjs private/fernlight
node tests/fixtures/canny-move/manifest.mjs private/fernlight
pnpm run feedback:import -- check --source private/fernlight/source.json --out private/fernlight/check.json
pnpm run feedback:import -- prepare --source private/fernlight/source.json --out private/fernlight/prepared.json
```

The first command prints 106 files, 10,974,796 bytes and SHA-256
`23b6684e82b41825aa2ae5ead322c382469fff9da076fdc0b19c2764cde3c225` over the sorted
list of file names and hashes. `node tests/agent-door/canny-move.mjs` runs the whole
move on a small part of the account (`slice.mjs`) after `pnpm run build`.

## What each file rests on

Read on 2026-12-22. The API pages are `https://developers.canny.io/api-reference` and the
help pages are under `https://help.canny.io/en/articles/`.

| File | Page | What it settles |
| --- | --- | --- |
| `boards.json`, `categories-*`, `tags-*`, `posts-*`, `entries-*` | API reference, v1 lists | Object fields, `hasMore`, 100 per page, `eta` as "February 2020", `author` null for a deleted account, `mergeHistory` with a summary only |
| `users-*`, `companies-*`, `votes-*`, `comments-*`, `status_changes-*` | API reference, v2 lists | Object fields, `hasNextPage` and `cursor`, `by` for a vote in someone's name |
| `votes-*`, `posts-*` after a merge | 5776649 merging and unmerging posts | Votes and comments move to the kept post, and nobody is told |
| `posts-*` with no author | 1627335 deleting users and admins | A post that others voted on stays without its author |
| `posts-*` `eta` | 3635948 estimated dates | Whether customers see the date is a setting |
| `canny-screens.json` | 3636033 private boards, 673583 post statuses, 3828148 public roadmap, 3831719 the voter list | Settings a person reads off the screens, because no export or API object carries them |
| `status_changes-*` | 10518260 when Canny emails end users, 1291127 status change emails | Voters get the status email, so they are the people who wait |
| No CSV export | 3889198 exporting feedback | The CSV has totals and no voters or comments, so this company saved the API responses |
| `promises.csv` | None. The company's own spreadsheet | Names and days that Canny never held |

## What is wrong with it, on purpose

600 posts on three boards, one private. 6,690 vote rows from 900 people, 1,227 comments. Ten
posts promised to a named customer, each in the time zone of whoever wrote it down.

- 11 vote rows appear twice, because the cursor moved. Three people voted twice for one post under two IDs.
- 7 posts have a `score` that their own voter list does not reach or exceeds.
- 44 posts have no detail, 3 have no author and 6 comments hold only a picture.
- 14 merged posts survive only as summaries.
- One post has 412 votes and 30 KB of pasted log. One comment holds a link with a sign-in token.
- Names and wording use German, French, Japanese, Arabic, Polish, Spanish, Icelandic, Danish and Irish.
- Left out by every export: board participation settings, whether dates are public, and who unsubscribed.
