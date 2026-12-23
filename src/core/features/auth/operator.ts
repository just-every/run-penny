import { createOperatorAuth, createAuthHandler, type AuthConfig, type OperatorAuth } from '../../../../base/modules/operator-auth/index.mjs'
import { createOwnerMailProofHandler } from '@runeditrun/rer/modules/operator-auth'
import { businessOpenProof } from '../../../../base/modules/owner-claim/business-open.mjs'
import { pennyTrust } from '../agent-door/trust'
import { operatorMailName, brandedOperatorMail } from './operator-mail'
import type { Hono } from 'hono'
import type { PennyRuntime } from '@/core/app/runtime'
import type { AppBindings } from '@/core/shared/bindings'
import { authMail, operatorMailHooks, providerMail } from './mail'
import { auditedIdentityMail } from './mail-audit'
import { createUlid } from '@/core/shared/ulid'
import { NativeError } from './native-tokens'
import branding from '@/branding.json'
import { operatorDocumentReads, pennyRequest } from '@/core/app/request-context.server'
import { ownerMailProofPath } from '@/core/app/mail-proof-path'
import { fontDocumentResponse } from '@/base/font-response'
import { pennyDocumentFonts } from '@/core/ui/brand/font-head'
import { companyName } from '../settings/company-name'

export interface AuthenticatedOperator { readonly id: string; readonly email: string; readonly displayName: string }
type Environment = { Bindings: AppBindings; Variables: { runtime: PennyRuntime } }
/** Penny's operator-auth configuration; local dev identity reads the same one. */
export function authConfig(runtime: PennyRuntime, productName: string = branding.name): AuthConfig {
  const c = runtime.configuration
  if (!c.appOrigin || !c.authSecret || !c.ownerEmail) throw new NativeError('operator_auth_unconfigured', 503)
  const local = ['local','test'].includes(c.environment) && new URL(c.appOrigin).protocol === 'http:'
  return {
    origin: c.appOrigin, OWNER_EMAIL: c.ownerEmail, SESSION_SECRET: c.authSecret,
    INSTALLATION_KEY: runtime.bindings.INSTALLATION_KEY, INSTALLATION_KEY_PREVIOUS: runtime.bindings.INSTALLATION_KEY_PREVIOUS,
    SETUP_TOKEN: c.setupToken, MAIL_FROM: authMail(runtime) ? c.mailFrom : undefined,
    branding: { productName, accentColor: branding.accent, signInPath: '/signin', theme: '/rer-theme.css' },
    limitWindowSeconds: 3600, emailLimit: 5, ipLimit: 10, dependencies: true,
    // Persisted native membership is authoritative. Configuration never grants
    // or restores membership, and invitations may name a new email address.
    local,
  }
}
export function operatorAuth(runtime: PennyRuntime): OperatorAuth {
  const c = runtime.configuration, db = runtime.database.binding, trust = pennyTrust(runtime)
  return createOperatorAuth({ db,
  // The owner of a linked Business shows who they are by opening Penny from it, which needs no mail.
  ...(trust ? { businessOpenProof: businessOpenProof({ db, trust }) } : {}),
  config: authConfig(runtime, operatorMailName),
  mailSender: brandedOperatorMail(runtime, auditedIdentityMail(runtime,'operator_magic_link')), clientIp: request => request.headers.get('CF-Connecting-IP') ?? (['local','test'].includes(c.environment) ? 'local' : ''),
  hooks: operatorMailHooks(runtime),
  // A sign-in link goes out after the answer, so neither the answer nor its timing tells who is an operator.
  waitUntil: pennyRequest.getStore()?.waitUntil,
  // Penny operators are equals. Base still preserves the last active owner.
  rolePolicy: () => true })
}
/** Scheduled: removes the attempt counters of earlier hours. Before sign-in is configured there are none. */
export async function expireSignInLimits(runtime: PennyRuntime): Promise<void> {
  const { appOrigin, authSecret, ownerEmail } = runtime.configuration
  if (appOrigin && authSecret && ownerEmail) await operatorAuth(runtime).expireLimits()
}
export async function hasOperatorSession(runtime: PennyRuntime, request: Request): Promise<boolean> {
  if (!request.headers.get('Cookie')) return false
  return Boolean(await operatorSession(runtime, request))
}

