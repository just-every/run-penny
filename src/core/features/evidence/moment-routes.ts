import type {Hono} from 'hono'
import type {OperatorMutationEnvironment} from '@/core/app/operator-mutations'
import {createUlid} from '@/core/shared/ulid'
import {hostFrameOrigins} from '../auth/host-frames'
import {NativeError} from '../auth/native-tokens'
import {base64urlDecode, base64urlEncode, equalBytes, sign} from '../auth/tokens'
import {boundedRawBody} from '../integrations/raw-body'
import {answerLimit, isMoment, momentPromptPath, moments, promptPage, type Moment} from './moment-prompt'
import {recordEvidence} from './write-service'

const systemActor = 'widget-moment'
const promptLifetime = 30 * 60 * 1000
const disclosure = 'Optional. Your response goes privately to the team.'

function signPrompt(secret: string, origin: string, moment: Moment, parent: string, id: string, expires: number) {
  return sign(secret, `${systemActor}:${JSON.stringify([origin, moment, parent, id, expires])}`)
}

function allowedParent(request: Request, allowlist: string[]): string | null {
  if (request.headers.get('Sec-Fetch-Dest') !== 'iframe') return null
  const referrer = request.headers.get('Referer')
  if (!referrer) return null
  try {
    const origin = new URL(referrer).origin
    return allowlist.includes(origin) ? origin : null
  } catch {
    return null
  }
}

function unavailable(status: number) {
  return promptPage('Feedback unavailable', 'Close this prompt and try again from the app.', status)
}

const received = () => promptPage('Thank you for your feedback', 'Your response was sent privately.', 200)

export function registerMomentRoutes(app: Hono<OperatorMutationEnvironment>) {
  app.on(['GET', 'POST'], momentPromptPath, async c => {
    const request = c.req.raw
    const origin = new URL(request.url).origin
    const moment = c.req.query('moment') ?? ''
    if (!isMoment(moment)) return unavailable(404)

    const runtime = c.get('runtime')
    const secret = runtime.configuration.authSecret
    if (!secret) return unavailable(503)
    const allowlist = await hostFrameOrigins(runtime)
    const {label, question} = moments[moment]

    if (request.method === 'GET') {
      const parent = allowedParent(request, allowlist)
      if (!parent) return unavailable(403)
      const id = createUlid(), expires = Date.now() + promptLifetime
      const signature = base64urlEncode(await signPrompt(secret, origin, moment, parent, id, expires))
      return promptPage(question, disclosure, 200, {parent, prompt: `${id}.${expires}.${signature}`})
    }

    if (request.headers.get('Origin') !== origin) return unavailable(403)
    if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/x-www-form-urlencoded') return unavailable(400)
    let fields: URLSearchParams
    try {
      fields = new URLSearchParams(new TextDecoder().decode(await boundedRawBody(request, 26_000)))
    } catch (error) {
      if (error instanceof NativeError) return unavailable(error.status)
      throw error
    }
    const parent = fields.get('parent'), prompt = fields.get('prompt'), rawAnswer = fields.get('answer')
    if (!parent || !prompt || rawAnswer === null || fields.size !== 3) return unavailable(400)
    const proof = /^([0-9A-HJKMNP-TV-Z]{26})\.(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(prompt)
    if (!proof || !allowlist.includes(parent)) return unavailable(403)
    const [, id, expiry, signature] = proof
    const expires = Number(expiry)
    const signed = base64urlDecode(signature)
    if (expires <= Date.now() || !signed) return unavailable(403)
    if (!equalBytes(signed, await signPrompt(secret, origin, moment, parent, id, expires))) return unavailable(403)

    // A native form sends CRLF for each line break. Match the textarea's length
    // and preserve its original line breaks in evidence and retry forms.
    const answer = rawAnswer.replace(/\r\n?/g, '\n').trim()
    if (!answer || answer.length > answerLimit) {
      return promptPage(question, disclosure, 400, {parent, prompt, error: 'Enter a short answer before sending.'})
    }

    const db = runtime.database.binding
    const alreadyReceived = () => db.prepare("SELECT 1 FROM audit_entries WHERE id=? AND actor_type='system' AND actor_id=? AND action='evidence.recorded'")
      .bind(id, systemActor).first()
    if (await alreadyReceived()) return received()

    const now = new Date().toISOString()
    const guard = createUlid()
    const initialOrigins = JSON.stringify([...runtime.configuration.publicOriginAllowlist])
    try {
      await recordEvidence(db, {sourceType: 'free_text', sourceLabel: `Widget · ${label}`, wording: answer, observedAt: now},
        null, now, undefined, undefined, {systemActor, auditId: id, statements: () => [
          db.prepare(`INSERT INTO requester_write_guards(id,permitted) VALUES(?,EXISTS(
            SELECT 1 FROM json_each(COALESCE((SELECT public_origin_allowlist FROM penny_frame_settings WHERE singleton=1),?))
            WHERE value=?
          ))`).bind(guard, initialOrigins, parent),
          db.prepare('DELETE FROM requester_write_guards WHERE id=?').bind(guard),
        ]})
    } catch {
      // The audit ID is unique and commits with the answer. Two submits or a
      // retry after a lost response acknowledge the one already saved answer.
      if (await alreadyReceived()) return received()
      return promptPage(question, disclosure, 503, {parent, prompt, answer, error: 'Penny could not save your feedback. Try again.'})
    }
    return received()
  })
}
