import { useState } from 'react'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { SectionCard } from '@/core/ui/app/SectionCard'
import { fieldLabelClass } from '@/core/ui/app/classes'
import { operatorMutation } from '../../requests/ui/operator-client'
import { buttonClass, fieldClass } from '../client-mutations'

const path = '/api/operator/settings/company-signin'

export function CompanySignInSettings() {
  const [resource, reload] = useOperatorResource<{ loginUrl: string | null; signingReady: boolean }>(path)
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false)

  return <SectionCard id="company-signin" icon="form" title="Requester company sign-in"
    description="Send visitors to your product to sign in and bring them back to feedback. Leave the URL blank to turn this off.">
    {resource.kind === 'ready' ? <form className="space-y-4" onSubmit={async event => {
      event.preventDefault()
      const loginUrl = String(new FormData(event.currentTarget).get('loginUrl') ?? '').trim() || null
      setBusy(true)
      setMessage('')
      try {
        await operatorMutation(path, { loginUrl }, 'PUT')
        setMessage('Company sign-in settings saved.')
        reload()
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'Could not save company sign-in settings.')
      } finally {
        setBusy(false)
      }
    }}>
      {resource.data.signingReady ? null : <p>Configure the host identity signing key in your installation to enable sign-in.</p>}
      <label className={fieldLabelClass}>HTTPS login URL
        <input key={resource.data.loginUrl ?? ''} name="loginUrl" type="url" maxLength={2048} defaultValue={resource.data.loginUrl ?? ''} className={fieldClass} />
      </label>
      <button className={buttonClass} disabled={busy}>Save company sign-in settings</button>
    </form> : <p>{resource.kind === 'loading' ? 'Loading company sign-in settings…' : resource.kind === 'error' && resource.status === 403 ? 'Owner access is required to configure company sign-in.' : 'Could not load company sign-in settings.'}</p>}
    <p role="status" className="mt-4">{message}</p>
  </SectionCard>
}
