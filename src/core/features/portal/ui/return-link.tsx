import { useState } from 'react'
import { postJson, requesterStorageKey } from '@/core/features/auth/client-mutations'
import { pendingRequesterToken } from '@/core/features/auth/requester-pending'
import { takeReturn } from '@/core/features/auth/requester-return'
import { buttonClass, fieldClass, fieldLabelClass, secondaryButtonClass } from './portal-classes'
import { returnLinkFor } from './customer-sign-in'

const h2Class = 'text-xl font-bold tracking-[-0.02em] text-penny-ink'

/** Where Penny cannot email customers: the visitor gives a display name and this browser gets a requester session
 * whose key is also their return link. Held votes, follows or comments are applied as them. */
export function ReturnLinkStart({ onStarted }: { readonly onStarted: (identity: { token: string; displayName: string; returnLink: true }) => void }) {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  return <>
    <h2 className={h2Class}>Tell us your name to post</h2>
    <p className="mt-3 leading-7 text-penny-ink">This board does not email customers, so there is nothing to verify. Give a display name and you can post right away. Penny keeps a private link to your feedback in this browser and shows it to you, so you can come back from anywhere. An operator reviews every post and approves your display name before anything is public.</p>
    <form className="mt-5 space-y-5" onSubmit={async event => {
      event.preventDefault(); const data = new FormData(event.currentTarget); setBusy(true); setMessage('')
      try {
        const result = await postJson<{ token: string; displayName: string; rejectedPendingActions: number }>('/api/public/identity/return-link', { displayName: data.get('displayName'), pendingToken: pendingRequesterToken() })
        localStorage.setItem(requesterStorageKey, result.token); sessionStorage.removeItem('penny_requester_pending')
        window.dispatchEvent(new Event('penny-requester-changed'))
        // Back to the feedback they were reading, where a held vote or comment now stands; the link is on Your feedback.
        const back = takeReturn(); if (back && !result.rejectedPendingActions) { location.assign(back); return }
        onStarted({ token: result.token, displayName: result.displayName, returnLink: true })
      } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not start.') } finally { setBusy(false) }
    }}>
      <label className={fieldLabelClass}>Display name<input name="displayName" className={fieldClass} required maxLength={160} autoComplete="nickname" /></label>
      <button className={buttonClass} disabled={busy}>{busy ? 'Starting…' : 'Continue'}</button>
    </form>
    <p role="status" className="mt-4 text-sm leading-6 text-penny-ink">{message}</p>
  </>
}

/** The customer's way back: the link is shown on screen and kept in this browser. Nobody is emailed it. */
export function ReturnLinkCard({ token }: { readonly token: string }) {
  const link = returnLinkFor(token), [copied, setCopied] = useState(false)
  return <div className="mt-5 rounded-lg border border-penny-line p-4" aria-labelledby="return-link-heading">
    <h3 id="return-link-heading" className="font-bold text-penny-ink">Your return link</h3>
    <p className="mt-2 text-sm leading-6 text-penny-ink">This browser remembers you. Save this link to see your feedback and its review from another browser or after clearing this one. Keep it private: anyone with it can act as you on this board.</p>
    <input readOnly aria-label="Your return link" value={link} className={fieldClass} onFocus={event => event.currentTarget.select()} />
    <button type="button" className={`${secondaryButtonClass} mt-3`} onClick={() => void navigator.clipboard?.writeText(link).then(() => setCopied(true), () => setCopied(false))}>{copied ? 'Copied' : 'Copy link'}</button>
  </div>
}
