import type { Run } from './types'

/**
 * Only one search uses the model at a time: starting another pauses the working one "for its turn" (`waiting`).
 * When a run ends by itself or is stopped, the run that has waited longest goes on; a run the person paused does not
 * hand its turn on (they wanted the computer quiet). Before 12-28 a run paused this way stayed paused for good: from
 * the phone, "find X" then "find Y" left X paused and its results never came (real-app test of 0.1.16).
 */
export function nextInTurn(
  runs: ReadonlyArray<Pick<Run, 'id' | 'status' | 'waiting' | 'createdAt'>>,
  ended: { id: string; status: Run['status'] } | undefined,
): string | undefined {
  if (!ended || ended.status === 'paused' || ended.status === 'running') return undefined
  const waiting = runs.filter((r) => r.id !== ended.id && r.status === 'paused' && r.waiting)
  waiting.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
  return waiting[0]?.id
}

/**
 * What another run's start does to the run working now: a running one waits for its turn; one that has just been
 * stopped (or ended) keeps that status. The stopped run still holds the model until its current step returns, and
 * a search started in that moment turned "stopped" back into "paused" (12-28 phone test: "stop", then a new search).
 */
export function pausedForTurn(status: Run['status']): { status: 'paused'; waiting: true } | undefined {
  return status === 'running' ? { status: 'paused', waiting: true } : undefined
}

/**
 * The deadline of a paused run when it goes on: moved by the time it waited. A run paused for its turn kept its
 * deadline and ended at once when its turn came (12-30 phone test: "find train tickets, 15 minutes", then "find
 * clients, 15 minutes": the ticket search worked 2 minutes and reported 1 result).
 */
export function resumedDeadline(run: Pick<Run, 'deadline' | 'pausedAt'>, now: number): number | undefined {
  if (!run.deadline || !run.pausedAt || now <= run.pausedAt) return run.deadline
  return run.deadline + (now - run.pausedAt)
}
