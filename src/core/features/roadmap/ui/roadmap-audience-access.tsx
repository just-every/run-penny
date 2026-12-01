import { useState } from 'react'
import { postJson } from '@/core/features/auth/client-mutations'
import { rememberReturn } from '@/core/features/auth/requester-return'
import { buttonClass, fieldClass, fieldLabelClass, textLinkClass } from '@/core/features/portal/ui/portal-classes'
import { ResourceFailure } from '@/core/features/portal/ui/public-primitives'
import { usePublicResource } from '@/core/features/portal/ui/public-resource'

export function RoadmapUnavailable({ status, onRetry }: { status?: number; onRetry: () => void }) {
  return <>
    <ResourceFailure status={status} onRetry={onRetry} />
    {status === 404 ? <RoadmapSignIn /> : null}
  </>
}

function RoadmapSignIn() {
  const [capabilities] = usePublicResource<{ transport: string; testCustomers?: boolean }>('/api/auth/capabilities')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  if (capabilities.kind !== 'ready' || capabilities.data.transport === 'unavailable' || capabilities.data.testCustomers) return null
  return <details className="my-4">
    <summary className={`min-h-11 cursor-pointer content-center ${textLinkClass}`}>Verify your email</summary>
    <form className="mt-3 max-w-sm space-y-3" onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      const path = location.pathname.replace(/\/$/, '')
      setBusy(true)
      setMessage('')
      void postJson('/api/public/identity/email', { email: data.get('email'), displayName: data.get('displayName') })
        .then(() => {
          rememberReturn(path)
          setMessage('Check your email for a verification link.')
        })
        .catch(error => setMessage(error instanceof Error ? error.message : 'Verification failed.'))
        .finally(() => setBusy(false))
    }}>
      <label className={fieldLabelClass}>Display name<input name="displayName" autoComplete="name" className={fieldClass} required maxLength={160} /></label>
      <label className={fieldLabelClass}>Email<input name="email" type="email" autoComplete="email" className={fieldClass} required maxLength={254} /></label>
      <button className={buttonClass} disabled={busy}>{busy ? 'Requesting…' : 'Send verification link'}</button>
      <p role="status">{message}</p>
    </form>
  </details>
}
