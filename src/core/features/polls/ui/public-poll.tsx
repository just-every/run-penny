import { useState } from 'react'
import { actionMessage } from '@/core/shared/action-message'
import { buttonClass, fieldClass, fieldLabelClass, textLinkClass } from '../../portal/ui/portal-classes'
import { usePublicResource } from '../../portal/ui/public-resource'
import { requesterHeaders } from '../../auth/client-mutations'
import { pendingRequesterToken } from '../../auth/requester-pending'
import { rememberReturn } from '../../auth/requester-return'
import type { PollTarget, PublicPoll } from '../input'

export function PublicPollCard({ kind, slug, hostOnly = false }: { kind: PollTarget; slug: string; hostOnly?: boolean }) {
 const path = `/api/public/${kind}/${encodeURIComponent(slug)}/poll`
 const [resource, refresh] = usePublicResource<{ poll: PublicPoll | null }>(path)
 if (resource.kind === 'error') return <p className="mt-4 text-sm text-penny-muted">Could not check for a poll. <button
  className={textLinkClass} onClick={refresh}>Try again</button></p>
 const poll = resource.kind === 'ready' && resource.data.poll
 const returnTo = `/portal/${kind === 'requests' ? 'feedback' : 'updates'}/${encodeURIComponent(slug)}`
 return poll ? <PollForm key={poll.id} poll={poll} path={path} returnTo={returnTo} hostOnly={hostOnly} /> : null
}

function PollForm({ path, poll, returnTo, hostOnly }: { path: string; poll: PublicPoll; returnTo: string; hostOnly: boolean }) {
 const [busy, setBusy] = useState(false), [message, setMessage] = useState('')
 return <section className="mt-7 border-t border-penny-line pt-5" aria-label="Feedback poll">
  <form className="space-y-3" onSubmit={async event => {
   event.preventDefault()
   const choice = new FormData(event.currentTarget).get('choice')
   if (busy || choice === null || choice === '') return
   setBusy(true)
   setMessage('')
   try {
    const send = (headers: Record<string, string>) => fetch(path, {
     method: 'POST', credentials: hostOnly ? 'omit' : 'same-origin', headers: { ...headers, 'Content-Type': 'application/json' },
     body: JSON.stringify({ pollId: poll.id, choice: Number(choice) }),
    })
    const headers = requesterHeaders(hostOnly)
    const hold = () => send({ 'X-Penny-Pending-Token': pendingRequesterToken() })
    let response = hostOnly || Object.keys(headers).length ? await send(headers) : await hold()
    if (hostOnly && (response.status === 401 || response.status === 202)) {
     setMessage('Reopen feedback from the host product to sign in.')
     return
    }
    if (response.status === 401) response = await hold()
    if (response.status === 202) {
     rememberReturn(returnTo)
     location.assign('/portal/feedback/new')
     return
    }
    if (!response.ok) throw new Error(actionMessage(await response.json().catch(() => null), response.status))
    setMessage('Your response was saved.')
   } catch (error) {
    setMessage(error instanceof Error ? error.message : 'Could not save your response.')
   } finally { setBusy(false) }
  }}>
   <label className={`${fieldLabelClass} break-words`}>{poll.prompt}
    <select name="choice" className={fieldClass} required defaultValue="">
     <option value="">Select an answer</option>
     {poll.choices.map((choice, index) => <option key={choice} value={index}>{choice}</option>)}
    </select>
   </label>
   <p className="text-sm text-penny-muted">Your answer is visible to the feedback team.</p>
   <button className={buttonClass} disabled={busy}>{busy ? 'Saving…' : 'Send poll response'}</button>
  </form>
  {message ? <p role="status" className="mt-2 text-sm">{message}</p> : null}
 </section>
}
