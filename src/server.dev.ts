// Local-only Worker entry. vite.config.ts loads it only for `vite dev`; the
// deployed main stays src/server.ts, and `rer build` refuses any output that
// contains the dev layer. It adds one-click dev sign-in, personas and the Dev product label.
import worker from './server'
import { withDevIdentity } from '../base/modules/operator-auth/dev/index.mjs'
import { devAuthConfig, devBindings } from './core/features/auth/dev-identity'
import { devPersonas } from './core/features/auth/dev-personas'
import { createPennyRuntime } from './core/app/runtime'
import { companyName } from './core/features/settings/company-name'
import { escapeHtml } from './core/shared/html'
import type { AppBindings } from './core/shared/bindings'

const localWorker = (name?: string) => withDevIdentity<AppBindings, typeof worker>(worker, {
  bindings: devBindings, config: env => devAuthConfig(env, name), personas: devPersonas,
})
const dev = localWorker()

export default {
  ...dev,
  async fetch(request: Request, env: AppBindings, execution: ExecutionContext) {
    const path = new URL(request.url).pathname
    if (request.method !== 'GET' || !['/__dev/key', '/signin', '/auth/dev/enter'].includes(path)) {
      return dev.fetch(request, env, execution)
    }
    // Base takes synchronous, length-limited configuration for its local auth
    // frames. Fill only the name it rendered, after its normal gate decision.
    const slot = crypto.randomUUID()
    const response = await localWorker(slot).fetch(request, env, execution)
    if (!response.headers.get('content-type')?.startsWith('text/html')) return response
    const html = await response.text()
    if (!html.includes(slot)) return new Response(html, response)
    const name = await companyName(createPennyRuntime(devBindings(env)))
    const headers = new Headers(response.headers)
    headers.delete('content-length')
    headers.delete('etag')
    return new Response(html.replaceAll(slot, () => escapeHtml(name)), { status: response.status, headers })
  },
}
