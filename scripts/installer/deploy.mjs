import { ownerInputs } from './owner-settings.mjs'
import { requireOwnerRecipient } from './domain-mail.mjs'
import { ownerDeployment } from './owner-environment.mjs'
import { main as owner } from './owner-cli.mjs'
import { localOnlyBinding } from '@runeditrun/rer/modules/deploy-kit/owner'
import { localPlan } from './owner-plan.mjs'
import { refuse, missing, invalid } from '@runeditrun/rer/errors'
import { withoutLocalSettings } from '@runeditrun/rer/internal/cli/local-env.mjs'
import { missingOwnerInputs, deploymentCheckCommand } from './owner-diagnostics.mjs'
// `rer deploy --answers FILE`: rer itself maps answers onto declared secret bindings and stages the company files
// (answerInput.files). Penny's owner settings read these setup answers from the environment; APP_ORIGIN is the
// address the deploy must land on.
const answerSettings = { OPERATOR_EMAIL: 'OPERATOR_EMAIL', WORKSPACE_TIMEZONE: 'WORKSPACE_TIMEZONE', IDENTITY_PROVIDER: 'IDENTITY_PROVIDER', APP_ORIGIN: 'PENNY_EXPECTED_ORIGIN' }
export function answerEnvironment(answers = {}, env = {}) {
  const values = {}
  for (const [answer, setting] of Object.entries(answerSettings)) {
    if (typeof answers[answer] !== 'string') continue
    const normal = value => answer === 'OPERATOR_EMAIL' ? value.trim().toLowerCase() : value.trim()
    if (env[setting]?.trim() && normal(env[setting]) !== normal(answers[answer])) throw invalid(`Answer field ${answer} conflicts with ${setting} in the environment or --env-file. Keep one value, then deploy again. Nothing was built or uploaded.`)
    values[setting] = normal(answers[answer])
  }
  return values
}

export async function deployPenny(context) {
  const { commandAdapter } = await import('./local.mjs')
  // OWNER_EMAIL is the name every other seed's deploy and Base's owner-claim door read for the owner's mailbox, so a
  // set-up that writes one env file for all its tools reaches Penny too. OPERATOR_EMAIL, Penny's own name, wins when given.
  const given = { ...process.env, ...(!process.env.OPERATOR_EMAIL?.trim() && process.env.OWNER_EMAIL?.trim() ? { OPERATOR_EMAIL: process.env.OWNER_EMAIL.trim() } : {}) }
  const settings = { ...given, ...answerEnvironment(context.answerInput?.answers, given) }
  const target = await ownerDeployment(context.root, settings, context.options.environment)
  requireOwnerRecipient(target.declaration, target.effective.OPERATOR_EMAIL)
  const absent = ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'].filter(name => !process.env[name]?.trim())
  if (absent.length && !(target.domainMail && context.options.dryRun)) throw missing(missingOwnerInputs(absent, deploymentCheckCommand(context.options)))
  const local = localOnlyBinding(target.declaration, context.localOnlyKeys)
  if (local) throw refuse(`deploy.json names the local-only key ${local} as a deploy binding or secret. Remove it; local dev keys never reach a deployment.`)
  if (!context.options.dryRun) ownerInputs(target.effective, target.domainMail)
  const build = () => commandAdapter.run(context.root, {}, context.store, () => {}, context.signal, { verb: 'build', operationToken: context.operationToken })
  await withoutLocalSettings(context.root, { settings: [context.answerInput?.inside].filter(Boolean), operationToken: context.operationToken, replacements: context.answerInput?.files ?? {} }, build)
  await context.checkBuild?.()
  if (context.options.dryRun) {
    const plan = await localPlan(context, target)
    const resources = Object.fromEntries(['d1', 'r2', 'queues'].map(kind => [kind, plan[kind].map(item => item.name)]))
    const schedules = plan.crons.map(cron => ({ cron }))
    context.store.report(`deploy: ${JSON.stringify({ environment: target.environment, worker: target.worker, resources, schedules, scheduleRegistration: 'PUT after changed Worker upload; read back exact set', runtimeEnvironment: target.declaration.vars.PENNY_ENVIRONMENT, state: target.stateFile, credentialFile: target.credentialFile, declarationFile: target.declarationFile })}`)
    for (const name of plan.send_email ?? []) context.store.report(`Email Sending binding: ${name}`)
    context.store.report('deploy: local build and resource plan complete; no upload occurred.')
    return { dryRun: true, deployed: false, environment: target.environment, worker: target.worker, resources, schedules, plan }
  }
  const env = { ...settings, RER_LOCAL_OPERATION: context.operationToken }
  const args = ['--environment', target.environment]
  const result = await owner(['deploy', ...args], env, { cwd: context.root, store: context.store })
  await owner(['health', ...args], env, { cwd: context.root, store: context.store })
  return { deployed: true, origin: result.origin, state: target.stateFile, setupToken: result.setupToken }
}
// rer refuses --answers for a hook that does not say it applies them.
deployPenny.acceptsDeployAnswers = true
