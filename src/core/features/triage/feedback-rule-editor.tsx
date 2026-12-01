import { useState, type FormEvent } from 'react'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { disclosureSummaryClass, fieldLabelClass, inputClass, insetPanelClass, primaryButtonClass, secondaryButtonClass, textLinkClass } from '@/core/ui/app/classes'
import { operatorMutation } from '../requests/ui/operator-client'
import { feedbackPreviewLimit, feedbackSources, maxFeedbackRules, type FeedbackRule, type FeedbackRulePreview, type FeedbackRuleSettings } from './feedback-rule-input'

const path = '/api/operator/triage/rules'
const rowButton = 'min-h-11 rounded-md px-3 text-sm font-semibold underline underline-offset-4 disabled:no-underline disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2'
type RuleDraft = { key: number; rule: FeedbackRule }
type EditableSettings = Extract<FeedbackRuleSettings,{canConfigure:true}>

export function FeedbackRuleEditor() {
 const [resource,reload] = useOperatorResource<FeedbackRuleSettings>(path)
 if (resource.kind === 'ready' && !resource.data.canConfigure) return null
 return <details id="settings-feedback-routing" className="group rounded-xl border border-penny-line bg-penny-card p-5">
  <summary className={disclosureSummaryClass}>Automatic feedback routing</summary>
  {resource.kind === 'ready' && resource.data.canConfigure ? <RuleForm settings={resource.data} /> : resource.kind === 'loading'
   ? <p className="mt-3 text-sm text-penny-muted">Loading rules…</p>
   : <p className="mt-3 text-sm">Could not load routing rules. <button type="button" className={textLinkClass} onClick={reload}>Retry</button></p>}
 </details>
}

