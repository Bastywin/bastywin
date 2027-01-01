import { describe, expect, it } from 'vitest'
import { MemoryStore } from '../leads/memoryStore'
import { LeadRunner, newRun, type Deps } from '../leads/pipeline'
import type { Prompt } from '../leads/prompts'
import type { Hit } from '../leads/types'
import { FindRunner } from './pipeline'
import { FixtureEngine, fixtureClock } from '../../browse/__tests__/fixtureEngine'
import { taskBrowse, type TaskBrowse } from '../../browse/taskBrowse'
import type { BrowseDeps } from '../../browse/engine'

/**
 * The browsing hook in both pipelines (owner 12-24 "build it for everything"): every page a search found is opened
 * through `Deps.browse`, a session begins and ends with it, and results rest on what the opened page shows. The
 * model is faked by the shape of each question (its JSON schema), not its wording.
 */
function fakeModel(log: string[] = []) {
  return async (p: Prompt): Promise<unknown> => {
    const props = (p.schema?.properties ?? {}) as Record<string, { minItems?: number }>
    const yes = (k: string) => Array.from({ length: props[k]?.minItems ?? 0 }, () => 'yes')
    if ('goal' in props) {
      return { goal: 'a piano tuner in Brno', item: 'piano tuner', kinds: ['piano tuning service'], must: [], nice: [], places: ['Брно'], fields: ['цена'], words: ['настройка пианино Брно'], languages: ['ru'], resultKind: 'business' }
    }
    if ('queries' in props) return { queries: [] }
    if ('kinds' in props && 'types' in props) {
      const n = props.kinds.minItems ?? 0
      return { kinds: Array.from({ length: n }, () => 'one'), types: Array.from({ length: n }, () => 1) }
    }
    if ('entries' in props) return { entries: [] }
    if ('single' in props) {
      const quiet = p.user.includes('quiet.example')
      return { single: true, type: 1, name: quiet ? 'Тихий мастер' : 'Камертон', what: 'настройка пианино', location: 'Брно', facts: [quiet ? '55 €' : '60 €'], must: yes('must'), why: 'настраивает пианино в Брно' }
    }
    if ('hook' in props) {
      log.push(p.user)
      return { subject: 'настройка пианино', body: 'Здравствуйте. На вашей странице написано, что мастер выезжает на дом в день обращения, а настройка пианино стоит 60 €. Свободен ли мастер на этой неделе в Брно, и сколько будет стоить настройка старого пианино?', hook: 'выезд мастера на дом в день обращения' }
    }
    if (!p.schema) return 'Камертон: настройка пианино, 60 €.'
    return {}
  }
}

const hits: Hit[] = [
  { title: 'Камертон — настройка пианино в Брно', url: 'https://tuning.example/', snippet: 'настройка пианино' },
  { title: 'Тихий мастер — настройка пианино Брно', url: 'https://quiet.example/', snippet: 'настройка пианино от 55 €' },
]

function deps(browse: TaskBrowse | undefined, store: MemoryStore, fetched: string[], modelLog?: string[]): Deps {
  const clock = fixtureClock()
  return {
    llm: fakeModel(modelLog),
    search: async () => hits,
    fetch: async (url) => {
      fetched.push(url)
      throw new Error('HTTP 404')
    },
    engines: ['duckduckgo'],
    store,
    now: clock.now,
    sleep: clock.sleep,
    browse,
  }
}

const engineDeps = (engine: FixtureEngine) => (trace: BrowseDeps['trace']): BrowseDeps => ({ engine, trace, interactive: false, routes: { first: async () => 'direct', afterTor: async () => false }, ...fixtureClock() })

