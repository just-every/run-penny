import { createHash } from 'node:crypto'

/** The same seed always gives the same company, so everyone tests the same move. */
export function random(seed) {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (min, max) => min + Math.floor(next() * (max - min + 1))
  return { next, int, pick: list => list[int(0, list.length - 1)], chance: share => next() < share,
    sample: (list, count) => { const left = [...list], out = []; while (out.length < count && left.length) out.push(left.splice(int(0, left.length - 1), 1)[0]); return out } }
}
export const cannyId = (kind, key) => createHash('sha256').update(`fernlight:${kind}:${key}`).digest('hex').slice(0, 24)
export const iso = time => new Date(time).toISOString()
export const day = 86400000
/** The morning of the move, a Monday. */
export const now = Date.parse('2026-12-21T09:00:00.000Z')
