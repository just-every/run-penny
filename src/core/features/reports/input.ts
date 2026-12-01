import { z } from 'zod'
import { NativeError } from '../auth/native-tokens'

const instant = z.iso.datetime({ offset: true }).transform(value => new Date(value).toISOString())
const windowSchema = z.object({ from: instant, to: instant }).strict().refine(value => {
  const duration = Date.parse(value.to) - Date.parse(value.from)
  return duration > 0 && duration <= 366 * 86400000
})
export type VolumeWindow = z.infer<typeof windowSchema>

function queryInput(url: string) {
  const params = new URL(url).searchParams
  if (params.size !== new Set(params.keys()).size) throw new NativeError('validation_failed', 400)
  return Object.fromEntries(params)
}

export function volumeInput(url: string): VolumeWindow {
  try {
    return windowSchema.parse(queryInput(url))
  } catch {
    throw new NativeError('validation_failed', 400)
  }
}

const day = 86400000
const timingWindowSchema = z.object({ from: z.iso.date(), to: z.iso.date() }).strict().refine(({ from, to }) => {
  const span = Date.parse(to) - Date.parse(from)
  return span >= 0 && span < 366 * day
})
export type TimingWindow = z.infer<typeof timingWindowSchema>

export function timingInput(url: string): TimingWindow {
  const query = queryInput(url)
  if (Object.keys(query).length === 0) {
    const today = Math.floor(Date.now() / day) * day
    return { from: new Date(today - 29 * day).toISOString().slice(0, 10), to: new Date(today).toISOString().slice(0, 10) }
  }
  const result = timingWindowSchema.safeParse(query)
  if (!result.success) throw new NativeError('validation_failed', 400, 'Choose a valid start and end date spanning at most 366 days.')
  return result.data
}
