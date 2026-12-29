# The decision loop

This page is for the person who runs Penny: the operator. It follows one piece of customer feedback from the first note to a published release, using the operator app at `/app`. Invited operators share product access; the installation owner manages installation controls.

The operator app has these sections: Overview, Feedback (your evidence inbox), Moderation, Features, Prioritisation, Decisions, Roadmap, Releases, Accounts, Feedback settings and Data. Start on **Overview**, which lists what needs you: requests to moderate, evidence awaiting review, decisions ready to commit or due for review, status updates waiting to be published and shipped items with no release.

## 1. Record evidence

Evidence is something a customer or prospect said, kept in their own words. Open **Feedback** and choose **Record evidence**. Each item holds:

- **Source:** a sales call, a support conversation, an interview, an email, or a free-text label you write.
- **Original wording:** what was said, pasted as it came.
- **Observed time:** when it happened, as a date and time.
- **Named speaker and account:** both optional. You supply them. Penny never guesses who said something or which account they belong to.

Requests that customers submit through the portal arrive here too, as unreviewed evidence with the visitor's original wording.

On any evidence item, **Review and link evidence** lets you:

- link it to a request, or to a candidate bet in a decision, as **Supports** or **Contradicts**;
- mark it reviewed with a reason, and return it to unreviewed later;
- create a request or a decision straight from it.

Linking does not mark anything reviewed, and linking or unlinking never changes the evidence itself. One item can back several bets. When recording evidence, you can select its account, requests and bets together; they appear together as soon as the evidence is saved. You can also connect new evidence to a published release.

An evidence item can have private attachments and later wording versions. Editing wording keeps the item's identity and all earlier versions. Only operators can read these versions and files, even when a linked request is public. The Accounts page shows commercial context, requesters, evidence in observed-time order, and linked requests and decisions. None of this private context is copied to the portal or requester email.

### Record a customer’s vote

On an inbox item or a request in Moderation, open **Record a customer’s vote**. Find and select an existing customer, or explicitly create a new unverified contact. Choose the request and enter the source that justifies the vote; an original source URL is optional. The request’s supporter list shows the proxy mark, recorder and source privately. **Export individual votes (CSV)** includes that attribution.

One customer counts once, including when they later verify their address and vote themselves. Recording the proxy never verifies an address or subscribes anyone to email. Public pages include the vote only in the total, even on a board that lists direct voters. Merge and unmerge retain each source’s attribution. A private Zendesk ticket-sidebar app is supplied under `integrations/zendesk`; its setup guide explains the server-held scoped key. This is the proxy-vote action, not the wider Zendesk capture connector.

Before a request is public, someone needs to approve it in **Moderation**. That page, and what customers see, is covered in [The public portal](/docs/portal).

## Correct a duplicate group

In **Moderation**, open the request that survived. Under **Duplicate requests**,
each line names the original request, its board and slug, where it went and
when. Open the duplicate by title. If you know only its old title, use the
operator app's **Search** and choose **Requests**. Merged requests leave the
ordinary Moderation list. Check **Restored group** and **Remaining group**
before choosing **Unmerge**. Each group starts with the request that will
survive. The vote counts show how many distinct voters each group would have
with the votes recorded now.

For example, **Export captions** went into **Preview captions**, then **Preview
captions** went into **Translate captions**. A fourth request went straight
into **Translate captions**.

- To separate just exports, open **Export captions** and choose **Unmerge**.
  Previews and the fourth request stay with translation.
- To bring the pair back together as a separate group, unmerge **Preview
  captions** first. **Export captions** comes with it. To separate all three, unmerge
  **Export captions** too. The fourth request stays with translation either way.

Check **Reversed merges** on the two requests that were joined. Compare
**Customer demand** and **Supporters** on each surviving card. A person who
voted for both counts once together and once on each after separation. Adding
the two totals can double-count people. Original comments, approved
files, follows and evidence links return with their requests. Internal notes
stay on the card where they were written. New evidence linked to the surviving
request stays there too.

Open **Evidence linked directly here** on either card to see its sources.
The shared count includes only requests in this group linked to the same item.
Follow a source to **Feedback** and read the original wording before deciding
whether to link a later observation elsewhere. One item can support one request
and contradict another. While grouped, the surviving request's own choice
takes precedence. If only duplicates link the item, Penny uses the choice
from the first group that brought it and is still attached.

Earlier merges may have lost that distinction. Penny can use an explicit
choice saved for that request and item before the merge. Where no such record
survives, the current link alone cannot tell you how the original was marked.
If Penny flags an earlier merge, check each link after unmerging. In **Review
and link evidence**, use **Link to request** to save **Supports** or
**Contradicts** for the correct request. Unmerging leaves the separate planning
decision and its evidence unchanged.

