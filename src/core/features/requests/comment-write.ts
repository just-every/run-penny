import type { BlobStore } from '@/core/platform/blobs'
import type { DatabaseConnection } from '@/core/platform/database'
import { finishAttachmentStatements } from './attachment-upload'
import { RequestAttachmentService } from './attachment-service'
import { publishedCommentParent } from './comment-visibility'
import { RequestLifecycleError } from './lifecycle-types'

export type CommentOptions = { parentId?:string; image?:{file:File;blobs:BlobStore} }

export async function commentParentScope(db:D1Database,requestId:string,parentId?:string) {
  if (!parentId) return {sql:'1',values:[]}
  const query=publishedCommentParent('?','?')
  if (!await db.prepare(query).bind(parentId,requestId).first()) {
    throw new RequestLifecycleError(404,'comment_parent_unavailable','The published parent comment is unavailable.')
  }
  return {sql:`EXISTS(${query})`,values:[parentId,requestId]}
}

export const commentOrigin = 'COALESCE((SELECT origin_request_id FROM request_comments WHERE id=?),?)'

/** R2 confirms the bytes before the transaction that attaches them to the new comment. */
export async function prepareCommentImage(database:DatabaseConnection, requestId:string, commentId:string, now:string,
  options:CommentOptions, scope:{sql:string;values:(string|number|null)[]}, requesterId:string|null) {
  if (!options.image) return {sql:'1',values:[],statements:[]}
  const {file,blobs}=options.image
  const upload=await new RequestAttachmentService(database,blobs).stageCommentImage(requestId,{id:commentId,requesterId},file,now,scope)
  return {
    sql:'EXISTS(SELECT 1 FROM request_attachment_uploads WHERE id=? AND comment_id=? AND writing=0)',
    values:[upload.id,commentId],
    statements:finishAttachmentStatements(database.binding,upload.id,upload.storage_key,requesterId===null?'published':'operator_only'),
  }
}
