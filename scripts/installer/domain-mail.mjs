import { isDeepStrictEqual } from 'node:util'
import { domainMailIssue } from '@runeditrun/rer/internal/modules/deploy-kit/domain-mail.mjs'
import { refuse } from '@runeditrun/rer/errors'

const mailBindings = ['MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_API_KEY', 'MAIL_RELAY_URL', 'SENDGRID_EVENT_PUBLIC_KEY', 'RESEND_WEBHOOK_SECRET']

// Apply the complete mail.domain answer to the in-memory declaration before rer
// checks sign-in. The upload uses the same resolver and the pin's binding validator.
export function applyDomainMail(declaration, settings) {
  let bindings = declaration.send_email
  let vars = declaration.vars
  if (settings.MAIL_SEND_EMAIL !== undefined) {
    try { bindings = JSON.parse(settings.MAIL_SEND_EMAIL) }
    catch { throw refuse('MAIL_SEND_EMAIL must be the JSON send_email array from mail.domain.') }
    vars = { ...vars, MAIL_PROVIDER: settings.MAIL_PROVIDER?.trim(), MAIL_FROM: settings.MAIL_FROM?.trim() }
    if (declaration.send_email !== undefined && (!isDeepStrictEqual(bindings, declaration.send_email)
      || vars.MAIL_PROVIDER !== declaration.vars?.MAIL_PROVIDER || vars.MAIL_FROM !== declaration.vars?.MAIL_FROM)) {
      throw refuse('The mail.domain answer conflicts with the binding or sender in deploy.json.')
    }
  }
  if (bindings === undefined && vars?.MAIL_PROVIDER !== 'cloudflare') return
  const issue = domainMailIssue(bindings, vars)
  if (issue || bindings === undefined) throw refuse(issue ?? 'Supply the EMAIL binding from mail.domain.')
  declaration.send_email = bindings
  declaration.vars = vars
  declaration.secrets = declaration.secrets.filter(item => !mailBindings.includes(item.binding))
  return { MAIL_PROVIDER: vars.MAIL_PROVIDER, MAIL_FROM: vars.MAIL_FROM }
}

// The kit compares the requested fields. An extra destination restriction on
// a binding requested for anyone also changes who can receive sign-in links.
export function verifyDomainMail(bindings, requested) {
  const actual = bindings?.filter(binding => binding.name === 'EMAIL')
  if (!isDeepStrictEqual(actual, requested.map(item => ({ type: 'send_email', ...item })))) {
    throw new Error('domain-mail-scope-mismatch')
  }
}
