import { describe, expect, it } from 'vitest'
import { MemoryStore } from './leads/memoryStore'
import { newRun, urlKey, type Deps } from './leads/pipeline'
import type { Prompt } from './leads/prompts'
import type { Hit } from './leads/types'
import { FindRunner } from './find/pipeline'
import { SCENARIOS, type Scenario } from './scenarios'
import { leadsTaskReply, isTaskRequest, taskHint, taskMessage, taskReply, type TaskRequest } from '../tasks'
import { suggestTemplate, templateById } from '../taskTemplates'

/**
 * The task test set (scenarios.ts) on every test run: for each request the person might type, the chat offers a
 * task and the right ready-made one, writes it in the request's language, and a scripted run of it searches,
 * keeps results, raises a price alert and runs its days the way the live suite expects.
 */

const CYR = /[А-Яа-яЁё]/
const EN_FILLER = /\b(best|reviews|recommend|reddit)\b/i

function requestOf(s: Scenario): TaskRequest {
  const tpl = templateById(s.template)
  return {
    text: s.request,
    hours: tpl.defaults.hours,
    stopAt: tpl.defaults.stopAt,
    ...(s.kind === 'leads' ? { kind: 'leads' as const } : {}),
    ...(s.days ? { daily: { at: '09:00', days: s.days, sessionHours: 0.25 } } : {}),
    ...(s.watch ? { watch: true } : {}),
    ...(s.alertBelow ? { alertBelow: s.alertBelow } : {}),
  }
}

