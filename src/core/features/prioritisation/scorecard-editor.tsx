import { useRef, useState } from 'react'
import { Field, LoopForm, controlClass } from '@/core/app/ui/loop-form'
import { disclosureSummaryClass, fieldLabelClass } from '@/core/ui/app/classes'
import { scorecardPath, type Criteria } from './scorecard-model'
import type { ScorecardRanking } from './scorecard-ranking'

const initialCriterion: Criteria[number] = { name: '', scale: 5, weight: 1 }

export function ScorecardEditor({ card, onSaved }: { card?: ScorecardRanking; onSaved: () => void }) {
 const [fields, setFields] = useState(() => (card?.current.criteria ?? [initialCriterion]).map((criterion, id) => ({ ...criterion, id })))
 const nextId = useRef(fields.length)
 const title = card ? 'Revise scorecard' : 'Create scorecard'
 function transform(data: FormData) {
  const criteria = fields.map(({ id }) => ({
   name: data.get(`name.${id}`), scale: Number(data.get(`scale.${id}`)), weight: Number(data.get(`weight.${id}`)),
  }))
  const definition = { name: data.get('name'), criteria }
  return card ? { ...definition, versionId: card.current.id } : { ...definition, entity: data.get('entity') }
 }
 return <details className="group mt-4">
  <summary className={disclosureSummaryClass}>{title}</summary>
  <div className="mt-3">
   <LoopForm title={title} frame="hidden" action={card ? `${scorecardPath}/${card.id}` : scorecardPath} method={card ? 'PUT' : 'POST'}
    submit={card ? 'Start new revision' : 'Save scorecard'} transform={transform} onSaved={onSaved} reset={!card}>
    {card && <p className="text-sm text-penny-muted">Saving starts a new scoring round. Earlier ratings and their criteria stay visible on each idea.</p>}
    <Field name="name" label="Scorecard name" value={card?.current.name} required />
    {!card && <Field name="entity" label="Ideas to score" value="requests" required choices={[{ id: 'requests', label: 'Requests' }, { id: 'features', label: 'Features' }]} />}
    {fields.map(({ id, name, scale, weight }, index) => <fieldset key={id} className="min-w-0 rounded-lg border border-penny-line p-3">
     <legend className="px-1 font-semibold">Criterion {index + 1}</legend>
     <div className="grid gap-3 sm:grid-cols-3">
      <Field name={`name.${id}`} label="Criterion name" value={name} required />
      <Field name={`scale.${id}`} label="Scale" value={String(scale)} required choices={[{ id: '5', label: '1–5' }, { id: '10', label: '1–10' }]} />
      <label className={fieldLabelClass}>Weight<input name={`weight.${id}`} type="number" min="0.01" max="100" step="any"
       className={controlClass} defaultValue={weight} required /></label>
     </div>
     {fields.length > 1 && <button type="button" className="mt-2 min-h-11 underline" onClick={() => setFields(list => list.filter(field => field.id !== id))}>Remove criterion {index + 1}</button>}
    </fieldset>)}
    {fields.length < 12 && <button type="button" className="min-h-11 underline" onClick={() => {
     const id = nextId.current++
     setFields(list => [...list, { ...initialCriterion, id }])
    }}>Add criterion</button>}
   </LoopForm>
  </div>
 </details>
}
