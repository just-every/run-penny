import { useState } from 'react'
import { useHydrated } from '@/core/app/ui/hydrated'
import { usePublicResource } from '../../portal/ui/public-resource'
import { digest, opaqueToken } from '../native-tokens'

export const companyAttemptKey = 'penny_company_signin_attempt'
export interface CompanySignInAttempt { verifier: string; returnTo: string }

export function CompanySignIn({ className, groupClass, returnTo }: { readonly className: string; readonly groupClass?: string; readonly returnTo?: string }) {
  const hydrated = useHydrated()
  const [config] = usePublicResource<{ enabled: false } | { enabled: true; companyName: string }>('/api/public/identity/company')
  const [busy, setBusy] = useState(false), [error, setError] = useState(false)
  if (!hydrated || window.top !== window || config.kind !== 'ready' || !config.data.enabled) return null

  async function start() {
    setBusy(true)
    setError(false)
    try {
      const verifier = opaqueToken()
      const destination = returnTo ?? location.pathname + location.search
      const params = new URLSearchParams({ challenge: await digest(verifier), returnTo: destination })
      const attempt: CompanySignInAttempt = { verifier, returnTo: destination }
      sessionStorage.setItem(companyAttemptKey, JSON.stringify(attempt))
      location.assign('/api/public/identity/company/start?' + params)
    } catch {
      setError(true)
      setBusy(false)
    }
  }

  return <span className={`min-w-0 max-w-full ${groupClass ?? ''}`}>
    <button type="button" className={`${className} max-w-full text-left [overflow-wrap:anywhere]`} disabled={busy} onClick={() => void start()}>Sign in with {config.data.companyName}</button>
    {error ? <span role="alert">Could not start company sign-in. Try again.</span> : null}
  </span>
}
