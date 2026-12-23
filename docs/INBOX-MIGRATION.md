# Move in from support mail, a Trello board and a sheet

Use this when customers' requests have no feedback product behind them: they sit in a
mailbox, on cards and in rows. There is no file importer for these. An agent reads the
saved files and records what it finds with the ordinary [agent tools](AGENTS.md). Your
mailbox, board and sheet keep working and are never written to.

## Before an agent connects

*Owner.* Do these first, in this order.

1. **Carry out every open erasure request**, in the old records and in Penny. Once an agent has
   connected, even only to read the tool list, Penny
   [refuses to erase a person](AGENTS.md#access-and-authority) and refuses to restore an archive
   into this installation. Keep people who asked to be forgotten out of the move, and people who
   may ask soon if you can.
2. **List who must never be contacted.** Penny has no contact list for people it cannot email.
3. **Leave the postal address empty until the board exists** if voting should not subscribe people
   to updates. A board created after the address is saved subscribes them. Saving it later
   changes nothing on a board that exists.

## Let an agent do the move

1. **Save the old records** in a private folder outside the checkout. Mail: the label or
   mailbox as an `.mbox` file. Trello: **Print, export, and share → Export as JSON**, which
   carries at most the last 1,000 actions, so older comments can be missing. Sheet: download
   as CSV, once per tab. Take the list of customers and what each pays from billing.
2. **Make one list of people first.** Match on email address, then ask about the rest. The same
   wish from one customer in a mail, on a card and in a row is one asker, not three. Read quoted
   text in replies as the earlier mail, not as a new one.
3. **Tell the owner** what will change, what stays behind, who asked for what, and every row
   you could not match, before you write anything.
4. **Record the customers** with `penny.accounts.update`: name and `revenueCents`, the monthly
   amount. Use null when you do not know it, never 0.
5. **Record each customer's own words** with `penny.evidence.capture`, `sourceType`
   `support_conversation`, `accountId`, the date they wrote and a `supportCase` with the `source`
   and the message, card or row ID as `caseRef`. That ID is how you find who to answer later.
6. **Write one request per wish.** Requests need a board. Create it with `penny.boards.create` and
   visibility `internal`, which needs no approval and shows customers nothing. Then use
   `penny.requests.create`, linked to its evidence. For a wish that already stood somewhere, pass its `status`, for example `shipped`.
   Keep names out of the title and description: they become public.
7. **Count each asker** with `penny.votes.record_proxy`, the address, the source and the
   `evidenceId`. This gives no permission to email anyone. Do it before you publish: on a public
   request every vote is a public step, and may need approval.
   Then mark each item you linked as reviewed: `penny.evidence.update`, `review`, with a `reason`.
   Linking alone does not, and Overview would show the owner every old mail as work to do.
8. **Compare** customers, monthly amount, requests and askers per request with your list from step 2.
   Repeat a write with the same `idempotency_key` and it changes nothing.
9. **Let the owner read the wording and open the board.** *Owner:* under **Settings → Boards**, set
   Visibility to Public, turn on **Show every requester as Anonymous** if names should stay
   hidden, and save. An agent cannot change a board. The list is still empty for customers. Also save
   the company name and postal address now, or the page names Penny as its publisher.
10. **Publish the list** with one `penny.moderation.publish_imported`, up to 50 requests. The
   approver reads every title, status and wording. Nobody is emailed. Leave out what should stay private.
11. **Record promises** and who must not be contacted with `penny.notes.add` on each request.
12. **Look once more in the old places** a week later. Someone will still add a card or a row out of habit.

Penny does not follow your card processor. When someone upgrades, returns or leaves, update that
customer's `revenueCents`, or the amounts beside each request grow old.

**When something ships**, first read `wouldEmail` in `penny.requests.get`: anyone who has since
asked for updates on the board is emailed by Penny, so leave them out of your own mails. Publish
the status, then read every page of `penny.replies.list`. It names each case to answer. Answer from your own support address, leave out everyone on the never-contact
list, and record each answer with `penny.cases.update`, `respond` and the `updateId`. A reply
that bounced was not received: leave that case open.

Tell the owner how many people you answered yourself. **Shipped requests notified** on Overview counts
only emails Penny sent and the mail provider confirmed as delivered, so it stays at 0% for these.

## What stays behind

Mail that asks for nothing, the replies you sent, attachments, card members, checklists, labels
and due dates, sheet formulas and colours, and requests nobody can be matched to. Keep the saved
files. Penny knows nobody's email choice from these records, so it emails none of these people
until they post, vote or subscribe on the board themselves.

Penny is a poor swap when a handful of customers ask for a handful of things and one person
answers them all. A label in the mailbox does that with nothing to run.

## Going back

Nothing was taken out of the old records, but they stop on the day you moved. To go on elsewhere:

1. *Owner:* save the two spreadsheets Penny makes: **Export requests with categories (CSV)** under
   **Settings → Boards**, and **Export individual votes (CSV)** beside any request's customer demand.
2. **Ask the agent for the rest** as CSV files: customers and amounts, each customer's own words
   with date and case, who was answered and when, and the notes. There is no single export of
   these for a spreadsheet. Follow every `nextPage`, then compare the counts with Penny.
3. *Owner:* also [export your data](DATA.md). Only Penny reads that archive, and once an agent has
   connected it can be restored only into another, empty installation.
4. **Settle what is open** before you stop: held posts, undelivered replies and promises.
5. *Owner:* stop the agent, then remove the installation and its backups. Customer data stays there until you do.

You lose the public board and its links, the subscriptions people made there, and the approval
step. Subscribers gave their consent to Penny updates, so ask them again elsewhere.
