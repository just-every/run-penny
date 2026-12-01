import { useState } from 'react'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { fieldClass } from '@/core/features/auth/client-mutations'
import { checkboxClass, checkRowClass } from '@/core/features/requests/ui/form-classes'
import { operatorMutation } from '@/core/features/requests/ui/operator-client'
import { SectionCard } from '@/core/ui/app/SectionCard'
import { fieldLabelClass, primaryButtonClass, textLinkClass } from '@/core/ui/app/classes'
import type { OperatorNamedRoadmap, OperatorNamedRoadmaps } from '../named-roadmap-settings'
import type { OperatorRoadmapSettings, StatusRoadmapSettings } from '../status-roadmap-settings'
import { RoadmapSourceFields } from './roadmap-source-fields'
import { readRoadmapSourceFields } from './roadmap-source-form'

const endpoint = '/api/operator/settings/named-roadmaps'

type Boards = OperatorRoadmapSettings['boards']

export function NamedRoadmapsSettings({ boards, baseSettings }: { boards: Boards; baseSettings: StatusRoadmapSettings }) {
 const [resource, reload, request] = useOperatorResource<OperatorNamedRoadmaps>(endpoint)
 const [slug, setSlug] = useState(''), [message, setMessage] = useState(''), [saving, setSaving] = useState(false)
 const selected = resource.kind === 'ready' ? resource.data.roadmaps.find(roadmap => roadmap.slug === slug) : undefined
 return <SectionCard id="named-roadmaps-heading" icon="roadmap" title="Named roadmaps" description="Publish a roadmap for a product or a saved customer segment.">
  {resource.kind === 'loading' ? <p role="status">Loading named roadmaps…</p> : null}
  {resource.kind === 'ready' ? <div className="space-y-4">
   <label className={fieldLabelClass}>Roadmap to edit<select value={slug} disabled={saving || request.pending} className={fieldClass} onChange={event => { setSlug(event.target.value); setMessage('') }}>
    <option value="">Create a roadmap</option>
    {resource.data.roadmaps.map(roadmap => <option key={roadmap.slug} value={roadmap.slug}>{roadmap.name}</option>)}
   </select></label>
   {selected ? <a className={`inline-flex min-h-11 items-center ${textLinkClass}`} href={`/portal/roadmaps/${selected.slug}`}>Open roadmap</a> : null}
   <NamedRoadmapForm key={selected ? `${selected.slug}-${selected.updatedAt}` : 'new'} roadmap={selected} boards={boards}
    settings={selected?.settings ?? { ...baseSettings, source: 'approved_items', boardSlugs: [], shippedDays: null }}
    choices={resource.data} disabled={saving || request.pending || Boolean(slug && !selected)} onSubmit={data => {
     setSaving(true)
     setMessage('')
     const path = selected ? `${endpoint}/${selected.slug}` : endpoint
     const identity = selected ? { updatedAt: selected.updatedAt } : { slug: data.get('slug') }
     const input = {
      ...identity, name: data.get('name'), segmentId: data.get('segmentId') === 'public' ? null : data.get('segmentId'),
      settings: readRoadmapSourceFields(data, selected?.settings ?? baseSettings),
      itemIds: data.getAll('itemIds'),
     }
     void operatorMutation(path, input, selected ? 'PUT' : 'POST')
      .then(() => { setSlug(selected?.slug ?? String(data.get('slug'))); setMessage(selected ? 'Roadmap changes published.' : 'Roadmap published.'); reload() })
      .catch((error: unknown) => { setMessage(error instanceof Error ? error.message : 'Could not publish the roadmap.') })
      .finally(() => setSaving(false))
    }} />
  </div> : null}
  {resource.kind !== 'ready' && resource.kind !== 'loading' ? <><p role="alert">Named roadmaps could not be loaded.</p><button type="button" onClick={reload} className={`min-h-11 ${textLinkClass}`}>Retry named roadmaps</button></> : null}
  {message ? <p role="status" className="mt-4">{message}</p> : null}
 </SectionCard>
}

function NamedRoadmapForm({ roadmap, boards, settings, choices, disabled, onSubmit }: {
 roadmap?: OperatorNamedRoadmap; boards: Boards; settings: StatusRoadmapSettings
 choices: OperatorNamedRoadmaps; disabled: boolean; onSubmit: (data: FormData) => void
}) {
 const unavailableAudience = roadmap?.audience === 'segment' && !roadmap.segmentId
 const [source, setSource] = useState(settings.source)
 return <form aria-label="Named roadmap settings" onSubmit={event => { event.preventDefault(); onSubmit(new FormData(event.currentTarget)) }}>
  <fieldset className="min-w-0 space-y-5" disabled={disabled}>
   <label className={fieldLabelClass}>Roadmap name<input name="name" defaultValue={roadmap?.name} required maxLength={120} className={fieldClass} /></label>
   {!roadmap ? <label className={fieldLabelClass}>Roadmap address<input name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={80} placeholder="finance-roadmap" className={fieldClass} /></label> : null}
   <label className={fieldLabelClass}>Audience<select name="segmentId" defaultValue={roadmap?.segmentId ?? (unavailableAudience ? '' : 'public')} required className={fieldClass}>
    {unavailableAudience ? <option value="" disabled>Previous segment unavailable</option> : null}
    <option value="public">Everyone</option>
    {choices.segments.map(segment => <option key={segment.id} value={segment.id}>{segment.name}</option>)}
   </select></label>
   <RoadmapSourceFields settings={settings} boards={boards} onSourceChange={setSource} />
   <fieldset className="min-w-0" hidden={source !== 'approved_items'} disabled={source !== 'approved_items'}>
    <legend className={fieldLabelClass}>Roadmap items</legend>
    <p className="my-2 text-sm text-penny-muted">Select items to place them on named roadmaps and remove them from the default approved-items roadmap. Only approved items appear on the published roadmap.</p>
    {choices.items.length === 0 ? <p className="text-sm text-penny-muted">Commit a decision to create a roadmap item.</p> : null}
    {choices.items.map(item => <label className={checkRowClass} key={item.id}>
     <input name="itemIds" type="checkbox" value={item.id} className={checkboxClass} defaultChecked={roadmap?.itemIds.includes(item.id)} />
     <span className="min-w-0 break-words">{item.title}{item.available ? '' : ' (unpublished)'}</span>
    </label>)}
   </fieldset>
   <button className={primaryButtonClass}>{roadmap ? 'Publish changes' : 'Publish roadmap'}</button>
  </fieldset>
 </form>
}