/** A scripted web for a scenario: two matching results (one cheap, one dear for offers) and an encyclopedia page. */
function scriptedWeb(s: Scenario) {
  const ru = s.lang === 'ru'
  const priced = Boolean(s.watch || s.expect.priceShare)
  const low = s.alertBelow ? Math.round(s.alertBelow * 0.9) : 1000
  const high = s.alertBelow ? Math.round(s.alertBelow * 1.3) : 3000
  const cur = ru ? '₽' : '$'
  const pages: Record<string, string> = {
    'https://alpha.example/': `Alpha. ${s.request}. ${priced ? `${low} ${cur}` : ''} Phone +1 555 0101`,
    'https://beta.example/': `Beta. ${s.request}. ${priced ? `${high} ${cur}` : ''} Phone +1 555 0102`,
  }
  const hits: Hit[] = [
    { title: 'Alpha', url: 'https://alpha.example/', snippet: s.request },
    { title: 'Beta', url: 'https://beta.example/', snippet: s.request },
    { title: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Thing', snippet: '' },
  ]
  const sent: string[] = []
  const summaryLangs: string[] = []
  let t = Date.UTC(2026, 11, 22, 19, 10)
  const llm = async (p: Prompt): Promise<unknown> => {
    if (p.system.startsWith('You plan a long web search')) {
      return {
        goal: s.request,
        item: ru ? 'вариант' : 'option',
        kinds: ru ? ['магазин', 'частный мастер'] : ['shop', 'local business'],
        must: [],
        nice: [],
        places: [ru ? 'Казань' : 'Denver'],
        fields: priced ? [ru ? 'цена' : 'price'] : [ru ? 'телефон' : 'phone'],
        words: [ru ? 'недорого' : 'affordable'],
        languages: [s.lang],
        resultKind: priced ? 'offer' : 'business',
      }
    }
    if (p.system.startsWith('You plan web searches for a long search')) return { queries: [{ text: ru ? 'ещё варианты Казань' : 'more options Denver' }] }
    if (p.system.includes('For each web search result')) {
      const lines = p.user.split('\n').filter((l) => /^\d+\. /.test(l))
      return { kinds: lines.map((l) => (l.includes('wikipedia') ? 'noise' : 'one')), types: lines.map(() => 1) }
    }
    if (p.system.includes('The page lists, ranks or recommends')) return { entries: [] }
    if (p.system.includes('You read one web page and describe')) {
      const alpha = p.user.includes('alpha.example')
      return {
        single: true,
        type: 1,
        name: alpha ? 'Alpha' : 'Beta',
        what: ru ? 'подходящий вариант' : 'a matching option',
        location: ru ? 'Казань' : 'Denver',
        facts: [priced ? `${alpha ? low : high} ${cur}` : alpha ? '+1 555 0101' : '+1 555 0102'],
        must: [],
        why: ru ? 'подходит' : 'fits',
      }
    }
    if (p.system.startsWith('Ты подводишь итог') || p.system.startsWith('You sum up a long search')) {
      summaryLangs.push(p.system.startsWith('Ты') ? 'ru' : 'en')
      return ru ? '1. Alpha: подходит.' : '1. Alpha: fits.'
    }
    throw new Error('unexpected prompt ' + p.system.slice(0, 60))
  }
  const store = new MemoryStore()
  const deps: Deps = {
    llm,
    search: async (q, engine) => {
      sent.push(`${engine}:${q}`)
      return hits
    },
    fetch: async (url) => {
      const k = Object.keys(pages).find((p) => urlKey(p) === urlKey(url))
      if (!k) throw { message: 'HTTP 404' }
      return { title: '', content: pages[k] }
    },
    engines: ['duckduckgo', 'exa'],
    store,
    now: () => t,
    sleep: async (ms) => {
      t += ms
    },
  }
  return { deps, store, sent, summaryLangs, low, setTime: (ms: number) => (t = ms), time: () => t }
}

describe('task test set: what the chat offers for each request', () => {
  for (const s of SCENARIOS) {
    it(`${s.id}: offers a task, suggests "${s.template}", writes it in ${s.lang}`, () => {
      expect(taskHint(s.request)).toBe(true)
      expect(suggestTemplate(s.request)).toBe(s.template)
      const task = requestOf(s)
      expect(isTaskRequest(task)).toBe(true)
      const message = taskMessage(task)
      const reply = s.kind === 'leads' ? leadsTaskReply(task) : taskReply(task)
      for (const text of [message, reply]) {
        // the request itself may name a site or a city in Latin letters; the app's own words follow the request
        const own = text.replace(s.request, '')
        expect(CYR.test(own)).toBe(s.lang === 'ru')
      }
      if (s.alertBelow) expect(message).toContain(String(s.alertBelow))
    })
  }
})

describe('task test set: a scripted run of each find task', () => {
  for (const s of SCENARIOS.filter((x) => x.kind === 'find')) {
    it(`${s.id}: searches in ${s.lang}, keeps results, sums up in ${s.lang}${s.watch ? ', raises the price alert' : ''}${s.days ? `, runs ${s.days} days` : ''}`, async () => {
      const w = scriptedWeb(s)
      const run = newRun(
        { description: s.request, hours: 0.25, maxLeads: 0, mode: 'find', ...(s.watch ? { watch: true } : {}), ...(s.alertBelow ? { alertBelow: s.alertBelow } : {}) },
        w.time()
      )
      if (s.days) run.schedule = { at: '09:00', days: s.days, sessionHours: 0.25, done: 0, nextAt: 0 }
      await w.store.putRun(run)
      const r = new FindRunner(w.deps, run.id)
      const planned = await r.plan()
      if (s.watch) expect(planned.profile!.resultKind).toBe('offer')
      let done = await r.loop(new AbortController().signal)
      for (let day = 2; s.days && day <= s.days; day++) {
        expect(done.status).toBe('scheduled')
        w.setTime(done.schedule!.nextAt)
        await r.startDay()
        done = await r.loop(new AbortController().signal)
      }
      expect(done.status).toBe('done')
      const results = await w.store.leads(run.id)
      expect(results.map((l) => l.name).sort()).toEqual(['Alpha', 'Beta'])
      // searches: the request itself first for offers; a Russian request gets no English filler words
      const queries = w.sent.map((q) => q.split(':').slice(1).join(':'))
      expect(queries.length).toBeGreaterThan(0)
      if (planned.profile!.resultKind === 'offer') expect(queries).toContain(s.request.slice(0, 120))
      if (s.lang === 'ru') for (const q of queries) expect(q).not.toMatch(EN_FILLER)
      // the summary is asked for in the request's language, once a day for daily tasks
      expect(w.summaryLangs.length).toBe(s.days ?? 1)
      expect(new Set(w.summaryLangs)).toEqual(new Set([s.lang]))
      expect(done.summary).toBeTruthy()
      if (s.days) expect(done.summaries).toHaveLength(s.days)
      if (s.alertBelow) expect(done.alert).toMatchObject({ name: 'Alpha', price: w.low })
      if (s.expect.priceShare) {
        const priced = results.filter((l) => (l.facts ?? []).some((f) => /\d/.test(f.value)))
        expect(priced.length / results.length).toBeGreaterThanOrEqual(s.expect.priceShare)
      }
    })
  }
})

describe('a broken JSON answer from a small model', () => {
  it('is asked once more with more room; other failures are not', async () => {
    const { withJsonRetry } = await import('./leads/llmRetry')
    const asked: Array<number | undefined> = []
    const flaky = withJsonRetry(async (p: Prompt) => {
      asked.push(p.maxTokens)
      if (asked.length === 1) return JSON.parse('{"name": "Alpha", "facts": [')
      return { name: 'Alpha' }
    })
    expect(await flaky({ system: 's', user: 'u', maxTokens: 400, schema: {} } as Prompt)).toEqual({ name: 'Alpha' })
    expect(asked).toEqual([400, 600])
    const down = withJsonRetry(async () => {
      throw new Error('HTTP 503')
    })
    await expect(down({ system: 's', user: 'u', maxTokens: 400, schema: {} } as Prompt)).rejects.toThrow('HTTP 503')
  })
})
