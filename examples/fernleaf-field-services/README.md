# Fernleaf Field Services

Fernleaf is a fictional 40-person grounds-maintenance company in Portland,
Oregon. Its Westside Grounds crew handles weekly mowing and pruning, its Eastside
Irrigation crew handles sprinkler checks and repairs, and its Seasonal Projects
crew handles leaf cleanup, planting and storm debris. Office manager Morgan
Reed is the installation owner. Eastside lead Casey Nguyen is a member and
reviews incoming irrigation requests.

## Apply the example

1. In a business checkout, copy [branding.json](branding.json) to
   `src/branding.json` before build. It supplies the name and default portal
   appearance. The portal uses the copy's brand even when it has no saved
   branding. On an existing workspace, also save the example description and
   color in **Feedback settings → Portal branding** and clear **Show Penny
   logo** so saved appearance agrees with the source. Check the portal title,
   header and footer at `/portal/feedback`. The **Company name** and **Business
   postal address** in first-run setup identify the sender in customer updates.
   For this fictional example use Fernleaf Field Services and 1400 Example Way,
   Portland, OR 97201. Use a verified business address for actual mail.
2. In **Feedback settings → Boards**, create the public board **Grounds
   service** with URL name `grounds-service`. Add a category called
   **Irrigation and drainage**, then set **Category on submission** to
   **Required** and save the board. Use public descriptions of service issues
   so a submitted request can be reviewed and published without exposing a
   customer's address or access codes.
3. In first-run setup or **Feedback settings → Workspace time and customer
   email**, select `America/Los_Angeles` and set requester quiet hours to
   **18:00–07:00**. The office closes at six and checks overnight requests before
   crews start at seven. The window follows local daylight saving time.

All three changes use existing settings and source configuration. The example
lives here until you choose to apply it in a business checkout. A saved portal
description, color and logo preference travel with the data. Keep the source
brand with the business revision because the portal name comes from source.

## Check the workflow

1. In Penny Dev, use **Feedback settings → Test customers (Penny Dev)** to open
   the submission form as a test requester. Choose **Grounds service**, select
   **Irrigation and drainage**, and submit **Check sprinkler overspray near
   sidewalks**. Try before selecting the category to check required intake.
2. In **Moderation**, approve customer-safe wording and retain the category.
   Check the category on the public list and detail. Search for `sprinkler`,
   then filter by the board and category. In **Feedback settings → Boards**,
   download the request CSV and locate the same row and category.
3. Invite Casey at `casey@fernleaf.example` and follow the separate-browser
   [Penny Dev sign-in procedure](../../docs/operator-access.md). Have Casey
   review the request and confirm that portal branding and workspace time are
   read-only. Casey has full product access, including publication and bounded
   backups, so invite only crew leads you trust with those actions.
4. Take the [streaming archive and journal](../../docs/data-ownership.md#choose-a-format).
   Restore them into a fresh copy of the same business revision before setup.
   Claim a destination owner and verify the prefilled business details during
   first-run setup. Set `America/Los_Angeles` and **18:00–07:00** again. The
   workspace clock belongs to the installation. Compare the request and
   category, portal appearance and quiet hours. Reinvite Casey.
5. Start from the exact tag or commit recorded for your business copy and
   follow the [upgrade rehearsal](../../docs/downstream-upgrades.md). Repeat
   the same readback after the release's migrations run.

The archive and journal, private settings and operator browser profiles stay
outside source control.
