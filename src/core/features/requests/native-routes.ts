import { readUploadForm } from './mutation-boundaries'
import { readInitialAttachment } from './submission-attachment'
import { submissionQuestionShape } from '../submission-forms/questions'
import { submissionBoard } from '../categories/category-policy'
import { mailReady } from '@/core/features/auth/mail'
import { existingVerifiedHostIdentity } from '@/core/features/auth/requester'
import { hostFrameOrigins } from '@/core/features/auth/host-frames'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AppBindings } from '@/core/shared/bindings'
import type { PennyRuntime } from '@/core/app/runtime'
import { currentOperator } from '@/core/features/auth/routes'
import { identityOrHold } from './public-routes'
import { parseInput } from '@/core/features/auth/native-routes'
import { NativeError,takeRateLimit } from '@/core/features/auth/native-tokens'
import { submitNativeRequest } from './native-submission'
import { decisionDatabase } from '../decisions/authority'
import { moderateNativeRequest } from './native-moderation'
type Environment={Bindings:AppBindings;Variables:{runtime:PennyRuntime}}
const title=z.string().trim().min(1).max(200),description=z.string().trim().min(1).max(10000),boardSlug=z.string().trim().min(1).max(160)
// parseInput has already parsed JSON. Keep all own keys in the opaque metadata
// object, including keys that a Zod record would strip while rebuilding it.
const widgetMetadata=z.custom<Record<string,unknown>>(value=>
  typeof value==='object'&&value!==null&&!Array.isArray(value)&&new TextEncoder().encode(JSON.stringify(value)).byteLength<=4096,
)
const widgetContext=z.object({
  pageUrl:z.url({protocol:/^https?$/}).max(2048).refine(value=>{const url=new URL(value);return !url.username&&!url.password}),
  metadata:widgetMetadata.optional(),
}).strict()
const submissionInput=z.object({title,description,boardSlug,...submissionQuestionShape,categoryId:z.string().regex(/^[0-9A-HJKMNPQRSTVWXYZ]{26}$/u).nullable().optional(),proposedSolution:z.string().trim().max(5000).optional(),impactStatement:z.string().trim().max(5000).optional(),emailUpdates:z.boolean().optional(),subscriptionVersion:z.number().int().positive().optional(),idempotencyKey:z.string().min(16).max(128),widgetContext:widgetContext.optional()}).strict()
export function registerNativeRequestRoutes(app:Hono<Environment>):void{
  app.post('/api/public/requests',async c=>{
    const runtime=c.get('runtime')
    const multipart=c.req.header('Content-Type')?.startsWith('multipart/form-data;')
    const {input:parsed,file}=multipart?await parseAttachedSubmission(c.req.raw):{input:await parseInput(c.req.raw,submissionInput)}
    const {widgetContext:context,...input}=parsed
    if(context){
      if(c.req.header('Authorization')||!c.req.header('X-Penny-Identity')||!c.req.header('X-Penny-Identity-Signature'))throw new NativeError('requester_identity_required',401)
      if(!(await hostFrameOrigins(runtime)).includes(new URL(context.pageUrl).origin))throw new NativeError('forbidden_origin',403)
    }
    await submissionBoard(runtime.database,input.boardSlug,input.categoryId)
    // Existing verified identities need no new mail. First-time host provisioning
    // and anonymous holds retain the verification-transport admission boundary.
    const existingHost = !mailReady(runtime) && !/^Bearer [A-Za-z0-9_-]{43}$/.test(c.req.header('Authorization')??'')
      ? await existingVerifiedHostIdentity(runtime,c.req.raw) : undefined
    if(existingHost === null)throw new NativeError('mail_unavailable',503)
    const requester=await identityOrHold(c,{type:'submission',input:{...input,proposedSolution:input.proposedSolution??null,impactStatement:input.impactStatement??null,emailUpdates:input.emailUpdates??false}},existingHost,!file)
    if(requester instanceof Response)return requester
    const address=await runtime.database.binding.prepare('SELECT id FROM requester_addresses WHERE requester_id=? AND email=? AND verified_at IS NOT NULL').bind(requester.requesterId,requester.verifiedEmail).first<{id:string}>()
    if(!address)throw new NativeError('requester_verification_required',401)
    const identity={id:requester.requesterId,addressId:requester.addressId??address.id,email:requester.verifiedEmail,displayName:requester.displayName,sessionId:requester.sessionId,verifiedAt:requester.verifiedAt,verificationSessions:requester.verificationSessions,hostEmailHash:requester.hostEmailHash,hostClaimHash:requester.hostClaimHash}
    await takeRateLimit(runtime.database.binding,'public_write_identity',identity.id,20,60000)
    return c.json(await submitNativeRequest(runtime.database,identity,context?{...input,widgetContext:context}:input,file?await readInitialAttachment(file,runtime.blobs):undefined,[...runtime.configuration.publicOriginAllowlist]),201)
  })
  app.post('/api/operator/moderation/:slug',async c=>{
    const operator=await currentOperator(c);if(!operator)throw new NativeError('unauthenticated',401)
    const input=await parseInput(c.req.raw,z.discriminatedUnion('verdict',[
      z.object({verdict:z.literal('approved'),title,description,boardSlug,categoryId:z.string().regex(/^[0-9A-HJKMNPQRSTVWXYZ]{26}$/u).nullable().optional(),displayName:z.string().trim().min(1).max(160)}).strict(),
      z.object({verdict:z.literal('rejected'),notifyAuthor:z.boolean().optional(),reason:z.string().trim().min(1).max(2000)}).strict(),
    ]))
    const runtime=c.get('runtime'),binding=await decisionDatabase(runtime,c.req.raw)
    await moderateNativeRequest({...runtime,database:{...runtime.database,binding}},operator.id,c.req.param('slug'),input)
    return c.json({moderationState:input.verdict})
  })
}

async function parseAttachedSubmission(request:Request){
  const form=await readUploadForm(request), json=form.get('submission'), file=form.get('file')
  if([...form.keys()].length!==2 || typeof json!=='string' || new TextEncoder().encode(json).length>32768 || !(file instanceof File))throw new NativeError('attachment_invalid',400)
  try{return {input:submissionInput.parse(JSON.parse(json)),file}}catch{throw new NativeError('validation_failed',400)}
}
