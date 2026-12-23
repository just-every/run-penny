import type { MailSender } from '../../../../base/modules/operator-auth/index.mjs'
import type { PennyRuntime } from '@/core/app/runtime'
import { escapeHtml } from '@/core/shared/html'
import { companyName } from '../settings/company-name'

// Base composes these templates before handing them to the sender. A name slot
// keeps its 80-character configuration limit independent of the saved company
// name, and resolves invitations after a Business rename commits.
export const operatorMailName = '{company name}'

export function brandedOperatorMail(runtime: PennyRuntime, sender?: MailSender): MailSender | undefined {
  if (!sender) return undefined
  // Penny's mail copy does not know the message kind, and the mail audit allows
  // one attempt per message, so Base's second try without it could never leave.
  return { send: async ({ kind: _kind, ...message }) => {
    const name = await companyName(runtime)
    return sender.send({
      ...message,
      subject: message.subject.replaceAll(operatorMailName, () => name),
      text: message.text.replaceAll(operatorMailName, () => name),
      html: message.html?.replaceAll(operatorMailName, () => escapeHtml(name)),
    })
  } }
}
