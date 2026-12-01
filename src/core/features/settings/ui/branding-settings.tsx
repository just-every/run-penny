import { useState, type FormEvent } from 'react'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { actionMessage } from '@/core/shared/action-message'
import { buttonClass, fieldClass } from '../../auth/client-mutations'
import { fieldLabelClass, textLinkClass } from '@/core/ui/app/classes'
import { SectionCard } from '@/core/ui/app/SectionCard'
import { checkboxClass, checkRowClass } from '../../requests/ui/form-classes'
import { operatorMutation } from '../../requests/ui/operator-client'
import { brandingSettingsPath, type PortalBrand } from '../portal-brand'

export function BrandingSettings() {
  const [resource, reload] = useOperatorResource<PortalBrand & { canEdit: boolean; pendingUploads: string[] }>(brandingSettingsPath)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form), body = new FormData()
    body.set('settings', JSON.stringify({
      companyName: values.get('companyName'),
      description: values.get('description'),
      websiteUrl: String(values.get('websiteUrl') ?? '').trim() || null,
      accent: values.get('accent'),
      theme: values.get('theme'),
      showLogo: values.get('showLogo') === 'on',
    }))
    const files = [form.elements.namedItem('logo'), form.elements.namedItem('favicon')] as HTMLInputElement[]
    for (const input of files) {
      const file = input.files?.[0]
      if (file) body.set(input.name, file)
    }
    setBusy(true)
    setMessage('')
    setError('')
    try {
      const response = await fetch(brandingSettingsPath, { method: 'PUT', body })
      if (!response.ok) throw new Error(actionMessage(await response.json().catch(() => null), response.status))
      for (const input of files) input.value = ''
      setMessage('Portal branding saved.')
      reload()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Portal branding could not be saved.')
      reload()
    } finally {
      setBusy(false)
    }
  }

  async function discard(event: FormEvent<HTMLFormElement>, ids: string[]) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    setError('')
    try {
      await operatorMutation(`${brandingSettingsPath}/discard-uploads`, { ids, confirmPriorWriterStopped: true })
      setMessage('Unfinished uploads cleared.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unfinished uploads could not be cleared.')
    } finally {
      reload()
      setBusy(false)
    }
  }

  return (
    <SectionCard id="branding-heading" icon="palette" title="Portal branding" description="Choose how customers see your company on the feedback portal.">
      {resource.kind === 'ready' ? resource.data.canEdit ? (
        <form aria-label="Portal branding" onSubmit={save}>
          <fieldset disabled={busy} className="space-y-5">
            <label className={fieldLabelClass}>Company name<input name="companyName" required maxLength={160} defaultValue={resource.data.companyName} className={fieldClass} /></label>
            <label className={fieldLabelClass}>Company website (optional)<input name="websiteUrl" type="url" maxLength={2048} placeholder="https://example.com" defaultValue={resource.data.websiteUrl ?? ''} className={fieldClass} /></label>
            <label className={fieldLabelClass}>Portal description<textarea name="description" required maxLength={300} defaultValue={resource.data.description} className={fieldClass} /></label>
            <label className={fieldLabelClass}>Portal accent<input name="accent" required pattern="#[a-fA-F0-9]{6}" defaultValue={resource.data.accent} className={fieldClass} /></label>
            <label className={fieldLabelClass}>Portal theme<select name="theme" className={fieldClass} defaultValue={resource.data.theme}>
              <option value="light">Light</option><option value="dark">Dark</option><option value="system">Follow system</option>
            </select></label>
            <div className="grid min-w-0 gap-5 sm:grid-cols-2">
              <div className="min-w-0">
                <label className={fieldLabelClass}>Company logo<input name="logo" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className={fieldClass} aria-describedby="branding-logo-help" /></label>
                <p id="branding-logo-help" className="mt-1 text-sm text-penny-muted">Square PNG, JPEG, WebP or static SVG.</p>
                {resource.data.logoUrl ? <img src={resource.data.logoUrl} alt="Saved company logo" className="mt-2 size-10 object-contain" /> : null}
              </div>
              <div className="min-w-0">
                <label className={fieldLabelClass}>Favicon<input name="favicon" type="file" accept=".ico,image/png,image/svg+xml" className={fieldClass} aria-describedby="branding-favicon-help" /></label>
                <p id="branding-favicon-help" className="mt-1 text-sm text-penny-muted">ICO, PNG or static SVG.</p>
                {resource.data.faviconUrl ? <img src={resource.data.faviconUrl} alt="Saved favicon" className="mt-2 size-6 object-contain" /> : null}
              </div>
            </div>
            <label className={checkRowClass}><input name="showLogo" type="checkbox" defaultChecked={resource.data.showLogo} className={checkboxClass} />Show Penny logo</label>
            <button className={buttonClass}>{busy ? 'Saving portal branding…' : 'Save portal branding'}</button>
          </fieldset>
        </form>
      ) : <p>Owner or admin access is required to configure portal branding.</p> : resource.kind === 'loading' ? <p>Loading portal branding…</p> : (
        <><p role="alert">Portal branding could not be loaded.</p><button className={`min-h-11 ${textLinkClass}`} onClick={reload}>Retry portal branding</button></>
      )}
      {resource.kind === 'ready' && resource.data.pendingUploads.length > 0 && <form aria-label="Unfinished branding uploads" className="mt-5" onSubmit={event => void discard(event, resource.data.pendingUploads)}>
        <fieldset disabled={busy} className="space-y-2">
          <legend className="font-semibold">Unfinished uploads</legend>
          <label className={checkRowClass}><input type="checkbox" required className={checkboxClass} />I confirm these uploads have stopped.</label>
          <button className={buttonClass}>Discard unfinished uploads</button>
        </fieldset>
      </form>}
      {message ? <p role="status" className="mt-4">{message}</p> : null}
      {error ? <p role="alert" className="mt-4 text-penny-danger">{error}</p> : null}
    </SectionCard>
  )
}
