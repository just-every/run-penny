# Make it yours

Penny is not a service you rent. It is source code you own, under the MIT licence, running in your own Cloudflare account. If you want it to work differently, change it. You can do that yourself or with your own coding agent: point it at the source, say what you want and have it verify the result.

This page shows where the common things live and how to keep your changes safe when new versions of Penny arrive.

## Start with configuration

Start with **`src/branding.json`** for the shared business brand.

| Setting | What customers see |
|---|---|
| `name` | The portal name, browser title and sign-in name. |
| `accent` | The brand accent as a six-digit hex colour. Check readability on the public screens. |
| `description` | The one-line description in the portal footer. |
| `submissionGuidance` | Optional public text shared by all boards. It appears on the submission page while posting is open, including before email verification. Use it to say which feedback belongs here and which details to leave out. Omit it or leave it blank to hide it. |

`src/ext/config.ts` reads those defaults and controls the footer credit.
The owner can also change the portal description, accent and mark visibility in
**Feedback settings → Portal branding**. A previously saved portal appearance
takes precedence over source defaults on the portal. The company name and postal
address entered at **Finish setup** supply the business identity in customer
email. Base's setup and confirmation pages use the separate
[`rer-theme.css`](../public/rer-theme.css) palette.

**`src/ext/config.server.ts`** holds server-only choices. It is kept out of the browser, so it can hold addresses safely.

| Setting | What it changes |
|---|---|
| Operator membership | Managed in **Feedback settings → Operators**. Source configuration cannot reinstate a removed operator. |
| `workspaceTimezone` | The initial timezone for installations with no saved choice. Setup uses the browser timezone or `WORKSPACE_TIMEZONE` when provided; the owner changes the saved timezone in Feedback settings. |
| `publicOriginAllowlist` | Initial exact parent origins for public portal embedding; defaults to empty. **Feedback settings → Portal embedding** saves the installation’s current list. |

The `OPERATOR_EMAIL` owner is created during setup. In **Feedback settings → Operators**, any operator can invite an email address and remove peers. The invitee confirms the email link to join with equal product access. Removal immediately revokes sessions, pending links and API keys. Nobody can remove the installation owner or make themselves owner: ownership moves only when the owner leaves and names, in the confirmation, the verified active operator who takes over installation controls. Removing the last usable owner is refused. Penny Dev sends no email, so a local invitation reaches nobody; use `rer dev --as teammate` to work as a second operator locally, and **Test customers (Penny Dev)** to act as a customer.

## Things you change inside the app

You do not need code for these. They live in the operator app, under **Feedback settings**:

- **Operators:** invite people by email, cancel invitations and remove operators.
- **Portal embedding:** save exact allowed parent origins.
- **Private custom fields:** create and edit definitions for accounts, requesters, evidence, requests, decisions, roadmap items and releases; edit typed values on their operator views.
- **Boards and public categories:** create a board, open **Public categories** on its card and add the names customers can see. Set **Category on submission** to **Optional** or **Required**, then save the board. Customers choose it when submitting. Moderators confirm it before publishing, published cards display it, and the portal's **Category** search filter finds matching requests. **Export requests with categories (CSV)** under **Boards** includes the board, parent category and category. It refuses an export above 2,000 requests. The full product archive also carries category data. Use private custom fields for operator-only values.
- **Tags:** create, rename, merge and delete private tags. A release needs at least one of these tags; like every tag, it stays inside the app and never appears on the public updates page or in emails.
- **Quiet hours:** choose a timezone and a quiet period for requester messages at **Finish setup** or under **Workspace time and customer email**. This governs the next eligible send and follows daylight-saving changes. Open the settings again to verify the saved values.

The [Brightpath Physio example](../examples/brightpath-physio/README.md) applies
these options for a four-clinic feedback portal and walks through submission,
search and export with synthetic data.

## Things you change in code

These are all in the source, so they are a short conversation with your agent.

