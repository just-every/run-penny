# Brightpath Physio

Brightpath is a fictional physiotherapy group in Leeds with 30 practitioners
across City Centre (10), Headingley (8), Chapel Allerton (7) and Horsforth (5).
Its operations team uses one feedback board to spot where booking, access and
the clinic experience could improve. Use synthetic feedback in this example.
Patients contact their clinic directly for care and appointment changes.

## Set up an example copy

Use a fresh checkout for this trial. From its root, apply the example's public
name, teal accent and patient-facing wording, then follow the
[local setup commands](../../README.md#run-it-on-your-computer).

```bash
cp examples/brightpath-physio/branding.json src/branding.json
npx -y @runeditrun/rer setup --owner-email ops@brightpath-physio.test
npx -y @runeditrun/rer dev
```

Open the private local sign-in link. On **Finish setup**, use **Brightpath
Physio** and a fictional postal address such as **1 Example Square, Leeds,
LS1 1AA, UK**. Set the workspace timezone to **Europe/London**. Enable
requester quiet hours and set them to **18:00–09:00**, the hours when the
shared reception desk is closed. Tick the owner and address confirmation and
press **Finish setup**. Existing owners can make the same change
under **Feedback settings → Workspace time and customer email**. This uses
Penny's saved requester email rule and follows Leeds daylight-saving time.

Under **Feedback settings → Boards**, create the public board **Clinic
experience** (URL name `clinic-experience`). Open **Public categories**
on its board card and create the following top-level categories.

- City Centre
- Headingley
- Chapel Allerton
- Horsforth
- Across all clinics

On the board card set **Category on submission** to **Required** and save
the board. Use these categories only for locations already named publicly.
Keep the normal moderation step so staff review the wording before publication.

## Try an improvement request

1. On the public portal, check the Brightpath name, teal accent and description.
   In **Feedback settings → Test customers (Penny Dev)**, create a synthetic
   customer and open the submission form as them. Check the Brightpath guidance
   above the form.
2. Submit **Add a handrail by the entrance**, describe the access improvement,
   select **Clinic experience** as the board and choose **Headingley** as the
   category. On **Moderation**, confirm the
   assigned category, then **Approve and publish**.
3. Open **Clinic experience** on the public board. Check the category on the
   new row. Choose **Headingley** in the **Category** search filter and click
   **Search**. Choosing **Horsforth** excludes the row.
4. In **Feedback settings → Boards**, download **Export requests with
   categories (CSV)**. The row has board `Clinic experience` and category
   `Headingley`. The full product archive also retains the category and its
   assignment when moving to an empty installation.
5. Reload **Workspace time and customer email** and check that the saved
   London timezone and 18:00–09:00 quiet hours persist. Local dev suppresses
   email, so the local trial checks the saved rule.

To reproduce the example in another checkout, copy the source branding again
and set the timezone and quiet hours on the destination. Those settings belong
to the installation. Use the [product archive](../../docs/data-ownership.md)
to transfer the board, categories and requests. The CSV is a reporting export.
See [Make it yours](../../docs/CUSTOMISE.md) for how to verify and record source
changes in your own copy.
