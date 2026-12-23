# Email and notifications

Penny sends email so that people can sign in and so that the customers who asked for something hear what happened. This page explains how to choose a provider, how to connect delivery events, what requesters are sent and when, and what Penny cannot promise.

## What Penny sends

- **Operator sign-in links.** A single-use link to sign in to the operator app. The sign-in page gives everybody the same answer at once and the link leaves afterwards, so the answer tells nobody who has an account. A link that could not be sent never works, and the Worker logs `Sign-in mail not sent`.
- **Requester verification links.** A single-use link, valid for 30 minutes, that proves a visitor owns their address.
- **Request updates.** An email to followers when you publish a status update on a request, decline it, publish a roadmap status update mapped to it, post a public reply or approve a requester's comment.
- **Private messages to one author.** The reason a post was not approved, when the person or agent deciding chooses to send it, and a question about a missing detail. Both go only to an author who agreed to email about that request, and the author answers by editing it.
- **Release emails.** One email to each eligible recipient when you publish a release.

Messages come from the sender address RER supplies for Managed hosting, or the verified sender you configure for your own provider, with automatic-mail headers when using SendGrid or Resend. Penny has no inbound mail route, so a reply to one of its emails creates nothing: no comment, no request, no evidence. Sign-in and verification both depend on email, so set it up before you deploy.

## Choose a provider

### Managed Penny

**RER provides Managed Penny's email.** You need no email provider account, sender verification or API key entry. RER fills and hides these settings during Managed configuration:

| Variable | Supplied by RER |
|---|---|
| `MAIL_PROVIDER` | `rer`. |
| `MAIL_FROM` | RER's verified application sender. |
| `MAIL_RELAY_URL` | RER's managed mail relay endpoint. |
| `MAIL_API_KEY` | A private credential for this installation and environment, issued by RER. |

Penny uses Base's relay adapter from pinned rer 0.2.22. It sends the recipient, subject and message body to RER over authenticated HTTPS. RER supplies the sender and forwards the message to its provider; the upstream provider key never reaches Penny or its build. Replies go to the owner's verified account email, but create no record in Penny.

#### Customer posting on Run Edit Run hosting

The relay mails only the Business owner's verified address. That is the hosting's rule for every Business tool, not
a setting, and it applies to Cloudflare Email Sending through `mail.domain` too: Run Edit Run gives a Business tool
only `recipients: "owner"`. Another operator gets no sign-in link there, and Penny refuses an invitation with
`teammate_mail_off` instead of recording one that cannot arrive. Penny also cannot send a customer a verification link. On this hosting, and
wherever Penny's email is off, customers post with a **return link** instead (`/health` reports
`customerPosting: "return_link"`; it is `"email"` where Penny can email customers):

- the customer gives a display name and can then submit, vote and comment; nothing is emailed to them or anyone else;
- Penny shows them a private link back to their feedback (`/portal/feedback/activity#key=…`) and keeps it in their
  browser; opening it in another browser shows their posts and their review state;
- every post waits for your review under Moderation before anything is public, as every customer post does; the
  customer's address shows as "No email · posted with a return link";
- following a request for email updates is not offered to them, since Penny has no address to mail;
- creating return links is rate limited per network address (five an hour), on top of the usual posting limits;
- Google or GitHub sign-in for requesters, if you turn it on, still works beside it.

Where Penny can email customers, they verify their email as before and return links are off.

Production and preview share an allowance of 20 messages per minute, 200 per hour and 1,000 per day per installation. Valid attempts count even if the provider fails. RER checks paid Managed access and active hosting on every send. A rate limit, unavailable configuration or revoked credential remains a visible delivery failure under Penny's normal delivery policy; Penny does not switch providers.

RER manages credential rotation and revocation. After rotation, build and publish again to bind the new credential; an ordinary configuration save preserves the existing credential and does not revive a revoked one. Disconnecting or ending hosting revokes access. Scheduled cancellation retains mail through the paid period. These source/configuration details do not establish a hosted installation or inbox delivery.

### Free and Assisted hosting

The choices remain **SendGrid**, **Resend** or **set up later**. With your own provider, you pick one explicitly: Penny never falls back from one provider to the other.

