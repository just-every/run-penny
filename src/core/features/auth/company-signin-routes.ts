import { z } from 'zod'
import type { Hono } from 'hono'
import type { OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import type { PennyRuntime } from '@/core/app/runtime'
import { bindPendingRequesterActions, replayPendingRequesterAction } from '../requests/pending-actions'
import { mailReady } from './mail'
import { mailIdentity } from '../settings/mail-identity'
import { companyLoginUrl, companySignInReady } from './company-signin-settings'
import { verifyHostClaims } from './host-claims'
import { verifyHostRequester } from './host-identity'
import { requireRequesterIdentity, verifiedHostAddress } from './requester'
import { clientIp, parseInput } from './native-routes'
import { digest, NativeError, opaqueToken, takeRateLimit } from './native-tokens'
import { base64urlDecode, equalBytes, hashAuthToken } from './tokens'

const path = '/api/public/identity/company'
const opaque = z.string().regex(/^[A-Za-z0-9_-]{43}$/u)
const signedState = z.string().regex(/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/u)
const completion = z.object({
  state: signedState, verifier: opaque, claims: z.string().min(1).max(4096),
  signature: opaque, pendingToken: opaque.optional(),
}).strict()
const refuse = () => new NativeError('company_signin_refused', 401)

function portalReturnPath(value: string | undefined, origin: string): string {
  if (!value || value.length > 2048 || !value.startsWith('/') || value.startsWith('//') || /[\\\s]/u.test(value)) return '/'
  const url = URL.parse(value, origin)
  if (url?.origin !== origin || !/^\/(?:portal(?:\/(?:feedback|roadmap|updates)(?:\/[a-z0-9-]+)?)?\/?)?$/u.test(url.pathname)) return '/'
  return url.pathname + url.search
}

export function registerCompanySignInRoutes(app: Hono<OperatorMutationEnvironment>) {
  app.get(path, async c => {
    const runtime = c.get('runtime')
    if (!companySignInReady(runtime) || !await companyLoginUrl(runtime)) return c.json({ enabled: false })
    const identity = await mailIdentity(runtime)
    return c.json({ enabled: true, companyName: identity?.companyName || 'your company' })
  })

  app.get(path + '/start', async c => {
    const runtime = c.get('runtime'), { appOrigin, authSecret } = runtime.configuration, db = runtime.database.binding
    c.header('Referrer-Policy', 'no-referrer')
    if (c.req.header('Sec-Fetch-Site') === 'cross-site') throw refuse()
    const challenge = z.string().regex(/^[a-f0-9]{64}$/u).safeParse(c.req.query('challenge'))
    if (!challenge.success) throw new NativeError('validation_failed', 400)
    const loginUrl = await companyLoginUrl(runtime)
    if (!loginUrl || !appOrigin || !authSecret || !companySignInReady(runtime)) throw refuse()
    await takeRateLimit(db, 'requester_company_signin', clientIp(c.req.raw), 10, 60_000)

    const id = opaqueToken()
    const state = id + '.' + await hashAuthToken(authSecret, 'requester-company-signin:' + appOrigin, id)
    const now = Date.now(), returnPath = portalReturnPath(c.req.query('returnTo'), appOrigin)
    const results = await db.batch([
      db.prepare('DELETE FROM penny_requester_company_states WHERE expires_at<=?').bind(new Date(now).toISOString()),
      db.prepare(`INSERT INTO penny_requester_company_states(state_hash,challenge,return_path,expires_at)
        SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM penny_requester_company_signin WHERE singleton=1 AND login_url=?) RETURNING 1`)
        .bind(await digest(state), challenge.data, returnPath, new Date(now + 600_000).toISOString(), loginUrl),
    ])
    if (results[1].results.length !== 1) throw refuse()
    const callback = new URL('/portal/company-signin/return', appOrigin)
    callback.searchParams.set('companyState', state)
    const login = new URL(loginUrl)
    login.searchParams.set('redirect', callback.href)
    return c.redirect(login.href, 302)
  })

  app.post(path + '/complete', async c => {
    const runtime = c.get('runtime'), { appOrigin, authSecret } = runtime.configuration
    if (!appOrigin || !authSecret || c.req.header('Origin') !== appOrigin) throw refuse()
    const input = await parseInput(c.req.raw, completion)
    const [id, signature] = input.state.split('.')
    // Look up only the exact state minted by this installation. The stored row
    // binds the destination and originating tab; the host signs the same state.
    const expected = base64urlDecode(await hashAuthToken(authSecret, 'requester-company-signin:' + appOrigin, id))
    const supplied = base64urlDecode(signature)
    if (!expected || !supplied || !equalBytes(expected, supplied)) throw refuse()
    const stateHash = await digest(input.state)
    const state = await runtime.database.binding.prepare(`SELECT return_path AS returnPath FROM penny_requester_company_states
      WHERE state_hash=? AND challenge=? AND expires_at>?`)
      .bind(stateHash, await digest(input.verifier), new Date().toISOString()).first<{ returnPath: string }>()
    if (!state) throw refuse()

    const token = opaqueToken()
    try {
      const claims = await verifyHostClaims(runtime, input.claims, input.signature, input.state)
      const existing = mailReady(runtime) ? undefined : await verifiedHostAddress(runtime, claims.email)
      if (existing === null) throw refuse()
      const requester = await verifyHostRequester(runtime, claims, existing, { stateHash, sessionHash: await digest(token) })
      const rejectedPendingActions = input.pendingToken ? await applyHeldActions(runtime, token, requester.verifiedEmail, input.pendingToken) : false
      return c.json({ token, returnPath: state.returnPath, rejectedPendingActions })
    } catch (error) {
      if (error instanceof NativeError) throw refuse()
      throw error
    }
  })
}

async function applyHeldActions(runtime: PennyRuntime, token: string, email: string, pendingToken: string): Promise<boolean> {
  const now = new Date().toISOString()
  const pendingHash = await digest(pendingToken), pendingEmailHash = await digest(`${pendingToken}:${email}`)
  try {
    if (await bindPendingRequesterActions(runtime.database, pendingToken, pendingEmailHash, now) === 'identity_mismatch') return true
    const identity = await requireRequesterIdentity(runtime, { headers: new Headers({ Authorization: 'Bearer ' + token }) })
    let rejected = false, result
    do {
      result = await replayPendingRequesterAction(runtime.database, identity, pendingHash, pendingEmailHash, now)
      if (result.state === 'rejected') rejected = true
    } while (result.state !== 'not_requested')
    return rejected
  } catch {
    return true
  }
}
