import { z } from 'zod'

/** Exact, private identifiers. Reject malformed values instead of normalizing them. */
export const supportCase = z.strictObject({
  source: z.string().max(64).regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/),
  caseRef: z.string().max(160).regex(/^[^\s\p{Cc}\p{Cs}]+$/u),
})
export type SupportCase = z.infer<typeof supportCase>

export const caseOperation = z.enum(['assign', 'respond', 'close', 'reopen'])

/** Live writes and archive replay must accept exactly the same transitions. */
export function nextCaseStatus(status: unknown, operation: unknown) {
  if (status === 'closed') return operation === 'reopen' ? 'open' : null
  if (status !== 'open' || operation === 'reopen' || !caseOperation.safeParse(operation).success) return null
  return operation === 'close' ? 'closed' : 'open'
}