- **Status labels.** The public status names (Open, Under review, Planned, In progress, Shipped, Declined) are set in `src/core/features/portal/ui/public-primitives.tsx`. Renaming a label is simple. Adding a status touches the database and the rules behind it, so it also needs a new forward migration.
- **Email wording.** Penny's emails are plain text assembled in code, not template files. Request updates are built in `src/core/features/notifications/delivery.ts`, release emails in `src/core/features/releases/delivery.ts`, and the requester verification message in `src/core/features/auth/native-service.ts`. Operator sign-in emails come from the bundled mail module under `base/modules/`.
- **Theme.** Change the brand accent in `src/branding.json`. The wider Penny palette (paper, ink, copper, sand) and Inter Tight type stack live in `src/core/ui/brand/tokens.css`. `src/index.css` exposes them as Tailwind tokens. Shared controls live in `src/core/ui/app/`.
- **Anything else.** Pages are TanStack Start routes in `src/routes/`. Features, each with its own routes, services and screens, live in `src/core/features/`. The database is D1 with SQL migrations in `migrations/core/`.

## Rules for changing Penny safely

Your agent is working with these in mind, and it helps to ask for them by name:

- **Keep the public and private boundary.** Never expose accounts, evidence, notes or operator fields on a public page, and keep server secrets out of the browser.
- **Migrate forwards.** Never edit a migration that has already been applied. Change the schema with a new migration, and verify it against existing data. Penny's deploy step refuses a changed migration history.
- **No mock fallbacks.** Missing configuration should fail visibly, naming what is missing. Do not add fake data or silent fallbacks.
- **Remove what you replace.** Delete old code rather than hiding it, and keep files small.
- **Write down what you want to keep.** If there are rules of your own, such as "committing a decision must never publish anything", put them in `.seed/intent.md` if you like. Penny's agent guidance tells your agent to read that file and treat it as binding.

Try the change locally with `rer dev` and walk through the real screens.
Stop it with `rer dev --stop` before verification. Penny fingerprints tracked
files, including documentation, in `sources.lock.json`. Stage new files and
intended edits before refreshing the lock.

```bash
pnpm source:changes   # see what differs from the lock, and confirm it is only your edits
pnpm source:lock      # accept your edits into the lock
pnpm source:check     # verify the refreshed lock
rer verify            # run the repository verification plan
```

Commit your changes together with the updated `sources.lock.json`. The
fresh-clone checks read the committed source. See [Install and deploy](/docs/install).

## How updates arrive

Penny does not come with an update command. When a new version is available, your own agent brings it into your copy, and you stay in control of how.

Your changes belong to you. An update never overwrites your customisations, and the guidance your agent follows says so directly: never regenerate over your fork or discard conflicting work wholesale. A good update looks like this:

1. Read the new version's release notes and what changed in the data model.
2. Prepare the update away from your live deployment, on a branch or a fresh copy.
3. Merge, rebase, reapply your changes or rewrite them. The method is your agent's choice. The outcome is what matters.
4. Refresh the source lock (`pnpm source:changes`, then `pnpm source:lock`), run `pnpm verify`, then try your own customisations in the running app, not only Penny's tests.
5. Keep your applied migration history and take a data export before you deploy. See [Export and restore](/docs/data).
6. Record what changed, what passed and anything left over.

Keep your own work in recognisable places, for example `src/ext/`, so an update has less to untangle. Those folders are conventions that make updates easier. They are not a limit on what you may change, and they are not a promise that updates apply automatically.

If you change Penny deeply, you can still take later improvements. Your agent can read what changed upstream and adapt it to your version.

For what Penny is and does today, see the [overview](/docs).

## Finding and filtering operator records

**Search** in the operator navigation searches request titles/descriptions, evidence wording, decision questions/rationales, roadmap titles/summaries, release titles/bodies, requester names/email addresses and account names. Public visitors cannot use this private search. A result opens its record; list-backed records open a focused record in the existing view.

Operator lists keep search, tags, sort and page in the URL. Request queues also filter moderation, board, public status, linked decision and account, and sort by votes, recent activity or age. Requests and evidence use their direct tags. Decisions inherit linked evidence and active mapped-request tags; roadmap items inherit mapped-request and linked-evidence tags; releases include their subject tags and target context. Accounts inherit tags from their evidence and linked requesters’ requests; requesters inherit tags from their evidence and authored requests. Tag filters never make these private tags public.

Requester records and their fields are available under the requester directory on **Accounts**. Custom fields preserve zero, false, empty text and a cleared value distinctly. An incompatible definition type change is refused while stored values use the old type.
