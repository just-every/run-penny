import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { parseMutationBody, type OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import { parseInput } from '../auth/native-routes'
import { NativeError } from '../auth/native-tokens'
import { integrationOperator } from '../integrations/destinations'
import { ownershipCatalog } from '../ownership/repository'
import { applyEvidenceBatch, previewEvidenceBatch, undoEvidenceBatch } from './evidence-batch-repository'
import { EVIDENCE_BATCH_LIMIT, evidenceBatchPath } from './evidence-batch-types'

const recordIdLength = 160
const recordId = z.string().min(1).max(recordIdLength)
// Each identifier code unit may occupy six bytes when JSON-escaped.
const maxBatchBytes = (EVIDENCE_BATCH_LIMIT + 2) * (6 * recordIdLength + 3) + 1024
const selection = z.object({
  evidenceIds: z.array(recordId).min(1).max(EVIDENCE_BATCH_LIMIT).refine(ids => new Set(ids).size === ids.length),
  tagId: recordId.optional(),
  operatorId: recordId.nullable().optional(),
}).strict()
const hasAction = (value: z.infer<typeof selection>) => value.tagId !== undefined || value.operatorId !== undefined
const previewInput = selection.refine(hasAction)
const applyInput = selection.extend({ id: z.uuid(), revision: z.string().regex(/^[0-9a-f]{64}\.[0-9a-f]{64}$/) }).refine(hasAction)

export function registerEvidenceBatchRoutes(app: Hono<OperatorMutationEnvironment>) {
  app.get(evidenceBatchPath + '/options', c => admitted(c, async db => {
    const [tags, owners] = await Promise.all([
      db.prepare('SELECT id,name FROM tags ORDER BY name,id').all(),
      ownershipCatalog(db),
    ])
    return c.json({ tags: tags.results, operators: owners.operators })
  }))
  app.post(evidenceBatchPath + '/preview', c => admitted(c, async (db, actor) => {
    const input = await parseInput(c.req.raw, previewInput, maxBatchBytes)
    return c.json(await previewEvidenceBatch(db, actor, input))
  }))
  app.post(evidenceBatchPath, c => admitted(c, async (db, actor) => {
    const input = await parseInput(c.req.raw, applyInput, maxBatchBytes)
    return c.json(await applyEvidenceBatch(db, actor, input), 201)
  }))
  app.post(evidenceBatchPath + '/:id/undo', c => admitted(c, async (db, actor) => {
    const id = z.uuid().safeParse(c.req.param('id'))
    if (!id.success || !await parseMutationBody(c, z.object({}).strict())) return c.json({ error: 'validation_failed' }, 400)
    return c.json(await undoEvidenceBatch(db, actor, id.data))
  }))
}

async function admitted(c: Context<OperatorMutationEnvironment>, action: (db: D1Database, actor: string) => Promise<Response>) {
  c.header('Cache-Control', 'private, no-store')
  try {
    const { db, actor } = await integrationOperator(c.get('runtime'), c.req.raw)
    return await action(db, actor.id)
  } catch (error) {
    if (error instanceof NativeError) return c.json({ error: error.code, ...(error.hint ? { message: error.hint } : {}) }, error.status)
    throw error
  }
}
