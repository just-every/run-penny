import { useState } from 'react'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { SectionCard } from '@/core/ui/app/SectionCard'
import { primaryButtonClass, textLinkClass } from '@/core/ui/app/classes'
import { operatorMutation } from '@/core/features/requests/ui/operator-client'
import type { OperatorRoadmapSettings } from '../status-roadmap-settings'
import { RoadmapSourceFields } from './roadmap-source-fields'
import { readRoadmapSourceFields } from './roadmap-source-form'
import { NamedRoadmapsSettings } from './named-roadmaps-settings'

export function StatusRoadmapSettings() {
 const [resource, reload] = useOperatorResource<OperatorRoadmapSettings>('/api/operator/settings/status-roadmap')
 const [saving, setSaving] = useState(false), [message, setMessage] = useState('')
 return <><SectionCard id="status-roadmap-settings-heading" icon="roadmap" title="Public roadmap" description="Choose approved roadmap items or build your public roadmap from request statuses.">
  {resource.kind === 'ready' ? <form aria-label="Public roadmap settings" className="space-y-5" onSubmit={event => {
   event.preventDefault()
   const input = readRoadmapSourceFields(new FormData(event.currentTarget), resource.data.settings)
   setSaving(true); setMessage('')
   void operatorMutation('/api/operator/settings/status-roadmap', input, 'PUT').then(() => { setMessage('Public roadmap saved.'); reload() }).catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Could not save the public roadmap.')).finally(() => setSaving(false))
  }}>
   {!resource.data.owner ? <p className="text-sm text-penny-muted">Only the installation owner can change the public roadmap.</p> : null}
   <fieldset disabled={!resource.data.owner || saving} className="min-w-0 space-y-5">
    <RoadmapSourceFields settings={resource.data.settings} boards={resource.data.boards} />
    <button className={primaryButtonClass}>{saving ? 'Saving…' : 'Save public roadmap'}</button>
   </fieldset>
  </form> : resource.kind === 'loading' ? <p role="status">Loading public roadmap settings…</p> : <><p role="alert">Public roadmap settings could not be loaded.</p><button onClick={reload} className={`min-h-11 ${textLinkClass}`}>Retry roadmap settings</button></>}
  {message ? <p role="status" className="mt-4">{message}</p> : null}
 </SectionCard>
 {resource.kind === 'ready' && resource.data.owner ? <NamedRoadmapsSettings boards={resource.data.boards} baseSettings={resource.data.settings} /> : null}
 </>
}
