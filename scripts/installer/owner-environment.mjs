import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ownerWorkerName } from '@runeditrun/rer/modules/deploy-kit/owner'
import { refuse } from '@runeditrun/rer/errors'

const domainSettings = ['MAIL_PROVIDER', 'MAIL_FROM']
const otherMailInputs = ['MAIL_API_KEY', 'MAIL_RELAY_URL', 'SENDGRID_EVENT_PUBLIC_KEY', 'RESEND_WEBHOOK_SECRET']

function domainMailSettings(declaration) {
  const vars = declaration.vars ?? {}
  if (declaration.send_email === undefined && vars.MAIL_PROVIDER !== 'cloudflare') return
  if (!Array.isArray(declaration.send_email) || !declaration.send_email.some(binding => binding?.name === 'EMAIL')) {
    throw refuse('Set deploy.json send_email to the EMAIL Worker binding from mail.domain.')
  }
  if (vars.MAIL_PROVIDER !== 'cloudflare' || typeof vars.MAIL_FROM !== 'string' || !vars.MAIL_FROM.trim()) {
    throw refuse('Set deploy.json vars.MAIL_PROVIDER and vars.MAIL_FROM to the settings from mail.domain.')
  }
  // The selected Worker binding uses the two public settings from the same answer.
  declaration.secrets = declaration.secrets.filter(item => ![...domainSettings, ...otherMailInputs].includes(item.binding))
  return { MAIL_PROVIDER: vars.MAIL_PROVIDER, MAIL_FROM: vars.MAIL_FROM }
}

// Base declarations name bindings; the caller's environment names the install.
// Penny's runtime accepts production or preview for hosted installations.
export async function ownerDeclaration(root, environment = 'production') {
  const declaration = JSON.parse(await readFile(join(root, 'deploy.json'), 'utf8'))
  const domainMail = domainMailSettings(declaration)
  const worker = ownerWorkerName(declaration.project, environment)
  declaration.vars = { ...declaration.vars, PENNY_ENVIRONMENT: environment === 'production' ? 'production' : 'preview' }
  const directory = environment === 'production' ? ['.rer', 'deploy'] : ['.rer', 'deploy', 'environments', environment]
  const file = name => [...directory, environment === 'production' ? `production${name === 'state' ? '' : `-${name}`}.json` : `${name}.json`].join('/')
  return {
    declaration, domainMail, environment, worker, directory,
    stateFile: file('state'), credentialFile: file('secrets'), declarationFile: file('declaration'),
  }
}
