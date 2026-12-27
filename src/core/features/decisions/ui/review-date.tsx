import type { OperatorDecisionState } from '@/core/shared/api/operator'
import { reviewDateKind, reviewTimeUTC, reviewTiming, type ReviewCalendar } from './review-calendar'

const day = new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })

// Keep fractions and signed offsets together on narrow cards without
// inserting spaces in a timestamp copied from the brief.
function clockReading(text: string) {
  const [reading, offset] = text.split(/(GMT[+-].+|[+-]\d\d:\d\d)$/)
  const point = reading.search(/\.\d/)
  return <>
    {point < 0 ? reading : <>{reading.slice(0, point)}<wbr />{reading.slice(point)}</>}
    {offset ? <span className="inline-block">{offset}</span> : null}
  </>
}

export function SavedReviewTime({ value }: { value: string }) {
  return <time dateTime={value}>{clockReading(value)}</time>
}

export function ReviewClock({ calendar }: { calendar: ReviewCalendar | undefined }) {
  return <p className="text-sm leading-6 break-words text-penny-muted">
    {calendar === undefined ? 'Loading workspace time…' : calendar
      ? <>Workspace at last load · <time dateTime={calendar.asOf}>{clockReading(calendar.instant(calendar.asOf))}</time> ({calendar.timeZone}). Reload to compare with your device’s current time.</>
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

  if (!state && kind === 'instant') return <>
    <SavedReviewTime value={value} />
    {calendar ? <> ({clockReading(calendar.instant(value))} {calendar.timeZone})</> : null}
  </>
  const proposed = state === 'ready' || state === 'draft'
  const timing = state && !proposed ? reviewTiming(value, calendar) : undefined
  const showWorkspace = kind === 'instant' && calendar && calendar.timeZone !== 'UTC'
  return <>
    <time dateTime={value}>{kind === 'day' ? day.format(new Date(value)) : clockReading(reviewTimeUTC(value))}</time>
    {!state && kind === 'day' ? ' (whole workspace day)' : null}
    {showWorkspace ? <span className="block text-sm">Workspace · {clockReading(calendar.instant(value))}</span> : null}
    {kind === 'instant' ? <span className="block text-sm break-words text-penny-muted">Saved as {value.slice(0, 10)}<wbr />{clockReading(value.slice(10))}</span> : null}
    {proposed ? <span className="block text-sm text-penny-muted">Proposed date</span> : null}
    {state === 'review_due' && timing && timing !== 'past' ?
      <span className="block text-sm font-semibold">Marked due, but this date has not passed here. Reload and check the workspace time.</span>
      : state === 'committed' && timing === 'past' ?
        <span className="block text-sm font-semibold">Date passed · check review history</span>
        : timing === 'today' ? <span className="block text-sm font-semibold">Through today</span>
          : timing === 'future' && kind === 'instant' ? <span className="block text-sm">Still ahead at last load</span> : null}
  </>
}
