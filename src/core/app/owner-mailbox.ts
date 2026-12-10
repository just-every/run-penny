import type { AppBindings } from '@/core/shared/bindings'

/** withDemo mounts Base's owner-claim-status door, which reads the owner's mailbox as OWNER_EMAIL. Penny deploys it as
 * OPERATOR_EMAIL, so the Worker's fetch hands the door the same mailbox under Base's name. */
export const ownerMailbox = (bindings: AppBindings): AppBindings =>
  bindings.OWNER_EMAIL || !bindings.OPERATOR_EMAIL ? bindings : { ...bindings, OWNER_EMAIL: bindings.OPERATOR_EMAIL }