If the group changed while you were reviewing it, reload and check the current
links before trying again. Finish the handover with **Add an internal note**
and **Save note**. For example, “Separated exports because the file needs its
own captions. Preview captions stayed with translation. Checked the votes and
left the later language note on translation.”

To group the requests again, copy the **Request slug** on the card to keep.
On the duplicate, expand **Discussion, status and request controls**, paste it
into **Canonical request slug** and choose **Review merge**. Check the displayed
title, board and slug before **Merge duplicate**. An old slug can lead to a
different request at the end of a chain.

### If the request changed while Feedback was open

While your selected request is merged into another, Penny refuses to change
or remove its link. Reload **Feedback** and reopen the item. Choose the
surviving request only if the evidence is about that request. If the requests
should be separate, review the split in **Moderation**, unmerge them, then
reload **Feedback** and save the mark on the original. Reopen the item to
check the result. For a new recording, clear the outdated suggestion and
search again while your wording is still in the form.

On 0.2.37 an old form could say **Saved** and show two links for the same
group. A later vote could move the correction to the survivor. Unmerging
could then restore the old mark on the original, even without a warning on
the merge. Ask the owner to [check the saved correction in a private
backup](/docs/data) before changing either mark. The update leaves existing
links and history untouched.

### Unlink evidence that came with a merged request

A merged request keeps the evidence it brought. The surviving request shows
that link while they stay merged, and **Review and link evidence** names the
request it comes from. There is no **Unlink** beside such a link. The agent
tool and the API refuse it as well, and save nothing.

To remove it, open the named request in **Moderation**, review the split and
unmerge it. Unmerging also returns its votes, comments and other evidence.
Reload **Feedback** and unlink the item on that request. You can then merge the
two again without it.

If the surviving request also has its own link to the item, **Unlink** removes
that one. The link from the merged request remains, with its own **Supports** or
**Contradicts** choice.

On 0.2.38 and earlier, Penny could say **Saved** and hide such a link until the
next vote brought it back. Ask the owner to [look for unlinks that did not
last](/docs/data) in a private backup.

## Assign follow-up

Every request and evidence item has an optional **Accountable owner**. Select an
active operator and **Save owner**, or choose **Unassigned**. Reassignment keeps
the record and its history intact. Ownership stays private.

In **Feedback settings → Capture ownership**, choose a default for each board.
New requests and their captured evidence take that owner. For manually recorded,
unlinked evidence, choose **Capture board (optional)** to use its default. A
changed default applies only to future captures; an inactive operator is never
assigned automatically. Theme defaults are not available yet.

**Feedback → My queue** shows your assigned requests, unreviewed evidence and
requester comments. A reassignment moves work between operators' queues. Review
held comments in Moderation, then use **Mark handled** when a public comment no
longer needs your attention. Ownership and handled-comment history travel in a
product backup, without granting operator sign-in authority.

## Organise related requests

Open **Features** to create a product, add its components, then add features. On a feature, **Manage feature links** attaches requests and roadmap items. A request belongs to one feature; attaching it elsewhere moves that link. Detaching preserves the request itself. **Edit feature** changes its name or component without losing its links, and a component can move between products.

Each feature shows distinct voters, accounts, linked evidence and recorded account revenue across its requests. The same account and its revenue count once. Unknown revenue stays unknown; this is the revenue recorded on the account, not an ARR or MRR estimate. The hierarchy and these figures stay operator-only.

## Compare priorities

Open **Prioritisation**, then **Create comparison**. Choose requests or features, a sorting formula, and whether every operator can read it. Only its creator can edit a saved view. Open the saved link to see the same live native counts with your team; private views stay private. A stale edit is refused so it cannot overwrite another change.

To judge breadth, compare the accounts with voters or supporting evidence.
Three voters at one account count as three voters and one account. A voter can
be linked to several accounts. A feature counts each voter once, even when
they vote on several linked requests. You can see the number of votes too.

**All linked accounts** and **All linked evidence** include objections, even
in a formula. One account can have both support and objections. An item that
supports one request and contradicts another in the same feature appears
under both headings. Each account and item counts once in its total. Evidence
without a recorded account adds no account. Editing its wording adds no item.

RICE uses distinct voters as reach, with your stated impact, confidence percentage and positive effort. Value over effort and segment demand use explicitly entered manual figures; they are not CRM, segment or tracker data. A custom weighted sum can use voters, accounts, evidence and importance levels, plus your manual inputs. Open **Inputs and weights** on each result to inspect every component. A missing required input leaves the row unscored. Adjust inputs or weights in **Edit comparison** and save to re-sort.

