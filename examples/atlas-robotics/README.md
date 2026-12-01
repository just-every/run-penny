# Atlas Robotics

Atlas Robotics is a fictional 120-person Berlin company shipping autonomous
mobile robots and fleet software for warehouses. Its operations and support
teams need to tell hardware reliability requests apart from warehouse software
integration requests before triage.

## Set up the example

Use a fresh Penny checkout for this example. From its root, apply
[`branding.json`](branding.json) and start the workspace with a fictitious owner.
Use the [pinned-tool recovery steps](../../README.md#run-it-on-your-computer)
if the launcher cannot download its tools.

```bash
cp examples/atlas-robotics/branding.json src/branding.json
npx -y @runeditrun/rer setup --owner-email atlas-owner@example.test
npx -y @runeditrun/rer dev
```

Privately open the link printed by the dev command. In **Finish setup**, use
**Atlas Robotics**, the example postal address **14 Example Street, 10115 Berlin,
Germany** and **Europe/Berlin**. Confirm the setup. The public portal uses Atlas
Robotics in the header and browser title, teal on links and accents, and
warehouse fleet wording on the board and in its footer.

## Configure and try fleet feedback

1. In **Feedback settings → Boards**, create the public **Warehouse robots**
   board with URL name `warehouse-robots`.
2. Under **Public categories**, create **Fleet reliability** and
   **Warehouse integrations** as two top-level choices.
3. Change **Category on submission** from **Off** to **Required** and save the
   board. Atlas needs every requester submission to arrive with a triage
   category. An operator still reviews it before any wording becomes public.
4. Add a test customer, for example **Warehouse operator** at
   `atlas-customer@example.test`. Try to submit **Show dock alignment warnings**
   on **Warehouse robots** with the category blank. Then choose **Fleet
   reliability** and send it for review. Example problem text is “Show a warning
   on the fleet dashboard when a robot takes several attempts to dock.”
5. In **Moderation**, find the request, keep **Fleet reliability**, enter an
   approved display name and select **Approve and publish**. On the portal,
   confirm the request card carries the category. Search for `dock alignment`
   with **Fleet reliability** selected. Switch the filter to **Warehouse
   integrations** to see the empty results.
6. Back under **Feedback settings → Boards**, choose **Export requests with
   categories (CSV)**. The request row should show **Warehouse robots** in
   `board` and **Fleet reliability** in `category`.

The [adaptation guide](../../docs/ADAPTING.md) describes these settings and their
scope. The example uses the seed's branding settings, public categories and
board policy. The generic portal-heading hook is the only new configuration
used here.