function RuleForm({ settings }: {settings:EditableSettings}) {
 const [draft,setDraft] = useState<RuleDraft[]>(() => settings.rules.map((rule,key) => ({ key,rule })))
 const [nextKey,setNextKey] = useState(settings.rules.length)
 const [preview,setPreview] = useState<FeedbackRulePreview | null>(null)
 const [message,setMessage] = useState('')
 const [dirty,setDirty] = useState(false)
 const [busy,setBusy] = useState(false)
 const [failed,setFailed] = useState(false)

 function edit(rows: RuleDraft[]) {
  setDraft(rows);setPreview(null);setMessage('');setDirty(true)
 }
 function move(from: number, to: number) {
  const rows = [...draft]
  const [row] = rows.splice(from,1)
  rows.splice(to,0,row)
  edit(rows)
 }
 async function run(event: FormEvent<HTMLFormElement>) {
  event.preventDefault()
  const save = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'save'
  if (save && (!preview || !dirty)) return
  const rules = draft.map(({rule}) => ({ ...rule,keyword:rule.keyword?.trim() || null }))
  setMessage('');setFailed(false)
  if (rules.some(rule => !rule.sourceType && !rule.boardId && !rule.keyword)) {
   setMessage('Choose at least one condition for each rule.');setFailed(true);return
  }
  setBusy(true)
  try {
   if (save && preview) {
    await operatorMutation(path,{ rules,previewReceipt:preview.previewReceipt },'PUT')
    setDirty(false)
    setMessage('Routing rules saved.')
   } else {
    setPreview(await operatorMutation(`${path}/preview`,{ rules }) as FeedbackRulePreview)
   }
  } catch (error) {
   setMessage(error instanceof Error ? error.message : 'Could not update routing rules.')
   setFailed(true)
  } finally {
   setBusy(false)
  }
 }
 return <form className="mt-3 space-y-4" onSubmit={run}>
  <p className="max-w-3xl text-sm text-penny-muted">Rules apply to new feedback. All conditions in a rule must match. The first matching owner rule wins and matching tags are added once.</p>
  {draft.map(({key,rule},index) => {
   const change = (value: Partial<FeedbackRule>) => edit(draft.map(row => row.key === key ? { key,rule:{ ...rule,...value } } : row))
   const targets = rule.action.kind === 'owner' ? settings.operators.map(operator => ({ id:operator.id,name:operator.displayName })) : settings.tags
   return <fieldset key={key} disabled={busy} className={`${insetPanelClass} space-y-3 px-4 pb-3`}>
    <legend className={`${fieldLabelClass} px-2 font-semibold`}>Rule {index + 1}</legend>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
     <label className={fieldLabelClass}>Source
      <select className={inputClass} value={rule.sourceType ?? ''} onChange={event => change({ sourceType:(event.target.value || null) as FeedbackRule['sourceType'] })}>
       <option value="">Any source</option>
       {Object.entries(feedbackSources).map(([source,label]) => <option value={source} key={source}>{label}</option>)}
      </select>
     </label>
     <label className={fieldLabelClass}>Board
      <select className={inputClass} value={rule.boardId ?? ''} onChange={event => change({ boardId:event.target.value || null })}>
       <option value="">Any board</option>
       {rule.boardId && !settings.boards.some(board => board.id === rule.boardId) && <option value={rule.boardId}>Unavailable board</option>}
       {settings.boards.map(board => <option key={board.id} value={board.id}>{board.name}</option>)}
      </select>
     </label>
     <label className={fieldLabelClass}>Wording contains
      <input className={inputClass} value={rule.keyword ?? ''} maxLength={160} onChange={event => change({ keyword:event.target.value })}/>
     </label>
     <label className={fieldLabelClass}>Action
      <select className={inputClass} value={rule.action.kind} onChange={event => change({ action:{ kind:event.target.value === 'tag' ? 'tag' : 'owner',targetId:'' } })}>
       <option value="owner">Assign owner</option>
       <option value="tag">Add private tag</option>
      </select>
     </label>
     <label className={fieldLabelClass}>{rule.action.kind === 'owner' ? 'Owner' : 'Private tag'}
      <select className={inputClass} required value={rule.action.targetId} onChange={event => change({ action:{ ...rule.action,targetId:event.target.value } })}>
       <option value="">Choose {rule.action.kind === 'owner' ? 'an owner' : 'a tag'}</option>
       {rule.action.targetId && !targets.some(target => target.id === rule.action.targetId) && <option value={rule.action.targetId}>Unavailable target</option>}
       {targets.map(target => <option key={target.id} value={target.id}>{target.name}</option>)}
      </select>
     </label>
    </div>
    <div className="flex flex-wrap gap-1">
     <button type="button" className={rowButton} disabled={index === 0} onClick={() => move(index,index - 1)}>Move up</button>
     <button type="button" className={rowButton} disabled={index === draft.length - 1} onClick={() => move(index,index + 1)}>Move down</button>
     <button type="button" className={rowButton} onClick={() => edit(draft.filter(row => row.key !== key))}>Remove rule</button>
    </div>
   </fieldset>
  })}
  {draft.length === 0 && <p className="text-sm text-penny-muted">No routing rules.</p>}
  <div className="flex flex-wrap gap-2">
   <button type="button" className={secondaryButtonClass} disabled={busy || draft.length >= maxFeedbackRules} onClick={() => {
    edit([...draft,{ key:nextKey,rule:{ sourceType:null,boardId:null,keyword:null,action:{ kind:'owner',targetId:'' } } }])
    setNextKey(nextKey + 1)
   }}>Add rule</button>
   <button type="submit" className={secondaryButtonClass} disabled={busy || (!draft.length && !dirty)}>Preview rules</button>
   <button type="submit" value="save" className={primaryButtonClass} disabled={busy || !preview || !dirty}>Save rules</button>
  </div>
  <p role="status" className={`text-sm empty:hidden ${failed ? 'text-penny-danger' : 'text-penny-ink'}`}>{message}</p>
  {preview && <section aria-label="Routing preview" className={`${insetPanelClass} space-y-2 p-4`}>
   <p role="status" className="text-sm">{preview.totalMatches ? `Showing ${preview.matches.length} of ${preview.totalMatches} matching actions.` : 'No matching actions.'} Checked {preview.scanned} unreviewed items (up to {feedbackPreviewLimit}).</p>
   {preview.matches.length > 0 && <ul className="space-y-2 text-sm">{preview.matches.map(match => {
    const action = draft[match.position - 1].rule.action
    const label = action.kind === 'owner'
     ? `Assign owner: ${settings.operators.find(operator => operator.id === action.targetId)?.displayName ?? 'Unavailable owner'}`
     : `Add private tag: ${settings.tags.find(tag => tag.id === action.targetId)?.name ?? 'Unavailable tag'}`
    return <li className="break-words" key={`${match.evidenceId}-${match.position}`}>
     <a className={textLinkClass} href={`/app/feedback?item=${encodeURIComponent(match.evidenceId)}`}>{match.excerpt}</a>
     <span className="block">{label}</span>
     <span className="block text-penny-muted">Rule {match.position} · {feedbackSources[match.sourceType as keyof typeof feedbackSources] ?? match.sourceType}{match.boardName ? ` · ${match.boardName}` : ''}</span>
    </li>})}</ul>}
  </section>}
 </form>
}