/** Reuse admission only while rendering this incoming app document. APIs and
 * generated functions entered over HTTP always validate their own session. */
export function operatorSession(runtime: PennyRuntime, request: Request) {
  const reads = operatorDocumentReads(request, runtime.bindings)
  const read = () => operatorAuth(runtime).getSession(request)
  return reads ? reads.session ??= read() : read()
}

export async function authenticateOperator(runtime: PennyRuntime, request: Request): Promise<AuthenticatedOperator | null> {
  if (!request.headers.get('Cookie')) return null
  const session = await operatorSession(runtime, request)
  if (!session) return null
  const { email, displayName } = session.operator
  // Product actor foreign keys keep their existing IDs and historical rows.
  let actor = await runtime.database.binding.prepare('SELECT id,email,display_name AS displayName FROM operators WHERE email=?').bind(email).first<AuthenticatedOperator>()
  if (!actor) {
    const now = new Date().toISOString()
    await runtime.database.binding.prepare('INSERT INTO operators(id,email,display_name,created_at,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(email) DO NOTHING').bind(createUlid(),email,displayName,now,now).run()
    actor = await runtime.database.binding.prepare('SELECT id,email,display_name AS displayName FROM operators WHERE email=?').bind(email).first<AuthenticatedOperator>()
  }
  if (!actor) throw new NativeError('operator_auth_unavailable',503)
  return actor
}
const ownerMailProof = createOwnerMailProofHandler<PennyRuntime>(runtime => ({
  db: runtime.database.binding,
  config: authConfig(runtime, operatorMailName),
  mailSender: runtime.configuration.mailProvider === 'rer' ? providerMail(runtime, 'auth') : authMail(runtime),
  mailProofDeployment: runtime.bindings,
}))

export function registerOperatorAuthRoutes(app: Hono<Environment>): void {
  app.all(ownerMailProofPath, async c => (await ownerMailProof(c.req.raw, c.get('runtime')))!)
  app.all('/auth/*', async c => {
    // Penny has no roles, and review/password entry points are not exposed.
    // The provider routes answer only once the owner has linked an Auth install and enabled it.
    if (!['/auth/session','/auth/confirm','/auth/bootstrap','/auth/magic-link','/auth/signout','/auth/settings/identity','/auth/setup-complete','/auth/owner-signin','/auth/step-up','/auth/business-open'].includes(c.req.path) && !c.req.path.startsWith('/auth/oidc/')) return c.json({error:'not_found'},404)
    // Base's themed auth documents link only rer-theme.css; Penny's mark sizing lives in fonts.css, as on /setup.
    const runtime = c.get('runtime')
    const auth = operatorAuth(runtime)
    // Base's document templates escape presentation text independently of auth config.
    const presentsBrand = c.req.path === '/auth/settings/identity' || (['GET', 'HEAD'].includes(c.req.method) && ['/auth/confirm', '/auth/owner-signin'].includes(c.req.path))
    const response = await createAuthHandler(presentsBrand
      ? { ...auth, presentation: { ...auth.presentation, productName: await companyName(runtime) } }
      : auth)(c.req.raw)
    return pennyDocumentFonts((await fontDocumentResponse(response))!)
  })
  app.post('/api/auth/magic-link', async c => forward(c.req.raw, '/auth/magic-link', c.get('runtime')))
  app.post('/api/auth/sign-out', async c => forward(c.req.raw, '/auth/signout', c.get('runtime')))
}
async function forward(request: Request, path: string, runtime: PennyRuntime): Promise<Response> {
  const url = new URL(request.url); url.pathname = path
  return (await createAuthHandler(operatorAuth(runtime))(new Request(url, request)))!
}
