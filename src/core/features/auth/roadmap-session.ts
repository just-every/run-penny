import type { Context } from 'hono'
import { parse, parseSigned, serialize, serializeSigned } from 'hono/utils/cookie'
import type { RuntimeConfiguration } from '@/core/platform/configuration'
import { digest } from './native-tokens'

const cookie = 'penny_roadmap_session'
const signingKey = (secret: string) => `penny:roadmap-session:${secret}`
const cookieName = (secure: boolean) => secure ? '__Host-' + cookie : cookie
const httpsOrigin = (origin?: string) => origin !== undefined && new URL(origin).protocol === 'https:'

// Public document navigation cannot carry the requester's browser-local bearer
// header. Sign its hash as a separate credential for read-only roadmap admission.
export async function setRoadmapSession(c: Context, hash: string, configuration: RuntimeConfiguration) {
 const { appOrigin, authSecret } = configuration
 if (!authSecret || !appOrigin) return false
 const secure = httpsOrigin(appOrigin)
 c.header('Set-Cookie', await serializeSigned(cookieName(secure), hash, signingKey(authSecret), {
  httpOnly: true, sameSite: 'Lax', secure, path: '/', maxAge: 30 * 86400,
 }), { append: true })
 return true
}

export function clearRoadmapSession(c: Context, { appOrigin }: RuntimeConfiguration) {
 const secure = httpsOrigin(appOrigin), name = cookieName(secure)
 if (parse(c.req.header('Cookie') ?? '', name)[name] === undefined) return
 c.header('Set-Cookie', serialize(name, '', { httpOnly: true, sameSite: 'Lax', secure, path: '/', maxAge: 0 }), { append: true })
}

export async function roadmapSessionHash(request: Request, { authSecret, appOrigin }: RuntimeConfiguration): Promise<string | null> {
 const authorization = request.headers.get('Authorization')
 if (authorization !== null) {
  return roadmapBearerHash(authorization)
 }
 const header = request.headers.get('Cookie')
 if (!header || !authSecret) return null
 const name = cookieName(httpsOrigin(appOrigin))
 const hash = (await parseSigned(header, signingKey(authSecret), name))[name]
 return typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash) ? hash : null
}

export async function roadmapBearerHash(authorization: string | null) {
 const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization ?? '')?.[1]
 return token ? digest(token) : null
}
