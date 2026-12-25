import { isAgentDoorPath } from '../base/modules/agent-door/index.ts'
import { pennyAgentDoor } from './core/features/agent-door'
import { pennyBusiness } from './core/features/agent-door/business'
import { withOwnAiLine } from './core/features/agent-door/own-ai-line'
import {captureEmail} from './core/features/evidence/email-capture'
import {advanceRedactionWork,isRedactionWork,runRedactionQueue} from './core/features/redaction/background'
import { withDemo } from '../base/modules/demo/index.mjs'
import { ownerMailbox } from './core/app/owner-mailbox'
import {isDeclaredSessionlessPath} from './core/app/public-paths'
import {admitPublicRequest} from './core/app/public-rate'
import {editorDocumentHeaders} from './core/features/editor/headers'
import { runNotificationSchedule } from './core/features/notifications/scheduled'
import { runNotificationQueue } from './core/features/notifications/queue'
import { runDataQueue } from './core/features/data/runner/advance'
import { isDataWork } from './core/features/data/runner/queue'
import start from '@tanstack/react-start/server-entry'
import { createPennyRuntime } from './core/app/runtime'
import { createPennyApp } from './core/app/worker'
import { pennyRequest, requestContext } from './core/app/request-context.server'
import { preloadOperatorModules } from './core/app/operator-preloads'
import { withLocalOrigin } from './core/app/local-origin'
import { expireSignInRows } from '../base/modules/operator-auth/index.mjs'
import { expireSignInLimits } from './core/features/auth/operator'
import { firstRunDocument } from './core/features/auth/first-run'
import { initializeCompany } from './core/features/auth/company-first-run'
import type { AppBindings } from './core/shared/bindings'
import { staticAssetResponse } from './base/static-assets'
import { setupStateResponse } from './base/setup-state'
import { lobbyResponse } from './base/lobby'
import { identity } from './identity'
import { failureSummary } from './core/app/failure-log'
import { answerLimitMs, within } from './core/features/health/limit'
import { explainHealthFailure } from './core/features/health/service'
import { seedDemo, withDemoBindings } from './demo'

const worker = withDemo({
  email: captureEmail,
  async queue(batch: MessageBatch<unknown>, bindings: AppBindings): Promise<void> {
    // Confirmed erasures, restores and saved imports continue as data work here, off the tab.
    const [run, message, code] = batch.messages.every(message => isRedactionWork(message.body)) ? [runRedactionQueue, 'Penny queued redaction failed', 'redaction_queue_failed'] as const
      : batch.messages.every(message => isDataWork(message.body)) ? [runDataQueue, 'Penny queued data work failed', 'data_queue_failed'] as const
        : [runNotificationQueue, 'Penny queued mail failed', 'notification_queue_failed'] as const
    // The batch is still retried. Its log and error carry no values.
    try { await run(batch, withDemoBindings(bindings)) } catch (error) {
      console.error(message, JSON.stringify(failureSummary(error)))
      throw new Error(code)
    }
  },
  async scheduled(controller: ScheduledController, bindings: AppBindings): Promise<void> {
    const env = withDemoBindings(bindings)
    let failed = false, work = ''
    // Each job runs whatever another one did. The failed invocation stays visible; its log and error carry no values.
    for (const [name, job] of [
      ['redaction', () => advanceRedactionWork(env)],
      ['notifications', () => runNotificationSchedule(controller, env, step => { work = step })],
      ['sign_in_rows', () => expireSignInRows(env.DB)],
      ['sign_in_limits', () => expireSignInLimits(createPennyRuntime(env))],
    ] as const) {
      work = name
      try { await job() } catch (error) {
        failed = true
        console.error('Penny scheduled work failed', JSON.stringify({ work, ...failureSummary(error) }))
      }
    }
    if (failed) throw new Error('scheduled_work_failed')
  },
  async fetch(request: Request, bindings: AppBindings, execution: ExecutionContext): Promise<Response> {
    const health = new URL(request.url).pathname === '/health', answer = respond(request, bindings, execution)
    try { return await (health ? within(answerLimitMs, answer) : answer) } catch (error) {
      if (health) return explainHealthFailure(withLocalOrigin(withDemoBindings(bindings)), error)
      console.error('Penny request failed', JSON.stringify({ method: request.method, ...failureSummary(error) }))
      return Response.json({ error: 'service_unavailable', message: 'Penny could not complete the requested operation.' }, { status: 503 })
    }
  },
} satisfies ExportedHandler<AppBindings>, { seed: seedDemo })

