import { readPersonProfile } from '../accounts/person-profile-read'
import { isRequesterProfileId } from '../accounts/person-profile'
import { decisionDatabase } from '../decisions/authority'
import { workspaceClock } from '../settings/workspace-clock'
import { loopHealthRecords } from './loop-health-read'
import type { LoopHealthMetric } from './loop-health-types'
import { pagedUpdates } from './update-list'
import { validateListSearch, ListQueryError, type ListEntity } from './list-query'
import { pagedList, pagedModeration } from './paged-service'
import { searchRecords } from './search-repository'
import type { Hono } from 'hono'
import type { PennyRuntime } from '@/core/app/runtime'
import { hasOperatorSession } from '@/core/features/auth/operator'
import type { AppBindings } from '@/core/shared/bindings'
import { workspaceReadService } from './service'

interface WorkspaceRouteEnvironment {
  Bindings: AppBindings
  Variables: { runtime: PennyRuntime }
}

async function loopHealthToday(runtime:PennyRuntime):Promise<string>{
 const clock=await workspaceClock(runtime)
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:clock.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date())
 const value=(type:string)=>parts.find(part=>part.type===type)!.value
 return `${value('year')}-${value('month')}-${value('day')}`
}

export function registerWorkspaceReadRoutes(app: Hono<WorkspaceRouteEnvironment>): void {
  app.use('/api/operator/*', async (context, next) => {
    if (!await hasOperatorSession(context.get('runtime'), context.req.raw)) return context.json({ authenticated: false }, 401)
    await next()
  })

  for (const entity of ['evidence','requests','decisions','roadmap','releases','accounts','requesters'] as ListEntity[]) {
    app.get(`/api/operator/${entity}`, async context => {
      try { return context.json(await pagedList(context.get('runtime').database, entity, validateListSearch(context.req.query()))) }
      catch(error) { if(error instanceof ListQueryError)return context.json({error:error.message},400);throw error }
    })
  }
  app.get('/api/operator/moderation', async context => {
    try { return context.json(await pagedModeration(context.get('runtime').database,validateListSearch(context.req.query()))) }
    catch(error) { if(error instanceof ListQueryError)return context.json({error:error.message},400);throw error }
  })
  app.get('/api/operator/roadmap-updates', async context => {
    try { return context.json(await pagedUpdates(context.get('runtime').database,validateListSearch(context.req.query()))) }
    catch(error) { if(error instanceof ListQueryError)return context.json({error:error.message},400);throw error }
  })
  app.get('/api/operator/search', async context => {
    try { return context.json(await searchRecords(context.get('runtime').database,validateListSearch(context.req.query()))) }
    catch(error) { if(error instanceof ListQueryError)return context.json({error:error.message},400);throw error }
  })
  app.get('/api/operator/loop-health', async context => {
    const metric=context.req.query('metric'),page=Number(context.req.query('page')??'1')
    if(!metric||!['ownership','response','notified','promises'].includes(metric)||!Number.isSafeInteger(page)||page<1||page>10000)return context.json({error:'Invalid loop health metric or page'},400)
    const runtime=context.get('runtime')
    return context.json(await loopHealthRecords(runtime.database.binding,await loopHealthToday(runtime),metric as LoopHealthMetric,page))
  })
  app.get('/api/operator/overview', async (context) => {
    try { return context.json(await workspaceReadService(context.get('runtime').database).getOverview(validateListSearch(context.req.query()),await loopHealthToday(context.get('runtime')))) }
    catch(error) { if(error instanceof ListQueryError)return context.json({error:error.message},400);throw error }
  })
  app.get('/api/operator/decisions/:slug', async (context) => {
    const decision = await workspaceReadService(context.get('runtime').database).findDecision(context.req.param('slug'))
    return decision ? context.json(decision) : context.json({ error: 'not_found' }, 404)
  })
  app.get('/api/operator/releases/:slug', async (context) => {
    const release = await workspaceReadService(context.get('runtime').database).findRelease(context.req.param('slug'))
    return release ? context.json(release) : context.json({ error: 'not_found' }, 404)
  })
  app.get('/api/operator/requesters/:id', async context => {
    context.header('Cache-Control', 'private, no-store')
    const id = context.req.param('id')
    if (!isRequesterProfileId(id)) return context.json({ error: 'validation_failed', message: 'Invalid requester ID.' }, 400)
    const db = await decisionDatabase(context.get('runtime'), context.req.raw)
    const profile = await readPersonProfile(db, id)
    return profile ? context.json(profile) : context.json({ error: 'not_found' }, 404)
  })
  app.get('/api/operator/accounts/:slug', async (context) => {
    const account = await workspaceReadService(context.get('runtime').database).findAccount(context.req.param('slug'))
    return account ? context.json(account) : context.json({ error: 'not_found' }, 404)
  })
}
