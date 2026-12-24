import { AuthError } from '../../../base/modules/operator-auth/index.mjs'
import { SettingsError } from '../../../base/modules/business-settings/types'
import { EgressError } from '../../../base/modules/egress-service/policy'
import { ReaderError } from '../../../base/modules/import-kit/src/readers/errors'
import { OwnerClaimError } from '../../../base/modules/owner-claim/verify.mjs'
import { NativeError } from '@/core/features/auth/native-tokens'
import { RequesterIdentityError } from '@/core/features/auth/requester'
import { RequestLifecycleError } from '@/core/features/requests/lifecycle-types'
import { plainFailureCodes } from './failure-codes'

/** Errors only Penny makes, each with a fixed code of its own. */
const ownErrors = { NativeError, RequesterIdentityError, RequestLifecycleError, AuthError, SettingsError, EgressError, OwnerClaimError, ReaderError }
/** Names written for any error that carries them: the language's own, and those of the import, mail and sign-in classes. */
const knownNames = ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'AggregateError', 'AbortError', 'TimeoutError', 'ZodError', 'ConfigurationError',
  'ImportSizeLimitError', 'CredentialError', 'D1ReversalPolicyConversionError', 'DoorError', 'OidcError', 'MailValidationError', 'SendGridSendError', 'ToolRefusal'] as const

/** BASE-SECRET-001: a failure log names what failed, never the values involved.
 * A provider's message and error name can hold anything, also a resource name shaped like a code. So both are
 * written only when Penny knows the word: from its own error classes or from a fixed list, never by its shape. */
export function failureSummary(error: unknown): { name: string; code: string } {
  if (!(error instanceof Error)) return { name: 'Unknown', code: 'unclassified' }
  for (const [name, kind] of Object.entries(ownErrors)) if (error instanceof kind) {
    // A few of these carry a sentence with a file name where the code belongs.
    return { name, code: /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(error.code) ? error.code : 'unclassified' }
  }
  return { name: knownNames.find(name => name === error.name) ?? 'Unknown', code: plainFailureCodes.has(error.message) ? error.message : 'unclassified' }
}
