import type { Context, Hono } from 'hono'
import type { Session } from '../../../../base/modules/operator-auth/index.mjs'
import { parseMutationBody, type OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import { NativeError } from '../auth/native-tokens'
import { authConfig, operatorSession } from '../auth/operator'
import { base64urlDecode, base64urlEncode, equalBytes, sign } from '../auth/tokens'
import { guardedDatabase } from '../integrations/guarded-database'
import { sessionGuard, sessionReadGuard } from '../integrations/keys'
import { readDatabase } from '../integrations/read-database'
import { feedbackRulesInput, saveFeedbackRulesInput, type FeedbackRule } from './feedback-rule-input'
import { feedbackRuleSettings, previewFeedbackRules, saveFeedbackRules } from './feedback-rule-settings'

const path = '/api/operator/triage/rules'
export function registerFeedbackRuleRoutes(app: Hono<OperatorMutationEnvironment>) {
 app.get(path,c => admitted(c,'read',async (db,session) => {
  if (canConfigure(session)) return c.json(await feedbackRuleSettings(db))
  await db.prepare('SELECT 1').first()
  return c.json({ canConfigure:false })
 }))
 app.post(`${path}/preview`,c => admitted(c,'preview',async (db,session) => {
  const input = await parseMutationBody(c,feedbackRulesInput)
  if (!input) return c.json({ error:'validation_failed' },400)
  const result = await previewFeedbackRules(db,input.rules)
  return c.json({ ...result, previewReceipt: base64urlEncode(await previewSignature(c,session,input.rules)) })
 }))
 app.put(path,c => admitted(c,'save',async (db,session) => {
  const input = await parseMutationBody(c,saveFeedbackRulesInput)
  if (!input) return c.json({ error:'validation_failed' },400)
  const receipt = base64urlDecode(input.previewReceipt ?? '')
  if (!receipt || !equalBytes(receipt,await previewSignature(c,session,input.rules))) {
   throw new NativeError('feedback_rule_preview_required',409,'Preview the current draft before saving.')
  }
  await saveFeedbackRules(db,input.rules,session.operator)
  return c.json({ ok:true })
 }))
}

function canConfigure(session: Session) {
 return session.operator.role === 'owner' || session.operator.role === 'admin'
}

// Bind the read-only preview to the exact ordered draft and the current session.
function previewSignature(c: Context<OperatorMutationEnvironment>, session: Session, rules: FeedbackRule[]) {
 const { SESSION_SECRET } = authConfig(c.get('runtime'))
 return sign(SESSION_SECRET,JSON.stringify(['feedback-rule-preview',session.id,session.operator.version,rules]))
}

async function admitted(c: Context<OperatorMutationEnvironment>, mode: 'read' | 'preview' | 'save',
 action: (db: D1Database, session: Session) => Promise<Response>) {
 c.header('Cache-Control','private, no-store')
 try {
  const runtime = c.get('runtime')
  if (mode !== 'read' && c.req.header('Origin') !== runtime.configuration.appOrigin) throw new NativeError('forbidden_origin',403)
  const session = await operatorSession(runtime,c.req.raw)
  if (!session) throw new NativeError('unauthenticated',401)
  const canManage = canConfigure(session)
  if (!canManage && mode !== 'read') throw new NativeError('triage_settings_role_required',403)
  const guard = mode === 'save' ? sessionGuard(session) : sessionReadGuard(session)
  if (canManage) {
   guard.sql += " AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role IN ('owner','admin'))"
   guard.params.push(session.operatorId)
  }
  const binding = runtime.database.binding
  return await action(mode === 'save' ? guardedDatabase(binding,guard) : readDatabase(binding,guard),session)
 } catch (error) {
  if (error instanceof NativeError) return c.json({ error:error.code,...(error.hint ? { message:error.hint } : {}) },error.status)
  throw error
 }
}
