import { applyD1Migrations, reset } from 'cloudflare:test'
import { afterEach, expect, inject, it, vi } from 'vitest'
import type { FeedbackRule, FeedbackRulePreview, FeedbackRuleSettings } from '../../src/core/features/triage/feedback-rule-input'
import { assign, catalog, good, peer } from './ownership-fixture'
import { call, env, messages, mockMail, owner, requester } from './support'

const path = '/api/operator/triage/rules'

afterEach(() => vi.restoreAllMocks())
it('[TRIAGE-003] previews draft rules without writes and routes new feedback once through native capture', async () => {
 await reset()
 await applyD1Migrations(env.DB, inject('migrations'))
 mockMail()
 const cookie = await owner(), member = await peer(cookie)
 const self = (await catalog(cookie)).operators.find(operator => operator.id !== member.id)!
 const boardSlug = 'billing', otherBoard = 'onboarding'
 for (const slug of [boardSlug,otherBoard]) await good('/api/operator/boards',{ slug,name:slug,visibility:'public' },cookie,'POST',201)
 const boardId = (await catalog(cookie)).boards.find(board => board.slug === boardSlug)!.id
 await assign('boards',boardSlug,member.id,cookie)
 const tag = await good('/api/operator/catalog/tags',{ name:'Private export follow-up' },cookie,'POST',201)
 const rules: FeedbackRule[] = [
  { sourceType:'portal_request',boardId,keyword:'csv export',action:{ kind:'owner',targetId:self.id } },
  { sourceType:'portal_request',boardId,keyword:'csv export',action:{ kind:'owner',targetId:member.id } },
  { sourceType:'interview',boardId,keyword:'csv export',action:{ kind:'tag',targetId:tag.id } },
  { sourceType:'interview',boardId,keyword:null,action:{ kind:'tag',targetId:tag.id } },
 ]
 const capture = (wording:string, board = boardSlug) => good<{id:string}>('/api/operator/evidence',{
  sourceType:'interview',wording,boardSlug:board,observedAt:new Date().toISOString(),
 },cookie,'POST',201)
 const prior = await capture('We need a CSV export in finance')
 const elsewhere = await capture('We need a CSV export on the onboarding board',otherBoard)
 const identity = await requester('Feedback routing fixture')
 const boards = await good<{slug:string;subscriptionDisclosure?:{version:number}}[]>('/api/public/boards')
 const submit = (title:string, key:string, board = boardSlug) => good<{slug:string;moderationState:string}>('/api/public/requests',{
  title,description:'A customer request with supporting context',boardSlug:board,idempotencyKey:key,
  subscriptionVersion:boards.find(item => item.slug === board)?.subscriptionDisclosure?.version,
 },identity,'POST',201)
 const priorSubmission = await submit('CSV EXPORT for previous invoices',crypto.randomUUID())
 const linkedEvidence = (slug:string) => env.DB.prepare('SELECT l.evidence_id FROM request_evidence_links l JOIN requests r ON r.id=l.request_id WHERE r.slug=?').bind(slug).first<string>('evidence_id')
 const priorEvidenceId = await linkedEvidence(priorSubmission.slug)
 const ownerOf = async (entity:string, id:string) => (await good<{owner:{id:string}|null}>(`/api/operator/ownership/${entity}/${id}`,undefined,cookie)).owner?.id
 const snapshot = async () => (await env.DB.batch([
  'penny_feedback_rules','penny_feedback_capture_boards','evidence_tag_assignments','request_tag_assignments',
  'penny_evidence_owners','penny_request_owners','audit_entries','operators','feedback_import_native_revision',
 ].map(table => env.DB.prepare(`SELECT * FROM ${table} ORDER BY rowid`)))).map(result => result.results)
 const adminEmail = 'routing-admin@example.test'
 await good('/api/operator/settings/operators',{ email:adminEmail },cookie,'POST',202)
 const token = new URL(messages.findLast(message => message.to === adminEmail)!.url).searchParams.get('token')!
 const adminSession = await call('/auth/confirm',{ token })
 expect(adminSession.status).toBe(303)
 const admin = { Cookie:adminSession.headers.get('Set-Cookie')!.split(';')[0] }
 await env.DB.prepare("UPDATE oa_operators SET role='admin' WHERE email=?").bind(adminEmail).run()
 expect(await env.DB.prepare('SELECT id FROM operators WHERE email=?').bind(adminEmail).first()).toBeNull()
 const before = await snapshot()
 expect((await call(path,{ rules },cookie,'PUT')).status).toBe(409)
 const preview = await good<FeedbackRulePreview>(`${path}/preview`,{ rules },cookie)
 const adminPreview = await good<FeedbackRulePreview>(`${path}/preview`,{ rules },admin)
 expect(adminPreview.matches).toEqual(preview.matches)
 expect(preview.totalMatches).toBe(2)
 expect(preview.scanned).toBe(3)
 expect(preview.matches).toEqual(expect.arrayContaining([
  expect.objectContaining({ evidenceId:prior.id,position:3 }),
  expect.objectContaining({ evidenceId:priorEvidenceId,position:1 }),
 ]))
 expect(preview.matches).toHaveLength(2)
 expect(preview.matches.some(match => match.evidenceId === elsewhere.id)).toBe(false)
 expect(await snapshot()).toEqual(before)
 expect(await good(path,undefined,member.cookie)).toEqual({ canConfigure:false })
 expect((await call(`${path}/preview`,{ rules },member.cookie)).status).toBe(403)
 expect((await call(path,{ rules },member.cookie,'PUT')).status).toBe(403)
 expect((await call(`${path}/preview`,{ rules },{ ...cookie,Origin:'https://elsewhere.test' })).status).toBe(403)
 expect((await call(path,{ rules },{ ...cookie,Origin:'https://elsewhere.test' },'PUT')).status).toBe(403)
 expect((await call(path,{ rules,previewReceipt:preview.previewReceipt },admin,'PUT')).status).toBe(409)
 expect((await call(path,{ rules:[rules[1],rules[0],...rules.slice(2)],previewReceipt:preview.previewReceipt },cookie,'PUT')).status).toBe(409)
 expect((await call(`${path}/preview`,{ rules:[{ ...rules[0],action:{ kind:'publish',targetId:self.id } }] },cookie)).status).toBe(400)
 expect(await snapshot()).toEqual(before)
 await good(path,{ rules,previewReceipt:adminPreview.previewReceipt },admin,'PUT')
 const settings = await good<FeedbackRuleSettings>(path,undefined,cookie)
 expect(settings).toMatchObject({ canConfigure:true,rules })
 expect(await env.DB.prepare(`SELECT o.email FROM audit_entries a JOIN operators o ON o.id=a.actor_id WHERE a.action='triage.rules_saved'`).first('email')).toBe(adminEmail)
 const staleTag = await good('/api/operator/catalog/tags',{ name:'Temporary routing tag' },cookie,'POST',201)
 const staleRules = [{ ...rules[2],action:{ kind:'tag',targetId:staleTag.id } }]
 const stale = await good<FeedbackRulePreview>(`${path}/preview`,{ rules:staleRules },cookie)
 expect((await call(`/api/operator/catalog/tags/${staleTag.id}`,undefined,cookie,'DELETE')).status).toBe(204)
 const saved = await snapshot()
 expect((await call(path,{ rules:staleRules,previewReceipt:stale.previewReceipt },cookie,'PUT')).status).toBe(422)
 expect(await snapshot()).toEqual(saved)
 expect(await ownerOf('requests',priorSubmission.slug)).toBe(member.id)
 expect(await env.DB.prepare('SELECT tag_id FROM evidence_tag_assignments WHERE evidence_id=?').bind(prior.id).first()).toBeNull()

 const key = crypto.randomUUID()
 const submissions = await Promise.all([submit('New CSV Export for tax reports',key),submit('New CSV Export for tax reports',key)])
 expect(submissions[0]).toEqual(submissions[1])
 expect(await submit('New CSV Export for tax reports',key)).toEqual(submissions[0])
 expect(submissions[0].moderationState).toBe('awaiting_review')
 const evidenceId = (await linkedEvidence(submissions[0].slug))!
 expect(await ownerOf('requests',submissions[0].slug)).toBe(self.id)
 expect(await ownerOf('evidence',evidenceId)).toBe(self.id)
 const match = await capture('We need another csv export')
 const noMatch = await submit('Sort the feedback list by date',crypto.randomUUID(),otherBoard)
 expect(await ownerOf('requests',noMatch.slug)).toBeUndefined()
 expect(await ownerOf('evidence',(await linkedEvidence(noMatch.slug))!)).toBeUndefined()
 expect((await env.DB.prepare('SELECT evidence_id,tag_id FROM evidence_tag_assignments').all()).results).toEqual([{ evidence_id:match.id,tag_id:tag.id }])
 expect((await env.DB.prepare(`SELECT entity_id,action,json_extract(details_json,'$.position') AS position
  FROM audit_entries WHERE actor_id='feedback-routing' ORDER BY action`).all()).results).toEqual([
  { entity_id:evidenceId,action:'triage.rule_assigned',position:1 },
  { entity_id:match.id,action:'triage.rule_tagged',position:3 },
 ])
 expect((await call(`/api/public/requests/${submissions[0].slug}`)).status).toBe(404)
})
