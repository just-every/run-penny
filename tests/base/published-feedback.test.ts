import { applyD1Migrations, reset } from 'cloudflare:test'
import { expect, inject, it, vi } from 'vitest'
import type { PublicBoard, PublicRequestCard, PublicRequestDetail, PublicRoadmapItem } from '@/core/shared/api/public'
import type { RequestContext } from '@/core/features/requests/operator-context'
import type { Archive, ErasureJournal } from '@/core/features/data/archive'
import { json } from './decision-loop-fixture'
import { call, env, messages, mockMail, owner, requester, uploadRequestAttachment } from './support'

it('[REQ-038] corrects published feedback in place while preserving evidence, history and notification custody', async () => {
  await applyD1Migrations(env.DB,inject('migrations'))
  const operator = await owner()
  const read = <T>(path: string) => json<T>(call(path))
  const write = <T = Record<string,string>>(path: string, body: unknown, method = 'POST', status = 200) =>
    json<T>(call(path,body,operator,method),status)
  mockMail()
  try {
    const customer = await requester('Feedback author')
    await write('/api/operator/boards',{slug:'reporting',name:'Reporting',visibility:'public',moderationMode:'hold'},'POST',201)
    await write('/api/operator/boards/reporting',{categoryMode:'optional'},'PATCH')
    await write('/api/operator/boards',{slug:'other',name:'Other board',visibility:'public'},'POST',201)
    const foreignRequest = await write('/api/operator/requests',{title:'Other request',description:'An unrelated request.',boardSlug:'other'},'POST',201)
    await write(`/api/operator/moderation/${foreignRequest.slug}`,{verdict:'approved',title:'Other request',description:'An unrelated request.',boardSlug:'other',displayName:'Team'})
    const category = async (board: string, name: string) => write(`/api/operator/boards/${board}/categories`,{name},'POST',201)
    const previousCategory = await category('reporting','Manual exports')
    const nextCategory = await category('reporting','Scheduled reports')
    const foreignCategory = await category('other','Unrelated category')
    const original = {title:'Spindrift exports',description:'Original customer wording for a spreadsheet export.'}
    const changed = {title:'Juniper workbook scheduling',description:'Schedule a monthly workbook for finance.'}
    const board = (await read<PublicBoard[]>('/api/public/boards')).find(board=>board.slug==='reporting')!
    const subscriptionVersion = board.subscriptionDisclosure?.version
    const submitted = await json(call('/api/public/requests',{
      ...original,boardSlug:'reporting',categoryId:previousCategory.id,subscriptionVersion,idempotencyKey:crypto.randomUUID(),
    },customer),201)
    const slug = submitted.slug
    const path = `/api/operator/requests/${slug}`
    const publicPath = `/api/public/requests/${slug}`
    const context = () => json<RequestContext>(call(`${path}/context`,undefined,operator))
    const detail = () => read<PublicRequestDetail>(publicPath)
    const proposed = {...changed,categoryId:nextCategory.id}
    expect((await call(path,proposed,operator,'PATCH')).status).toBe(404)
    await write(`/api/operator/moderation/${slug}`,{verdict:'approved',...original,boardSlug:'reporting',displayName:'Customer'})
    const comment = await write(`${path}/comments`,{body:'Old operator clarification'},'POST',201)
    const requesterComment = await json(call(`${publicPath}/comments`,{body:'Old customer clarification'},customer),201)
    const heldComment = await json(call(`${publicPath}/comments`,{body:'Private held comment'},customer),201)
    await write(`/api/operator/comments/${requesterComment.id}/moderate`,{verdict:'approved',publicAuthorDisplayName:'Customer'})
    const originalFile = new File(['original PDF bytes'],'schedule.pdf',{type:'application/pdf'})
    const originalBytes = new Uint8Array(await originalFile.arrayBuffer())
    const file = await json(uploadRequestAttachment(slug,originalFile,customer),201)
    await write(`/api/operator/attachments/${file.id}/moderate`,{verdict:'approved'})
    expect((await call(`${publicPath}/vote`,{emailUpdates:true,subscriptionVersion},customer)).status).toBe(204)
    expect((await call(`${publicPath}/follow`,{},customer)).status).toBe(204)
    const publication = {status:'planned',body:'Old status wording',pinned:true,publicEta:'2027-Q2',idempotencyKey:crypto.randomUUID()}
    await write(`${path}/status-updates`,publication)
    const before = await detail()
    const status = before.statusUpdates[0]
    const statusPath = `${path}/status-updates/${status.id}`
    const requestId = (await context()).requestId
    const effects = ['notification_events','notification_intents','notification_batches','notification_attempts','penny_integration_events']
    const snapshot = async (tables: string[]) => (await env.DB.batch(tables.map(table =>
      env.DB.prepare(`SELECT * FROM ${table} ORDER BY rowid`)))).map(result=>result.results)
    const beforeEffects = await snapshot(effects)
    expect(beforeEffects[1]).toEqual(expect.arrayContaining([expect.objectContaining({event_id:status.id})]))
    const requestBefore = await env.DB.prepare('SELECT * FROM requests WHERE id=?').bind(requestId).first()
    const statusBefore = await env.DB.prepare('SELECT * FROM request_status_updates WHERE id=?').bind(status.id).first()
    const notifyCount = messages.length
    const evidence = await snapshot(['evidence_items','evidence_versions','request_evidence_links'])
    const filePath = `/api/public/attachments/${file.id}`
    expect(new Uint8Array(await (await call(filePath)).arrayBuffer())).toEqual(originalBytes)

    expect((await call(path,proposed,{},'PATCH')).status).toBe(401)
    expect((await call(path,proposed,{...operator,Origin:'https://foreign.test'},'PATCH')).status).toBe(403)
    expect((await call(path,{...proposed,categoryId:foreignCategory.id},operator,'PATCH')).status).toBe(400)
    expect((await call(`${path}/comments/${heldComment.id}`,{body:'Must not publish held text'},operator,'PATCH')).status).toBe(404)
    expect((await call(`/api/operator/requests/${foreignRequest.slug}/comments/${comment.id}`,{body:'Wrong request'},operator,'PATCH')).status).toBe(404)
    expect((await call(statusPath,{body:'Change status?',status:'shipped',publicEta:'2027-Q4'},operator,'PATCH')).status).toBe(400)
    expect((await call(statusPath,{body:'Correction',reason:'Customer details copied to audit'},operator,'PATCH')).status).toBe(400)
    expect(await detail()).toEqual(before)
    expect((await context()).publishedEdits).toEqual([])

    await write(path,proposed,'PATCH')
    await write(`${path}/comments/${comment.id}`,{body:'Corrected operator clarification'},'PATCH')
    await write(`${path}/comments/${requesterComment.id}`,{body:'Corrected customer clarification'},'PATCH')
    await write(statusPath,{body:'Corrected status wording',reason:'factual_correction'},'PATCH')
    await write(`${path}/attachments/${file.id}/withdraw`,{})
    await write(`${path}/attachments/${file.id}/withdraw`,{})
    await write(path,proposed,'PATCH')
    await write(`${path}/status-updates`,publication)

    const current = await detail()
    expect(current).toMatchObject({...changed,slug,publishedAt:before.publishedAt,status:'planned',publicEta:'2027-Q2',category:{id:nextCategory.id},attachments:[]})
    expect(current.comments).toEqual(before.comments.map(row=>({...row,body:row.id===comment.id?'Corrected operator clarification':'Corrected customer clarification',edited:true})))
    expect(current.statusUpdates).toEqual([{...status,body:'Corrected status wording'}])
    const apiKey = await write('/api/operator/integrations/keys',{name:'Reader',scopes:['requests:read','comments:read','status:read']},'POST',201)
    const api = (suffix = '') => call(`/api/v1/requests/${slug}${suffix}`,undefined,{Authorization:`Bearer ${apiKey.token}`})
    expect(await json(api())).toEqual({kind:'found',request:current})
    expect(await json(api('/comments'))).toEqual(current.comments)
    expect(await json(api('/status-updates'))).toEqual(current.statusUpdates)
    expect(await env.DB.prepare('SELECT * FROM request_status_updates WHERE id=?').bind(status.id).first())
      .toEqual({...statusBefore,corrected_body:'Corrected status wording',updated_at:expect.any(String)})
    expect(await env.DB.prepare('SELECT * FROM requests WHERE id=?').bind(requestId).first())
      .toEqual({...requestBefore,public_title:changed.title,public_description:changed.description,category_id:nextCategory.id,updated_at:expect.any(String)})
    expect(await read<PublicRequestCard[]>('/api/public/requests?board=reporting&q=Juniper')).toMatchObject([{slug,title:changed.title}])
    expect(await read<PublicRequestCard[]>('/api/public/requests?board=reporting&q=Spindrift')).toEqual([])
    expect(await read<PublicRequestCard[]>(`/api/public/requests?board=reporting&category=${previousCategory.id}`)).toEqual([])
    expect(await read<PublicRequestCard[]>(`/api/public/requests?board=reporting&category=${nextCategory.id}`)).toMatchObject([{slug,title:changed.title}])
    const settings = await json<{settings:Record<string,unknown>}>(call('/api/operator/settings/status-roadmap',undefined,operator))
    await write('/api/operator/settings/status-roadmap',{...settings.settings,source:'request_statuses',boardSlugs:['reporting']},'PUT')
    expect(await read<PublicRoadmapItem[]>('/api/public/roadmap')).toMatchObject([{slug,title:changed.title,publicEta:'2027-Q2'}])
    expect((await call(filePath)).status).toBe(404)
    expect((await call(`/api/operator/attachments/${file.id}/moderate`,{verdict:'approved'},operator)).status).toBe(404)
    expect(new Uint8Array(await (await call(`/api/operator/attachments/${file.id}`,undefined,operator)).arrayBuffer())).toEqual(originalBytes)
    expect(await snapshot(effects)).toEqual(beforeEffects)
    expect(messages).toHaveLength(notifyCount)
    expect(await snapshot(['evidence_items','evidence_versions','request_evidence_links'])).toEqual(evidence)

    const activity = await json<{requests:{title:string;description:string}[]}>(call('/api/public/requester/activity',undefined,customer))
    expect(activity.requests).toMatchObject([changed])
    const history = await context()
    expect(history.requestId).toBe(requestId)
    expect(history.publishedEdits).toHaveLength(5)
    expect(history.publishedEdits).toEqual(expect.arrayContaining([
      expect.objectContaining({subject:'Request',subjectId:requestId,previousTitle:original.title,previousBody:original.description,previousCategory:'Manual exports',editor:'Owner',editedAt:expect.any(String)}),
      expect.objectContaining({subject:'Comment',subjectId:comment.id,previousBody:'Old operator clarification'}),
      expect.objectContaining({subject:'Comment',subjectId:requesterComment.id,previousBody:'Old customer clarification'}),
      expect.objectContaining({subject:'Status update',subjectId:status.id,previousBody:publication.body}),
      expect.objectContaining({subject:'Attachment',subjectId:file.id,previousBody:originalFile.name}),
    ]))
    const editorId = await env.DB.prepare('SELECT id FROM operators WHERE display_name=?').bind('Owner').first<string>('id')
    const audits = await env.DB.prepare(`SELECT actor_id,entity_id,action,details_json FROM audit_entries
      WHERE action IN ('request.wording_edited','request.comment_edited','request.status_wording_edited','request.attachment_withdrawn')`).all()
    expect(audits.results).toHaveLength(5)
    expect(audits.results).toEqual(expect.arrayContaining([
      [requestId,'request.wording_edited','wording_correction'],[comment.id,'request.comment_edited','wording_correction'],
      [requesterComment.id,'request.comment_edited','wording_correction'],[status.id,'request.status_wording_edited','factual_correction'],
      [file.id,'request.attachment_withdrawn','attachment_withdrawal'],
    ].map(([entity_id,action,reason])=>({actor_id:editorId,entity_id,action,details_json:JSON.stringify({reason})}))))
    const signedOut = await call(`${path}/context`)
    expect(signedOut.status).toBe(401)
    expect(signedOut.headers.get('Cache-Control')).toContain('no-store')
    expect(JSON.stringify(current)).not.toMatch(/Spindrift|Original customer wording|Old .* (clarification|wording)|schedule\.pdf|publishedEdits/)

    await write(path,{title:'Juniper workbook reminders',description:changed.description},'PATCH')
    expect((await context()).publishedEdits).toEqual(expect.arrayContaining([
      expect.objectContaining({previousTitle:changed.title}),expect.objectContaining({previousTitle:original.title}),
    ]))
    const exported = await json<{archive:Archive;journal:ErasureJournal}>(call('/api/operator/data/export',undefined,operator))
    expect(exported.archive.tables.penny_published_edits).toHaveLength(6)
    const finalDetail = await detail(), finalHistory = (await context()).publishedEdits

    await call('/api/auth/sign-out',{},operator)
    expect((await call(path,proposed,operator,'PATCH')).status).toBe(401)

    await reset()
    await applyD1Migrations(env.DB,inject('migrations'))
    const restored = await owner()
    expect(await json(call('/api/operator/data/import',exported,restored))).toMatchObject({status:'complete'})
    expect(await detail()).toEqual(finalDetail)
    expect((await json<RequestContext>(call(`${path}/context`,undefined,restored))).publishedEdits).toEqual(finalHistory)
    expect((await call(filePath)).status).toBe(404)
    expect(new Uint8Array(await (await call(`/api/operator/attachments/${file.id}`,undefined,restored)).arrayBuffer())).toEqual(originalBytes)
    const roundTrip = await json<{archive:Archive}>(call('/api/operator/data/export',undefined,restored))
    for (const table of ['penny_published_edits','requests','request_comments','request_status_updates','attachments','evidence_versions']) {
      expect(roundTrip.archive.tables[table]).toEqual(exported.archive.tables[table])
    }
    expect(roundTrip.archive.files).toEqual(exported.archive.files)
  } finally { vi.restoreAllMocks() }
})
