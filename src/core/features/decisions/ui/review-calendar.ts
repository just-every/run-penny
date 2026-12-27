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

function fraction(value: string) {
  return value.match(/\.(\d+)/)?.[1] ?? ''
}

// Date.parse resolves the offset but stops at milliseconds. Compare the
// remaining digits separately so a one-nanosecond move stays visible.
function compareInstants(left: string, right: string) {
  const remainder = (value: string) => Number(fraction(value).slice(3).padEnd(6, '0'))
  return Date.parse(left) - Date.parse(right) || remainder(left) - remainder(right)
}

export type ReviewDateChange = 'unknown' | 'unchanged' | 'equivalent' | 'earlier' | 'later' | 'to-day' | 'to-instant'

export function compareReviewDates(before: string | null, after: string | null): ReviewDateChange {
  if (!before || !after) return 'unknown'
  const from = reviewDateKind(before)
  const to = reviewDateKind(after)
  if (from === 'invalid' || to === 'invalid') return 'unknown'
  if (before === after) return 'unchanged'
  if (from !== to) return to === 'day' ? 'to-day' : 'to-instant'
  if (from === 'day') return before < after ? 'later' : 'earlier'
  const order = compareInstants(before, after)
  return order === 0 ? 'equivalent' : order < 0 ? 'later' : 'earlier'
}

export function datesAgree(comparison: ReviewDateChange | undefined) {
  return comparison === 'unchanged' || comparison === 'equivalent'
}

const fields: Intl.DateTimeFormatOptions = {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
}
const utc = new Intl.DateTimeFormat('en-AU', { ...fields, timeZone: 'UTC' })

function formatInstant(display: Intl.DateTimeFormat, value: string) {
  const date = new Date(value)
  const digits = fraction(value)
  if (!digits) return display.format(date)
  return display.formatToParts(date).map(part => part.type === 'second' ? `${part.value}.${digits}` : part.value).join('')
}

export function reviewTimeUTC(value: string) {
  return `${formatInstant(utc, value)} UTC`
}

export function reviewCalendar(timeZone: string | undefined, now: Date) {
  if (typeof timeZone !== 'string' || !timeZone.trim()) return null
  try {
    const display = new Intl.DateTimeFormat('en-AU', {
      ...fields, timeZone,
      // The same wall time can occur twice when daylight saving ends.
      timeZoneName: timeZone === 'UTC' ? undefined : 'shortOffset',
    })
    const instant = (value: string) => formatInstant(display, value)
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
    const today = ['year', 'month', 'day'].map(key => parts.find(part => part.type === key)?.value).join('-')
    return { timeZone, asOf: now.toISOString(), today, instant }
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
    case 'instant': return compareInstants(value, calendar.asOf) <= 0 ? 'past' : 'future'
  }
}
