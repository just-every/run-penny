/** One store that has not answered by now counts as not answering. */
export const partLimitMs = 5_000
/** Everything /health does before it explains a failure: the door, the checks, and one explanation inside the app. */
export const answerLimitMs = 12_000

export class HealthTimeout extends Error {}

/** Waits for the work, but not for longer than the limit. The work itself is not cancelled. */
export async function within<Result>(limitMs: number, work: Promise<Result>): Promise<Result> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new HealthTimeout()), limitMs) })
  try { return await Promise.race([work, late]) } finally { clearTimeout(timer) }
}