| Variable | What it does |
|---|---|
| `MAIL_PROVIDER` | `sendgrid`, `resend` or `later` (email actions unavailable). `rer deploy` refuses `later`, because the owner could not sign in. |
| `MAIL_FROM` | Required with SendGrid or Resend: the sender address verified with your selected provider; not used with `later`. |
| `MAIL_API_KEY` | Required secret with SendGrid or Resend: your provider's API key; not used with `later`. |

`MAIL_PROVIDER` and `MAIL_FROM` are configuration rather than credentials.
`MAIL_API_KEY` is private, including the installation credential RER supplies for
Managed hosting. The matching event-verification setting below is optional for
sending mail; Resend's webhook secret must also stay private.

Penny sends only through the provider you name, so the key must belong to that provider. `MAIL_API_KEY` is the same name RER uses for Managed mail; older `SENDGRID_API_KEY` and `RESEND_API_KEY` settings are refused, so rename them when you upgrade. Set these as described in [Install and deploy](/docs/install). If the provider, key or sender is missing, deployed sign-in and requester verification say that email delivery is unavailable. Visitors can still read your public pages.

### Cloudflare Email Sending

Penny can use the keyless `EMAIL` Worker binding when deployed on your
company’s Cloudflare account with rer 0.2.184 or later. Connect the account
that holds the company’s active zone and grant Email Sending scope. Sending
to customer addresses that Cloudflare has not verified requires Workers Paid.

