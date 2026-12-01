import { useLocation } from '@tanstack/react-router'
import { OperatorPageHeader } from '@/core/app/ui/operator-page-header'
import { OperatorCard } from '@/core/app/ui/operator-primitives'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { OperatorResourceFailure, OperatorResourceLoading, OperatorSessionExpired } from '@/core/app/ui/operator-resource-state'
import { fieldLabelClass, inputClass, primaryButtonClass, secondaryButtonClass } from '@/core/ui/app/classes'
import { useWorkspaceForm } from '../workspace/ui/workspace-link'
import { timingReportPath } from './timing-path'
import type { TimingMetric, TimingReport } from './timing-reader'

export function ResponseResolutionPage() {
  const { pathname, searchStr } = useLocation()
  const [report, retry] = useOperatorResource<TimingReport>(`${timingReportPath}${searchStr}`)
  const submit = useWorkspaceForm()
  const window = report.kind === 'ready' ? report.data.window : null
  const params = new URLSearchParams(searchStr)

  return <>
    <OperatorPageHeader eyebrow="Reports" title="Response and resolution">
      Track how long requests take to receive a public operator comment or status update, and to first reach Shipped or Declined.
    </OperatorPageHeader>
    <OperatorCard className="my-6 p-4 sm:p-5">
      <form aria-label="Request creation dates" action={pathname} method="get" onSubmit={submit}
        key={`${searchStr}${window?.from ?? ''}${window?.to ?? ''}`} className="flex flex-wrap items-end gap-4">
        <label className={fieldLabelClass}>Start date
          <input type="date" name="from" defaultValue={window?.from ?? params.get('from') ?? ''} required className={`${inputClass} mt-1`} />
        </label>
        <label className={fieldLabelClass}>End date
          <input type="date" name="to" defaultValue={window?.to ?? params.get('to') ?? ''} required className={`${inputClass} mt-1`} />
        </label>
        <button className={primaryButtonClass}>Apply dates</button>
        {window && <a className={secondaryButtonClass} href={`${timingReportPath}.csv?${new URLSearchParams(window)}`}>Download CSV</a>}
      </form>
      <p className="mt-3 text-sm text-penny-muted">Dates are inclusive and use UTC. Responses and resolutions after the end date still count.</p>
    </OperatorCard>
    {report.kind === 'loading' && <OperatorResourceLoading label="Loading response and resolution times…" />}
    {report.kind === 'session_expired' && <OperatorSessionExpired />}
    {report.kind === 'error' && <OperatorResourceFailure title="Could not load the report." status={report.status} message={report.message} onRetry={retry} />}
    {report.kind === 'not_found' && <OperatorResourceFailure title="Could not find the report." onRetry={retry} />}
    {report.kind === 'ready' && <>
      <p role="status" className="mb-4 font-semibold text-penny-ink">{report.data.requests} {report.data.requests === 1 ? 'request' : 'requests'} created in this date range</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <TimingCard id="first-response" title="Time to first public response" metric={report.data.response} />
        <TimingCard id="resolution" title="Time to resolution" metric={report.data.resolution} />
      </div>
    </>}
  </>
}

function TimingCard({ id, title, metric }: { id: string; title: string; metric: TimingMetric }) {
  return <OperatorCard aria-labelledby={id} className="p-4 sm:p-5">
    <h2 id={id} className="text-xl font-bold text-penny-ink">{title}</h2>
    <dl className="mt-4 grid grid-cols-2 gap-3">
      <div><dt className="text-sm text-penny-muted">Median</dt><dd className="mt-1 font-semibold">{duration(metric.medianSeconds)}</dd></div>
      <div><dt className="text-sm text-penny-muted">90th percentile</dt><dd className="mt-1 font-semibold">{duration(metric.p90Seconds)}</dd></div>
    </dl>
    <p className="mt-4 text-sm text-penny-muted">{metric.count} {metric.count === 1 ? 'request' : 'requests'} measured</p>
  </OperatorCard>
}

const formatSeconds = new Intl.NumberFormat('en', { maximumFractionDigits: 4 })
function duration(seconds: number | null): string {
  if (seconds === null) return 'No data'
  const parts = [
    [Math.floor(seconds / 86400), 'day'],
    [Math.floor(seconds % 86400 / 3600), 'hour'],
    [Math.floor(seconds % 3600 / 60), 'minute'],
    [Number((seconds % 60).toFixed(4)), 'second'],
  ] as const
  return parts.filter(([value]) => value > 0).map(([value, unit]) => `${formatSeconds.format(value)} ${unit}${value === 1 ? '' : 's'}`).join(' ') || '0 seconds'
}
