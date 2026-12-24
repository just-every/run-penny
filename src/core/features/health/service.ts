import { createPennyRuntime, type PennyRuntime } from '@/core/app/runtime'
import { getRuntimeConfiguration } from '@/core/app/extension-config.server'
import { createBlobStore } from '@/core/platform/blobs'
import { createJobDispatcher } from '@/core/platform/jobs'
import type { AppBindings } from '@/core/shared/bindings'
import { customerMail } from '../auth/mail'
import { editorConfiguration } from '../editor/config'
import { postalAddressConfigured } from '../settings/mail-identity'
import { HealthRepository } from './repository'
import { HealthTimeout, partLimitMs, within } from './limit'
import { healthUnavailable, needsAttention, notChecked, type HealthChecks, type HealthPart } from './report'

async function answered(part: HealthPart, read: () => Promise<unknown>): Promise<'ok' | 'unavailable'> {
  try {
    await within(partLimitMs, read())
    return 'ok'
  } catch (error) {
    // A provider's message or error name can hold a resource name, so the log keeps only fixed words.
    console.error('Penny health part failed', JSON.stringify({ part, reason: error instanceof HealthTimeout ? 'timed_out' : 'failed' }))
    return 'unavailable'
  }
}

/** Asks every part once, side by side. One failure never hides another. */
export async function checkHealth(runtime: PennyRuntime): Promise<{ checks: HealthChecks; postalAddress: boolean }> {
  let postalAddress = false
  const [database, files, queue] = await Promise.all([
    answered('database', async () => {
      await new HealthRepository(runtime.database).verifyDatabaseConnection()
      postalAddress = await postalAddressConfigured(runtime)
    }),
    answered('files', () => runtime.blobs.verifyReachability()),
    answered('queue', () => runtime.jobs.verifyAvailability()),
  ])
  return { checks: { settings: 'ok', database, files, queue }, postalAddress }
}

const languageErrors = ['TypeError', 'RangeError', 'SyntaxError', 'ReferenceError'] as const

/** /health failed outside its own checks, before or after them. Settings and connections are read again without
 * asking a provider. When they are sound, each part is asked once more; if all answer, the cause stays unknown. */
export async function explainHealthFailure(env: AppBindings, error: unknown): Promise<Response> {
  console.error('Penny health request failed', JSON.stringify({ reason: error instanceof HealthTimeout ? 'timed_out' : 'failed', kind: languageErrors.find(name => error instanceof Error && error.name === name) ?? 'other' }))
  const refused = (open: () => unknown) => { try { open(); return false } catch { return true } }
  const checks = { ...notChecked }
  if (!env.DB) checks.database = 'unavailable'
  if (refused(() => createBlobStore(env.FILES))) checks.files = 'unavailable'
  if (refused(() => createJobDispatcher(env.JOBS))) checks.queue = 'unavailable'
  // A store that is not connected is the installation's to fix, as a wrong setting is.
  if (needsAttention(checks).length || refused(() => getRuntimeConfiguration(env))) return healthUnavailable(env, { ...checks, settings: 'unavailable' })
  const runtime = createPennyRuntime(env)
  if (refused(() => { editorConfiguration(runtime); customerMail(runtime) })) return healthUnavailable(env, { ...checks, settings: 'unavailable' })
  return healthUnavailable(env, (await checkHealth(runtime)).checks)
}
