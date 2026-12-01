const messages: Record<string, string> = {
  requester_blocked: 'Your feedback access is blocked. Contact the workspace owner for help.',
  requester_identity_required: 'Verify your email again before taking part.',
  requester_verification_required: 'Verify your email before taking part.',
  rate_limited: 'Too many attempts. Wait a moment, then try again.',
  not_found: 'This record is no longer available. Refresh the page to continue.',
  submission_form_changed: 'The board questions changed. Refresh the page to load the latest form.',
  submission_answers_required: 'Answer all required questions before sending feedback.',
  submission_answers_invalid: 'Check your answers to the board questions and try again.',
  poll_closed: 'This poll has closed. Refresh the page to continue.',
  poll_already_open: 'Close the current poll before opening another one.',
  idempotency_conflict: 'This action has changed since it was saved. Refresh the page and try again.',
  attachment_invalid: 'Choose a PNG, JPEG, GIF or PDF within the upload limits.',
  attachment_upload_pending: 'Your feedback is saved. The original file is still awaiting upload confirmation.',
  attachment_original_missing: 'Choose the original file, then try recovery again.',
  attachment_original_mismatch: 'This file does not match the original upload. Choose the original file and try again.',
  comment_parent_unavailable: 'This comment is no longer available for replies. Refresh the discussion.',
  attachment_invalid: 'Choose a supported file within the upload limits.',
  comment_upload_incomplete: 'Discard the unfinished image and submit the comment again.',
  comment_upload_discard_unavailable: 'Wait for the upload to stop or refresh the request.',
}

/** API codes describe the wire protocol; only sentences belong in the interface. */
export function actionMessage(body: unknown, status: number): string {
  if (status === 401) return 'Your session has ended. Sign in again to continue.'
  const result = typeof body === 'object' && body !== null ? body as { error?: unknown; message?: unknown } : {}
  if (typeof result.error === 'string' && Object.hasOwn(messages, result.error)) return messages[result.error]
  // Product routes also supply specific recovery hints. Keep those sentences,
  // while refusing machine identifiers accidentally placed in the message field.
  if (typeof result.message === 'string' && /^[A-Z][\s\S]*[.!?]$/.test(result.message)
    && !/\b(?:[A-Za-z0-9]+_[A-Za-z0-9_]+|[A-Z][A-Z0-9]+_[A-Z0-9_]+)\b/.test(result.message)) return result.message
  if (status === 403) return 'You do not have permission to do this. Contact the workspace owner for help.'
  if (status === 404 || status === 410) return 'This record is no longer available. Refresh the page to continue.'
  if (status === 409) return 'This record changed before the action finished. Refresh the page and try again.'
  if (status === 429) return 'Too many attempts. Wait a moment, then try again.'
  if (status === 400 || status === 422) return 'Penny could not accept these details. Check the form and try again.'
  return 'Penny could not complete this action. Try again; if it keeps failing, contact the workspace owner.'
}
