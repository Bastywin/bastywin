import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  loaded: [] as string[],
  choice: { id: 'gemma-4-e4b-abliterated', local: true } as { id: string; local: boolean } | undefined,
  startModel: vi.fn(async () => undefined),
  providerListeners: [] as Array<(s: unknown, p: unknown) => void>,
  models: ['gemma-4-e4b-abliterated'],
}))

const providerState = () => {
  const models = h.models.map((id) => ({ id }))
  return { getProviderByName: () => ({ provider: 'llamacpp', models }) }
}

vi.mock('@janhq/core', () => ({
  EngineManager: { instance: () => ({ get: () => ({ getLoadedModels: async () => h.loaded }) }) },
}))
vi.mock('@/hooks/useServiceHub', () => ({ getServiceHub: () => ({ models: () => ({ startModel: h.startModel }) }) }))
vi.mock('@/hooks/useModelProvider', () => ({
  useModelProvider: {
    getState: () => providerState(),
    subscribe: (fn: (s: unknown, p: unknown) => void) => {
      h.providerListeners.push(fn)
      return () => {}
    },
  },
}))
vi.mock('./store', () => ({ useBastywin: { subscribe: () => () => {} } }))
vi.mock('./chat', () => ({ LLAMACPP: 'llamacpp', modelForSpecialist: () => h.choice }))

import { _resetWarmup, startModelWarmup, warmModel } from './warmModel'

describe('loading the model before the first question', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    _resetWarmup()
    h.loaded = []
    h.choice = { id: 'gemma-4-e4b-abliterated', local: true }
    h.providerListeners = []
    h.models = ['gemma-4-e4b-abliterated']
  })
  afterEach(() => vi.useRealTimers())

  it('loads the chat model when nothing is loaded', async () => {
    expect(await warmModel()).toBe('gemma-4-e4b-abliterated')
    expect(h.startModel).toHaveBeenCalledWith(expect.objectContaining({ provider: 'llamacpp' }), 'gemma-4-e4b-abliterated')
  })

  it('never replaces a model that is already loaded', async () => {
    h.loaded = ['gemma-4-12b-abliterated']
    expect(await warmModel()).toBeUndefined()
    expect(h.startModel).not.toHaveBeenCalled()
  })

  it('does nothing for an online model or when there is no model', async () => {
    h.choice = { id: 'gpt-x', local: false }
    expect(await warmModel()).toBeUndefined()
    h.choice = undefined
    expect(await warmModel()).toBeUndefined()
    expect(h.startModel).not.toHaveBeenCalled()
  })

  it('loads right after the app starts and again when a download finishes', async () => {
    vi.useFakeTimers()
    const stop = startModelWarmup()
    await vi.advanceTimersByTimeAsync(3500)
    expect(h.startModel).toHaveBeenCalledTimes(1)

    // the person removes that model and a new download finishes: the new one is loaded
    h.loaded = []
    const prev = providerState()
    h.models = ['gemma-4-12b-abliterated']
    h.choice = { id: 'gemma-4-12b-abliterated', local: true }
    h.providerListeners.forEach((fn) => fn(providerState(), prev))
    await vi.advanceTimersByTimeAsync(3500)
    expect(h.startModel).toHaveBeenCalledTimes(2)
    expect(h.startModel).toHaveBeenLastCalledWith(expect.anything(), 'gemma-4-12b-abliterated')
    stop()
  })
})
