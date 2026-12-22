import { describe, expect, it } from 'vitest'
import { MemoryStore } from '../leads/memoryStore'
import { newRun, urlKey, type Deps } from '../leads/pipeline'
import type { Prompt } from '../leads/prompts'
import type { Hit } from '../leads/types'
import { FindRunner } from './pipeline'
import { asPlan, seedQueries } from './prompts'
import { durationText, isTaskRequest, taskContext, taskHint, taskMessage, taskOf } from '../../tasks'

/** A fake web: a "top tutors" list, a tutor's own site, a tutor who is too expensive, an encyclopedia. */
function fakeDeps(store = new MemoryStore()) {
  let t = 0
  const pages: Record<string, string> = {
    'https://profi.example/kazan-math':
      'Top math tutors in Kazan. 1. Anna Ivanova — annamath.ru — Kazan — 1500 rub/hour, coaches olympiad teams. ' +
      '2. Boris Petrov — Kazan — 1800 rub/hour, parents recommend him for olympiads. ' +
      'More text about tutoring in Kazan so the page is long enough to be a real list page. '.repeat(3),
    'https://annamath.ru/': 'Anna Ivanova, math tutor in Kazan. Olympiad preparation for grades 5-11. 1500 rub per hour. Phone: +7 917 123-45-67',
    'https://elite.example/': 'Elite math tutor in Kazan. Olympiad preparation. 5000 rub per hour.',
  }
  const results: Hit[] = [
    { title: 'Top 10 math tutors in Kazan', url: 'https://profi.example/kazan-math', snippet: 'ratings and prices' },
    { title: 'Elite math tutor Kazan', url: 'https://elite.example/', snippet: 'olympiad preparation' },
    { title: 'Mathematics - Wikipedia', url: 'https://en.wikipedia.org/wiki/Mathematics', snippet: '' },
  ]
  const prompts: string[] = []
  const llm = async (p: Prompt): Promise<unknown> => {
    prompts.push(p.system.slice(0, 40))
    if (p.system.startsWith('You plan a long web search')) {
      return {
        goal: 'a math tutor in Kazan for olympiad preparation, under 2000 rub per hour',
        item: 'math tutor',
        kinds: ['private math tutor', 'math olympiad school'],
        must: ['olympiad preparation', 'under 2000 rub per hour'],
        nice: ['experience with olympiad winners'],
        places: ['Kazan', 'online'],
        fields: ['price per hour'],
        words: ['репетитор по математике'],
        languages: ['ru', 'en'],
        resultKind: 'person',
      }
    }
    if (p.system.startsWith('You plan web searches for a long search')) return { queries: [{ text: 'olympiad math coach Kazan' }] }
    if (p.system.includes('For each web search result')) {
      const lines = p.user.split('\n').filter((l) => /^\d+\. /.test(l))
      return { kinds: lines.map((l) => (l.includes('Elite') ? 'one' : 'noise')), types: lines.map(() => 1) }
    }
    if (p.system.includes('The page lists, ranks or recommends')) {
      return {
        entries: [
          { name: 'Anna Ivanova', website: 'annamath.ru', location: 'Kazan', note: '1500 rub/hour, coaches olympiad teams' },
          { name: 'Boris Petrov', website: '', location: 'Kazan', note: '1800 rub/hour, parents recommend him for olympiads' },
        ],
      }
    }
    if (p.system.includes('You read one web page and describe')) {
      if (p.user.includes('elite.example')) {
        return { single: true, type: 1, name: 'Elite math tutor', what: 'math tutor', location: 'Kazan', facts: ['5000 rub'], must: ['yes', 'no'], why: 'olympiad preparation' }
      }
      return { single: true, type: 1, name: 'Anna Ivanova', what: 'math tutor', location: 'Kazan', facts: ['1500 rub'], must: ['yes', 'yes'], why: 'prepares for olympiads, 1500 rub per hour' }
    }
    if (p.system.includes('You sum up a long search')) return '1. Anna Ivanova: olympiad preparation, 1500 rub per hour. Ask about free slots.'
    throw new Error('unexpected prompt ' + p.system.slice(0, 60))
  }
  const sent: string[] = []
  const deps: Deps = {
    llm,
    search: async (q, engine) => {
      sent.push(`${engine}:${q}`)
      return results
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
  return { deps, store, sent, prompts }
}

describe('Long search tasks (owner 12-22: chat at once, plus "Create a task" with a duration)', () => {
  it('plans, starts at once, keeps results that meet the conditions, and sums up the best', async () => {
    const { deps, store, sent, prompts } = fakeDeps()
    const run = newRun({ description: 'Find a math tutor in Kazan for olympiad preparation, under 2000 rub per hour', hours: 1, maxLeads: 1, mode: 'find' }, 0)
    await store.putRun(run)
    const r = new FindRunner(deps, run.id)
    const planned = await r.plan()
    // no review step: the task runs as soon as it knows what to look for
    expect(planned.status).toBe('running')
    // "online" is no place to search in
    expect(planned.profile!.areas).toEqual(['Kazan'])
    const seeds = (await store.queries(run.id)).map((q) => q.text)
    expect(seeds).toEqual(expect.arrayContaining(['private math tutor Kazan', 'best math tutor Kazan', 'math tutor Kazan reviews', 'recommend math tutor Kazan reddit']))
    const done = await r.loop(new AbortController().signal)
    expect(done.status).toBe('done')
    expect(done.note).toBe('leads')
    const results = await store.leads(run.id)
    const anna = results.find((l) => l.name === 'Anna Ivanova')!
    expect(anna.kind).toBe('person')
    expect(anna.facts).toEqual([{ label: 'price per hour', value: '1500 rub' }])
    expect(anna.meets).toEqual(['olympiad preparation', 'under 2000 rub per hour'])
    expect(anna.contacts.some((c) => c.type === 'phone')).toBe(true)
    expect(anna.fit).toBeGreaterThanOrEqual(60)
    // named in the list without a site of its own: kept with what the list says, all conditions still to ask
    const boris = results.find((l) => l.name === 'Boris Petrov')!
    expect(boris.why).toContain('1800')
    expect(boris.unknown).toEqual(['olympiad preparation', 'under 2000 rub per hour'])
    expect(boris.fit).toBeLessThan(60)
    // too expensive: its page says no to a condition
    expect(results.some((l) => l.name.startsWith('Elite'))).toBe(false)
    expect(done.stats.good).toBe(1)
    expect(done.summary).toContain('Anna Ivanova')
    expect(prompts.some((p) => p.startsWith('Looking for'))).toBe(true)
    // only search words leave: both engines asked, the encyclopedia never read
    expect(sent.some((s) => s.startsWith('exa:'))).toBe(true)
    expect(store.events.some((e) => e.kind === 'read' && e.text.includes('wikipedia'))).toBe(false)
    // read errors are words, not [object Object]
    expect(store.events.some((e) => e.text.includes('[object Object]'))).toBe(false)
  })

  it('names a list entry once its own page turns up, without a second result', async () => {
    const { deps, store } = fakeDeps()
    const run = newRun({ description: 'Find a math tutor in Kazan for olympiad preparation', hours: 1, maxLeads: 0, mode: 'find' }, 0)
    await store.putRun(run)
    const r = new FindRunner(deps, run.id)
    await r.plan()
    const s = await store.getRun(run.id)
    s!.deadline = 120_000
    await store.putRun(s!)
    await r.loop(new AbortController().signal)
    const annas = (await store.leads(run.id)).filter((l) => l.name === 'Anna Ivanova')
    expect(annas).toHaveLength(1)
  })

  it('reads the plan the way the card needs it', () => {
    const p = asPlan({ goal: '', item: '', kinds: ['plumber'], must: [], places: ['Denver, CO', 'Home services'], fields: [], words: [], languages: [], resultKind: 'business' }, {
      description: 'plumber in Denver who fixes water heaters',
      hours: 1,
      maxLeads: 0,
    })
    expect(p.item).toBe('plumber')
    expect(p.offer).toBe('plumber in Denver who fixes water heaters')
    expect(p.areas).toEqual(['Denver, CO'])
    expect(p.resultKind).toBe('business')
    // tickets, flats, products: the request itself is searched first
    const offer = asPlan({ item: 'train ticket', kinds: ['train ticket'], places: [], resultKind: 'offer' }, { description: 'cheapest train Moscow to Kazan on Friday', hours: 1, maxLeads: 0 })
    expect(seedQueries(offer, { description: 'cheapest train Moscow to Kazan on Friday', hours: 1, maxLeads: 0 })[0].text).toBe('cheapest train Moscow to Kazan on Friday')
  })
})

describe('the "Create a task" chip and message', () => {
  it('is offered for questions that ask to find or compare, not for chat', () => {
    expect(taskHint('Find me the best math teachers in Kazan')).toBe(true)
    expect(taskHint('where can I buy cheap tickets from Moscow to Kazan')).toBe(true)
    expect(taskHint('Найди репетитора по математике в Казани')).toBe(true)
    expect(taskHint('как добраться из Москвы в Казань')).toBe(true)
    expect(taskHint('Посоветуй хорошую школу программирования')).toBe(true)
    expect(taskHint('What is 2+2?')).toBe(false)
    expect(taskHint('Привет, как дела?')).toBe(false)
    expect(taskHint('thanks')).toBe(false)
  })

  it('writes the task as the person\'s message and carries it in the metadata', () => {
    expect(taskMessage({ text: 'Find math tutors in Kazan', hours: 1, stopAt: 25 })).toBe('Task: Find math tutors in Kazan · 1 h · stop at 25 good results')
    expect(taskMessage({ text: 'Найди репетитора в Казани', hours: 0.25, stopAt: 0 })).toBe('Задача: Найди репетитора в Казани · 15 мин')
    expect(durationText(24, 'en')).toBe('24 h')
    expect(isTaskRequest({ text: 'x', hours: 1, stopAt: 0 })).toBe(true)
    expect(isTaskRequest({ text: ' ', hours: 1, stopAt: 0 })).toBe(false)
    expect(taskOf({ bastywinTask: { text: 'Find plumbers', hours: 4, stopAt: 10 } })).toEqual({ text: 'Find plumbers', hours: 4, stopAt: 10 })
    expect(taskOf({})).toBeUndefined()
    expect(
      taskContext([
        { role: 'user', text: 'I live in Kazan, budget 2000 rub' },
        { role: 'assistant', text: 'Here are some tips' },
        { role: 'user', text: 'Task: find tutors' },
      ])
    ).toBe('I live in Kazan, budget 2000 rub')
  })
})
