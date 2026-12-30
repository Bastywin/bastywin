import { describe, expect, it } from 'vitest'
import { nextInTurn, pausedForTurn, resumedDeadline } from './turns'

const run = (id: string, status: 'paused' | 'running' | 'done' | 'stopped' | 'failed', waiting?: boolean, createdAt = 0) => ({ id, status, waiting, createdAt })

describe('a search paused for another one goes on afterwards (12-28 phone test: "find X", then "find Y")', () => {
  it('X waited while Y ran; Y is done: X goes on', () => {
    expect(nextInTurn([run('x', 'paused', true), run('y', 'done')], { id: 'y', status: 'done' })).toBe('x')
  })
  it('also when Y was stopped or failed', () => {
    expect(nextInTurn([run('x', 'paused', true)], { id: 'y', status: 'stopped' })).toBe('x')
    expect(nextInTurn([run('x', 'paused', true)], { id: 'y', status: 'failed' })).toBe('x')
  })
  it('not when the person paused Y (they want the computer quiet), nor while Y still runs', () => {
    expect(nextInTurn([run('x', 'paused', true)], { id: 'y', status: 'paused' })).toBeUndefined()
    expect(nextInTurn([run('x', 'paused', true)], { id: 'y', status: 'running' })).toBeUndefined()
  })
  it('a run the person paused themselves stays paused', () => {
    expect(nextInTurn([run('x', 'paused')], { id: 'y', status: 'done' })).toBeUndefined()
  })
  it('the one that waited longest first, never the run that just ended', () => {
    const runs = [run('late', 'paused', true, 30), run('early', 'paused', true, 10), run('y', 'paused', true, 5)]
    expect(nextInTurn(runs, { id: 'y', status: 'done' })).toBe('early')
  })
  it('a stopped run is not waiting any more', () => {
    expect(nextInTurn([run('x', 'stopped', true)], { id: 'y', status: 'done' })).toBeUndefined()
  })
})

describe('what a new search does to the one working now', () => {
  it('a running search waits for its turn', () => {
    expect(pausedForTurn('running')).toEqual({ status: 'paused', waiting: true })
  })
  it('a search the person just stopped stays stopped (it still held the model for a moment; 12-28)', () => {
    expect(pausedForTurn('stopped')).toBeUndefined()
    expect(pausedForTurn('done')).toBeUndefined()
    expect(pausedForTurn('failed')).toBeUndefined()
    expect(pausedForTurn('paused')).toBeUndefined()
  })
})

describe('a paused search keeps its own time (12-30 phone test: a 15-minute search worked 2 minutes)', () => {
  it('moves the deadline on by the time it waited', () => {
    const min = 60_000
    // started at 0 for 15 minutes, paused at 2 for its turn, goes on at 17: 13 minutes are still its own
    expect(resumedDeadline({ deadline: 15 * min, pausedAt: 2 * min }, 17 * min)).toBe(30 * min)
    expect(resumedDeadline({ deadline: 15 * min }, 17 * min)).toBe(15 * min)
    expect(resumedDeadline({ pausedAt: 2 * min }, 17 * min)).toBeUndefined()
    expect(resumedDeadline({ deadline: 15 * min, pausedAt: 20 * min }, 17 * min)).toBe(15 * min)
  })
})
