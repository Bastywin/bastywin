import { describe, expect, it } from 'vitest'
import { appendDictation, resample } from './dictation'

describe('dictation helpers', () => {
  it('adds dictated words after what is typed, with one space', () => {
    expect(appendDictation('', ' Как очистить воду? ')).toBe('Как очистить воду?')
    expect(appendDictation('Hello', 'world')).toBe('Hello world')
    expect(appendDictation('Hello ', 'world')).toBe('Hello world')
    expect(appendDictation('Keep this', '   ')).toBe('Keep this')
  })

  it('resamples 48 kHz to 16 kHz (a third of the samples, same signal)', () => {
    const x = new Float32Array(4800).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / 48000))
    const y = resample(x, 48000)
    expect(y.length).toBe(1600)
    expect(y[300]).toBeCloseTo(Math.sin((2 * Math.PI * 440 * 900) / 48000), 5)
    expect(resample(x, 16000, 16000)).toBe(x)
  })
})
