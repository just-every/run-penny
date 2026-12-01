import type { OperatorDecisionState, OperatorRoadmapStatus } from '@/core/shared/api/operator'

export function formatOperatorDate(value: string | null): string {
  if (!value) return 'Not scheduled'

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value

  // Entered in the browser's local time; shown in UTC with its zone, so the day never silently shifts.
  return `${new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)} UTC`
}

export function formatObservedAt(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value

  // Entered in the browser's local time; shown in UTC with its zone, so the day never silently shifts.
  return `${new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)} UTC`
}

export function formatRevenue(value: number | null): string {
  if (value === null) return 'Not recorded'

  return new Intl.NumberFormat('en-AU', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(value / 100)
}

export function recurringRevenueDollars(value: number | string): `${number}` {
  const cents = BigInt(value)
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}` as `${number}`
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

export function formatRecurringRevenue(value: number | string | null): string {
  return value === null ? 'Unknown' : usd.format(recurringRevenueDollars(value))
}

export function decisionStateLabel(state: OperatorDecisionState): string {
  return ({
    draft: 'Draft',
    ready: 'Ready',
    committed: 'Committed',
    review_due: 'Review due',
  })[state]
}

export function roadmapStatusLabel(status: OperatorRoadmapStatus): string {
  return ({
    exploring: 'Exploring',
    planned: 'Planned',
    in_progress: 'In progress',
    shipped: 'Shipped',
    dropped: 'Dropped',
  })[status]
}

const sourceWords: Record<string, string> = { sales_call: 'Sales call', support_conversation: 'Support conversation', interview: 'Interview', email: 'Email', portal_request: 'Portal request' }
export function sourceLabel(sourceType: string, sourceLabel: string | null): string {
  if (sourceType === 'browser_extension') return 'Browser extension'
  if (sourceType === 'survey') return sourceLabel ?? 'Survey response'
  if (sourceType === 'discord') return 'Discord'
  if (sourceType === 'free_text') return sourceLabel ?? 'Recorded note'

  return sourceWords[sourceType] ?? sourceType.replace(/_/g, ' ')
}
