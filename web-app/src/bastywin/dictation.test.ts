import { afterEach, describe, expect, it, vi } from 'vitest'
import { appendDictation, cancelRecording, resample, startRecording, useDictation } from './dictation'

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

describe('recording', () => {
  afterEach(() => {
    cancelRecording()
    vi.unstubAllGlobals()
    useDictation.setState({ status: 'idle', error: undefined })
  })

  function fakeMic() {
    const track = { stop: vi.fn() }
    const stream = { getTracks: () => [track] } as unknown as MediaStream
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } })
    return track
  }

  it('turns the microphone off again when the audio graph cannot start', async () => {
    const track = fakeMic()
    vi.stubGlobal(
      'AudioContext',
      vi.fn(() => {
        throw new Error('no audio')
      })
    )
    await expect(startRecording()).rejects.toThrow('no audio')
    expect(track.stop).toHaveBeenCalled()
    expect(useDictation.getState()).toMatchObject({ status: 'error', error: 'no audio' })
  })

  it('falls back to the device rate when a 16 kHz context cannot take the microphone', async () => {
    fakeMic()
    const node = { connect: vi.fn(), disconnect: vi.fn(), onaudioprocess: null }
    const made: { sampleRate: number; close: ReturnType<typeof vi.fn> }[] = []
    vi.stubGlobal(
      'AudioContext',
      vi.fn((opts?: { sampleRate?: number }) => {
        const ctx = {
          sampleRate: opts?.sampleRate ?? 48000,
          state: 'running',
          close: vi.fn().mockResolvedValue(undefined),
          destination: {},
          createScriptProcessor: () => node,
          createMediaStreamSource: () => {
            if (opts?.sampleRate) throw new DOMException('different sample-rate', 'NotSupportedError')
            return { connect: vi.fn(), disconnect: vi.fn() }
          },
        }
        made.push(ctx)
        return ctx
      })
    )
    await startRecording()
    expect(useDictation.getState().status).toBe('recording')
    expect(made.map((c) => c.sampleRate)).toEqual([16000, 48000])
    expect(made[0].close).toHaveBeenCalled()
  })

  it('says so when the window has no microphone access at all', async () => {
    vi.stubGlobal('navigator', {})
    await expect(startRecording()).rejects.toThrow()
    expect(useDictation.getState().status).toBe('error')
  })
})
