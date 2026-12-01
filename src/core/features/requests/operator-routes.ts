import {publicationFlags} from '../ai/drafts'
import { registerBoardModerationSettings } from './moderation-settings'
import { registerVoteImportanceSettings } from './vote-importance-settings'
import { registerProxyVoteRoutes } from './proxy-vote-routes'
import { requestCategoryCsv } from '../categories/request-csv'
import { CategoriesRepository } from '../categories/repository'
import { statusPublicationSchema } from './status-schema'
import {integrationOperator} from '../integrations/destinations'
import { readAttachment } from './mutation-boundaries'
import { readComment } from './comment-input'
import { NativeError } from '@/core/features/auth/native-tokens'
import { discardCommentUpload,recoverAttachment,releaseInterruptedAttachmentWriter } from './attachment-upload'
import { reviewAppeal } from './appeal-review'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { mutationFailure, parseMutationBody, requireOperator, type OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import { createOperatorRequest, requestContext, postOperatorComment } from './operator-context'
import { RequestMergeRepository } from './merge-repository'
import { RequestOperatorRepository } from './operator-repository'
import { RequestLifecycleError } from './lifecycle-types'
import { correctPublishedRequest, correctPublishedBody, withdrawPublishedAttachment } from './published-edits'
import { publishedEditReasons } from './published-edit-reasons'
import { roadmapStatusIdPattern } from './published-status-rows'

const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u).max(128)
const identifier = z.string().regex(/^[0-9A-HJKMNPQRSTVWXYZ]{26}$/u)
const statusIdentifier = z.union([identifier,z.string().regex(roadmapStatusIdPattern)])
const text = z.string().trim().min(1).max(20_000)
const moderationSchema = z.object({
  verdict: z.enum(['approved', 'rejected']),
  notifyAuthor:z.boolean().optional(),
  title: z.string().trim().min(1).max(280).optional(),
  description: text.optional(),
  publicAuthorDisplayName: z.string().trim().min(1).max(160).optional(),
  boardSlug: slug.optional(),
  categoryId: identifier.nullable().optional(),
  reason: z.string().trim().min(1).max(2_000).optional(),
}).strict()
const simpleVerdictSchema = z.object({ body:text.optional(), notifyAuthor:z.boolean().optional(), verdict: z.enum(['approved', 'rejected']), reason: z.string().trim().min(1).max(2_000).optional(), publicAuthorDisplayName: z.string().trim().min(1).max(160).optional() }).strict()
const noteSchema = z.object({ body: text }).strict()
const correctionReason = z.enum(publishedEditReasons).optional()
const publishedBodySchema = noteSchema.extend({ reason: correctionReason })
const attachmentWithdrawalSchema = z.object({ reason: correctionReason }).strict()
const publishedWordingSchema = z.object({
  title: z.string().trim().min(1).max(280),
  description: text,
  categoryId: identifier.nullable().optional(),
  reason: correctionReason,
}).strict()
const boardCreateSchema = z.object({ slug, name: z.string().trim().min(1).max(160), visibility: z.enum(['public', 'internal']), moderationMode: z.literal('hold').optional() }).strict()
const boardUpdateSchema = z.object({ categoryMode:z.enum(['off','optional','required']).optional(), postingPolicy:z.enum(['requesters','operators']).optional(), commentsAllowed:z.boolean().optional(), showVoteCounts:z.boolean().optional(), showVoters:z.boolean().optional(), anonymousRequesters:z.boolean().optional(), name: z.string().trim().min(1).max(160).optional(), visibility: z.enum(['public', 'internal']).optional(), position: z.number().int().min(0).optional(), archived: z.boolean().optional() }).strict()
const mergeSchema = z.object({ targetSlug: slug, notifySubscribers:z.boolean().default(true) }).strict()
const requesterMergeSchema = z.object({ targetRequesterId: identifier }).strict()
const moveSchema = z.object({ boardSlug: slug }).strict()

