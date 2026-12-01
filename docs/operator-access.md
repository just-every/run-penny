# Invite a teammate

On an email-enabled copy, go to **Feedback settings → Operators**, enter the
teammate's work email and choose **Invite operator**. Ask them to open the
invitation and confirm sign-in. The list shows **Pending invitation** until they
accept. Use separate browser profiles or contexts for owner and teammate checks.
To remove access, return to **Operators** and remove the teammate. Their
existing sessions, links and keys stop working.

In Penny Dev, finish first-run setup as owner and record an invitation in the
same Operators form. Mail is suppressed. Stop dev and restart it for the email
you invited, for example:

```bash
pnpm exec rer dev --stop
pnpm exec rer dev --as crew-lead@example.test
```

Open the new private `RER_OPEN` link in a separate browser profile. Dev signs in
as the invited local member. For a quick check without creating an invitation,
`--as teammate` uses the built-in `teammate@dev.localhost` member. Use an
email-enabled test installation and a test mailbox to verify email delivery
and confirmation.

| Capability | Installation owner | Invited member |
| --- | --- | --- |
| Capture and review feedback, moderate, publish, and manage boards | Yes | Yes |
| Invite or remove other members | Yes | Yes |
| Download the bounded JSON backup and access data operations | Yes | Yes |
| Change saved portal branding or configure the embedded editor | Yes | No |
| Change workspace time and requester quiet hours | Yes | No |
| Use the hosted streaming export | With email sign-in or `rer signin` when mail is off | No |
| Hand over installation ownership | Yes, to an active verified successor | No |

Invite people who are trusted with full product operations, requester records and
the bounded backup. These invitations create members. Existing admins can also
change workspace time and requester quiet hours. An assignment in **My queue**
helps a teammate find their work. Penny's full role matrix and
custom-role permissions remain open in [the contract](../CONTRACT.md#ops-001--roles).
