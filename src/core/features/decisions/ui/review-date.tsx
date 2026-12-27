import type { OperatorDecisionState } from '@/core/shared/api/operator'
import { formatOperatorDate } from '@/core/app/ui/operator-format'
import { reviewDateKind, reviewTiming, type ReviewCalendar } from './review-calendar'

const day = new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })

export function ReviewClock({ calendar }: { calendar: ReviewCalendar | undefined }) {
  return <p className="text-sm leading-6 break-words text-penny-muted">
    {calendar === undefined ? 'Loading workspace time…' : calendar
      ? <>Workspace at last load · <time dateTime={calendar.now.toISOString()}>{calendar.display.format(calendar.now)}</time> ({calendar.timeZone}).</>
      : 'Workspace time unavailable. Reload or confirm the timezone with the owner before comparing dates.'}
    {' '}A calendar date runs through that whole workspace day. A timestamp is an exact instant.
  </p>
}

export function ReviewRecordedAt({ value, calendar }: { value: string; calendar: ReviewCalendar | undefined }) {
  if (reviewDateKind(value) !== 'instant') return <p>Recording time unclear · {value}</p>
  return <p className="text-sm text-penny-muted"><ReviewDate value={value} calendar={calendar} /></p>
}

export function ReviewDate({ value, state, calendar }: {
  value: string | null
  state?: OperatorDecisionState
  calendar?: ReviewCalendar
}) {
  const kind = reviewDateKind(value)
  if (!value) return state === 'draft' || state === 'ready' ? 'Not scheduled' : 'Date not recorded'
  if (kind === 'invalid') return <span className="break-all">Check the date or time zone · {value}</span>

  const instant = kind === 'instant' ? new Date(value) : null
  if (!state && instant) return <>
    <time dateTime={value}>{value}</time>
    {calendar ? <> ({calendar.instant(instant)} {calendar.timeZone})</> : null}
  </>
  const proposed = state === 'ready' || state === 'draft'
  const timing = state && !proposed ? reviewTiming(value, calendar) : undefined
  const showWorkspace = instant && calendar && (calendar.timeZone !== 'UTC' || instant.getUTCSeconds() || instant.getUTCMilliseconds())
  return <>
    <time dateTime={value}>{kind === 'day' ? day.format(new Date(value)) : formatOperatorDate(value)}</time>
    {showWorkspace ? <span className="block text-sm">Workspace · {calendar.instant(instant)}</span> : null}
    {kind === 'instant' ? <span className="block text-sm break-words text-penny-muted">Saved as {value}</span> : null}
    {proposed ? <span className="block text-sm text-penny-muted">Proposed date</span> : null}
    {state === 'review_due' && timing && timing !== 'past' ?
      <span className="block text-sm font-semibold">Marked due, but this date has not passed here. Reload and check the workspace time.</span>
      : state === 'committed' && timing === 'past' ?
        <span className="block text-sm font-semibold">Date passed · check review history</span>
        : timing === 'today' ? <span className="block text-sm font-semibold">Through today</span> : null}
  </>
}
