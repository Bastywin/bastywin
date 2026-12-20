import { beforeEach, describe, expect, it } from 'vitest'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useBastywin } from './store'
import { availableChatModels, choiceKey, modelForSpecialist } from './chat'

function setProviders(providers: Partial<ModelProvider>[]) {
  useModelProvider.setState({
    providers: providers.map((p) => ({ active: true, settings: [], models: [], ...p }) as ModelProvider),
  })
}

describe('specialist model choice', () => {
  beforeEach(() => {
    setProviders([
      {
        provider: 'llamacpp',
        models: [
          { id: 'small-q4', name: 'Small' },
          { id: 'big-q4', name: 'Big' },
          { id: 'bastywin-bge-m3', name: 'bge', embedding: true },
        ],
      },
      { provider: 'deepseek', api_key: 'sk-user', base_url: 'https://api.deepseek.com/v1', models: [{ id: 'deepseek-chat' }] },
      { provider: 'openai', base_url: 'https://api.openai.com/v1', models: [{ id: 'gpt-x' }] }, // no key: not offered
      { provider: 'groq', api_key: 'k', active: false, models: [{ id: 'llama' }] }, // switched off: not offered
    ])
    useBastywin.setState({
      modelFor: {},
      catalog: { models: [{ id: 'small-q4', rank: 1 }, { id: 'big-q4', rank: 5 }] } as never,
    })
  })

  it('offers local models and providers the user gave a key, never the embedder', () => {
    const keys = availableChatModels().map((c) => c.key)
    expect(keys).toEqual(['small-q4', 'big-q4', 'deepseek::deepseek-chat'])
    const ds = availableChatModels().find((c) => c.provider === 'deepseek')!
    expect(ds.local).toBe(false)
    expect(ds.id).toBe('deepseek-chat')
  })

  it('defaults to the best local model, not an online one', () => {
    expect(modelForSpecialist('survival')?.key).toBe('big-q4')
  })

  it('uses an online model only when chosen, per specialist or for all', () => {
    useBastywin.setState({ modelFor: { survival: choiceKey('deepseek', 'deepseek-chat') } })
    expect(modelForSpecialist('survival')?.provider).toBe('deepseek')
    expect(modelForSpecialist('farming')?.key).toBe('big-q4')
    useBastywin.setState({ modelFor: { '*': 'small-q4' } })
    expect(modelForSpecialist('farming')?.key).toBe('small-q4')
  })

  it('falls back to local when the chosen provider loses its key', () => {
    useBastywin.setState({ modelFor: { survival: 'deepseek::deepseek-chat' } })
    setProviders([{ provider: 'llamacpp', models: [{ id: 'small-q4' }] }, { provider: 'deepseek', models: [{ id: 'deepseek-chat' }] }])
    expect(modelForSpecialist('survival')?.key).toBe('small-q4')
  })
})
