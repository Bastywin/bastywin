/**
 * Daily tasks (owner 12-22): when the next day's run starts. The first run starts at once; later runs start at the
 * chosen time of day, at least 6 hours after the run before (a task set at 19:10 for 19:30 runs again tomorrow,
 * not twenty minutes later).
 */

const GAP_MS = 6 * 3600_000

/** "09:00" -> [9, 0]; anything else -> 9:00. */
export function parseAt(at: string): [number, number] {
  const m = /^(\d{1,2}):(\d{2})$/.exec(at.trim())
  const h = m ? Number(m[1]) : 9
  const min = m ? Number(m[2]) : 0
  return [h >= 0 && h < 24 ? h : 9, min >= 0 && min < 60 ? min : 0]
}

/** The next local time `at` that is at least 6 hours after `lastStart`. */
export function nextDaily(at: string, lastStart: number): number {
  const [h, m] = parseAt(at)
  const d = new Date(lastStart)
  d.setHours(h, m, 0, 0)
  while (d.getTime() < lastStart + GAP_MS) d.setDate(d.getDate() + 1)
  return d.getTime()
}
