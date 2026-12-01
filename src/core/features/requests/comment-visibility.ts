/** A reply is visible only while its original top-level comment is public
 * on the same request. Missing parents never turn replies into roots. */
export function publishedComment(comment: string): string {
  return `${comment}.moderation_state='approved' AND ${comment}.published_at IS NOT NULL
    AND ${comment}.historical_private=0 AND NOT EXISTS(
      SELECT 1 FROM requesters blocked WHERE blocked.id=${comment}.requester_id AND blocked.blocked_at IS NOT NULL)`
}

export function publishedCommentParent(id: string, requestId: string): string {
  return `SELECT parent.id FROM request_comments parent
    WHERE parent.id=${id} AND parent.request_id=${requestId}
    AND parent.parent_comment_id IS NULL AND ${publishedComment('parent')}`
}

export function visibleComment(comment: string): string {
  return `${publishedComment(comment)} AND (${comment}.parent_comment_id IS NULL OR EXISTS(
    ${publishedCommentParent(`${comment}.parent_comment_id`, `${comment}.request_id`)}))`
}

export function visibleAttachment(attachment: string): string {
  return `${attachment}.public_state='published' AND (${attachment}.comment_id IS NULL OR EXISTS(
    SELECT 1 FROM request_comments c WHERE c.id=${attachment}.comment_id
    AND c.request_id=${attachment}.request_id AND ${visibleComment('c')}))`
}
