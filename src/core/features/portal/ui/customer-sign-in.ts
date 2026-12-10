import type { CustomerMail } from '@/core/features/auth/mail'
import { usePublicResource } from './public-resource'

/** How a customer can identify themselves before submitting, voting, following or commenting: `email` (a verification
 * link Penny can send them), `social` (Google or GitHub only, because Penny cannot email customers here), `off` (neither,
 * so posting is off on this board) or `loading`. */
export type CustomerSignIn = 'loading' | 'email' | 'social' | 'off'

export function useCustomerSignIn(): { readonly signIn: CustomerSignIn; readonly testCustomers: boolean } {
  const [capabilities] = usePublicResource<{ transport: string; customerMail?: CustomerMail; testCustomers?: boolean }>('/api/auth/capabilities')
  const [social] = usePublicResource<{ providers: string[] }>('/api/portal/oauth/providers')
  const testCustomers = capabilities.kind === 'ready' && capabilities.data.testCustomers === true
  if (capabilities.kind === 'ready' && capabilities.data.transport !== 'unavailable' && capabilities.data.customerMail !== 'owner_only' && capabilities.data.customerMail !== 'unavailable') return { signIn: 'email', testCustomers }
  if (social.kind === 'ready' && social.data.providers.length) return { signIn: 'social', testCustomers }
  if (capabilities.kind === 'loading' || social.kind === 'loading') return { signIn: 'loading', testCustomers }
  return { signIn: 'off', testCustomers }
}

export const postingOffWords = 'Posting is off on this board: it cannot email customers a verification link, so submitting, voting, following and comments are closed here. Published feedback, the roadmap and updates stay open to read.'
