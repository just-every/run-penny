import type { Hono } from 'hono'
import { z } from 'zod'
import type { OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import { parseInput } from '../auth/native-routes'
import { NativeError } from '../auth/native-tokens'
import { ownerMutation } from '../auth/owner-mutation'
import { requireRequesterIdentity } from '../auth/requester'
import { dataOperationInProgress } from '../data/operation-in-progress'
import { integrationOperator } from '../integrations/destinations'
import { limitPublicWrite } from '../requests/mutation-boundaries'
import { listSegments } from '../segments/repository'
import { recordId } from '../submission-forms/questions'
import { readSubmissionAnswers } from '../submission-forms/repository'
import { newPoll, pollAnswer } from './input'
import { closePoll, createPoll, readPollResults, readPublicPoll, submitPollAnswer } from './repository'

const reportQuery = z.object({ segment: recordId.optional() }).strict()
const targetSlug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u).max(128)

function readSlug(value: string | undefined) {
 const parsed = targetSlug.safeParse(value)
 if (!parsed.success) throw new NativeError('validation_failed', 400)
 return parsed.data
}

export function registerPollRoutes(app: Hono<OperatorMutationEnvironment>) {
 for (const kind of ['requests', 'releases'] as const) {
  const publicPath = `/api/public/${kind}/:slug/poll`, operatorPath = `/api/operator/${kind}/:slug/polls`
  app.get(publicPath, async c => {
   c.header('Cache-Control', 'no-store')
   return c.json({ poll: await readPublicPoll(c.get('runtime').database.binding, kind, readSlug(c.req.param('slug'))) })
  })
  app.post(publicPath, async c => {
   c.header('Cache-Control', 'no-store')
   const runtime = c.get('runtime'), input = await parseInput(c.req.raw, pollAnswer)
   const maintenance = await dataOperationInProgress(runtime.database.binding)
   if (maintenance) throw maintenance
   await limitPublicWrite(runtime, c.req.raw)
   const identity = await requireRequesterIdentity(runtime, c.req.raw)
   await limitPublicWrite(runtime, c.req.raw, identity.requesterId)
   await submitPollAnswer(runtime.database, identity, kind, readSlug(c.req.param('slug')), input)
   return c.body(null, 204)
  })
  app.get(operatorPath, async c => {
   c.header('Cache-Control', 'no-store')
   const { db, session } = await integrationOperator(c.get('runtime'), c.req.raw)
   const query = reportQuery.safeParse(c.req.query())
   if (!query.success || (c.req.queries('segment')?.length ?? 0) > 1) throw new NativeError('validation_failed', 400)
   const segment = query.data.segment ?? null, slug = readSlug(c.req.param('slug'))
   const [polls, segments, submissions] = await Promise.all([
    readPollResults(db, kind, slug, segment),
    listSegments(db),
    kind === 'requests' ? readSubmissionAnswers(db, slug, segment) : [],
   ])
   if (segment && !segments.some(row => row.id === segment)) throw new NativeError('not_found', 404)
   return c.json({ polls, segments: segments.map(({ id, name }) => ({ id, name })), submissions, canConfigure: session.operator.role === 'owner' })
  })
  app.post(operatorPath, async c => {
   const { db, actor } = await ownerMutation(c.get('runtime'), c.req.raw)
   const input = await parseInput(c.req.raw, newPoll)
   return c.json(await createPoll(db, kind, readSlug(c.req.param('slug')), input, actor.id, new Date().toISOString()), 201)
  })
  app.post(`${operatorPath}/:id/close`, async c => {
   const { db, actor } = await ownerMutation(c.get('runtime'), c.req.raw)
   const id = recordId.safeParse(c.req.param('id'))
   if (!id.success) throw new NativeError('validation_failed', 400)
   await closePoll(db, kind, readSlug(c.req.param('slug')), id.data, actor.id, new Date().toISOString())
   return c.body(null, 204)
  })
 }
}