For a Business, call `rer business call mail.domain --args-file domain.json --json`
with an owned 0600 JSON file. Supply the standing Cloudflare `grant_id`, the
domain in `name`, and the list of addresses on that domain in `senders`.
`recipients` is `"owner"`: Run Edit Run refuses `"anyone"` for every Business tool, so customers cannot
verify by email with this binding (see [customer posting](#customer-posting-on-run-edit-run-hosting)).
Once the tool answers `ready`,
put its `MAIL_PROVIDER` and `MAIL_FROM` settings in the owned
0600 deploy env file. Add `MAIL_SEND_EMAIL` with the exact
`binding.wrangler.send_email` array serialized as one line of JSON. Keep the
sender and recipient restrictions from the answer. Run
`rer deploy --answers company.json --env-file deploy.env`. Use the postal
address published on the company website in `company.address`. If the site
omits it, ask for that address once before enabling subscriber updates.

A retry for the same `--environment` can reuse the saved binding and settings
with fresh account credentials. Supplying a different grant or sender stops
the retry before the build. Use `rer deploy --dry-run` to build the plan
locally. A restricted grant must include the configured owner for sign-in.
If it excludes the owner, the dry run stops before building. To verify a
deployed installation:

1. Compare the active Worker's `EMAIL` binding with the ready answer. Check
   every allowed sender, including `MAIL_FROM`. An unrestricted binding (one
   you set up on your own account outside a Business) has neither
   `destination_address` nor `allowed_destination_addresses`. For
   restricted delivery, check the exact destination list and
   confirm the owner can receive sign-in links. Run `npm run deploy:health`
   for the same environment. It checks every Email Sending binding and the
   configured sender in both script settings and the version serving traffic
   against that environment’s saved approval.
2. Sign in as the native owner. In **Feedback settings → Email identity and
   postal address**, choose **Send test to my operator email**. Open the
   message in the owner's controlled inbox, check the sender, then confirm receipt.
3. In a signed-out window, use **Submit feedback** with a second controlled
   mailbox that belongs to a non-owner. Open its verification message, check
   the sender, follow the link and finish the submission. Claim general
   customer mail only after the unrestricted binding check and both journeys
   succeed. A restricted install proves delivery only within its allowed list.

### Mail off (`MAIL_PROVIDER=none`)

For a hosted install that has no mail provider yet, such as a Business set up by an outside agent, deploy with `MAIL_PROVIDER=none`. No `MAIL_FROM` or `MAIL_API_KEY` is needed or accepted. Penny sends nothing: requester updates, release emails and decision reviews fail with the reason `mail_off`, and email sign-in and requester verification say delivery is unavailable. Public pages stay readable. The owner claims Penny with the setup token as usual, and signs in again with `rer signin` from the checkout that deployed it: it prints a one-time link for the owner, good for 15 minutes.

### On your computer

Locally you need none of this. Penny Dev sends no email at all: there is no outbox, no captured message and no printed link. A customer therefore cannot verify an address locally, and the public **Submit feedback** page says so.

To do the customer jobs locally (submit, vote, follow and comment), sign in as an operator, open **Feedback settings → Test customers (Penny Dev)**, enter a display name and email, and press **Add and open the board as them**. Penny records that address as verified and opens the public board in the same browser, signed in as that customer; your operator session stays signed in, so you can approve their feedback, map it to the roadmap and publish a release from the operator app. Deployed copies never show this section: there, customers verify by email. Delivery counts in Penny Dev read “not emailed (local)”, because nobody receives the messages.

`pnpm run operations -- check --profile owner-sendgrid` (or `owner-resend`, `owner-later`) checks the selected owner-account inputs offline. These profiles do not provision Managed mail or prove delivery.

## Delivery events and suppression

The callback setup below applies to your own SendGrid or Resend account. Managed relay acceptance does not establish delivery-event forwarding to Penny. Do not configure a personal provider webhook for RER-provided mail.

Providers can tell Penny when a message bounces or is marked as spam. Penny listens at:

```
https://your-address/api/public/mail/events
```

Only signed callbacks are accepted, so give Penny the provider's verification key.

| Provider | Set up in the provider | Set in Penny |
|---|---|---|
| SendGrid | Turn on the signed Event Webhook for the URL above, with bounce and spam-report events enabled. | `SENDGRID_EVENT_PUBLIC_KEY`, the webhook's base64 P-256 public key. |
| Resend | Add a webhook for the URL above. | `RESEND_WEBHOOK_SECRET`, its signing secret. |

Add the matching variable to your deploy environment. Uploading the key does not register the webhook, so create the webhook in the provider yourself. Without the key, the endpoint answers 503 and the provider can retry.

A hard bounce or a spam complaint stops further Penny email to that address until the requester verifies it again. A spam complaint is also [a stop for the whole company](#a-stop-counts-for-the-whole-company), so notifications stay off until the person turns email on again. A soft bounce marks just that message failed and suppresses nothing. Only events that Penny can match to a message it recorded sending to that exact address can suppress an address.

One gap remains: SendGrid bounces that arrive later without a message ID are rejected, so Penny cannot suppress on them. Review SendGrid's own suppression lists as well.

## What requesters are sent, and when

Customers choose to hear from you. A requester becomes eligible for email by following a request, ticking **Email me updates** when they vote or submit, or subscribing to every release from Updates after verifying their address. Votes alone grant nothing, and an address an operator types in grants nothing.

**Postal address.** Penny records `MAIL_PHYSICAL_ADDRESS` at first run when supplied. With rer 0.2.180 or later, the deployment can fill this binding from the company profile's address. Requester updates, private review notices, weekly summaries and release emails wait for a business postal address before sending. Queued mail resumes after the address is saved in **Feedback settings → Email identity and postal address**, subject to permission, quiet hours and provider availability. Sign-in, verification and operator mail can send independently.

**Request updates are batched.** When something email-worthy happens on a request, Penny starts a one-minute window for that requester and request. Everything that happens inside the window goes out as one message, and later events never extend the window.

**Quiet hours apply.** The workspace timezone is set at first run and can be changed in **Feedback settings → Workspace time and customer email**. Requester quiet hours default to 20:00–08:00 in that timezone. The owner can choose different start and end hours or turn quiet hours off. Each send checks the current choice, including daylight-saving changes. Older installations ask the owner to confirm the timezone once.

**Release emails** have their own schedule. They are not batched. They go out straight away outside your configured quiet hours; ones published during quiet hours wait until those hours end. With quiet hours off, they become due immediately. If a follower's request updates are still being batched when a release email goes to them, the batch is sent first, in the same minute, so the release never arrives before the news that led to it.

Every link in these emails is a full address on your deployment, so it opens from any mail client. Private tags never appear in them.

**Penny checks again before every send.** Just before a message goes out, it confirms that the request is still public, the requester still has permission, they have not muted it and their address is not suppressed. Anything that no longer qualifies is dropped. Held comments, internal notes, internal boards and unpublished requests notify nobody. A roadmap move you have not published as a status update notifies nobody either.

Publishing queues the send immediately. A Queue consumer sends eligible mail, including the one-minute request batch, without waiting for a new Cloudflare Cron schedule to start. The minute Cron is the backstop for a failed Queue handoff. Approved comments are emailed to other eligible followers; their author does not receive their own comment as a public reply.

### Unsubscribing

Every requester email carries a link to unsubscribe from all requester email, and request updates also carry a link to mute just that request. The links work without signing in. Opening the link shows a confirmation, so mail scanners cannot unsubscribe anyone by accident. Hosted HTTPS messages support one-click unsubscribe in mail apps. Any notification's global unsubscribe link also withdraws the address's all-release subscription; “Mute this request” retains that subscription. Requesters can change preferences on **Your feedback** and their release subscription on Updates. Muting and unsubscribing remove no votes, requests, follows or portal access.

### A stop counts for the whole company

Someone who stops all email here has told your company, not only Penny. The unsubscribe link for all requester email, turning off all email on **Your feedback**, an unsubscribe or a spam report from your mail provider, and a refusal from the company's mail relay all count. Muting one request, or turning off only the weekly summary or the Updates subscription, does not: that stays a choice inside Penny.

- **Through RER's mail relay**, Penny passes each stop on within about a minute, tries again if the relay does not answer, and asks the relay before each letter whether the person said stop to another of your tools. If the relay names somebody in a form Penny cannot read, the letter is held and the delivery says so.
- **With your own mail provider**, your agent carries stops between your tools with `penny.stops.read` and `penny.stops.take`. [For agents](AGENTS.md#somebody-says-stop) explains the round.

A stop said again later is passed on again, because the person may have said yes to another tool in between. A letter that was already queued is held too. The request's delivery list and the notifications list then say when and where the person said stop, and that nothing was sent. Sign-in and verification links still go, because the person asks for them.

When the owner [joins two records of one person](DATA.md#two-records-of-one-person), a stop of either holds for both.

Only the person can lift their stop: they turn email on again in **Your feedback**. A stop that reaches Penny late, said before they last chose email on a request, subscribed to Updates or the weekly summary or turned email on, changes nothing. The relay keeps its own stop, so it can still refuse a letter after that; Penny says so on the delivery.

## Decision review reminders

A decision owner receives one email when a committed decision first becomes review due, plus an in-app notification that stays until dismissed. Operator review email has no requester quiet hours. Another reminder requires a new review schedule; two Cron passes do not create two reminders. Complete a review with a note and a new date or a decision revision. A local copy records the reminder without emailing it; live Cron execution and inbox delivery still need the owner's installation proof.

## When something goes wrong

- **A known rejection or rate limit** from the provider is retried up to five more times, at 1, 2, 4, 8 and 16 minutes, then the message is marked failed.
- **Once a provider accepts a message,** Penny never sends it again.
- **An ambiguous result** is never retried automatically. If Penny cannot tell whether the provider accepted a message, for example after a network error or a timeout, it records the result as unknown and stops. SendGrid offers no protection against duplicates for these sends, so resending could email a customer twice.

Open **Feedback settings** in the operator app and look under **Requester email delivery**. Messages with an unknown or failed result are listed there with their provider, attempt count and message ID. For an unknown result, check your provider’s activity log, or ask RER to reconcile a Managed relay send, before you decide what to do. A release page shows delivery counts for that release.

## Test the sender

In **Feedback settings → Email identity and postal address**, select **Send test to my operator email**. Penny sends one message through the configured provider to the signed-in owner's address. The result reports provider acceptance or refusal. Confirm receipt before saving the tested identity. The managed relay supplies its own sender.

Agents with an owner session can POST the proposed `companyName`, `postalAddress`, `senderName`, `fromAddress` and `replyTo` to `/api/operator/settings/mail/test` on the same origin. Read `accepted` and `result` in the response. Use `null` for an empty `replyTo`. The route takes the recipient from the session.

## Honest limits

- **Provider acceptance is not inbox delivery.** "Accepted" means the provider took the message. Penny cannot see whether it reached an inbox.
- **Local copies send nothing.** Penny Dev records what it would send but emails nobody. It does not test a provider, your sender verification or your domain's reputation.
- **There is no exactly-once guarantee.** Penny records each send durably and avoids repeats where it can, but it does not claim a message is delivered once and only once.
- **Check your live deployment yourself.** Send a real verification link to an address you control and watch the first notification arrive. With your own provider, also confirm your sender is verified. Managed stage validation and inbox proof remain separate from this source change.

## Merge notices

In a request’s controls, enter the canonical request’s slug and choose **Review merge**. The preview counts eligible subscribers from the duplicate who do not already follow the canonical request. **Notify subscribers about this merge** starts checked; untick it for a silent merge. The notice names and links the canonical request, and the duplicate’s subscribers follow that request after merging. If the canonical request is private, the notice waits until it is published on a public board. Current permission, suppression, mutes, quiet hours and unsubscribe are checked before sending. Unmerge sends no notice and cancels any unsent notice for that merge.

## Capturing forwarded customer email

The owner can configure a dedicated capture address and exact sender-domain
allowlist in **Feedback settings → Email identity and postal address**. The
allowlist starts empty; current operators are admitted only with aligned DMARC.
The address must differ from the deployment sender, tested notification sender
and monitored reply-to. Saving a conflicting reply-to is also refused.

Route this address to the Worker's `email()` handler using Cloudflare Email
Routing. There is no HTTP inbound-parse endpoint. The handler requires a single
receiving-platform Authentication-Results field with aligned DMARC and a
Message-ID. Missing, duplicate, malformed or unaligned results fail closed.
Forwarded headers are attribution only: they never authorize a sender. Gmail
forwarded blocks and Outlook header blocks recover the original sender; a direct
or BCC copy without one is attributed to the admitted sender and marked “not
forwarded”. No mail is sent or bounced by capture. Notification replies and mail
from Penny's senders or reply-to are refused.

Attachments use the existing private evidence store and `seed.json` type,
per-file and total-byte limits. A refused attachment leaves a visible limit note
on the created item. Oversize messages are refused before parsing. Refusals retain
only reason counts in owner settings, never sender, subject or body.

Capture configuration, domains and SHA-256 Message-ID digests join the portable
archive. Digests have no foreign key to evidence: deleting or erasing an item
cannot let an old message resurrect it. Restore copies records and files without
reprocessing mail or sending anything. Erasure of an identified requester removes
their captured evidence and attribution; ambiguous copies retain the existing
explicit erasure hold. Domain entries contain no personal addresses. Original
Message-IDs are not retained.

No live route, domain or mail provider was used to qualify this feature. Tests
invoke the platform email door with synthetic provider-edge messages. Hosted
routing and actual receiver authentication headers remain the owner's setup and
acceptance step, **NOT RUN**. Future AI-006 connector or mail reply drafts require
explicit operator editing and sending, never auto-send, and a fresh private-value
check before publication.


When owner-enabled sensitive-evidence rules are active, email excerpts use the
same pre-storage redaction function as operator evidence. Stable markers name
the kind and never contain its original value. Sender attribution remains
separate identity data under normal erasure custody. Binary attachments are not
rewritten. See [data ownership](data-ownership.md) for reapplication limits.

Captured email provenance includes “Forwarded by <admitted sender>” from the admitted-sender
provenance field, which travels with product archives and the evidence erasure census.
A body From address is shown as “Sender stated in forward”; it is not a verified
identity. Gmail/Outlook-style multipart forwards may carry threading headers.
Threaded mail without a recoverable forward, automated mail and forwards naming
Penny's own sender remain refused. Hosted admission still needs a receipt confirming
Cloudflare's Authentication-Results header; HTML-only mail is refused.

Apply additive migration `0091_email_capture_provenance.sql` through `rer setup`
or the existing hosted deployment path. Earlier evidence keeps unknown (null)
admitted-sender provenance; do not infer a forwarder from its body. Retain the
expanded schema on source rollback. No provider configuration changes are needed.
