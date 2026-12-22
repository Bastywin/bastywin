import { describe, expect, it } from 'vitest'
import { MemoryStore } from './memoryStore'
import { LeadRunner, newRun, type Deps } from './pipeline'
import type { Prompt } from './prompts'

describe('engines that keep failing', () => {
  it('rest for a while instead of slowing every search, and a one-off miss gets one retry', async () => {
    let t = 0
    let n = 0
    const calls: Record<string, number> = { duckduckgo: 0, bing: 0 }
    const store = new MemoryStore()
    const deps: Deps = {
      llm: async (p: Prompt) => {
        if (p.system.startsWith('You are a sales research')) {
          return { offer: 'flour', summary: '', buyerKind: 'business', segments: ['bakeries'], roles: ['owner'], triggers: [], areas: ['Berlin'], languages: [], keywords: [], exclude: [], sellerWords: [] }
        }
        if (p.system.startsWith('You plan web searches')) return { queries: Array.from({ length: 10 }, () => ({ text: `bakery search ${++n}`, angle: 'segment' })) }
        return {}
      },
      search: async (_q, engine) => {
        calls[engine]++
        if (engine === 'bing') throw new Error('robot check')
        // DuckDuckGo misses once, early: the retry gets it
        if (calls.duckduckgo === 2) throw new Error('slow exit')
        return []
      },
      fetch: async () => ({ title: '', content: '' }),
      engines: ['duckduckgo', 'bing'],
      store,
      now: () => t,
      sleep: async (ms) => {
        t += ms
      },
    }
    const run = newRun({ description: 'We sell flour to bakeries', area: 'Berlin', hours: 1, maxLeads: 0 }, 0)
    await store.putRun(run)
    const r = new LeadRunner(deps, run.id)
    await r.makeProfile()
    await r.start()
    await r.loop(new AbortController().signal)
    const searches = (await store.queries(run.id)).filter((q) => q.status !== 'pending').length
    expect(searches).toBeGreaterThan(30)
    // asked every search but missed once, then got it on the retry
    expect(calls.duckduckgo).toBe(searches + 1)
    // three misses in a row, then mostly resting: asked about once in ten searches
    expect(calls.bing).toBeLessThan(searches / 3)
  })
})
