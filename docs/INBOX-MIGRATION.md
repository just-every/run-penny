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
3. **Let the board be created before you save a postal address** if voting should not subscribe
   people to updates. A board created after the address is saved subscribes them. Look at
   **Settings → Boards** afterwards: customers' names are public there unless you turn on anonymous
   names, and an agent cannot change a board.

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
6. **Write one request per wish** with `penny.requests.create` on the board, linked to its
   evidence. For a wish that already stood somewhere, pass its `status`, for example `shipped`.
   Keep names out of the title and description: they become public.
7. **Count each asker** with `penny.votes.record_proxy`, the address, the source and the
   `evidenceId`. This gives no permission to email anyone. Do it before you publish: on a public
   request every vote is a public step, and may need approval.
8. **Compare** customers, monthly amount, requests and askers per request with your list from step 2.
   Repeat a write with the same `idempotency_key` and it changes nothing.
9. **Publish the list** with one `penny.moderation.publish_imported`, up to 50 requests. The
   approver reads every title, status and wording. Nobody is emailed. Leave out what should stay private.
10. **Record promises** and who must not be contacted with `penny.notes.add` on each request.

**When something ships**, publish the status, then read `penny.replies.list`. It names each
case to answer. Answer from your own support address, leave out everyone on the never-contact
list, and record each answer with `penny.cases.update`, `respond` and the `updateId`. A reply
that bounced was not received: leave that case open.

## What stays behind

Mail that asks for nothing, the replies you sent, attachments, card members, checklists, labels
and due dates, sheet formulas and colours, and requests nobody can be matched to. Keep the saved
files. Penny knows nobody's email choice from these records, so it emails none of these people
until they post, vote or subscribe on the board themselves.

Penny is a poor swap when a handful of customers ask for a handful of things and one person
answers them all. A label in the mailbox does that with nothing to run.

## Going back

Nothing was taken out of the old records, so those can be used again at once. What you
would lose is what happened since: [export your data](DATA.md) and note it on the old board
before you stop.
