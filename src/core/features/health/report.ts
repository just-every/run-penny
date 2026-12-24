import { deploymentHealth } from '@/base/deployment-health'
import type { AppBindings } from '@/core/shared/bindings'

/** What /health can name. `settings` covers the installation's settings and which stores are connected to it. */
export const healthParts = ['settings', 'database', 'files', 'queue'] as const
export type HealthPart = typeof healthParts[number]
export type HealthChecks = Record<HealthPart, 'ok' | 'unavailable' | 'not_checked'>

export const notChecked: HealthChecks = { settings: 'not_checked', database: 'not_checked', files: 'not_checked', queue: 'not_checked' }

const names: Record<HealthPart, string> = { settings: 'settings', database: 'database', files: 'file storage', queue: 'work queue' }

export const needsAttention = (checks: HealthChecks): HealthPart[] => healthParts.filter(part => checks[part] === 'unavailable')

/** The 503 body for anyone: fixed words for each part, never the error, a setting or a resource name. An empty
 * `needsAttention` says that Penny does not know. rer keeps the first 256 bytes of a failed answer, so the parts come first. */
export function healthUnavailable(env: AppBindings, checks: HealthChecks): Response {
  const parts = needsAttention(checks)
  console.error('Penny health check failed', JSON.stringify({ needsAttention: parts }))
  const { version, deployment } = deploymentHealth(env)
  return Response.json({
    ok: false,
    status: 'unavailable',
    error: 'service_unavailable',
    needsAttention: parts,
    checks,
    message: `${parts.length ? `Needs attention: ${parts.map(part => names[part]).join(', ')}.` : 'Penny does not know which part failed.'} See /docs/agents#when-health-answers-503`,
    version,
    deployment,
  }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
}
