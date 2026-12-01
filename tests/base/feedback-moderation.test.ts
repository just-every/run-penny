import { exports } from 'cloudflare:workers'
import { applyD1Migrations, reset } from 'cloudflare:test'
import { afterEach, expect, inject, it, vi } from 'vitest'
import { call, env, mockMail, origin, owner, requester } from './support'
import { good, peer } from './ownership-fixture'
import { explicitConsentBoard } from './explicit-consent-board'
import type { PublicMutationResult } from '@/core/features/requests/lifecycle-types'
import type { PublicRequestDetail } from '@/core/shared/api/public'

const createPath = '/api/operator/boards'
const settings = (board: string) => `${createPath}/${board}/moderation`
const publicPath = (slug: string) => `/api/public/requests/${slug}`

afterEach(() => vi.restoreAllMocks())

it('[REQ-033] upgrades populated boards and applies current policy to verified feedback through the native routes', async () => {
  await reset()
  const migrations = inject('migrations')
  const moderationMigration = migrations.find(migration => migration.name.startsWith('0114_'))!
  await applyD1Migrations(env.DB, migrations.filter(migration => migration !== moderationMigration))
  const time = new Date().toISOString()
  await env.DB.prepare("INSERT INTO boards(id,slug,name,visibility,position,created_at,updated_at) VALUES('previous','previous','Previous board','public',0,?,?)").bind(time,time).run()
  await env.DB.prepare(`INSERT INTO requests(id,slug,board_id,title,description,moderation_state,public_state,created_at,updated_at)
    VALUES('previous-feedback','previous-feedback','previous','Original title','Original description','awaiting_review','unpublished',?,?)`).bind(time,time).run()
  await applyD1Migrations(env.DB, migrations)
  await applyD1Migrations(env.DB, migrations)
  expect(await env.DB.prepare('SELECT title,description,moderation_state,public_state FROM requests WHERE id=?').bind('previous-feedback').first())
    .toEqual({ title: 'Original title', description: 'Original description', moderation_state: 'awaiting_review', public_state: 'unpublished' })

  mockMail()
  const operator = await owner()
  const person = await requester('Public requester')
  const follower = await requester('Following requester')
  const member = await peer(operator)
  expect(await good(settings('previous'),undefined,operator)).toMatchObject({mode:'hold',canConfigure:true})
  await good(createPath,{slug:'feedback',name:'Feedback',visibility:'public'},operator,'POST',201)
  await explicitConsentBoard('feedback',(path,method,body)=>call(path,body,operator,method))
  await explicitConsentBoard('previous',(path,method,body)=>call(path,body,operator,method))
  expect(await good(settings('feedback'),undefined,operator)).toMatchObject({mode:'auto_publish'})
  expect(await good(settings('feedback'),undefined,member.cookie)).toMatchObject({canConfigure:false})
  expect((await call(settings('feedback'),{mode:'hold'},member.cookie,'PUT')).status).toBe(403)
  expect((await call(settings('feedback'),{mode:'hold'},person,'PUT')).status).toBe(401)
  expect((await call(settings('feedback'),{mode:'hold'},{...operator,Origin:'https://elsewhere.test'},'PUT')).status).toBe(403)

  const submission = (boardSlug: string, title: string) => ({ boardSlug, title, description: 'Requester wording', idempotencyKey: crypto.randomUUID() })
  const submit = (input: ReturnType<typeof submission>) => good<PublicMutationResult>('/api/public/requests',input,person,'POST',201)
  const input = submission('feedback','A public request')
  expect((await call('/api/public/requests',input)).status).toBe(401)
  const published = await submit(input)
  expect(published.moderationState).toBe('approved')
  expect(await submit(input)).toEqual(published)
  const path = publicPath(published.slug)
  const detail = () => good<PublicRequestDetail>(path)
  expect(await detail()).toMatchObject({title:input.title,description:input.description,status:'open',authorDisplayName:'Public requester'})
  const operatorPath = `/api/operator/requests/${published.slug}/context`
  expect(await good(operatorPath,undefined,operator)).toMatchObject({notScreened:true,demand:{evidenceCount:1}})
  expect((await call(operatorPath,undefined,person)).status).toBe(401)

  expect((await call(path+'/follow',{},follower)).status).toBe(204)
  const comment = await good<{id:string;moderationState:string}>(path+'/comments',{body:'A public comment'},person,'POST',201)
  expect(comment.moderationState).toBe('approved')
  expect((await detail()).comments).toMatchObject([{body:'A public comment',author:{displayName:'Public requester'}}])
  expect(await env.DB.prepare("SELECT count(*) AS n FROM notification_events WHERE kind='comment' AND subject_id=?").bind(comment.id).first('n')).toBe(1)
  expect(await good(path,{title:'Edited request',description:'Edited request wording'},person,'PATCH')).toMatchObject({moderationState:'approved'})
  expect(await good(`/api/public/comments/${comment.id}`,{body:'Edited comment'},person,'PATCH')).toMatchObject({moderationState:'approved'})
  expect(await detail()).toMatchObject({title:'Edited request',comments:[{body:'Edited comment'}]})
  expect(await good(operatorPath,undefined,operator)).toMatchObject({
    edits:[{previous_title:input.title,previous_description:input.description,not_screened:1}],
    commentEdits:[{previous_body:'A public comment',not_screened:1}],
  })

  const previous = await submit(submission('previous','Hold on the previous board'))
  expect(previous.moderationState).toBe('awaiting_review')
  expect((await call(publicPath(previous.slug))).status).toBe(404)
  await good(settings('feedback'),{mode:'require_screening'},operator,'PUT')
  const screened = await submit(submission('feedback','Hold without screening'))
  expect(screened.moderationState).toBe('awaiting_review')
  expect((await call(publicPath(screened.slug))).status).toBe(404)
  expect(await good(path,{title:'Private proposal',description:'Unscreened edit'},person,'PATCH')).toMatchObject({moderationState:'awaiting_review'})
  expect(await detail()).toMatchObject({title:'Edited request',comments:[{body:'Edited comment'}]})
  expect(await good(operatorPath,undefined,operator)).toMatchObject({
    edits:[{not_screened:1},{hold_reason:'screening_unavailable',moderation_state:'awaiting_review'}],
  })
  await good(settings('feedback'),{mode:'hold'},operator,'PUT')
  const heldComment = await good(path+'/comments',{body:'A private comment'},person,'POST',201)
  expect(heldComment).toMatchObject({moderationState:'awaiting_review'})
  expect((await detail()).comments).toHaveLength(1)
  expect(await good('/api/operator/moderation',undefined,operator)).toMatchObject({items:expect.arrayContaining([
    expect.objectContaining({slug:previous.slug,holdReason:'board_review'}),
    expect.objectContaining({slug:screened.slug,holdReason:'screening_unavailable'}),
  ])})
  const {archive}=await good<{archive:{tables:Record<string,unknown[]>}}>('/api/operator/data/export',undefined,operator)
  expect(archive.tables.boards).toEqual(expect.arrayContaining([expect.objectContaining({slug:'feedback',moderation_mode:'hold'})]))
  expect(archive.tables.request_content_submissions).toEqual(expect.arrayContaining([expect.objectContaining({previous_title:input.title,not_screened:1})]))
})

