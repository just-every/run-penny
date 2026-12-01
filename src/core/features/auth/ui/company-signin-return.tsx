import { useEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { PublicPortalLayout, type PublicPortalContent } from '../../portal/ui/public-portal-layout'
import { PublicCard } from '../../portal/ui/public-primitives'
import { buttonClass } from '../../portal/ui/portal-classes'
import { PageTitle } from '@/core/ui/app/PageTitle'
import { requesterStorageKey } from '../client-mutations'
import { clearPendingRequesterToken, readPendingRequesterToken } from '../requester-pending'
import { clearMatchingReturn } from '../requester-return'
import { companyAttemptKey, type CompanySignInAttempt } from './company-signin'

export function CompanySignInReturn({ content, state }: { readonly content: PublicPortalContent; readonly state: string }) {
  const started = useRef(false)
  const [failed, setFailed] = useState(false), [continueTo, setContinueTo] = useState('')
  const [retryReturnTo, setRetryReturnTo] = useState<string>()

  useEffect(() => {
    if (started.current) return
    started.current = true
    const params = new URLSearchParams(location.hash.slice(1))
    // Scrub the assertion even when the state or signature will be refused.
    history.replaceState(history.state, '', location.pathname)
    async function complete() {
      const stored = sessionStorage.getItem(companyAttemptKey)
      sessionStorage.removeItem(companyAttemptKey)
      if (!stored) throw new Error('Incomplete company sign-in')
      const { verifier, returnTo } = JSON.parse(stored) as CompanySignInAttempt
      setRetryReturnTo(returnTo)
      if (!params.has('claims') || !params.has('signature')) throw new Error('Incomplete company sign-in')
      const response = await fetch('/api/public/identity/company/complete', {
        method: 'POST', credentials: 'omit', referrerPolicy: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state, verifier, claims: params.get('claims'), signature: params.get('signature'), pendingToken: readPendingRequesterToken() }),
      })
      if (!response.ok) throw new Error('Company sign-in was refused')
      const result = await response.json() as { token: string; returnPath: string; rejectedPendingActions: boolean }
      localStorage.setItem(requesterStorageKey, result.token)
      clearPendingRequesterToken()
      clearMatchingReturn(result.returnPath)
      if (result.rejectedPendingActions) setContinueTo(result.returnPath)
      else location.replace(result.returnPath)
    }
    void complete().catch(() => setFailed(true))
  }, [state])

  return <PublicPortalLayout content={content}>
    <div className="mx-auto max-w-2xl py-2 sm:py-6">
      <PageTitle id="company-signin-heading" eyebrow="Feedback">Company sign-in</PageTitle>
      <PublicCard className="mt-8 space-y-4 p-5 sm:p-7">
        <p role="status">{failed ? 'Company sign-in could not be completed.' : continueTo ? 'Signed in. Some held actions could not be applied.' : 'Finishing company sign-in…'}</p>
        {failed ? <Link to="/portal/feedback/new" search={{ returnTo: retryReturnTo }} className={buttonClass}>Try signing in again</Link> : null}
        {continueTo ? <a href={continueTo} className={buttonClass}>Continue to feedback</a> : null}
      </PublicCard>
    </div>
  </PublicPortalLayout>
}
