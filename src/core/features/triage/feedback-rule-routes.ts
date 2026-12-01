import type { Context, Hono } from 'hono'
import { parseMutationBody, type OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import { NativeError } from '../auth/native-tokens'
import { integrationOperator } from '../integrations/destinations'
import { guardedDatabase } from '../integrations/guarded-database'
import { sessionGuard, sessionReadGuard } from '../integrations/keys'
import { readDatabase } from '../integrations/read-database'
import { feedbackRulesInput } from './feedback-rule-input'
import { feedbackRuleSettings, previewFeedbackRules, saveFeedbackRules } from './feedback-rule-settings'

const path = '/api/operator/triage/rules'
export function registerFeedbackRuleRoutes(app: Hono<OperatorMutationEnvironment>) {
 app.get(path,c => admitted(c,'read',async db => c.json(db ? await feedbackRuleSettings(db) : { canConfigure:false })))
 app.post(`${path}/preview`,c => admitted(c,'preview',async db => {
  const input = await parseMutationBody(c,feedbackRulesInput)
  if (!input) return c.json({ error:'validation_failed' },400)
  return c.json(await previewFeedbackRules(db!,input.rules))
 }))
 app.put(path,c => admitted(c,'save',async (db,actor) => {
  const input = await parseMutationBody(c,feedbackRulesInput)
  if (!input) return c.json({ error:'validation_failed' },400)
  await saveFeedbackRules(db!,input.rules,actor)
  return c.json({ ok:true })
 }))
}

async function admitted(c: Context<OperatorMutationEnvironment>, mode: 'read' | 'preview' | 'save',
 action: (db: D1Database | null, actor: string) => Promise<Response>) {
 c.header('Cache-Control','private, no-store')
 try {
  const runtime = c.get('runtime')
  const { session,actor,db } = await integrationOperator(runtime,c.req.raw)
  if (!['owner','admin'].includes(session.operator.role)) {
   if (mode === 'read') {
    await db.prepare('SELECT 1').first()
    return await action(null,actor.id)
   }
   throw new NativeError('triage_settings_role_required',403)
  }
  const guard = mode === 'save' ? sessionGuard(session) : sessionReadGuard(session)
  guard.sql += " AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role IN ('owner','admin'))"
  guard.params.push(session.operatorId)
  const binding = runtime.database.binding
  return await action(mode === 'save' ? guardedDatabase(binding,guard) : readDatabase(binding,guard),actor.id)
 } catch (error) {
  if (error instanceof NativeError) return c.json({ error:error.code,...(error.hint ? { message:error.hint } : {}) },error.status)
  throw error
 }
}
