# Adapting Penny

Start with the [local setup in README](../README.md#run-it-on-your-computer).
Use the application address from `RER_READY` for the feedback portal and
operator workspace. The [Atlas Robotics example](../examples/atlas-robotics/README.md)
gives a source configuration and a walkthrough you can follow in a fresh checkout.

## Public identity

Set the installation defaults in [`src/branding.json`](../src/branding.json).
Restart `rer dev` after changing source. Run `rer build` when you need
fresh production assets for local verification.

| Setting | Customer-facing use |
| --- | --- |
| `name` | Portal header, browser title and feedback intro attribution. |
| `accent` | Default portal accent. Use a readable, dark six-digit hex colour. |
| `feedbackHeading` | Optional main heading on `/` and `/portal/feedback`. Older branding files can omit it to keep “What should we improve?” |
| `description` | Default description in the portal footer. |
| `logo` | Use `penny-mark` to show the coin beside the portal name or `none` to use the name alone. |

The installation owner can also edit **Feedback settings → Portal branding**.
Saved description, accent and show-logo settings take precedence on the portal.
If a restored or existing workspace already has them, update them there to
match your source defaults. Set the company name customers see in mail during
**Finish setup**, or later in **Feedback settings → Email identity and postal
address**. The stock run-site help and marketing copy and the Base sign-in and
setup theme have their own inputs. See [Authoring Penny](AUTHORING.md) and
[Working on Penny](../AGENTS.md).

## Board categories and intake

1. Open **Feedback settings → Boards** (`/app/settings#settings-boards`).
   Create a **Public** board using your business's name for the feedback area.
2. In that board, expand **Public categories**, enter a name and select
   **Create category**. Add the choices your customers can recognise.
3. Under **Category on submission**, choose **Optional** or **Required** and
   select **Save board**. **Off** is the default on a new board. **Required**
   applies to new requester submissions. Operators can assign or correct the
   public category during moderation.
4. In development, open
   **Feedback settings → Test customers (Penny Dev)**
   (`/app/settings#settings-test-customers`), add a test customer with a
   fictitious address and submit feedback on the selected board. Review it
   under **Moderation** and approve wording safe to publish.
5. Find the category on the published card and detail page. In
   **Search feedback**, use the **Category** selector and press **Search**.
   You can combine it with a text or status filter. Keep public category
   labels suitable for customers. For internal classification, use **Private
   tags** or **Private custom fields** in Feedback settings.
6. As an operator, go back to **Boards** and select
   **Export requests with categories (CSV)**. Check the `board`,
   `parent_category` and `category` columns. The CSV includes private
   requests and is limited to 2,000 rows. Use it for analysis. To restore
   requests, category assignments and board settings in another Penny
   installation, use the [product archive](data-ownership.md). The heading
   and other source defaults travel with your code. [API and data limits](API.md).

Use [the author guide](AUTHORING.md) for source verification and custody when
committing changes to your own edition. Board and category configuration is
stored with the installation. It is applied through settings on a fresh
workspace and travels with a portable archive on an existing workspace.