describe('site browsing in every task', () => {
  it('a find task opens each page found, takes contacts from the contacts page, ranks snippet-only results below, writes the asked message', async () => {
    const engine = new FixtureEngine([
      { match: (u) => u === 'https://tuning.example/', file: 'task-home.html' },
      { match: (u) => u === 'https://tuning.example/kontakty/', file: 'task-contacts.html' },
      { match: (u) => u === 'https://tuning.example/otzyvy/', file: 'task-reviews.html' },
    ])
    const inner = new MemoryStore()
    const fetched: string[] = []
    const written: string[] = []
    const tb = taskBrowse({ deps: engineDeps(engine), fetch: async (url) => (fetched.push(url), Promise.reject(new Error('HTTP 404'))), llm: fakeModel(written), now: fixtureClock().now })
    const d = deps(tb.browse, inner, fetched)
    d.store = tb.store(inner)
    const run = newRun({ description: 'найди настройщика пианино в Брно и напиши 1 сообщение с вопросом о цене', hours: 0.5, maxLeads: 0, mode: 'find' }, d.now())
    await inner.putRun(run)
    const r = new FindRunner(d, run.id)
    await r.plan()
    const done = await r.loop(new AbortController().signal)
    expect(done.status).toBe('done')
    const leads = (await inner.leads(run.id)).sort((a, b) => b.fit - a.fit)
    const tuner = leads.find((l) => l.name === 'Камертон')!
    expect(tuner.evidence).toBe('page')
    expect(tuner.contacts.some((c) => c.type === 'email' && c.value === 'info@tuning.example' && c.confidence === 'page')).toBe(true)
    expect(engine.opened.map((o) => o.url)).toEqual(expect.arrayContaining(['https://tuning.example/', 'https://tuning.example/kontakty/', 'https://tuning.example/otzyvy/']))
    // the page that did not open: only its search result speaks for it, below the opened one, and said
    const quiet = leads.find((l) => l.name === 'Тихий мастер')
    if (quiet) {
      expect(quiet.evidence).toBe('snippet')
      expect(leads.indexOf(quiet)).toBeGreaterThan(leads.indexOf(tuner))
    }
    // one message asked: written to the opened result, from its page
    expect(leads.filter((l) => l.message).map((l) => l.name)).toEqual(['Камертон'])
    expect(written[0]).toContain('Выезд мастера на дом')
    const events = inner.events.map((e) => e.text)
    expect(events).toContain('messages written: 1 of 1 asked')
    expect(events.some((t) => t.startsWith('Открыл — tuning.example'))).toBe(true)
  })

  it('a task whose results came from the sites it read itself, before any web search, ends on its limit, not "no connection" (real-app run 01-01)', async () => {
    const browse: TaskBrowse = {
      open: async () => ({ title: 'page', content: '' }),
      begin: async (run, store) => {
        for (const id of [1, 2, 3])
          await store.putLead({ key: `board:https://www.kufar.by/item/${id}`, runId: run.id, kind: 'business', name: `Аренда минивэна ${id}`, what: 'kufar.by', location: 'Минск', fit: 80, why: '', url: `https://www.kufar.by/item/${id}`, contacts: [], people: [], sources: [], query: 'аренда минивэна', engine: 'boards', foundAt: 0, facts: [{ label: 'цена', value: '90 р.' }] })
        return { queries: 2, pages: 1 }
      },
      end: async () => undefined,
    }
    const store = new MemoryStore()
    const d = deps(browse, store, [])
    const run = newRun({ description: 'аренда минивэна в Минске', hours: 0.5, maxLeads: 2, mode: 'find' }, d.now())
    await store.putRun(run)
    const f = new FindRunner(d, run.id)
    await f.plan()
    const done = await f.loop(new AbortController().signal)
    expect(done.status).toBe('done')
    expect(done.note).toBe('leads')
  })

  it('private people\'s ads asked for: a condition of every result even when the plan leaves it out (real-app run 4)', async () => {
    const store = new MemoryStore()
    const d = deps(undefined, store, [])
    const run = newRun({ description: 'аренда минивэна в Минске на выходные, из рук в руки', hours: 0.5, maxLeads: 0, mode: 'find' }, d.now())
    await store.putRun(run)
    const planned = await new FindRunner(d, run.id).plan()
    expect(planned.profile?.must).toContain('от частных лиц')
    const other = newRun({ description: 'аренда минивэна в Минске на выходные', hours: 0.5, maxLeads: 0, mode: 'find' }, d.now())
    await store.putRun(other)
    expect((await new FindRunner(d, other.id).plan()).profile?.must ?? []).not.toContain('от частных лиц')
  })

  it('both pipelines read pages through the hook, begin a session with it and end with it', async () => {
    const calls: string[] = []
    const browse: TaskBrowse = {
      open: async (url) => (calls.push(`open ${url}`), { title: 'page', content: 'Камертон — настройка пианино в Брно, 60 €. Телефон +420 601 234 567' }),
      begin: async () => void calls.push('begin'),
      end: async () => void calls.push('end'),
    }
    const fetched: string[] = []
    const store = new MemoryStore()
    const d = deps(browse, store, fetched)
    const run = newRun({ description: 'найди настройщика пианино в Брно', hours: 0.5, maxLeads: 0, mode: 'find' }, d.now())
    await store.putRun(run)
    const f = new FindRunner(d, run.id)
    await f.plan()
    await f.loop(new AbortController().signal)
    expect(calls[0]).toBe('begin')
    expect(calls.filter((c) => c === 'begin')).toHaveLength(1)
    expect(calls.at(-1)).toBe('end')
    expect(calls.some((c) => c === 'open https://tuning.example/')).toBe(true)
    expect(fetched).toEqual([])
    // the lead finder: the same hook
    calls.length = 0
    const store2 = new MemoryStore()
    const d2 = deps(browse, store2, fetched)
    const leadsRun = newRun({ description: 'Студия звукозаписи в Брно, ищу клиентов', hours: 0.5, maxLeads: 0 }, d2.now())
    await store2.putRun(leadsRun)
    const l = new LeadRunner(d2, leadsRun.id)
    const profile = { offer: 'запись музыки', sellerWords: [], summary: '', buyerKind: 'business' as const, segments: ['музыкальные школы'], roles: [], triggers: [], areas: ['Брно'], languages: [], keywords: [], exclude: [] }
    await l.start(profile)
    await l.loop(new AbortController().signal)
    expect(calls[0]).toBe('begin')
    expect(calls.at(-1)).toBe('end')
  })
})
