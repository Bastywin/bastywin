import { describe, it, expect } from 'vitest'
import { autoThreads } from './cpu-threads'

describe('threads on a small CPU', () => {
  it('uses every thread on 1-2 cores with hyper-threading', () => {
    expect(autoThreads(2, 4)).toBe(4)
    expect(autoThreads(1, 2)).toBe(2)
  })
  it("keeps llama.cpp's default elsewhere", () => {
    expect(autoThreads(2, 2)).toBeUndefined()
    expect(autoThreads(4, 8)).toBeUndefined()
    expect(autoThreads(10, 12)).toBeUndefined()
    expect(autoThreads(0, 4)).toBeUndefined()
  })
})