it('[REQ-033] keeps a PDF submission and its original bytes private, including on retry', async () => {
  await reset()
  await applyD1Migrations(env.DB, inject('migrations'))
  mockMail()
  const operator = await owner(), person = await requester()
  await good(createPath,{slug:'feedback',name:'Feedback',visibility:'public'},operator,'POST',201)
  await explicitConsentBoard('feedback',(path,method,body)=>call(path,body,operator,method))
  const input={boardSlug:'feedback',title:'With a file',description:'Attached original',idempotencyKey:crypto.randomUUID()}
  const original='%PDF-1.7 synthetic product feedback'
  async function submit(bytes: string, name='original.pdf', type='application/pdf') {
    const body=new FormData()
    body.set('submission',JSON.stringify(input))
    body.set('file',new File([bytes],name,{type}))
    return exports.default.fetch(new Request(origin+'/api/public/requests',{method:'POST',headers:{Origin:origin,...person},body}))
  }
  expect((await submit(original,'fake.png','image/png')).status).toBe(400)
  const response = await submit(original)
  expect(response.status).toBe(201)
  const result = await response.json() as PublicMutationResult
  expect(result.moderationState).toBe('awaiting_review')
  expect(await (await submit(original)).json()).toEqual(result)
  expect((await submit(original+' changed')).status).toBe(409)
  expect((await call(publicPath(result.slug))).status).toBe(404)
  const context=await good<{attachments:{id:string;public_state:string}[];demand:{evidenceCount:number}}>(`/api/operator/requests/${result.slug}/context`,undefined,operator)
  expect(context.demand.evidenceCount).toBe(1)
  expect(context.attachments).toMatchObject([{public_state:'operator_only'}])
  const [file]=context.attachments
  expect((await call(`/api/public/attachments/${file.id}`)).status).toBe(404)
  expect(await (await call(`/api/operator/attachments/${file.id}`,undefined,operator)).text()).toBe(original)
  expect(await good('/api/operator/moderation',undefined,operator)).toMatchObject({items:expect.arrayContaining([
    expect.objectContaining({slug:result.slug,holdReason:'non_image_attachment'}),
  ])})
})
