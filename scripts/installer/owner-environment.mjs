import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ownerWorkerName } from '@runeditrun/rer/modules/deploy-kit/owner'
import { inspect, assertRegular } from '@runeditrun/rer/local/files'
import { readPrivateFile } from '@runeditrun/rer/private-files'
import { applyDomainMail, retryDomainMail } from './domain-mail.mjs'

// The values deploy.json carried as plain variables before it declared these two for rer's isolated and hosted routes.
const ownerVariables = { OPERATOR_EMAIL: 'owner@penny.invalid', MAIL_PROVIDER: 'sendgrid' }

// Base declarations name bindings; the caller's environment names the install.
// Penny's runtime accepts production or preview for hosted installations.
export async function ownerDeclaration(root, environment = 'production', source) {
  const declaration = source ?? JSON.parse(await readFile(join(root, 'deploy.json'), 'utf8'))
  const worker = ownerWorkerName(declaration.project, environment)
  // deploy.json declares these two as secrets (MAIL_PROVIDER also as a public setting) for rer's isolated and hosted
  // routes. This installer binds them as plain variables from the saved settings, so it drops those declarations
  // rather than binding each twice, and restores the variables' earlier defaults.
  declaration.secrets = declaration.secrets?.filter(item => !(item.binding in ownerVariables))
  const publicSettings = declaration.publicSettings?.filter(name => !(name in ownerVariables))
  if (publicSettings?.length) declaration.publicSettings = publicSettings
  else delete declaration.publicSettings
  declaration.vars = { ...declaration.vars, ...ownerVariables, PENNY_ENVIRONMENT: environment === 'production' ? 'production' : 'preview' }
  const directory = environment === 'production' ? ['.rer', 'deploy'] : ['.rer', 'deploy', 'environments', environment]
  const file = name => [...directory, environment === 'production' ? `production${name === 'state' ? '' : `-${name}`}.json` : `${name}.json`].join('/')
  return {
    declaration, environment, worker, directory,
    stateFile: await stateFile(root, environment), credentialFile: file('secrets'), declarationFile: file('declaration'),
  }
}

// The deploy record lives where rer keeps it, .rer/deploy/<environment>.json, so an install made by any of rer's routes
// (isolated, hosted, Penny's own) is recognised as Penny's. Penny 0.2.9 and earlier kept a named environment's record
// under .rer/deploy/environments/<environment>/state.json; such an install keeps it there until rer's place holds one.
// When both exist, the one rer last recorded for this hook (.rer/deploy/<environment>.hook.json) is current: rer reads
// the owner claim and retired secrets from it, so the hook deploys from that same record.
async function stateFile(root, environment) {
  const standard = `.rer/deploy/${environment}.json`
  if (environment === 'production') return standard
  const earlier = `.rer/deploy/environments/${environment}/state.json`
  const [hasStandard, hasEarlier] = [await inspect(join(root, standard)), await inspect(join(root, earlier))]
  if (hasStandard && hasEarlier) return await hookRecord(root, environment) === earlier ? earlier : standard
  return !hasStandard && hasEarlier ? earlier : standard
}

async function hookRecord(root, environment) {
  const pointer = join(root, '.rer', 'deploy', `${environment}.hook.json`)
  if (!await inspect(pointer)) return undefined
  try { return JSON.parse(await readFile(pointer, 'utf8')).state }
  catch { throw new Error('invalid-hook-record-pointer') }
}

// Naming `none` or `later` turns mail off. The saved sender, relay address and keys belonged to the provider being
// dropped, so they are not carried into this run (a sender this run gives itself is still refused with mail off).
export const senderSettings = ['MAIL_FROM', 'MAIL_API_KEY', 'MAIL_RELAY_URL', 'SENDGRID_EVENT_PUBLIC_KEY', 'RESEND_WEBHOOK_SECRET']
export const mailOffProvider = value => ['none', 'later'].includes(value?.trim())
function withoutSavedSender(saved, supplied) {
  if (!mailOffProvider(supplied.MAIL_PROVIDER) || saved.MAIL_SEND_EMAIL !== undefined) return saved
  return Object.fromEntries(Object.entries(saved).filter(([name]) => !senderSettings.includes(name)))
}

// A dry run can reuse a saved installation without creating any custody files.
// Validate the environment (ownerWorkerName above) before following its path.
async function savedSettings(root, target) {
  let path = root
  for (const part of target.directory) {
    path = join(path, part)
    const status = await inspect(path)
    if (!status) return { values: {} }
    if (!status.isDirectory() || status.uid !== process.getuid() || (status.mode & 0o022)) throw new Error('unsafe-owner-settings-directory')
  }
  path = join(root, target.credentialFile)
  const status = await inspect(path)
  if (!status) return { values: {} }
  assertRegular(status)
  if ((status.mode & 0o777) !== 0o600) throw new Error('unsafe-owner-settings-file')
  const text = await readPrivateFile(path)
  let values
  try { values = JSON.parse(text) } catch { throw new Error('invalid-owner-settings-file') }
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('invalid-owner-settings-file')
  return { text, values }
}

export async function ownerDeployment(root, env, environment, { declaration, readOnly = false } = {}) {
  const target = await ownerDeclaration(root, environment, declaration)
  const saved = await savedSettings(root, target)
  if (readOnly && !saved.text) throw new Error('missing-owner-credential-file')
  // Older installs with the grant in deploy.json saved it only in the private declaration.
  const legacyGrant = saved.values.MAIL_PROVIDER === 'cloudflare' && saved.values.MAIL_SEND_EMAIL === undefined
  let prior = saved.values
  if (readOnly || legacyGrant) {
    const installed = JSON.parse(await readPrivateFile(join(root, target.declarationFile)))
    if (readOnly) target.declaration = installed
    if (legacyGrant) {
      if (!installed.send_email) throw new Error('invalid-owner-settings-file')
      prior = { ...prior, MAIL_SEND_EMAIL: JSON.stringify(installed.send_email) }
    }
  }
  const supplied = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined))
  prior = withoutSavedSender(prior, supplied)
  const given = { ...prior, ...supplied, ...retryDomainMail(prior, readOnly ? {} : supplied) }
  const domainMail = applyDomainMail(target.declaration, readOnly ? prior : given)
  // The plain variable carries the hosted check's stand-in until a run names the owner. rer's sign-in preflight reads the
  // owner's mailbox from this same declaration, so it must judge the real one against a scoped mail binding.
  if (!readOnly && given.OPERATOR_EMAIL?.trim()) target.declaration.vars.OPERATOR_EMAIL = given.OPERATOR_EMAIL.trim().toLowerCase()
  return { ...target, saved, domainMail, effective: { ...given, ...domainMail } }
}

// Rer passes the declaration its outer sign-in preflight is about to inspect.
// Maintenance commands operate on an existing installation independently of mail.
export async function deployPolicy({ root, options, environment, env, declaration }) {
  if (options.remove || options.setSecret || options.unsetSecret || options.rotateSecret || options.reopenInstallationKey) return
  await ownerDeployment(root, env, environment, { declaration })
}
