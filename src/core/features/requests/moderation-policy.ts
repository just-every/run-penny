export const moderationModes = ['hold', 'auto_publish', 'require_screening'] as const
export type ModerationMode = typeof moderationModes[number]

export type SubmissionModeration = 'approved' | 'awaiting_review'

export const holdReasons: Record<string, string> = {
  board_review: 'This board requires operator review.',
  screening_unavailable: 'Spam and abuse screening is unavailable.',
  non_image_attachment: 'The submission includes a file that requires review.',
  image_pending: 'The image upload has yet to finish.',
  attachment_rejected: 'The initial attachment was rejected.',
  edited_during_upload: 'The wording changed while the image was uploading.',
  unpublished_original: 'The original feedback still needs review.',
}

/** request.moderation.v1, evaluated in the same transaction as the write.
 * AI-007 has no screening implementation yet, so the unavailable policy applies. */
export function moderationHold(board: string, contentHold = 'NULL') {
  return `CASE
    WHEN ${contentHold} IS NOT NULL THEN ${contentHold}
    WHEN ${board}.visibility != 'public' OR ${board}.archived_at IS NOT NULL OR ${board}.moderation_mode = 'hold' THEN 'board_review'
    WHEN ${board}.moderation_mode = 'require_screening' THEN 'screening_unavailable'
    ELSE NULL END`
}

export const moderationState = "CASE WHEN reason IS NULL THEN 'approved' ELSE 'awaiting_review' END"

export const initialUploadFinished = `NOT EXISTS(SELECT 1 FROM request_attachment_uploads WHERE id=r.id AND request_id=r.id)`

export function publicRequesterName(displayName: string) {
  // The display name may have been copied from a different verified address.
  return /[^\s@]+@[^\s@]+/u.test(displayName) ? 'Customer' : displayName
}
