import { useState } from 'react'
import { useHydrated } from '@/core/app/ui/hydrated'
import { usePublicResource } from '../../portal/ui/public-resource'
import { peekReturn } from '../requester-return'
import { digest, opaqueToken } from '../native-tokens'

export const companyVerifierKey = 'penny_company_signin_verifier'

export function CompanySignIn({ className, groupClass }: { readonly className: string; readonly groupClass?: string }) {
  const hydrated = useHydrated()
  const [config] = usePublicResource<{ enabled: false } | { enabled: true; companyName: string }>('/api/public/identity/company')
  const [busy, setBusy] = useState(false), [error, setError] = useState(false)
  if (!hydrated || window.top !== window || config.kind !== 'ready' || !config.data.enabled) return null

  async function start() {
    setBusy(true)
    setError(false)
    try {
      const verifier = opaqueToken()
      sessionStorage.setItem(companyVerifierKey, verifier)
      const current = location.pathname + location.search
      const returnTo = location.pathname === '/portal/feedback/new' ? peekReturn() ?? current : current
      const params = new URLSearchParams({ challenge: await digest(verifier), returnTo })
      location.assign('/api/public/identity/company/start?' + params)
    } catch {
      setError(true)
      setBusy(false)
    }
  }

  return <span className={groupClass}>
    <button type="button" className={`${className} text-left`} disabled={busy} onClick={() => void start()}>Sign in with {config.data.companyName}</button>
    {error ? <span role="alert">Could not start company sign-in. Try again.</span> : null}
  </span>
}
