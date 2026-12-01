import { z } from 'zod'
import { parseInput } from '@/core/features/auth/native-routes'
import { NativeError } from '@/core/features/auth/native-tokens'
import { readUploadForm } from './mutation-boundaries'

const commentSchema = z.object({
  body: z.string().trim().min(1).max(20_000),
  parentId: z.string().regex(/^[0-9A-HJKMNPQRSTVWXYZ]{26}$/u).optional(),
}).strict()
const operatorSchema = commentSchema.extend({ aiDraft: z.literal(true).optional() })
type CommentInput = z.infer<typeof operatorSchema> & {file?:File}

export function isMultipartComment(request:Request):boolean {
  return request.headers.get('Content-Type')?.startsWith('multipart/form-data;')??false
}

export async function readComment(request: Request, operator = false):Promise<CommentInput|null> {
  const schema:z.ZodType<z.infer<typeof operatorSchema>> = operator ? operatorSchema : commentSchema
  if (!isMultipartComment(request)) {
    return parseInput(request, schema).catch(error => {
      if (error instanceof NativeError && error.status === 400) return null
      throw error
    })
  }
  const form = await readUploadForm(request)
  if ([...form.keys()].some(key => !['body', 'parentId', 'file'].includes(key) || form.getAll(key).length !== 1)) return null
  const input = schema.safeParse({ body: form.get('body'), parentId: form.get('parentId') ?? undefined })
  const file = form.get('file')
  if (!input.success || !(file instanceof File)) return null
  return { ...input.data, file }
}
