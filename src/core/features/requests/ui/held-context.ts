export interface ModeratedItem { id: string; hold_reason?: string | null; not_screened?: number; previous_title?: string | null; previous_description?: string | null; previous_body?: string | null; body?: string; title?: string; description?: string; moderation_state?: string; public_state?: string; original_filename?: string; public_author_display_name?: string | null; requester_display_name?: string | null; can_edit_published?: number; publication_withdrawn_at?: string | null; can_reply?:number; parent_comment_id?:string|null; comment_id?:string|null; images?:ModeratedItem[]; parentBody?:string }
export interface Appeal { id: string; body: string; state: string; resolution_reason?: string; resolution?: string }
export interface HeldContext { comments: ModeratedItem[]; edits: ModeratedItem[]; commentEdits: ModeratedItem[]; attachments: ModeratedItem[]; appeals: Appeal[] }

export function heldItems(context: HeldContext) {
  return [
    ...context.comments.filter((i) => i.moderation_state === 'awaiting_review').map((i) => ({
      item: {...i,images:context.attachments.filter(a=>a.comment_id===i.id),parentBody:context.comments.find(c=>c.id===i.parent_comment_id)?.body},
      path: `/api/operator/comments/${i.id}/moderate`, label: i.parent_comment_id?'Reply':'Comment',
    })),
    ...context.edits.filter((i) => i.moderation_state === 'awaiting_review').map((i) => ({ item: i, path: `/api/operator/requests/edits/${i.id}/moderate`, label: 'Request edit' })),
    ...context.commentEdits.filter((i) => i.moderation_state === 'awaiting_review').map((i) => ({ item: i, path: `/api/operator/comments/edits/${i.id}/moderate`, label: 'Comment edit' })),
    ...context.attachments.filter((i) => !i.comment_id && i.public_state !== 'published' && !i.publication_withdrawn_at).map((i) => ({ item: i, path: `/api/operator/attachments/${i.id}/moderate`, label: 'Attachment' })),
  ]
}

