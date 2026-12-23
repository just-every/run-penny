import type { Hono } from 'hono'
import { z } from 'zod'
import { mutationFailure, parseMutationBody, type OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import { NativeError } from '../auth/native-tokens'
import { integrationOperator } from '../integrations/destinations'
import { joinRequesters } from './identity-join'
import { planJoin } from './identity-join-plan'

const identifier = z.string().regex(/^[0-9A-HJKMNPQRSTVWXYZ]{26}$/u)
const joinSchema = z.object({ otherId: identifier, planHash: z.string().regex(/^[0-9a-f]{64}$/u) }).strict()

/** Two records of one person become one. Only the owner reads the plan and says yes. */
export function registerIdentityJoinRoutes(app: Hono<OperatorMutationEnvironment>) {
  const owner = async (...input: Parameters<typeof integrationOperator>) => {
    const admitted = await integrationOperator(...input)
    if (admitted.session.operator.role !== 'owner') throw new NativeError('owner_required', 403, 'Only the owner can join two people. Ask them to open this page.')
    return admitted
  }
  app.get('/api/operator/requesters/:requesterId/join', async context => {
    const { db } = await owner(context.get('runtime'), context.req.raw)
    const person = identifier.safeParse(context.req.param('requesterId')), other = identifier.safeParse(context.req.query('other'))
    if (!person.success || !other.success) return context.json({ error: 'validation_failed', message: 'Choose two people.' }, 400)
    try { return context.json(await planJoin(db, person.data, other.data)) } catch (error) { return mutationFailure(context, error) }
  })
  app.post('/api/operator/requesters/:requesterId/join', async context => {
    const { db, actor } = await owner(context.get('runtime'), context.req.raw)
    const person = identifier.safeParse(context.req.param('requesterId')), input = await parseMutationBody(context, joinSchema)
    if (!person.success || !input) return context.json({ error: 'validation_failed', message: 'Choose two people and read what will move first.' }, 400)
    try { return context.json(await joinRequesters(db, person.data, input.otherId, input.planHash, actor.id)) } catch (error) { return mutationFailure(context, error) }
  })
}
