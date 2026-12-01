import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { buttonClass, fieldClass, fieldLabelClass, textLinkClass } from '../../portal/ui/portal-classes'
import { usePublicResource } from '../../portal/ui/public-resource'
import { requesterHeaders } from '../../auth/client-mutations'
import { requesterMutation } from '../../requests/ui/requester-client'
import type { PublicPoll } from '../input'

export function PublicPollCard({ kind, slug }: { kind: 'requests' | 'releases'; slug: string }) {
 const path = `/api/public/${kind}/${encodeURIComponent(slug)}/poll`
 const [resource, refresh] = usePublicResource<{ poll: PublicPoll | null }>(path)
 if (resource.kind === 'error') return <p className="mt-4 text-sm text-penny-muted">Could not check for a poll. <button
  className={textLinkClass} onClick={refresh}>Try again</button></p>
 const poll = resource.kind === 'ready' && resource.data.poll
 return poll ? <PollForm key={poll.id} poll={poll} path={path} /> : null
}

function PollForm({ path, poll }: { path: string; poll: PublicPoll }) {
 const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [needsIdentity, setNeedsIdentity] = useState(false)
 return <section className="mt-7 border-t border-penny-line pt-5" aria-label="Feedback poll">
  <form className="space-y-3" onSubmit={async event => {
   event.preventDefault()
   const choice = new FormData(event.currentTarget).get('choice')
   if (choice === null || choice === '') return
   if (!Object.keys(requesterHeaders()).length) { setNeedsIdentity(true); return }
   setBusy(true)
   setMessage('')
   setNeedsIdentity(false)
   try {
    await requesterMutation(path, 'POST', { pollId: poll.id, choice: Number(choice) })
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
  {needsIdentity ? <p role="status" className="mt-2 text-sm"><Link to="/portal/feedback/new" className={textLinkClass}>Verify your email</Link> before responding.</p> : null}
  {message ? <p role="status" className="mt-2 text-sm">{message}</p> : null}
 </section>
}
