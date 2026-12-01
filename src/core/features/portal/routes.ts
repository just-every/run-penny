import {releaseFiltersSchema} from '../releases/rich-repository'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { PennyRuntime } from '@/core/app/runtime'
import type { AppBindings } from '@/core/shared/bindings'
import { portalReadService } from './service'
import { clearRoadmapSession, roadmapBearerHash, roadmapSessionHash, setRoadmapSession } from '../auth/roadmap-session'
import { audienceAccess } from '../roadmap/audience'
import { namedRoadmapSlug } from '../roadmap/named-roadmap-settings'
import { publicRoadmapSettings } from '../roadmap/status-roadmap-settings'

interface PortalRouteEnvironment {
  Bindings: AppBindings
  Variables: { runtime: PennyRuntime }
}

export const publicRequestFiltersSchema = z.object({
  q: z.string().trim().min(1).max(200).optional(),
  board: z.string().trim().min(1).max(128).optional(),
  status: z.enum(['open', 'under_review', 'planned', 'in_progress', 'shipped', 'declined']).optional(),
  category:z.string().regex(/^[0-9A-HJKMNPQRSTVWXYZ]{26}$/u).optional(),
  sort: z.enum(['recent', 'votes','newest','trending']).optional(),
}).strict()

const publicSlugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'slug must be lowercase kebab-case').max(128)

export function registerPortalRoutes(app: Hono<PortalRouteEnvironment>): void {
  app.get('/api/public/boards', async (context) => context.json(await portalReadService(context.get('runtime').database).listBoards()))
  app.get('/api/public/requests', async (context) => {
    const filters = publicRequestFiltersSchema.safeParse(Object.fromEntries(Object.entries(context.req.query()).filter(([,value])=>value!=='')))
    if (!filters.success) return context.json({ error: 'validation_failed', message: 'Invalid public request filters.' }, 400)
    return context.json(await portalReadService(context.get('runtime').database).listRequests(filters.data))
  })
  app.get('/api/public/requests/:slug', async (context) => {
    const slug = publicSlugSchema.safeParse(context.req.param('slug'))
    if (!slug.success) return context.json({ error: 'validation_failed', message: 'Invalid public request slug.' }, 400)
    const result = await portalReadService(context.get('runtime').database).getRequest(slug.data)
    if (result.kind === 'redirect') return context.redirect(`/api/public/requests/${result.slug}`,301)
    if (result.kind === 'found') return context.json(result.request)
    return result.kind === 'withdrawn' ? context.json({ error: 'withdrawn' }, 410) : context.json({ error: 'not_found' }, 404)
  })
  app.get('/api/public/roadmap', async (context) => {
    context.header('Cache-Control', 'no-store')
    return context.json(await portalReadService(context.get('runtime').database).listRoadmap())
  })
  app.get('/api/public/roadmap/settings', async (context) => {
    context.header('Cache-Control', 'no-store')
    return context.json(await publicRoadmapSettings(context.get('runtime').database.binding))
  })
  app.get('/api/public/roadmap/:slug', async (context) => {
    context.header('Cache-Control', 'no-store')
    const item = await portalReadService(context.get('runtime').database).getRoadmapItem(context.req.param('slug'))
    return item ? context.json(item) : context.json({ error: 'not_found' }, 404)
  })
  app.get('/api/public/roadmaps', async (context) => {
    const { database, configuration } = context.get('runtime')
    context.header('Cache-Control', 'private, no-store')
    return context.json(await portalReadService(database).listNamedRoadmaps(await roadmapSessionHash(context.req.raw, configuration)))
  })
  app.post('/api/public/roadmaps/session', async (context) => {
    const { database, configuration } = context.get('runtime')
    context.header('Cache-Control', 'private, no-store')
    if (!configuration.appOrigin || context.req.header('Origin') !== configuration.appOrigin) return context.json({ error: 'forbidden_origin' }, 403)
    const hash = await roadmapBearerHash(context.req.header('Authorization') ?? null)
    const member = hash && await database.binding.prepare(`SELECT 1 FROM penny_named_roadmaps n
      WHERE n.audience='segment' AND ${audienceAccess} LIMIT 1`).bind(hash, new Date().toISOString()).first()
    if (!member || !hash) {
      // Verifying as another customer replaces the browser's prior authority.
      if (hash) clearRoadmapSession(context, configuration)
      return context.body(null, 204)
    }
    return await setRoadmapSession(context, hash, configuration) ? context.json({ admitted: true }) : context.body(null, 204)
  })
  app.get('/api/public/roadmaps/:roadmap', async (context) => {
    const { database, configuration } = context.get('runtime'), slug = namedRoadmapSlug.safeParse(context.req.param('roadmap'))
    context.header('Cache-Control', 'private, no-store')
    const roadmap = slug.success && await portalReadService(database).getNamedRoadmap(slug.data, await roadmapSessionHash(context.req.raw, configuration))
    return roadmap ? context.json(roadmap) : context.json({ error: 'not_found' }, 404)
  })
  app.get('/api/public/roadmaps/:roadmap/items/:slug', async (context) => {
    const { database, configuration } = context.get('runtime'), slug = namedRoadmapSlug.safeParse(context.req.param('roadmap'))
    context.header('Cache-Control', 'private, no-store')
    const item = slug.success && await portalReadService(database).getRoadmapItem(context.req.param('slug'), slug.data, await roadmapSessionHash(context.req.raw, configuration))
    return item ? context.json(item) : context.json({ error: 'not_found' }, 404)
  })
  app.get('/api/public/releases', async context => {const filters=releaseFiltersSchema.safeParse(context.req.query());if(!filters.success)return context.json({error:'validation_failed'},400);return context.json(await portalReadService(context.get('runtime').database).listReleases(filters.data))})
  app.get('/api/public/releases/:slug', async (context) => {
    const slug = publicSlugSchema.safeParse(context.req.param('slug'))
    if (!slug.success) return context.json({ error: 'validation_failed', message: 'Invalid public release slug.' }, 400)
    const release = await portalReadService(context.get('runtime').database).getRelease(slug.data)
    return release ? context.json(release) : context.json({ error: 'not_found' }, 404)
  })
}
