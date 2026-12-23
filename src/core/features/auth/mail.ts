import {mailIdentity,identityHeaders} from '../settings/mail-identity'
import { linkedCompanyName } from '../settings/company-name'
import { RELAY_STOPS } from '../notifications/company-stops'
import { createMailSender, type NotificationMessage, type PennyMailSender } from '../../../base-mail'
import type { AuthHooks } from '../../../../base/modules/operator-auth/index.mjs'
import type { PennyRuntime } from '@/core/app/runtime'

/** What the relay may send to somebody who said stop: a sign-in link, or an answer to what they just did.
 * Mail without a kind is a letter, and the relay refuses it for them. */
export type MailKind = 'auth' | 'transactional'
/** Base's sender has no field for the kind and keeps the relay's answer to itself. */
function relayMail(apiKey: string, relayUrl: string, kind?: MailKind): PennyMailSender {
  return {send: async message => {
    let refusal: string | undefined
    const sender = createMailSender({provider:'rer',mode:'production',apiKey,relayUrl},{fetch: async (input, init) => {
      const response = await fetch(input, kind ? {...init, body: JSON.stringify({...JSON.parse(String(init?.body)), kind})} : init)
      if (response.status >= 400 && response.status < 500) {
        const answer = await response.clone().json().catch(() => null) as {error?: unknown; code?: unknown} | null
        refusal = RELAY_STOPS.find(code => code === answer?.error || code === answer?.code)
      }
      return response
    }})
    const result = await sender.send(message)
    return refusal && result.status === 'rejected' ? {...result, code: refusal} : result
  }}
}

/** Shared Base owns all provider serialization, validation and transport. */
export function providerMail(runtime: PennyRuntime, kind?: MailKind): PennyMailSender | undefined {
  const { mailFrom, mailProvider, mailApiKey, mailRelayUrl } = runtime.configuration
  if (!mailFrom) return undefined
  if (suppressesMail(runtime)) {
    return createMailSender({provider:'development',mode:'development'})
  }
  if (mailProvider === 'cloudflare') {
    const { EMAIL } = runtime.bindings
    if (typeof EMAIL?.send !== 'function') return undefined
    return createMailSender({provider:'cloudflare',mode:'production'},{EMAIL})
  }
  if (mailProvider === 'rer' && mailApiKey && mailRelayUrl) {
    return relayMail(mailApiKey, mailRelayUrl, kind)
  }
  if ((mailProvider !== 'sendgrid' && mailProvider !== 'resend') || !mailApiKey) return undefined
  return createMailSender({ provider: mailProvider, mode: 'production', apiKey: mailApiKey })
}
export function authMail(runtime:PennyRuntime,kind?:MailKind):PennyMailSender|undefined {
 const sender=providerMail(runtime,kind)
 return sender?{send:async message=>{
  const identity=await mailIdentity(runtime)
  const name=identity?.companyName??await linkedCompanyName(runtime)
  return sender.send({...message,...identityHeaders(identity,message.from,name)})
 }}:undefined
}
/** Why no message can be sent: mail was turned off on purpose (MAIL_PROVIDER=none) or never configured. */
export function mailMissingReason(runtime: PennyRuntime): 'mail_off' | 'mail_configuration_missing' { return runtime.configuration.mailOff ? 'mail_off' : 'mail_configuration_missing' }
export function mailReady(runtime: PennyRuntime): boolean { return authMail(runtime) !== undefined }
/** Whether Penny can email a customer a verification link, which submitting, voting, following and comments need
 * unless the customer signs in with Google or GitHub. The Run Edit Run relay (MAIL_PROVIDER=rer) mails only the
 * Business owner's verified address, by design, so on that hosting it is `owner_only`. Mail off or not configured is
 * `unavailable`. */
export type CustomerMail = 'ready' | 'owner_only' | 'unavailable'
export function customerMail(runtime: PennyRuntime): CustomerMail {
  if (!mailReady(runtime)) return 'unavailable'
  return runtime.configuration.mailProvider === 'rer' && !suppressesMail(runtime) ? 'owner_only' : 'ready'
}
function isOwnerAddress(runtime: PennyRuntime, email: string): boolean {
  return email.trim().toLowerCase() === runtime.configuration.ownerEmail?.trim().toLowerCase()
}
/** The relay refused this message because it mails only the owner: retrying can never deliver it. */
export function relayOwnerOnlyRefusal(runtime: PennyRuntime, status: string, to: string): boolean {
  return status === 'rejected' && customerMail(runtime) === 'owner_only' && !isOwnerAddress(runtime, to)
}
/** Where mail reaches only the owner, any other operator's address is answered like an unknown one: no link, no send. */
export function operatorMailHooks(runtime: PennyRuntime): AuthHooks {
  if (customerMail(runtime) !== 'owner_only') return {}
  const reaches = ({ email }: { email: string }) => isOwnerAddress(runtime, email)
  return { beforeMagicLink: reaches, mailReaches: reaches }
}
/** Whether an operator other than the owner can be mailed, which an invitation needs. */
export function teamMail(runtime: PennyRuntime): boolean {
  return customerMail(runtime) === 'ready'
}
export function mailTransport(runtime: PennyRuntime): string {
  if (!mailReady(runtime)) return 'unavailable'
  return suppressesMail(runtime) ? 'development' : runtime.configuration.mailProvider!
}

/** Mail never leaves a local development session or throwaway demo. */
function suppressesMail(runtime: PennyRuntime): boolean {
  const { demo, environment, appOrigin } = runtime.configuration
  return demo || environment === 'local' && Boolean(appOrigin && new URL(appOrigin).protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(new URL(appOrigin).hostname))
}

/** One-click mail headers require HTTPS. */
export function mailUnsubscribe(runtime: PennyRuntime, url: string): NotificationMessage['unsubscribe'] {
  return suppressesMail(runtime) ? undefined : {url,oneClick:true}
}
