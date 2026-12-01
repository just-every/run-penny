import { useState } from 'react'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { OperatorOptionsState } from '@/core/app/ui/operator-options-state'
import { createUlid } from '@/core/shared/ulid'
import { disclosureSummaryClass, fieldLabelClass, inputClass, secondaryButtonClass } from '@/core/ui/app/classes'
import { operatorMutation } from '../../requests/ui/operator-client'
import { conditionChoices, questionLimit, questionList, type FormDefinition, type Question } from '../questions'

const types = { text: 'Text', single: 'Single choice', multiple: 'Multiple choice', number: 'Number', rating: 'Rating (1–5)' }
type Settings = FormDefinition & { canConfigure: boolean }

export function SubmissionFormSettings({ slug }: { slug: string }) {
 const path = `/api/operator/boards/${encodeURIComponent(slug)}/submission-form`
 const [settings, reload] = useOperatorResource<Settings>(path)
 const [message, setMessage] = useState('')
 return <details className="group mt-4 border-t border-penny-line pt-1">
  <summary className={disclosureSummaryClass}>Submission form</summary>
  {settings.kind === 'ready' ? settings.data.canConfigure
   ? <FormEditor key={settings.data.revision ?? 'initial'} initial={settings.data} path={path} onSaved={reload} onMessage={setMessage} />
   : <p className="text-sm text-penny-muted">The installation owner can configure board questions.</p>
   : <OperatorOptionsState state={settings} loading="Loading submission form…" failure="Could not load the submission form" reload={reload}/>}
  {message ? <p role="status" className="mt-2 text-sm text-penny-ink">{message}</p> : null}
 </details>
}

function FormEditor({ initial, path, onSaved, onMessage }: {
 initial: FormDefinition; path: string; onSaved: () => void; onMessage: (message: string) => void
}) {
 const [questions, setQuestions] = useState(initial.questions), [busy, setBusy] = useState(false)
 function replace(question: Question) {
  setQuestions(current => current.map(row => row.id === question.id ? question : row))
 }
 function remove(id: string) {
  setQuestions(current => current.filter(row => row.id !== id).map(row => row.when?.questionId === id ? { ...row, when: null } : row))
 }
 return <form className="mt-3 space-y-3" onSubmit={async event => {
  event.preventDefault()
  const validated = questionList.safeParse(questions.map(question => ({ ...question, choices: question.choices.map(choice => choice.trim()).filter(Boolean) })))
  if (!validated.success) {
   onMessage('Check the question labels, distinct choices, and conditions.')
   return
  }
  setBusy(true)
  onMessage('')
  try {
   await operatorMutation(path, { revision: initial.revision, questions: validated.data }, 'PUT')
   onMessage('Submission form saved.')
   onSaved()
  } catch (error) {
   onMessage(error instanceof Error ? error.message : 'Could not save the submission form.')
  } finally { setBusy(false) }
 }}>
  <p className="text-sm text-penny-muted">These questions appear on the portal and embedded feedback form. Answers are private.</p>
  <fieldset disabled={busy} className="min-w-0 space-y-3">
   <legend className="sr-only">Board submission questions</legend>
   {questions.map((question, index) => <QuestionEditor key={question.id} question={question} position={index + 1}
    preceding={questions.slice(0, index).filter(row => conditionChoices(row).length > 0)}
    onChange={replace} onRemove={() => remove(question.id)} />)}
   <div className="flex flex-wrap gap-2">
    <button type="button" className={secondaryButtonClass} disabled={questions.length >= questionLimit} onClick={() => setQuestions(current => [...current, {
     id: createUlid(), label: '', type: 'text', choices: [], required: false, when: null,
    }])}>Add question</button>
    <button className={secondaryButtonClass}>{busy ? 'Saving…' : 'Save submission form'}</button>
   </div>
  </fieldset>
 </form>
}

function QuestionEditor({ question, position, preceding, onChange, onRemove }: {
 question: Question; position: number; preceding: Question[]; onChange: (question: Question) => void; onRemove: () => void
}) {
 const source = preceding.find(row => row.id === question.when?.questionId)
 const options = source ? [...new Set(conditionChoices(source).filter(choice => String(choice).trim()))] : []
 const update = (patch: Partial<Question>) => onChange({ ...question, ...patch })
 return <fieldset className="min-w-0 space-y-3 rounded-lg border border-penny-line p-3">
  <legend className="px-1 text-sm font-bold">Question {position}</legend>
  <label className={fieldLabelClass}>Question text<input required className={inputClass} maxLength={160}
   value={question.label} onChange={event => update({ label: event.target.value })}/></label>
  <label className={fieldLabelClass}>Answer type<select className={inputClass} value={question.type} onChange={event => {
   const type = event.target.value as Question['type']
   update({ type, choices: type === 'single' || type === 'multiple' ? question.choices : [] })
  }}>{Object.entries(types).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
  {question.type === 'single' || question.type === 'multiple' ? <label className={fieldLabelClass}>Choices (one per line)
   <textarea required className={inputClass} rows={3} value={question.choices.join('\n')}
    onChange={event => update({ choices: event.target.value.split('\n') })}/></label> : null}
  <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={question.required}
   onChange={event => update({ required: event.target.checked })}/>Required when shown</label>
  {preceding.length || question.when ? <label className={fieldLabelClass}>Show this question<select className={inputClass}
   value={question.when?.questionId ?? ''} onChange={event => {
    const prior = preceding.find(row => row.id === event.target.value)
    const first = prior ? conditionChoices(prior).find(choice => String(choice).trim()) : undefined
    update({ when: prior && first !== undefined ? { questionId: prior.id, equals: first } : null })
   }}>
   <option value="">Always</option>
   {question.when && !source ? <option value={question.when.questionId}>Earlier question unavailable</option> : null}
   {preceding.map(row => <option value={row.id} key={row.id}>When answered: {row.label || 'Untitled question'}</option>)}
  </select></label> : null}
  {source ? <label className={fieldLabelClass}>Matching answer<select className={inputClass}
   value={String(question.when?.equals ?? '')} required onChange={event => {
    const match = options.find(option => String(option) === event.target.value)
    if (match !== undefined) update({ when: { questionId: source.id, equals: match } })
   }}>
   <option value="">Choose an answer</option>
   {options.map(choice => <option value={choice} key={choice}>{choice}</option>)}
  </select></label> : null}
  <button type="button" className={secondaryButtonClass} onClick={onRemove}>Remove question</button>
 </fieldset>
}
