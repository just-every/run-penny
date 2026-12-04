import { isDeepStrictEqual } from 'node:util'
import { domainMailIssue } from '@runeditrun/rer/internal/modules/deploy-kit/domain-mail.mjs'
import { refuse } from '@runeditrun/rer/errors'

const mailBindings = ['MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_API_KEY', 'MAIL_RELAY_URL', 'SENDGRID_EVENT_PUBLIC_KEY', 'RESEND_WEBHOOK_SECRET']

function parseGrant(value) {
  try { return JSON.parse(value) }
  catch { throw refuse('MAIL_SEND_EMAIL must be the JSON send_email array from mail.domain.') }
}

// Retries may resupply the same answer. Keep the original private grant,
// including its serialization, and reject changes before planning or uploading.
export function retryDomainMail(saved, supplied) {
  if (saved.MAIL_SEND_EMAIL === undefined) return
  if ((supplied.MAIL_SEND_EMAIL !== undefined && !isDeepStrictEqual(parseGrant(supplied.MAIL_SEND_EMAIL), parseGrant(saved.MAIL_SEND_EMAIL)))
    || ['MAIL_PROVIDER', 'MAIL_FROM'].some(key => supplied[key] !== undefined && supplied[key].trim() !== saved[key])) {
    throw refuse('The mail.domain answer conflicts with the saved grant or sender for this environment. Retry with its saved mail settings.')
  }
  return { MAIL_SEND_EMAIL: saved.MAIL_SEND_EMAIL, MAIL_PROVIDER: saved.MAIL_PROVIDER, MAIL_FROM: saved.MAIL_FROM }
}

// Apply the complete mail.domain answer to the in-memory declaration before rer
// checks sign-in. The upload uses the same resolver and the pin's binding validator.
export function applyDomainMail(declaration, settings) {
  let bindings = declaration.send_email
  let vars = declaration.vars
  if (settings.MAIL_SEND_EMAIL !== undefined) {
    bindings = parseGrant(settings.MAIL_SEND_EMAIL)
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

export function requireOwnerRecipient(declaration, owner) {
  const recipients = declaration.send_email?.[0].allowed_destination_addresses
  if (recipients && !recipients.includes(owner?.trim().toLowerCase())) {
    throw refuse('For owner sign-in, the configured OPERATOR_EMAIL must be an allowed recipient of the mail.domain grant.')
  }
}

// The settings and the version serving traffic must each have exactly the
// approved mail authority. A second send_email binding grants delivery too.
export function verifyDomainMail(active, declaration) {
  const expected = (declaration.send_email ?? []).map(item => ({ type: 'send_email', ...item }))
  for (const bindings of [active?.settings.bindings, active?.version.resources.bindings]) {
    const actual = bindings?.filter(binding => binding.type === 'send_email' || (expected.length > 0 && binding.name === 'EMAIL'))
    if (!isDeepStrictEqual(actual, expected)) throw new Error('domain-mail-scope-mismatch')
    if (!expected.length) continue
    for (const name of ['MAIL_FROM', 'MAIL_PROVIDER']) {
      const matches = bindings.filter(binding => binding.name === name)
      if (matches.length !== 1 || matches[0].type !== 'plain_text' || matches[0].text !== declaration.vars[name]) {
        throw new Error('domain-mail-scope-mismatch')
      }
    }
  }
}
