import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ webSearch: vi.fn(), webFetch: vi.fn() }))

vi.mock('@janhq/tauri-plugin-websearch-api', () => ({ webSearch: h.webSearch, webFetch: h.webFetch }))
vi.mock('@/hooks/useWebSearchConfig', () => ({
  useWebSearchConfig: { getState: () => ({ apiKeys: {}, endpoints: {}, searchProvider: 'default' }) },
}))
vi.mock('@/hooks/useMCPServers', () => ({ useMCPServers: { getState: () => ({ settings: {} }) } }))

import { executeWebTool, startWebBudget, WEB_BUDGET } from '../webSearchTool'

const results = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ url: `https://example.org/${i}`, title: `R${i}`, snippet: 's' }))

let q = 0
describe('web search budget: one search, top results, one page per question', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    startWebBudget(`thread:${++q}`)
  })

  it('asks for at most the top results, whatever count the model wants', async () => {
    h.webSearch.mockResolvedValue(results(10))
    const out = await executeWebTool('web_search', { query: 'water', count: 10 })
    expect(h.webSearch.mock.calls[0][1]).toBe(WEB_BUDGET.results)
    expect((out.content as { results: unknown[] }).results).toHaveLength(WEB_BUDGET.results)
  })

  it('refuses a second search when the first found something', async () => {
    h.webSearch.mockResolvedValue(results(2))
    await executeWebTool('web_search', { query: 'a' })
    const second = await executeWebTool('web_search', { query: 'b' })
    expect(second.error).toMatch(/limit/)
    expect(h.webSearch).toHaveBeenCalledTimes(1)
  })

  it('allows one retry when the first search found nothing, never a third', async () => {
    h.webSearch.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValue(results(2))
    await executeWebTool('web_search', { query: 'a' })
    await executeWebTool('web_search', { query: 'b' })
    expect((await executeWebTool('web_search', { query: 'c' })).error).toMatch(/limit/)
    expect(h.webSearch).toHaveBeenCalledTimes(2)
  })

  it('opens one page per question, and the next question starts fresh', async () => {
    h.webSearch.mockResolvedValue(results(2))
    h.webFetch.mockResolvedValue({ title: 't', url: 'https://example.org/0', content: 'c', truncated: false })
    await executeWebTool('web_search', { query: 'a' })
    expect((await executeWebTool('web_fetch', { url: 'https://example.org/0' })).error).toBeUndefined()
    expect((await executeWebTool('web_fetch', { url: 'https://example.org/1' })).error).toMatch(/One page/)

    startWebBudget(`thread:${++q}`) // a new question
    expect((await executeWebTool('web_search', { query: 'next' })).error).toBeUndefined()
  })
})
