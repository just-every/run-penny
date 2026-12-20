import { z } from 'zod'

/** Exact, private identifiers. Reject malformed values instead of normalizing them. */
export const supportCase = z.strictObject({
  source: z.string().max(64).regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/),
  caseRef: z.string().max(160).regex(/^[^\s\p{Cc}\p{Cs}]+$/u),
})
export type SupportCase = z.infer<typeof supportCase>
