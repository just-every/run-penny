import { useCallback, useState } from 'react'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { OperatorOptionsState } from '@/core/app/ui/operator-options-state'
import { disclosureSummaryClass, fieldLabelClass, inputClass, secondaryButtonClass } from '@/core/ui/app/classes'
import { operatorMutation } from '../../requests/ui/operator-client'
import type { CapturedAnswer } from '../../submission-forms/questions'
import { newPoll, type PollResult } from '../input'

type PollReport = {
 polls: PollResult[]
 segments: { id: string; name: string }[]
 submissions: { id: string; observedAt: string; answers: CapturedAnswer[] }[]
 canConfigure: boolean
}

export function OperatorPolls({ kind, slug }: { kind: 'requests' | 'releases'; slug: string }) {
 const [open, setOpen] = useState(false), [segment, setSegment] = useState('')
 // A server-rendered disclosure can open before its toggle handler hydrates.
 const disclosure = useCallback((node: HTMLDetailsElement | null) => {
  if (node) setOpen(node.open)
 }, [])
 const [message, setMessage] = useState(''), [busy, setBusy] = useState(false)
 const path = `/api/operator/${kind}/${encodeURIComponent(slug)}/polls`
 const [base, reload] = useOperatorResource<PollReport>(open ? path : null)
 const [filtered, reloadFiltered] = useOperatorResource<PollReport>(open && segment ? `${path}?segment=${encodeURIComponent(segment)}` : null)
 const report = segment ? filtered : base
 const active = base.kind === 'ready' ? base.data.polls.find(poll => poll.closedAt === null) : undefined

 async function save(url: string, body: unknown, success: string) {
  setBusy(true)
  setMessage('')
  try {
   await operatorMutation(url, body)
   setMessage(success)
   reload()
   if (segment) reloadFiltered()
  } catch (error) {
   setMessage(error instanceof Error ? error.message : 'Could not save the poll.')
  } finally { setBusy(false) }
 }

 return <details ref={disclosure} className="group mt-5 border-t border-penny-line pt-1" onToggle={event => setOpen(event.currentTarget.open)}>
  <summary className={disclosureSummaryClass}>{kind === 'requests' ? 'Submission answers and polls' : 'Release polls'}</summary>
  {open ? <div className="space-y-4 pb-3">
   {base.kind === 'ready' ? <>
    {base.data.canConfigure ? active ? <button type="button" disabled={busy} className={secondaryButtonClass}
     onClick={() => void save(`${path}/${active.id}/close`, {}, 'Poll closed.')}>Close current poll</button>
     : <CreatePoll busy={busy} onSubmit={values => save(path, values, 'Poll opened.')} onMessage={setMessage}/> : null}
    <label className={fieldLabelClass}>Report segment<select className={inputClass} value={segment} onChange={event => { setSegment(event.target.value); if (!event.target.value) reload() }}>
     <option value="">All requesters</option>
     {base.data.segments.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
    </select></label>
    <button type="button" className={secondaryButtonClass} onClick={segment ? reloadFiltered : reload}>Refresh responses</button>
   </> : null}
   {report.kind === 'ready' ? <Report report={report.data} showSubmissions={kind === 'requests'} />
    : <OperatorOptionsState state={report} loading="Loading private responses…" failure="Could not load private responses" reload={segment ? reloadFiltered : reload}/>}
   {message ? <p role="status" className="text-sm text-penny-ink">{message}</p> : null}
  </div> : null}
 </details>
}

function CreatePoll({ busy, onSubmit, onMessage }: {
 busy: boolean; onSubmit: (input: { prompt: string; choices: string[] }) => Promise<void>; onMessage: (message: string) => void
}) {
 return <form className="space-y-3" onSubmit={event => {
  event.preventDefault()
  const fields = new FormData(event.currentTarget)
  const input = newPoll.safeParse({ prompt: fields.get('prompt'), choices: String(fields.get('choices') ?? '').split('\n').map(choice => choice.trim()).filter(Boolean) })
  if (!input.success) { onMessage('Enter a poll question and two to five distinct choices.'); return }
  void onSubmit(input.data)
 }}>
  <label className={fieldLabelClass}>Poll question<input className={inputClass} name="prompt" required maxLength={160}/></label>
  <label className={fieldLabelClass}>Poll choices (one per line)<textarea className={inputClass} name="choices" rows={3} required/></label>
  <button className={secondaryButtonClass} disabled={busy}>{busy ? 'Saving…' : 'Open poll'}</button>
 </form>
}

function Report({ report, showSubmissions }: { report: PollReport; showSubmissions: boolean }) {
 return <>
  {report.polls.length ? report.polls.map(poll => {
   const total = poll.totals.reduce((sum, count) => sum + count, 0)
   return <section key={poll.id} className="rounded-lg border border-penny-line p-3">
   <h4 className="break-words font-bold">{poll.prompt}</h4>
   <p className="text-sm text-penny-muted">{poll.closedAt ? 'Closed' : 'Open'} · {total} {total === 1 ? 'response' : 'responses'}</p>
   <dl className="mt-2 space-y-1 text-sm">
    {poll.choices.map((choice, index) => <div key={choice} className="flex justify-between gap-3">
     <dt className="min-w-0 break-words">{choice}</dt><dd>{poll.totals[index]}</dd>
    </div>)}
   </dl>
  </section> }) : <p className="text-sm text-penny-muted">No polls yet.</p>}
  {showSubmissions ? <section>
   <h4 className="font-bold">Private submission answers</h4>
   {report.submissions.length ? report.submissions.map(submission => <dl key={submission.id} className="mt-2 space-y-2 rounded-lg border border-penny-line p-3 text-sm">
    {submission.answers.map(({ question, value }) => <div key={question.id}>
     <dt className="break-words font-semibold">{question.label}</dt>
     <dd className="whitespace-pre-wrap break-words">{Array.isArray(value) ? value.join(', ') : value}</dd>
    </div>)}
   </dl>) : <p className="text-sm text-penny-muted">No submission answers in this view.</p>}
  </section> : null}
 </>
}
