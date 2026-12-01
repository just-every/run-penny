import { z } from 'zod'
import type { Hono } from 'hono'
import type { PennyRuntime } from '@/core/app/runtime'
import type { OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import { audit } from '../decisions/write-support'
import { integrationOperator } from '../integrations/destinations'
import { guardedDatabase } from '../integrations/guarded-database'
import { sessionGuard } from '../integrations/keys'
import { parseInput } from './native-routes'
import { NativeError } from './native-tokens'

const settingsPath = '/api/operator/settings/company-signin'

export async function companyLoginUrl(runtime: PennyRuntime): Promise<string | null> {
  return runtime.database.binding.prepare('SELECT login_url FROM penny_requester_company_signin WHERE singleton=1').first<string>('login_url')
}

export function companySignInReady(runtime: PennyRuntime): boolean {
  return Boolean(runtime.configuration.portalIdentitySecret && runtime.configuration.authSecret)
}

function httpsLoginUrl(value: string): string {
  const url = URL.parse(value)
  if (!value.startsWith('https://') || !url || url.protocol !== 'https:' || url.username || url.password || value.includes('#') || /[\\\s]/u.test(value)) {
    throw new NativeError('invalid_company_login_url', 400, 'Enter an HTTPS login URL without embedded credentials or a fragment.')
  }
  return url.href
}

export function registerCompanySignInSettings(app: Hono<OperatorMutationEnvironment>) {
  app.get(settingsPath, async c => {
    const runtime = c.get('runtime'), { session } = await integrationOperator(runtime, c.req.raw)
    c.header('Cache-Control', 'no-store')
    if (session.operator.role !== 'owner') throw new NativeError('owner_required', 403)
    return c.json({ loginUrl: await companyLoginUrl(runtime), signingReady: companySignInReady(runtime) })
  })
  app.put(settingsPath, async c => {
    const runtime = c.get('runtime'), { session, actor } = await integrationOperator(runtime, c.req.raw)
    if (session.operator.role !== 'owner') throw new NativeError('owner_required', 403)
    const input = await parseInput(c.req.raw, z.object({ loginUrl: z.string().trim().min(1).max(2048).nullable() }).strict())
    const url = input.loginUrl === null ? null : httpsLoginUrl(input.loginUrl)
    if (url && !companySignInReady(runtime)) {
      throw new NativeError('company_signing_required', 409, 'Configure the host identity signing key before enabling company sign-in.')
    }
    const guard = sessionGuard(session)
    guard.sql += " AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner')"
    guard.params.push(session.operatorId)
    const db = guardedDatabase(runtime.database.binding, guard)
    await db.batch([
      url ? db.prepare('INSERT INTO penny_requester_company_signin(singleton,login_url) VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET login_url=excluded.login_url').bind(url)
        : db.prepare('DELETE FROM penny_requester_company_signin WHERE singleton=1'),
      db.prepare('DELETE FROM penny_requester_company_states'),
      audit(db, actor.id, 'settings', 'company-signin', 'requester.company_signin_configured', new Date().toISOString()),
    ])
    return c.json({ saved: true })
  })
}
