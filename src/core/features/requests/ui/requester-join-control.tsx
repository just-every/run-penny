import { useId, useState } from 'react'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { OperatorOptionsState } from '@/core/app/ui/operator-options-state'
import { fieldLabelClass, inputClass, insetPanelClass, primaryButtonClass, secondaryButtonClass } from '@/core/ui/app/classes'
import type { OperatorRequesterCard } from '@/core/features/workspace/paged-service'
import type { JoinPlan } from '../identity-join-plan'
import { operatorMutation } from './operator-client'

interface Contact { id: string; displayName: string; email: string | null }

/** `otherId` comes with the link an agent gives the owner. */
export function RequesterJoinControl({ requester, otherId, onJoined }: { requester: OperatorRequesterCard; otherId: string | null; onJoined: (message: string) => void }) {
  const panel = useId()
  const [open, setOpen] = useState(otherId !== null), [chosen, setChosen] = useState(otherId ?? '')
  return (
    <div className="mt-4 space-y-3" role="group" aria-label={`Join records of ${requester.displayName}`}>
      <button type="button" className={secondaryButtonClass} aria-expanded={open} aria-controls={panel} onClick={() => { setOpen(!open); setChosen('') }}>Same person as…</button>
      <div id={panel} hidden={!open} className={`${insetPanelClass} space-y-3 p-4`}>
        {open ? chosen ? <JoinReview key={chosen} requester={requester} otherId={chosen} onJoined={onJoined} onBack={() => setChosen('')} /> : <JoinSearch requester={requester} onChosen={setChosen} /> : null}
      </div>
    </div>
  )
}

function JoinSearch({ requester, onChosen }: { requester: OperatorRequesterCard; onChosen: (id: string) => void }) {
  const [search, setSearch] = useState(requester.displayName), [query, setQuery] = useState(requester.displayName)
  const [contacts, reload] = useOperatorResource<Contact[]>(`/api/operator/proxy-votes/contacts?q=${encodeURIComponent(query)}`)
  if (contacts.kind !== 'ready') return <OperatorOptionsState state={contacts} loading="Finding people…" failure="Could not find people" reload={reload} />
  const others = contacts.data.filter(contact => contact.id !== requester.id)
  return (
    <>
      <p className="text-sm leading-6 text-penny-ink">Find the other record of {requester.displayName}. The same name does not prove that it is the same person.</p>
      <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); setQuery(search) }}>
        <label className={`${fieldLabelClass} min-w-0 flex-1`}>Name or address<input value={search} maxLength={200} onChange={event => setSearch(event.target.value)} className={`mt-2 ${inputClass}`} /></label>
        <button className={secondaryButtonClass}>Find</button>
      </form>
      {others.length ? (
        <ul className="space-y-2">
          {others.map(contact => <li key={contact.id}><button type="button" className={`${secondaryButtonClass} max-w-full break-all text-left`} onClick={() => onChosen(contact.id)}>{contact.displayName} · {contact.email ?? 'No email address'}</button></li>)}
        </ul>
      ) : <p className="text-sm text-penny-muted">Nobody else matches.</p>}
    </>
  )
}

function JoinReview({ requester, otherId, onJoined, onBack }: { requester: OperatorRequesterCard; otherId: string; onJoined: (message: string) => void; onBack: () => void }) {
  const path = `/api/operator/requesters/${encodeURIComponent(requester.id)}/join`
  const [plan, reload] = useOperatorResource<JoinPlan>(`${path}?other=${encodeURIComponent(otherId)}`)
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  async function join(planHash: string) {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      const { stays, leaves } = await operatorMutation(path, { otherId, planHash }) as JoinPlan
      onJoined(`${leaves.name} was joined into ${stays.name}.`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not join these people. Try again.')
      reload()
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {plan.kind === 'ready' ? (
        <ul className="list-disc space-y-1 pl-5 text-sm leading-6 text-penny-ink">{plan.data.words.map(line => <li key={line} className="break-words">{line}</li>)}</ul>
      ) : <OperatorOptionsState state={plan} loading="Reading what will move…" failure="Could not read what will move" reload={reload} />}
      <div className="flex flex-wrap gap-3">
        <button type="button" className={primaryButtonClass} disabled={busy || plan.kind !== 'ready'} onClick={() => plan.kind === 'ready' && void join(plan.data.planHash)}>{busy ? 'Joining…' : 'Yes, join them'}</button>
        <button type="button" className={secondaryButtonClass} disabled={busy} onClick={onBack}>Choose someone else</button>
      </div>
      {message ? <p role="alert" className="break-words text-sm text-penny-danger">{message}</p> : null}
    </>
  )
}
