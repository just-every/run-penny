import { ownerConfiguration } from './owner-settings.mjs'
import { ownerDeclaration } from './owner-environment.mjs'
import { main as owner } from './owner-cli.mjs'
import { ownerPlan, localOnlyBinding } from '@runeditrun/rer/modules/deploy-kit/owner'
import { packageBuild } from '@runeditrun/rer/modules/deploy-kit/prepare'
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
  const settings = { ...process.env, ...answerEnvironment(context.answerInput?.answers, process.env) }
  const target = await ownerDeclaration(context.root, context.options.environment)
  const absent = ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'].filter(name => !process.env[name]?.trim())
  if (absent.length && !(target.domainMail && context.options.dryRun)) throw missing(missingOwnerInputs(absent, deploymentCheckCommand(context.options)))
  const local = localOnlyBinding(target.declaration, context.localOnlyKeys)
  if (local) throw refuse(`deploy.json names the local-only key ${local} as a deploy binding or secret. Remove it; local dev keys never reach a deployment.`)
  if (!context.options.dryRun) await ownerConfiguration(context.root, settings, target.environment)
  const build = () => commandAdapter.run(context.root, {}, context.store, () => {}, context.signal, { verb: 'build', operationToken: context.operationToken })
  await withoutLocalSettings(context.root, { settings: [context.answerInput?.inside].filter(Boolean), operationToken: context.operationToken, replacements: context.answerInput?.files ?? {} }, build)
  await context.checkBuild?.()
  if (context.options.dryRun) {
    const artifact = await packageBuild({ root: context.root, source: { sha: '0'.repeat(40), tree: '0'.repeat(40) }, runIdentity: { id: '0', attempt: '1' }, productDirectory: '' })
    const plan = ownerPlan({ ...target, project: target.declaration.project, origin: `https://${target.worker}.example.invalid` }, target.declaration, artifact, { localOnlyKeys: context.localOnlyKeys })
    const resources = Object.fromEntries(['d1', 'r2', 'queues'].map(kind => [kind, plan[kind].map(item => item.name)]))
    const schedules = plan.crons.map(cron => ({ cron }))
    const emailBindings = plan.send_email?.map(binding => binding.name)
    context.store.report(`deploy: ${JSON.stringify({ environment: target.environment, worker: target.worker, resources, schedules, scheduleRegistration: 'PUT after changed Worker upload; read back exact set', runtimeEnvironment: plan.vars.PENNY_ENVIRONMENT, state: target.stateFile, credentialFile: target.credentialFile, declarationFile: target.declarationFile })}`)
    for (const name of emailBindings ?? []) context.store.report(`Email Sending binding: ${name}`)
    context.store.report('deploy: local build and resource plan complete; no upload occurred.')
    return { dryRun: true, deployed: false, environment: target.environment, worker: target.worker, resources, schedules, state: target.stateFile }
  }
  const env = { ...settings, RER_LOCAL_OPERATION: context.operationToken }
  const args = ['--environment', target.environment]
  const result = await owner(['deploy', ...args], env, { cwd: context.root, store: context.store })
  await owner(['health', ...args], env, { cwd: context.root, store: context.store })
  return { deployed: true, origin: result.origin, state: target.stateFile, setupToken: result.setupToken }
}
// rer refuses --answers for a hook that does not say it applies them.
deployPenny.acceptsDeployAnswers = true
