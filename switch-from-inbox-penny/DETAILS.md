# Coming from requests scattered over support mail

Not for merge. A trial with an invented booking app, Larkslot: 30 customers, their requests in 37 mails,
a Trello board with 22 cards and a sheet with 20 rows. One company shows ways it can go, not a rate.

- [TABLE.md](TABLE.md): the truth table, written first, the comparison and the independent count
- [HELPER-MESSAGES.md](HELPER-MESSAGES.md): what the owner was told, in order
- [SENT.md](SENT.md): every mail that went out

## In one sentence

Yes: the company got from its old records to money in the bank, $1,244 received in January and $227 a month
more from six customers who had asked and were told. Nobody was missed, doubled or lost. One told customer
could not be reached, because the mailbox no longer exists, and that was said.

## How it was done

1. First move, on the version as it was. It got as far as the private half and was stopped from outside
   before publishing. It had met about 19 separate approvals, and was about to dress the company's own list
   up as another product's export to get around them.
2. Second move and the whole month, with a new helper, after the first cures.
3. Third move, one finished wish and the way out, with another new helper, on the final code. It repeats what failed.

Each helper got the company facts, the old files, a local copy of the repository and the owner's sentences.
None was told what the trial was looking for. The owner worked in a real browser, and customers at phone
and desktop width.

**The connection.** The helper reached Penny's real agent door through the protocol client in
`base/modules/agent-door/conformance`, against the built Worker with a real local database, file store and
queue. A stand-in played the hosting account that signs the agent's identity, and another the mail provider.
Company policy: everything customers see or receive waits for the owner. So signing in and connecting an
agent at a real provider was not tried, and the agent's name reads "Agent door conformance".

**Old records.** Trello's shape was taken from the types in the public package `trello.js` 2.4.0, mail as a
Google Takeout `.mbox`, the sheet as a CSV download. The help pages of Trello and Google could not be
opened from this machine, so the menu names in the guide are from general knowledge.

## Facts for a page

### Moving, in 8 steps

1. *Owner:* carry out open requests to be deleted, in the old records too, and name who must never be contacted.
2. Save the mailbox, the board and the sheet as files. They keep working and are never written to.
3. The agent makes one list of people and wishes, and tells the owner what changes, what stays and who asked.
4. The agent records customers with their monthly amount, each customer's own words, and one request per wish.
5. It counts each person once per wish and compares the result with the old records.
6. *Owner:* open the board, hide names, save the company name and address.
7. *Owner:* read the list and approve it once, up to 50 wishes. Nobody is emailed.
8. When something ships, the agent names who asked, drafts a mail to each and records who was reached.

### What does not come along

Mail that asks for nothing, the replies already sent, attachments, card members, checklists, labels, due
dates, team votes, sheet formulas and colours, and requests nobody can be matched to. Nobody's email choice
comes along either: Penny emails none of these people until they ask for it on the page.

### What only the owner can do

Carry out deletions before an agent connects. Open a board to customers and hide names. Save the company
name and address. Approve the list and every public step. Send the mail from the company's own support
address. Save Penny's own backup and spreadsheets. Know why someone left.

### Time

- Agent: 80 seconds for the plan and 2 minutes 15 seconds for the move, in the third move.
- Owner: about 15 minutes for the move, about an hour in the whole month. These are the helpers' own
  estimates added up, not measured.

### The way back, in 5 steps

1. *Owner:* save the two spreadsheets Penny makes: requests and individual votes.
2. The agent writes the rest as spreadsheets: customers, who asked in their own words, who was answered, notes.
3. *Owner:* save Penny's own backup too. Only Penny reads it.
4. Settle open promises and held posts.
5. *Owner:* stop the agent, then remove the installation and its backups.

Lost: the public page and its links, the updates people subscribed to there, and the approval step. Tried
twice. The first set of files was complete by the independent count, the second by the helper's own check.
The owner saved the requests spreadsheet and Penny's backup in the browser; the votes spreadsheet was seen
but not saved. No other product was there to load the files into.

## Where the old way is better, and who should stay

- One person can still be deleted from a mailbox, a board and a sheet. After an agent has worked in Penny, not.
- The mailbox shows a bounce. Penny sees bounces of its own mail only if the provider reports them, and
  never those of mail from the support address.
- Writing a wish on a card costs nothing and needs nobody's approval.
- Nothing has to be hosted.

Stay, if a handful of customers ask for a handful of things and one person answers them all. The helper said
it to the owner on the last day: a tidy sheet could have done it too, the page brought one post and no
new customer, decide again after the next feature. Moving pays when nobody can say any more who asked.

## The stops, worst first

