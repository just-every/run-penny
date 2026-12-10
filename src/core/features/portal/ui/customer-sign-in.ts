import type { CustomerMail } from '@/core/features/auth/mail'
import { requesterStorageKey } from '@/core/features/auth/client-mutations'
import { usePublicResource } from './public-resource'

/** How a customer identifies themselves before submitting, voting, following or commenting: `email` (a verification
 * link Penny can send them), `return_link` (Penny cannot email customers here, so it opens a session for the name they
 * give and shows them a private link back; Google or GitHub sign-in also works where it is on), `unavailable` (the
 * board could not say, so nothing is offered until a reload) or `loading`. */
export type CustomerSignIn = 'loading' | 'email' | 'return_link' | 'unavailable'

export function useCustomerSignIn(): { readonly signIn: CustomerSignIn; readonly testCustomers: boolean } {
  const [capabilities] = usePublicResource<{ transport: string; customerMail?: CustomerMail; returnLinks?: boolean; testCustomers?: boolean }>('/api/auth/capabilities')
  if (capabilities.kind === 'loading') return { signIn: 'loading', testCustomers: false }
  if (capabilities.kind === 'error') return { signIn: 'unavailable', testCustomers: false }
  const testCustomers = capabilities.data.testCustomers === true
  return { signIn: capabilities.data.returnLinks ? 'return_link' : 'email', testCustomers }
}

export const signInUnavailableWords = 'Penny could not load how customers post here. Refresh the page to try again. Published feedback, the roadmap and updates stay open to read.'

/** The private link that brings a return-link customer back to their feedback in any browser. The key rides in the
 * fragment, which browsers never send to a server or in a Referer. */
export function returnLinkFor(token: string): string {
  const url = new URL('/portal/feedback/activity', location.origin)
  url.hash = new URLSearchParams({ key: token }).toString()
  return url.href
}

/** Opens the session a return link carries (from the address bar), keeping its key in this browser. */
export function takeReturnLinkFromAddress(): boolean {
  const key = new URLSearchParams(location.hash.slice(1)).get('key')
  if (!key || !/^[A-Za-z0-9_-]{43}$/.test(key)) return false
  localStorage.setItem(requesterStorageKey, key)
  history.replaceState(null, '', location.pathname)
  window.dispatchEvent(new Event('penny-requester-changed'))
  return true
}
