import { describe, expect, it } from 'vitest'
import { foregroundBusy, inForeground } from './foreground'

describe('an answer the person waits for comes first', () => {
  it('is busy while the work runs, also when it fails, and not after', async () => {
    expect(foregroundBusy()).toBe(false)
    let seen = false
    await inForeground(async () => {
      seen = foregroundBusy()
    })
    expect(seen).toBe(true)
    expect(foregroundBusy()).toBe(false)
    await expect(inForeground(async () => Promise.reject(new Error('x')))).rejects.toThrow('x')
    expect(foregroundBusy()).toBe(false)
  })
})
