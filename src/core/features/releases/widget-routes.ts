import type { Hono } from 'hono'
import { z } from 'zod'
import { mutationFailure, type OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import type { PennyRuntime } from '@/core/app/runtime'
import { releaseReactions, widgetReleasesPath as base, type ReleaseReaction } from '@/core/shared/api/widget-releases'
import { parseInput } from '../auth/native-routes'
import { NativeError } from '../auth/native-tokens'
import { hasRequesterIdentity, requireRequesterIdentity } from '../auth/requester'
import { releaseAttachmentResponse } from './attachments'
import { widgetReleaseAudience } from './widget-audience'
import { listWidgetReleases, markWidgetReleasesSeen, reactToWidgetRelease, widgetReleaseNotes } from './widget-repository'

const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(128)
const seenInput = z.object({ slugs: z.array(slug).min(1).max(100) }).strict()
const reactionInput = z.object({ reaction: z.enum(Object.keys(releaseReactions) as ReleaseReaction[]).nullable() }).strict()
const viewer = (runtime: PennyRuntime, request: Request) =>
  hasRequesterIdentity(request) ? requireRequesterIdentity(runtime, request) : null

function sameOrigin(runtime: PennyRuntime, request: Request) {
  if (request.headers.get('Origin') !== runtime.configuration.appOrigin) throw new NativeError('forbidden_origin', 403)
}

export function registerReleaseWidgetRoutes(app: Hono<OperatorMutationEnvironment>) {
  app.use(base, async (c, next) => { c.header('Cache-Control', 'no-store'); await next() })
  app.use(`${base}/*`, async (c, next) => { c.header('Cache-Control', 'no-store'); await next() })
  app.get(base, async c => {
    const runtime = c.get('runtime')
    return c.json(await listWidgetReleases(runtime.database.binding, await viewer(runtime, c.req.raw)))
  })
  app.get(`${base}/:slug`, async c => {
    const runtime = c.get('runtime')
    return c.json(await widgetReleaseNotes(runtime.database.binding, await viewer(runtime, c.req.raw), c.req.param('slug')))
  })
  app.get(`${base}/:slug/attachments/:id`, async c => {
    const runtime = c.get('runtime')
    const audience = widgetReleaseAudience(await viewer(runtime, c.req.raw))
    try {
      return await releaseAttachmentResponse(runtime.database.binding, runtime.blobs, c.req.param('slug'), c.req.param('id'), audience)
    } catch (error) {
      return mutationFailure(c, error)
    }
  })
  app.post(`${base}/seen`, async c => {
    const runtime = c.get('runtime')
    sameOrigin(runtime, c.req.raw)
    const identity = await requireRequesterIdentity(runtime, c.req.raw)
    const { slugs } = await parseInput(c.req.raw, seenInput)
    await markWidgetReleasesSeen(runtime.database.binding, identity, slugs)
    return c.json({ ok: true })
  })
  app.put(`${base}/:slug/reaction`, async c => {
    const runtime = c.get('runtime')
    sameOrigin(runtime, c.req.raw)
    const identity = await requireRequesterIdentity(runtime, c.req.raw)
    const { reaction } = await parseInput(c.req.raw, reactionInput)
    return c.json(await reactToWidgetRelease(runtime.database.binding, identity, c.req.param('slug'), reaction))
  })
}
