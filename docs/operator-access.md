# Invite a teammate

On an email-enabled copy, go to **Feedback settings → Operators**, enter the
teammate's work email and choose **Invite operator**. Ask them to open the
invitation and confirm sign-in. The list shows **Pending invitation** until they
accept. Use separate browser profiles or contexts for owner and teammate checks.
To remove access, return to **Operators** and remove the teammate. Their
existing sessions, links and keys stop working.

In Penny Dev, mail is suppressed. After the owner finishes first-run setup, stop
dev and start it with `pnpm exec rer dev --as teammate`. Open the new private
`RER_OPEN` link in a separate browser profile. This signs in as the built-in
`teammate@dev.localhost` member. Use it to check local access. To check the
invitation itself, use an email-enabled test installation and a test mailbox.

| Capability | Installation owner | Invited member |
| --- | --- | --- |
| Capture and review feedback, moderate, publish, and manage boards | Yes | Yes |
| Invite or remove other members | Yes | Yes |
| Download the bounded JSON backup and access data operations | Yes | Yes |
| Change saved portal branding or configure the embedded editor | Yes | No |
| Change workspace time and requester quiet hours | Yes | No |
| Use the hosted streaming export | With a native email session | No |
| Hand over installation ownership | Yes, to an active verified successor | No |

Invite people who are trusted with full product operations, requester records and
the bounded backup. An assignment in **My queue** helps a teammate find their
work. It leaves their workspace access unchanged. Penny's full role matrix and
custom-role permissions remain open in [the contract](../CONTRACT.md#ops-001--roles).