export default {
  ...worker,
  fetch: (request: Request, bindings: AppBindings, execution: ExecutionContext) => worker.fetch(request, ownerMailbox(bindings), execution),
} satisfies ExportedHandler<AppBindings>

async function respond(request: Request, bindings: AppBindings, execution: ExecutionContext): Promise<Response> {
  bindings = withLocalOrigin(withDemoBindings(bindings))
  const url = new URL(request.url)
  const configured = bindings.APP_ORIGIN
  if (configured && url.origin !== new URL(configured).origin) return new Response('Not found', { status: 404 })
  if (!configured && !['localhost', '127.0.0.1', 'penny.test'].includes(url.hostname)) return new Response('Not found', { status: 404 })
  const refusal = await admitPublicRequest(request, bindings)
  if (refusal) return refusal
  const asset = isDeclaredSessionlessPath(url.pathname) ? await staticAssetResponse(request, bindings) : null
  if (asset) return editorDocumentHeaders(asset, createPennyRuntime(bindings), url.pathname)
  // Native Base documents use the browser's conventional icon request. Point
  // it at Penny's served mark without changing those copied documents.
  if (url.pathname === '/favicon.ico' && ['GET', 'HEAD'].includes(request.method)) {
    return new Response(null, { status: 302, headers: { location: '/brand/penny-mark.svg' } })
  }
  await initializeCompany(request, bindings)
  const operatorDocument = request.method === 'GET' && bindings.RER_DEMO !== '1' && (url.pathname === '/app' || url.pathname.startsWith('/app/')) ? { request } : undefined
  const waitUntil = execution ? (work: Promise<unknown>) => execution.waitUntil(work) : undefined
  return pennyRequest.run({ bindings, operatorDocument, waitUntil }, async () => {
    const runtime = createPennyRuntime(bindings, requestContext().configuration)
    if (['/api/rer/business-settings','/rer-business-logo','/rer-business.css'].includes(url.pathname)) {
      const business = await pennyBusiness(runtime).handle(request)
      if (business) return business
    }
    if (isAgentDoorPath(url.pathname)) {
      const agent = await pennyAgentDoor(runtime).handle(request)
      // This page posts a plain form to /auth/step-up. Under no-referrer a browser sends that form with Origin: null, which sign-in refuses.
      if (agent && url.pathname === '/agents/keys') agent.headers.set('Referrer-Policy', 'same-origin')
      if (agent) return url.pathname === '/agents' && request.method === 'GET' ? withOwnAiLine(runtime, agent) : agent
    }
    const installation = { DB: bindings.DB, AUTH_ORIGIN: createPennyRuntime(bindings, requestContext().configuration).configuration.appOrigin ?? '' }
    const state = await setupStateResponse(request, installation)
    if (state) return editorDocumentHeaders(state, createPennyRuntime(bindings, requestContext().configuration), url.pathname)
    const lobby = await lobbyResponse(request, installation, identity)
    if (lobby) return editorDocumentHeaders(lobby, createPennyRuntime(bindings, requestContext().configuration), url.pathname)
    const setup = await firstRunDocument(request, bindings, requestContext().configuration)
    if (setup) return editorDocumentHeaders(setup, createPennyRuntime(bindings, requestContext().configuration), url.pathname)
    if (url.pathname.startsWith('/_serverFn/')) {
      const origin = request.headers.get('Origin')
      if (origin && origin !== url.origin) return new Response('Forbidden', { status: 403 })
      return start.fetch(request)
    }
    const response = await createPennyApp({ renderDocument: async (document) => preloadOperatorModules(await start.fetch(document),new URL(document.url).pathname) }).fetch(request, bindings, execution)
    if (request.method === 'POST' && response.status < 400 && ['/auth/bootstrap', '/auth/owner-claim'].includes(url.pathname)) {
      await initializeCompany(request, bindings)
    }
    return response
  })
}
