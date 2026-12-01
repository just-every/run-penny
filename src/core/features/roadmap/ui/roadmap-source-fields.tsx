import { fieldLabelClass } from '@/core/ui/app/classes'
import { fieldClass } from '@/core/features/auth/client-mutations'
import { checkboxClass, checkRowClass } from '@/core/features/requests/ui/form-classes'
import type { OperatorRoadmapSettings, StatusRoadmapSettings } from '../status-roadmap-settings'

export function RoadmapSourceFields({ settings, boards, onSourceChange }: Pick<OperatorRoadmapSettings,'settings'|'boards'> & {
 onSourceChange?: (source: StatusRoadmapSettings['source']) => void
}) {
 return <>
    <label className={fieldLabelClass}>Roadmap source<select name="source" defaultValue={settings.source} className={fieldClass} onChange={event => onSourceChange?.(event.target.value as StatusRoadmapSettings['source'])}><option value="request_statuses">Request statuses</option><option value="approved_items">Approved roadmap items</option></select></label>
    <p className="text-sm leading-6 text-penny-muted">The board, column and Shipped settings below apply when the source is request statuses.</p>
    <fieldset className="min-w-0"><legend className="text-sm font-semibold text-penny-ink">Public boards</legend><p className="mt-1 text-sm text-penny-muted">Leave every board unchecked to include all public boards.</p>
     <div className="mt-2 space-y-1">{boards.map(board => <label key={board.slug} className={checkRowClass}><input type="checkbox" name="boardSlugs" value={board.slug} defaultChecked={settings.boardSlugs.includes(board.slug)} className={checkboxClass} /><span className="min-w-0 break-words">{board.name}</span></label>)}</div>
     {settings.boardSlugs.filter(slug => !boards.some(board => board.slug === slug)).map(slug => <label key={slug} className={checkRowClass}><input type="checkbox" name="boardSlugs" value={slug} defaultChecked className={checkboxClass} /><span className="min-w-0 break-words">{slug} is unavailable. Uncheck it before saving.</span></label>)}
     {boards.length === 0 ? <p className="mt-2 text-sm text-penny-muted">No public boards are available yet.</p> : null}
    </fieldset>
    <fieldset className="min-w-0"><legend className="text-sm font-semibold text-penny-ink">Status columns</legend>
     <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">{settings.columns.map(column => <div key={column.status} className="min-w-0">
      <label className={checkRowClass}><input type="checkbox" name={`${column.status}-visible`} defaultChecked={column.visible} className={checkboxClass} />Show {column.status.replaceAll('_', ' ')}</label>
      <label className={fieldLabelClass}>Column heading<input name={`${column.status}-label`} defaultValue={column.label} required maxLength={80} className={fieldClass} /></label>
     </div>)}</div>
    </fieldset>
    <label className={fieldLabelClass}>Shipped requests<select name="shippedDays" defaultValue={settings.shippedDays ?? 'all'} className={fieldClass}><option value="all">Show all</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last 365 days</option></select></label>
 </>
}