Feature importance counts are request-level choices; one person may have a choice on several requests. Boards can use different importance labels, so the view names their ordinal levels. Commercial/segment/date and custom-field columns, scorecards and delivery-sourced estimates are not available yet. A formula never enters a decision or changes a roadmap or public status.

## 2. Build a decision

A decision is a question your team has to answer, such as "How should customers export their data?" Open **Decisions** and choose **Create decision**, or create one from an evidence item.

Give it an owner, then add **candidate bets**, the options you could commit to. For each bet, open **Manage this bet** to:

- set its **urgency**, **delivery shape** and **observable success measure**;
- link evidence, marking each item as supporting or contradicting that bet.

Every bet in the brief shows the same dimensions, side by side: the requesters and accounts affected, how much supporting evidence it has and the most recent time that evidence was observed, its contradicting evidence, urgency, delivery shape and success measure. Penny shows no combined score and no ranking. The comparison is there for you to judge.

A decision stays a draft until it has a question, an owner, at least one candidate bet and at least one piece of linked evidence. Then it becomes ready to commit.

## 3. Commit one bet

When you are ready, use **Commit decision**. You choose the selected bet and record:

- a **rationale**;
- an **owner** and a **confidence** level: low, medium or high;
- a **review date**.

With fewer than two bets, you also record why there was no viable alternative. Committing saves the options you declined and a snapshot of the evidence as it stood, without changing the evidence. It also creates an internal roadmap item for the bet, set to Planned.

Committing publishes nothing. The roadmap item and its mappings stay private until you approve them in the next step.

After commitment, a change of rationale or selected bet creates a revision. Earlier rationale, declined bets and evidence snapshots stay readable. Choosing another bet returns the previous bet's roadmap item to Exploring; an approved item loses its approval and gets a private status-update draft in the same transaction.

## Review a committed decision

Taking over a queue? On **Overview**, look under **Needs you**. When a review
is due, choose **See all due reviews**. The count opens the full queue.
In **Decisions**, you can also choose **State → review due** and **Apply filters**.
Use **Clear** to see the other decisions and check every page.

- **Ready** still needs a first commitment. Its review date is a proposal.
- **Review due** flags a commitment to revisit. The flag leaves the selected
  bet, internal roadmap and public status unchanged.
- **Committed** can include a future check or a review that already closed its
  schedule. Open the brief to tell which. Match the name under the title to the
  end of the brief link. Two decisions can have the same title.

### Check the day and the record

Penny shows your device’s clock in the workspace timezone when the page
loads. Reload after a change of day or workspace timezone. A date such as
12 May runs through all of 12 May in the workspace. A timestamp with a
timezone expires at its exact instant, even if your device shows another day.
When the clock goes back, compare the offsets. For example, 01:15 at GMT−4
comes an hour before 01:15 at GMT−5. If the workspace time is missing,
confirm it with the owner.

In the brief, check **Commitment record** for the selected bet and the linked
item’s internal status. Use **Roadmap** to check any public status separately.
Follow **Open brief** on the item to check that you have the right decision,
especially if two items share a name.

Choose **See review notes and revisions**. Read what was checked, when and
why. Match a linked note to its revision number and open the rationale and
evidence saved with that revision. An earlier date can still be visible after
a later review.

A review needs a note and one of these two actions.

- **Complete decision review** keeps the commitment and sets a different date.
- **Revise commitment** records a revision with the note. Keeping the same
  date completes that schedule without another check. Changing the date
  starts a new schedule. Both forms take calendar dates. If the brief shows an
  exact timestamp, entering the same day still replaces that timestamp.

A note alone or dismissing a reminder does not finish a review. An unfinished
review can take up to an hour to show as due after the date passes. Penny
queues one email for the owner and shows one in-app reminder. That reminder
stays until dismissed, even after a review. Check the brief before repeating it.

For the next editor, pass on the brief link, selected bet, roadmap status,
note and any new date. If history fails to load, use **Try again**. If dates,
bets or states disagree, reload the brief and confirm the missing facts with
its owner before recording another review.

## 4. Approve customer-safe wording and mappings

Open **Roadmap** and find the item. Your internal title, summary, notes, account impact and confidence are private. To make the item public, fill in **Approve public projection**:

- an **approved title** and **approved summary**, written for customers;
- the **public board** it belongs to;
- each **published request** it maps to. Penny suggests requests linked to the selected bet. You tick each mapping you want, and a published request can have only one approved mapping.

Approval is publication. Approving puts the item on the public roadmap and shows its status on each mapped request. Only the approved title, summary, board and status are exposed. If you change your mind, **Withdraw approval** removes the item and its request statuses from the public side and keeps every internal record.

## 5. Move the item and tell followers

Use **Move roadmap item** to change the status between Exploring, Planned, In progress, Shipped and Dropped, giving a reason each time. You can move backward, and every move is recorded. For public purposes Exploring appears as Under review, and a Dropped item leaves the public roadmap.