export function registerRequestOperatorRoutes(app: Hono<OperatorMutationEnvironment>): void {
  registerProxyVoteRoutes(app)
  registerVoteImportanceSettings(app)
  registerBoardModerationSettings(app)
  app.get('/api/operator/requests/export.csv',async context=>operatorMutation(context,async()=>requestCategoryCsv(context.get('runtime').database)))
  const categorySchema=z.object({name:z.string().trim().min(1).max(160),parentId:identifier.nullable().optional(),position:z.number().int().min(0).optional(),archived:z.boolean().optional()}).strict()
  app.post('/api/operator/boards/:slug/categories',async context=>{
    const input=await parseMutationBody(context,categorySchema),board=slug.safeParse(context.req.param('slug'))
    if(!input||!board.success)return invalid(context)
    return operatorMutation(context,async operator=>context.json(await new CategoriesRepository(context.get('runtime').database,operator.id).create(board.data,input),201))
  })
  app.patch('/api/operator/boards/:slug/categories/:id',async context=>{
    const input=await parseMutationBody(context,categorySchema.partial()),board=slug.safeParse(context.req.param('slug')),id=identifier.safeParse(context.req.param('id'))
    if(!input||!board.success||!id.success)return invalid(context)
    return operatorMutation(context,async operator=>{await new CategoriesRepository(context.get('runtime').database,operator.id).update(board.data,id.data,input);return context.json({ok:true})})
  })
  app.post('/api/operator/boards/:slug/categories/:id/merge',async context=>{
    const input=await parseMutationBody(context,z.object({targetId:identifier}).strict()),board=slug.safeParse(context.req.param('slug')),id=identifier.safeParse(context.req.param('id'))
    if(!input||!board.success||!id.success)return invalid(context)
    return operatorMutation(context,async operator=>{await new CategoriesRepository(context.get('runtime').database,operator.id).merge(board.data,id.data,input.targetId);return context.json({ok:true})})
  })
  app.patch('/api/operator/requests/:slug/category',async context=>{
    const input=await parseMutationBody(context,z.object({categoryId:identifier.nullable()}).strict()),requestSlug=slug.safeParse(context.req.param('slug'))
    if(!input||!requestSlug.success)return invalid(context)
    return operatorMutation(context,async operator=>{await new CategoriesRepository(context.get('runtime').database,operator.id).setRequest(requestSlug.data,input.categoryId);return context.json({ok:true})})
  })

  app.get('/api/operator/attachment-uploads',async context=>operatorMutation(context,async()=>context.json((await context.get('runtime').database.binding.prepare('SELECT id,request_id,original_filename,byte_size,created_at,writing,comment_id FROM request_attachment_uploads ORDER BY created_at').all()).results)))
  app.post('/api/operator/attachment-uploads/:id/release-writer',async context=>operatorMutation(context,async()=>{if(!await parseMutationBody(context,z.object({priorWriterStopped:z.literal(true)}).strict()))return context.json({error:'prior_writer_confirmation_required'},400);await releaseInterruptedAttachmentWriter(context.get('runtime').database,context.req.param('id'));return context.json({ok:true})}))
  app.post('/api/operator/attachment-uploads/:id/recover',async context=>operatorMutation(context,async()=>{const runtime=context.get('runtime');const original=context.req.header('Content-Type')?.startsWith('multipart/form-data;')?await readAttachment(context.req.raw):undefined;await recoverAttachment(runtime.database,runtime.blobs,context.req.param('id'),original);return context.json({ok:true})}))
  app.post('/api/operator/attachment-uploads/:id/discard',async context=>operatorMutation(context,async operator=>{
    const runtime=context.get('runtime')
    await discardCommentUpload(runtime.database,runtime.blobs,context.req.param('id'),operator.id)
    return context.body(null,204)
  }))
  app.get('/api/operator/attachments/:attachmentId',async context=>operatorMutation(context,async()=>{
    const runtime=context.get('runtime')
    const attachment=await runtime.database.binding.prepare('SELECT storage_key AS storageKey,content_type AS contentType,original_filename AS filename FROM attachments WHERE id=?').bind(context.req.param('attachmentId')).first<{storageKey:string;contentType:string;filename:string}>()
    if(!attachment)return context.json({error:'not_found'},404)
    const object=await runtime.blobs.get(attachment.storageKey)
    if(!object)return context.json({error:'not_found'},404)
    return new Response(object.body,{headers:{'Content-Type':attachment.contentType,'Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
  }))
  app.post('/api/operator/appeals/:id/review',async context=>{
    const input=await parseMutationBody(context,z.object({resolution:z.enum(['reopen','dismiss']),reason:z.string().trim().min(1).max(2000)}).strict())
    if(!input)return invalid(context)
    return operatorMutation(context,async operator=>{await reviewAppeal(context.get('runtime').database,context.req.param('id'),operator.id,input.resolution,input.reason,now());return context.json({ok:true})})
  })
  app.post('/api/operator/requests/:slug/comments' ,async context=>{
    return operatorMutation(context,async operator=>{
      const input=await readComment(context.req.raw,true)
      if(!input)return invalid(context)
      const runtime=context.get('runtime')
      if(input.aiDraft&&(await publicationFlags(runtime.database.binding,input.body)).length)return context.json({error:'ai_private_draft',message:'This draft contains a private account value or internal note. Edit it before publishing.'},422)
      return context.json(await postOperatorComment(runtime.database,context.req.param('slug'),input.body,operator,{
        parentId:input.parentId,image:input.file?{file:input.file,blobs:runtime.blobs}:undefined,
      }),201)
    })
  })
  app.get('/api/operator/requests/:slug/context', async context => {
    context.header('Cache-Control', 'private, no-store')
    return operatorMutation(context, async () => context.json(await requestContext(context.get('runtime').database, context.req.param('slug'))))
  })
  app.patch('/api/operator/requests/:slug', async context => {
    const input = await parseMutationBody(context, publishedWordingSchema)
    const requestSlug = slug.safeParse(context.req.param('slug'))
    if (!input || !requestSlug.success) return invalid(context)
    return operatorMutation(context, async operator => {
      const {reason,...wording} = input
      const found = await correctPublishedRequest(context.get('runtime').database, requestSlug.data, wording, {operatorId:operator.id, now:now(),reason})
      if (!found) return context.json({error:'not_found'},404)
      return context.json({ok:true})
    })
  })
  for (const [path, kind] of [['comments','comment'],['status-updates','status_update']] as const) {
    app.patch(`/api/operator/requests/:slug/${path}/:id`, async context => {
      const input = await parseMutationBody(context, publishedBodySchema)
      const requestSlug = slug.safeParse(context.req.param('slug'))
      const id = (kind === 'status_update' ? statusIdentifier : identifier).safeParse(context.req.param('id'))
      if (!input || !requestSlug.success || !id.success) return invalid(context)
      return operatorMutation(context, async operator => {
        await correctPublishedBody(context.get('runtime').database,requestSlug.data,kind,id.data,input.body,{operatorId:operator.id,now:now(),reason:input.reason})
        return context.json({ok:true})
      })
    })
  }
  app.post('/api/operator/requests/:slug/attachments/:id/withdraw', async context => {
    const input = await parseMutationBody(context, attachmentWithdrawalSchema)
    const requestSlug = slug.safeParse(context.req.param('slug')), id = identifier.safeParse(context.req.param('id'))
    if (!input || !requestSlug.success || !id.success) return invalid(context)
    return operatorMutation(context, async operator => {
      await withdrawPublishedAttachment(context.get('runtime').database,requestSlug.data,id.data,{operatorId:operator.id,now:now(),reason:input.reason})
      return context.json({ok:true})
    })
  })
  app.post('/api/operator/requests', async context => {
    const input = await parseMutationBody(context, z.object({ title: z.string().trim().min(1).max(280), description: text, boardSlug: slug, evidenceIds: z.array(identifier).max(100).default([]) }).strict())
    if (!input || new Set(input.evidenceIds).size !== input.evidenceIds.length) return invalid(context)
    return operatorMutation(context, async operator => context.json(await createOperatorRequest(context.get('runtime').database,input,operator.id),201))
  })
  app.post('/api/operator/requests/:slug/moderate' , async (context) => {
    const input = await parseMutationBody(context, moderationSchema)
    const requestSlug = slug.safeParse(context.req.param('slug'))
    if (!input || !requestSlug.success) return invalid(context)
    return operatorMutation(context, async (operator) => {
      await new RequestOperatorRepository(context.get('runtime').database).moderateRequest({ ...input, slug: requestSlug.data, operatorId: operator.id, now: now() })
      return context.json({ ok: true })
    })
  })

  app.post('/api/operator/requests/edits/:editId/moderate', async (context) => {
    const input = await parseMutationBody(context, simpleVerdictSchema)
    const editId = identifier.safeParse(context.req.param('editId'))
    if (!input || !editId.success) return invalid(context)
    return operatorMutation(context, async (operator) => {
      await new RequestOperatorRepository(context.get('runtime').database).moderateRequestEdit({ ...input, editId: editId.data, operatorId: operator.id, now: now() })
      return context.json({ ok: true })
    })
  })

  app.post('/api/operator/comments/:commentId/moderate', async (context) => {
    const input = await parseMutationBody(context, simpleVerdictSchema)
    const commentId = identifier.safeParse(context.req.param('commentId'))
    if (!input || !commentId.success) return invalid(context)
    return operatorMutation(context, async (operator) => {
      await new RequestOperatorRepository(context.get('runtime').database).moderateComment({ ...input, commentId: commentId.data, operatorId: operator.id, now: now() })
      return context.json({ ok: true })
    })
  })

  app.post('/api/operator/comments/edits/:editId/moderate', async (context) => {
    const input = await parseMutationBody(context, simpleVerdictSchema)
    const editId = identifier.safeParse(context.req.param('editId'))
    if (!input || !editId.success) return invalid(context)
    return operatorMutation(context, async (operator) => {
      await new RequestOperatorRepository(context.get('runtime').database).moderateCommentEdit({ ...input, editId: editId.data, operatorId: operator.id, now: now() })
      return context.json({ ok: true })
    })
  })

  app.post('/api/operator/requests/:slug/status-updates', async (context) => {
    const input = await parseMutationBody(context, statusPublicationSchema)
    const requestSlug = slug.safeParse(context.req.param('slug'))
    if (!input || !requestSlug.success) return invalid(context)
    return operatorMutation(context, async (operator) => {
      await new RequestOperatorRepository(context.get('runtime').database).publishStatusUpdate({
        ...input, slug: requestSlug.data, operatorId: operator.id, now: now(), appOrigin: context.get('runtime').configuration.appOrigin,
      })
      return context.json({ ok: true })
    })
  })

  app.post('/api/operator/requests/:slug/decline/reverse', async (context) => {
    const requestSlug = slug.safeParse(context.req.param('slug'))
    if (!requestSlug.success) return invalid(context)
    return operatorMutation(context, async (operator) => {
      await new RequestOperatorRepository(context.get('runtime').database).reverseDecline(requestSlug.data, operator.id, now())
      return context.json({ ok: true })
    })
  })

  app.post('/api/operator/requests/:slug/notes', async (context) => {
    const input = await parseMutationBody(context, noteSchema)
    const requestSlug = slug.safeParse(context.req.param('slug'))
    if (!input || !requestSlug.success) return invalid(context)
    return operatorMutation(context, async (operator) => {
      await new RequestOperatorRepository(context.get('runtime').database).addNote(requestSlug.data, operator.id, input.body, now())
      return context.json({ ok: true }, 201)
    })
  })

  app.patch('/api/operator/requests/:slug/board', async (context) => {
    const input = await parseMutationBody(context, moveSchema)
    const requestSlug = slug.safeParse(context.req.param('slug'))
    if (!input || !requestSlug.success) return invalid(context)
    return operatorMutation(context, async (operator) => {
      await new RequestOperatorRepository(context.get('runtime').database).moveRequest(requestSlug.data, input.boardSlug, now(), operator.id)
      return context.json({ ok: true })
    })
  })

  app.get('/api/operator/requests/:slug/merge-preview',async context=>operatorMutation(context,async()=>{
    const input=z.object({targetSlug:slug}).strict().safeParse(context.req.query()),source=slug.safeParse(context.req.param('slug'))
    if(!input.success||!source.success)return invalid(context)
    const {previewMergeNotice}=await import('./merge-notices')
    return context.json(await previewMergeNotice(context.get('runtime').database,source.data,input.data.targetSlug))
  }))
  app.post('/api/operator/requests/:slug/merge', async (context) => {
    const input = await parseMutationBody(context, mergeSchema)
    const requestSlug = slug.safeParse(context.req.param('slug'))
    if (!input || !requestSlug.success) return invalid(context)
    return operatorMutation(context, async (operator) => {
      await new RequestMergeRepository(context.get('runtime').database).merge(requestSlug.data, input.targetSlug, operator.id, now(), input.notifySubscribers)
      return context.json({ ok: true })
    })
  })

  app.post('/api/operator/requests/:slug/unmerge', async (context) => {
    const requestSlug = slug.safeParse(context.req.param('slug'))
    if (!requestSlug.success) return invalid(context)
    return operatorMutation(context, async (operator) => {
      await new RequestMergeRepository(context.get('runtime').database).unmerge(requestSlug.data, operator.id, now())
      return context.json({ ok: true })
    })
  })

  app.post('/api/operator/attachments/:attachmentId/moderate', async (context) => {
    const input = await parseMutationBody(context, simpleVerdictSchema)
    const attachmentId = identifier.safeParse(context.req.param('attachmentId'))
    if (!input || !attachmentId.success) return invalid(context)
    return operatorMutation(context, async (operator) => {
      await new RequestOperatorRepository(context.get('runtime').database).moderateAttachment({ ...input, attachmentId: attachmentId.data, operatorId: operator.id, now: now() })
      return context.json({ ok: true })
    })
  })

  app.post('/api/operator/requesters/:requesterId/block', async (context) => {
    const requesterId = identifier.safeParse(context.req.param('requesterId'))
    if (!requesterId.success) return invalid(context)
    return operatorMutation(context, async (operator) => {
      await new RequestOperatorRepository(context.get('runtime').database).setRequesterBlocked(requesterId.data, true, operator.id, now())
      return context.json({ ok: true })
    })
  })

  app.delete('/api/operator/requesters/:requesterId/block', async (context) => {
    const requesterId = identifier.safeParse(context.req.param('requesterId'))
    if (!requesterId.success) return invalid(context)
    return operatorMutation(context, async (operator) => {
      await new RequestOperatorRepository(context.get('runtime').database).setRequesterBlocked(requesterId.data, false, operator.id, now())
      return context.body(null, 204)
    })
  })

  app.post('/api/operator/requesters/:requesterId/merge', async (context) => {
    const input = await parseMutationBody(context, requesterMergeSchema)
    const sourceRequesterId = identifier.safeParse(context.req.param('requesterId'))
    if (!input || !sourceRequesterId.success) return invalid(context)
    return operatorMutation(context, async (operator) => {
      await new RequestOperatorRepository(context.get('runtime').database).mergeRequesters(sourceRequesterId.data, input.targetRequesterId, operator.id, now())
      return context.json({ ok: true })
    })
  })

  app.post('/api/operator/boards', async (context) => {
    const input = await parseMutationBody(context, boardCreateSchema)
    if (!input) return invalid(context)
    return operatorMutation(context, async () => {
      await new RequestOperatorRepository(context.get('runtime').database).createBoard({ ...input, now: now() })
      return context.json({ ok: true }, 201)
    })
  })

  app.patch('/api/operator/boards/:slug', async (context) => {
    const input = await parseMutationBody(context, boardUpdateSchema)
    const boardSlug = slug.safeParse(context.req.param('slug'))
    if (!input || !boardSlug.success) return invalid(context)
    return operatorMutation(context, async (operator) => {
      await new RequestOperatorRepository(context.get('runtime').database).updateBoard({ ...input, operatorId:operator.id, slug: boardSlug.data, now: now() })
      return context.json({ ok: true })
    })
  })
}

async function operatorMutation(context: Context<OperatorMutationEnvironment>, action: (operator: NonNullable<Awaited<ReturnType<typeof requireOperator>>>) => Promise<Response>): Promise<Response> {
  const operator = await requireOperator(context)
  if (!operator) return context.json({ authenticated: false }, 401)
  try {
    const runtime=context.get('runtime'),{db}=await integrationOperator(runtime,context.req.raw)
    context.set('runtime',{...runtime,database:{binding:db}})
    return await action(operator)
  } catch (error) {
    if (error instanceof NativeError && error.hint) return context.json({ error: error.code, message: error.hint }, error.status)
    if (error instanceof RequestLifecycleError || error instanceof NativeError) return context.json({ error: error.code }, error.status)
    if(/invalid_category_parent|category_depth_exceeded|invalid_category_merge|invalid_request_category/.test(String(error)))return context.json({error:'invalid_category_change'},400)
    return mutationFailure(context, error)
  }
}

function invalid(context: Context<OperatorMutationEnvironment>): Response {
  return context.json({ error: 'validation_failed', message: 'The request mutation is invalid.' }, 400)
}

function now(): string {
  return new Date().toISOString()
}
