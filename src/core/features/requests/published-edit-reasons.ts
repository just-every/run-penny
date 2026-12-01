// Store a reason code rather than copying customer wording into the audit log.
export const publishedEditReasons = [
  'wording_correction', 'factual_correction', 'privacy_correction', 'category_correction', 'attachment_withdrawal',
] as const

export type PublishedEditReason = typeof publishedEditReasons[number]