Each move of an approved item prepares a private draft status update naming the new status, written from your approved wording. Nothing is sent yet. Open **Releases**, and under **Pending status updates** choose **Publish status update**. Publishing:

- adds the update to the history of every mapped request;
- queues one email per eligible follower, subject to hourly coalescing and quiet hours. See [Email and notifications](/docs/email).

If you change the approval or mappings after a draft is prepared, that draft becomes stale and cannot be published. Discard it, then make the next roadmap move to prepare a fresh one.

You can also post a status update straight onto a request from its controls in **Moderation**, choosing any of the six public statuses or an internal status mapped to one, optionally pinning it above the comments and adding a public month or quarter ETA. The comment is optional except when declining. A saved status with no comment or ETA change publishes nothing. The latest direct change or approved mapped roadmap change supplies the request’s public status.

## Plan a release and its dependencies

Under **Roadmap → Release planning**, create a named release plan, choose its date and select the roadmap items it will contain. Each item keeps its current state and can appear in several plans. Edit a plan to change the date or membership.

Open **Manage dependencies** and choose a **Blocker** and a **Blocked item**. Penny refuses a cycle. The recorded list shows both sides of the relationship. An overdue or dropped blocker, or one scheduled after its dependent, flags each downstream active item. If that item has an approved public ETA, the warning names it as at risk. Shipping the blocker or removing the dependency clears the warning. Warnings use the workspace calendar and explicit date, month or quarter windows; Penny does not guess a date from free text.

Plans and warnings stay internal. Update an approved public ETA separately when you decide to change a customer promise.

## 6. Publish a release

When items have shipped, open **Releases** and create a release draft:

- a customer-safe **title** and Markdown **body**;
- a **type**: New, Improved or Fixed, plus any public labels you create;
- optional **Public products**, explicitly selected product names that customers may see; unselected hierarchy names stay private;
- a publication date, an author and an optional setup or usage link;
- at least one **private tag**, created beforehand in **Feedback settings** (tags are for your own filtering; customers never see them);
- one or more **targets**, which are roadmap items that you have approved.

A release can be published only when it has a title, a body and a target, and every target is Shipped. Publishing puts it on `/portal/updates` and queues one email for each eligible recipient. The release page shows delivery counts as they are processed.

Under **Release images**, upload a PNG, JPEG, GIF or WebP allowed by this installation, approve it for public use, and paste its Markdown into the body. The image stays unavailable publicly until a version referencing it is published. A failed upload can be recovered only with the same original bytes; confirm the original process stopped before recovering an active writer. YouTube and Vimeo Markdown links become video controls; readers choose whether to load the provider. Other links remain links, external images never load, and raw HTML appears as text.

The public changelog filters by type or custom label and by the product names you chose. Labels and product names are frozen with the published version; renaming a private product later changes no published wording.

Published wording is never overwritten. Correcting it creates a new version and marks it as the current portal version; operators can still read every earlier version. A correction sends no email until you explicitly send that version as a new delivery. Sending the same version again creates no duplicate delivery command.

Requesters in the original publication snapshot can answer Adopted, Partly adopted or Not yet for each target, including after muting or unsubscribing. A changed answer records a revision; an identical answer does not. The release page shows counts, coverage and private individual context. Coverage divides current responses by the original snapshot's recipient count, both for each target and for the whole release. With several targets, whole-release coverage can exceed 100% because one recipient can answer several targets.

Outcomes and evidence recorded against a linked release appear on its decisions as post-release evidence. They do not change the evidence snapshot that supported the commitment.

## What customers are never shown

Throughout the loop, the public sees only the wording you approved. Accounts, evidence, rationale, declined bets, confidence and internal dates stay in the operator app.

## Public roadmap ETA

Under **Roadmap → Edit, approve or move**, approve the public projection first. **Approve public ETA** then accepts a month (`2027-03`) or quarter (`2027-Q1`). Leave it blank and approve to remove the ETA. This is separate from the private target window. Each change prepares a pending status update for review; publish that draft separately to notify the mapped requests’ followers. Saving the same ETA again creates no new draft.

## Ask how important a vote is

The owner can enable **Vote importance** on a board in Feedback settings, rename the three default labels or add a fourth. Voters may leave it blank, change it with **Save importance**, or clear it. Request cards show private counts at each level and Not specified; each customer counts once. Public visitors see the vote total.

When recording a proxy vote, select a level only if the customer stated it. Inbox/request controls and the private Zendesk sidebar use the board's saved labels. Export individual votes to retain their importance and source attribution. You can use importance levels in a saved prioritisation view. Revenue by importance and Productboard importance move-in remain future work.
