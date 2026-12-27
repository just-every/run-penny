import { useMemo, useState } from 'react'
import { useOperatorResource } from '@/core/app/ui/operator-resource'

// Keep the saved value intact. A workspace day has no instant or UTC offset.
export function reviewDateKind(value: string | null) {
  if (!value) return 'missing'
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)
    || !Number.isFinite(Date.parse(value))
    || new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10)) return 'invalid'
  return value.length === 10 ? 'day' : 'instant'
}

export function reviewCalendar(timeZone: string | undefined, now: Date) {
  if (typeof timeZone !== 'string' || !timeZone.trim()) return null
  try {
    const fields: Intl.DateTimeFormatOptions = {
      timeZone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
      // The same wall time can occur twice when daylight saving ends.
      timeZoneName: timeZone === 'UTC' ? undefined : 'shortOffset',
    }
    const display = new Intl.DateTimeFormat('en-AU', fields)
    const precise = new Intl.DateTimeFormat('en-AU', { ...fields, fractionalSecondDigits: 3 })
    const instant = (date: Date) => (date.getUTCMilliseconds() ? precise : display).format(date)
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
    const today = ['year', 'month', 'day'].map(key => parts.find(part => part.type === key)?.value).join('-')
    return { timeZone, now, today, display, instant }
  } catch {
    // An unknown workspace zone never falls back to the device's calendar.
    return null
  }
}

export type ReviewCalendar = ReturnType<typeof reviewCalendar>

export function useReviewCalendar(enabled = true) {
  const [loadedAt] = useState(() => new Date())
  const [clock] = useOperatorResource<{ timezone: string }>(enabled ? '/api/operator/settings/workspace-clock' : null)
  return useMemo(() => clock.kind === 'loading' ? undefined : reviewCalendar(clock.kind === 'ready' ? clock.data?.timezone : undefined, loadedAt), [clock, loadedAt])
}

// A comparison for the reader at page load. Only the recorded state says "Review due".
export function reviewTiming(value: string | null, calendar: ReviewCalendar | undefined) {
  if (!calendar || !value) return
  switch (reviewDateKind(value)) {
    case 'day': return value < calendar.today ? 'past' : value === calendar.today ? 'today' : 'future'
    case 'instant': return Date.parse(value) <= calendar.now.getTime() ? 'past' : 'future'
  }
}