| # | What stopped it | Where | Mended | What an owner would still stumble over |
| --- | --- | --- | --- | --- |
| 1 | Once an agent has connected, one person can no longer be deleted and a backup no longer restored here. Reading the tool list is enough, and every helper did that before reading the page that warns | `src/core/features/agent-door/custody.ts:6`; `docs/AGENTS.md`, "Access and authority" | Written up front in both guides. The rule itself not: it needs a migration and a decision | All of it, unless the owner reads first. Smallest cure: allow deletion for people no agent record names, and ask the owner about open requests on the page where the agent is approved |
| 2 | A company's own list needed one approval per wish and per status, about 19 | `src/core/features/imports/publish.ts`, `src/core/features/agent-door/import-tools.ts`, `triage-tools.ts` | Yes: one approval for up to 50, wording and status shown | Nothing. In the third move one approval did it |
| 3 | No guide for mail, a board and a sheet | `docs/` | Yes: `docs/INBOX-MIGRATION.md` | |
| 4 | "Shipped requests notified" read 0% for things shipped before the move, as if nobody had been told | `src/core/features/workspace/loop-health-read.ts` | Yes: left out, "No data" | It still reads 0% after the company told everybody by its own mail. Smallest cure: count support cases answered for the Shipped update, beside the email figure |
| 5 | An update sent by an agent named the agent and the owner, never the company | `src/core/features/settings/mail-identity.ts` | Yes: the footer names the company | The sender line still reads "agent for person", even when the owner saved a sender name. That is a rule of the shared agent clauses (`base/modules/agent-door/CLAUSES.md:146`) |
| 6 | 39 old mails stood under "Needs you" as unreviewed, though all were linked | `docs/INBOX-MIGRATION.md` | Yes: the guide marks them reviewed. Third move: "Nothing needs your attention" | The second helper never noticed it and told the owner nothing was waiting |
| 7 | Two requests were offered as similar because both contained words like "for" and "when" | `src/core/features/requests/suggestions.ts` | Yes | |
| 8 | The owner is signed out after about a week. The approval link then only says "Sign in to see agent work" | `base/modules/agent-door/pages.ts:193` | No, shared code | An owner can believe it is approved. Smallest cure: "A decision is waiting for you. Sign in to read it" |
| 9 | When the policy changes while an approval waits, the approval is void, and asking again with the same key gives neither link nor reason | `base/modules/agent-door/pipeline.ts:215` | Written in the guide. Shared code not changed | It was my stand-in host that renewed the policy here, so how often it happens in real use is unknown |
| 10 | The way back named no file another service can read | `docs/INBOX-MIGRATION.md`, "Going back" | Yes | There is no single export of customers, words and answers |
| 11 | Penny does not follow the card processor | by design | Written in the guide | Someone must say who upgraded or left |

Smaller, not mended: no place for "never contact" on a person, only a note, and Colm still appears among the
people to answer. Joined posts stay under `moderation=awaiting_review`. A held customer post is not in
`penny.triage.queue`. A request that does not exist says "We could not load" and offers to try again.
`penny.requests.get` leaves out the published status texts. Notes belong to a request, not to a customer.
`company.json` is not in `.gitignore`. INSTALL, README and EMAIL disagree about installing without mail.
Setup proposes Amsterdam time and euros without asking.

## Told to the owner, and not true

- That the page brought "one post, one vote": there were two votes. That the old board "stopped at the
  beginning of January": a card came on the 8th. That the card was Juno's: the export names Ines. That Penny
  emails only those who ask for updates: it also mails an address check.
- "Quentin is lost": wrong, and corrected a week later without being asked.
- By Penny itself: 39 items need you, and 0% of shipped requests notified. See 4 and 6.
- Not checkable: which part of the money would have come anyway. The helper called it judgement.

## What an agent can do now that it could not

- Publish a company's own older list, with statuses, on one approval in which every line can be read.
- Record a wish that is already planned or finished without announcing it.
- Follow one guide from a mailbox, a board and a sheet to the public page, and back out into spreadsheets.

## Undo

Every cure is a commit of its own and can be reverted alone. None changes the database. Reverting the
publishing cure leaves what was published as it is.

## A check that was already broken

`tests/browser/operator-pages.mjs` stops at `operator-pages-clause-states.mjs:72` waiting for a reply from
`/api/operator/loop/options`. The untouched starting version stops at the same step. A likely reason, not
proven: those options now arrive inside the page (`src/core/app/operator-snapshot.server.ts:22`), so the
browser no longer asks for them. The part that covers the changed figure passes on its own.

In the fixture for that figure, shipped requests were given the date their status changed, which real ones
have. The expected numbers were not changed.

## Not tried

A real hosting account, a real mail provider, a real agent connection, a real Trello, mailbox or card
processor. Restoring a backup into a second Penny. Removing Penny. A company with more than 50 wishes.
More than one person approving. Loading the files into another product.
