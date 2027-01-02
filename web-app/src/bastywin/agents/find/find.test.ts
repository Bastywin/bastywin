import { describe, expect, it } from 'vitest'
import { MemoryStore } from '../leads/memoryStore'
import { looksLikeList, newRun, urlKey, type Deps } from '../leads/pipeline'
import type { Prompt } from '../leads/prompts'
import type { Hit } from '../leads/types'
import { FindRunner, GOOD_FIT, lookupQuery, offerName, shopsNotRead, townKey, samePlace, searchLike, sameFare, retailHost, productName, dayCell, cellInRange, askedDays, weekdaysRuleOut, sameUnit, originLabel, otherTrade, askedDayPrice, wordless, wordsWithin, fareLike, deniedDate, noVerdicts } from './pipeline'
import { placeOf } from '../leads/pipeline'
import { requestChecks } from './conditions'
import { aboutPlan, asPlan, firmMust, marketOf, namedMarkets, otherMarket, doubtfulNo, focusText, isDateCond, isRoute, isPreference, latinNames, priceNumber, priceOf, seedQueries, wantsToBuy, allowedOnly } from './prompts'
import { nextDaily, parseAt } from './schedule'
import { durationText, hasSubject, isTaskRequest, taskContext, taskHint, taskMessage, taskOf, taskReply } from '../../tasks'
import { templateById, templatesFor } from '../../taskTemplates'

/** A fake web: a "top tutors" list, a tutor's own site, a tutor who is too expensive, an encyclopedia. */
function fakeDeps(store = new MemoryStore(), price = { value: '1500' }) {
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
      return { single: true, type: 1, name: 'Anna Ivanova', what: 'math tutor', location: 'Kazan', facts: [`${price.value} rub`], must: ['yes', 'yes'], why: 'prepares for olympiads' }
    }
    if (p.system.includes('You sum up a long search')) {
      return p.system.includes('daily check') ? `Anna Ivanova now ${p.user.includes('before:') ? 'changed her price' : 'found'}.` : '1. Anna Ivanova: olympiad preparation, 1500 rub per hour. Ask about free slots.'
    }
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
  return { deps, store, sent, prompts, setTime: (ms: number) => (t = ms), time: () => t }
}

describe('Long search tasks (owner 12-22: chat at once, plus "Create a task" with a duration)', () => {
  it('plans, starts at once, keeps results that meet the conditions, and sums up the best', async () => {
    const { deps, store, sent, prompts } = fakeDeps()
    const run = newRun({ description: 'Find a math tutor in Kazan for olympiad preparation, under 2000 rub per hour', hours: 1, maxLeads: 2, mode: 'find' }, 0)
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
    // named in the list without a site of its own: kept with what the list says; its price is read off the list by
    // code (owner 12-24), the rest is still to ask, and it ranks below a tutor whose own page says it all
    const boris = results.find((l) => l.name === 'Boris Petrov')!
    expect(boris.why).toContain('1800')
    expect(boris.meets).toEqual(['under 2000 rub per hour'])
    expect(boris.unknown).toEqual(['olympiad preparation'])
    expect(boris.fit).toBeLessThan(anna.fit)
    // too expensive: its page says no to a condition
    expect(results.some((l) => l.name.startsWith('Elite'))).toBe(false)
    expect(done.stats.good).toBe(2)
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

describe('daily tasks (owner 12-22: "every day for the next week, look for a way to get from X to Y")', () => {
  it('starts the next run at the set time, at least 6 hours after the last one', () => {
    expect(parseAt('7:05')).toEqual([7, 5])
    expect(parseAt('nonsense')).toEqual([9, 0])
    // container clock is UTC: a task set at 19:10 for 19:30 runs again tomorrow, not in twenty minutes
    const start = Date.UTC(2026, 11, 22, 19, 10)
    expect(new Date(nextDaily('19:30', start)).toISOString()).toBe('2026-12-23T19:30:00.000Z')
    expect(new Date(nextDaily('09:00', start)).toISOString()).toBe('2026-12-23T09:00:00.000Z')
    expect(new Date(nextDaily('09:00', Date.UTC(2026, 11, 22, 2, 0))).toISOString()).toBe('2026-12-22T09:00:00.000Z')
  })

  it('searches again each day, notes a changed price, sums up each day, and ends after the last day', async () => {
    const price = { value: '1500' }
    const { deps, store, setTime, time } = fakeDeps(new MemoryStore(), price)
    setTime(Date.UTC(2026, 11, 22, 19, 10))
    const run = newRun({ description: 'Find a math tutor in Kazan for olympiad preparation, under 2000 rub per hour', hours: 0.5, maxLeads: 0, mode: 'find' }, time())
    run.schedule = { at: '09:00', days: 2, sessionHours: 0.5, done: 0, nextAt: 0 }
    await store.putRun(run)
    const r = new FindRunner(deps, run.id)
    await r.plan()
    const day1 = await r.loop(new AbortController().signal)
    expect(day1.status).toBe('scheduled')
    expect(day1.schedule!.done).toBe(1)
    expect(new Date(day1.schedule!.nextAt).toISOString()).toBe('2026-12-23T09:00:00.000Z')
    expect(day1.summaries).toHaveLength(1)
    expect((await store.leads(run.id)).find((l) => l.name === 'Anna Ivanova')!.facts![0].value).toBe('1500 rub')
    // the next morning her page shows another price
    price.value = '1700'
    setTime(day1.schedule!.nextAt)
    const started = await r.startDay()
    expect(started.status).toBe('running')
    const day2 = await r.loop(new AbortController().signal)
    expect(day2.status).toBe('done')
    expect(day2.note).toBe('schedule')
    expect(day2.summaries).toHaveLength(2)
    // written by code since it12 12-27: the price and the one before it
    expect(day2.summary).toContain('1700 rub (was 1500 rub)')
    const anna = (await store.leads(run.id)).find((l) => l.name === 'Anna Ivanova')!
    expect(anna.facts![0].value).toBe('1700 rub')
    expect(anna.history![0].facts[0].value).toBe('1500 rub')
    expect((await store.leads(run.id)).filter((l) => l.name === 'Anna Ivanova')).toHaveLength(1)
  })

  it('reports on a day that saw nothing again (the task test set: day 2 of a ticket watch wrote no report)', async () => {
    const { deps, store, setTime, time } = fakeDeps()
    setTime(Date.UTC(2026, 11, 22, 19, 10))
    const run = newRun({ description: 'Find a math tutor in Kazan for olympiad preparation, under 2000 rub per hour', hours: 0.5, maxLeads: 0, mode: 'find' }, time())
    run.schedule = { at: '09:00', days: 2, sessionHours: 0.5, done: 0, nextAt: 0 }
    await store.putRun(run)
    const r = new FindRunner(deps, run.id)
    await r.plan()
    const day1 = await r.loop(new AbortController().signal)
    // the next day the searches find nothing
    deps.search = async () => []
    setTime(day1.schedule!.nextAt)
    await r.startDay()
    const day2 = await r.loop(new AbortController().signal)
    expect(day2.summaries).toHaveLength(2)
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
    const daily = { text: 'Find flights from Moscow to Kazan', hours: 1, stopAt: 0, daily: { at: '09:00', days: 7, sessionHours: 0.5 } }
    expect(taskMessage(daily)).toBe('Task: Find flights from Moscow to Kazan · every day at 09:00 for 7 days (30 min each)')
    expect(isTaskRequest(daily)).toBe(true)
    expect(isTaskRequest({ ...daily, daily: { at: 'soon', days: 7, sessionHours: 0.5 } })).toBe(false)
    expect(
      taskContext([
        { role: 'user', text: 'I live in Kazan, budget 2000 rub' },
        { role: 'assistant', text: 'Here are some tips' },
        { role: 'user', text: 'Task: find tutors' },
      ])
    ).toBe('I live in Kazan, budget 2000 rub')
  })
})

describe('ready-made tasks (owner 12-22: a buyer that watches prices, a searcher that works nonstop, Sales finds leads)', () => {
  it('reads prices the way pages write them', () => {
    expect(priceNumber('12 500 ₽')).toBe(12500)
    expect(priceNumber('от 3\u00a0400 руб.')).toBe(3400)
    expect(priceNumber('$1,299.99')).toBe(1299.99)
    expect(priceNumber('1.234,56 €')).toBe(1234.56)
    expect(priceNumber('15,000 rub')).toBe(15000)
    expect(priceNumber('12,5 €')).toBe(12.5)
    expect(priceNumber('1 500, 2 000 at the weekend')).toBe(1500)
    expect(priceNumber('1.500.000 ₸')).toBe(1500000)
    expect(priceNumber('ask by phone')).toBeNaN()
    expect(priceOf([{ label: 'airline', value: 'S7' }, { label: 'price', value: '4 990 ₽' }])).toEqual({ value: '4 990 ₽', price: 4990 })
    expect(priceOf([{ label: 'стоимость', value: 'от 3 400 руб.' }])?.price).toBe(3400)
    expect(priceOf([{ label: 'airline', value: 'S7' }, { label: 'stops', value: '1' }])).toBeUndefined()
    // a rating in the price field is no price (it9 12-25: bike shops at «2.50», «3.00»)
    expect(priceOf([{ label: 'цена', value: '3.00' }])).toBeUndefined()
    expect(priceOf([{ label: 'price', value: '€9.99' }])?.price).toBe(9.99)
    expect(priceOf([{ label: 'price', value: '25,893' }])?.price).toBe(25893)
    // a limit written back is no price (it8 12-25)
    expect(priceOf([{ label: 'цена', value: 'до 200 евро' }])).toBeUndefined()
    expect(priceOf([{ label: 'price', value: 'under 200 €' }])).toBeUndefined()
    // a difference is no price (it2: "$1,343 below similar cars" read as a RAV4's price)
    expect(priceOf([{ label: 'price', value: '$1,343 below similar cars' }])).toBeUndefined()
    expect(priceOf([{ label: 'price', value: '$15,727 (great deal, $2,000 below market)' }])?.price).toBe(15727)
    expect(priceOf(undefined)).toBeUndefined()
  })

  it('a daily price watch tells the person when an offer is below their price, and only about this run', async () => {
    const price = { value: '1500' }
    const { deps, store, setTime, time } = fakeDeps(new MemoryStore(), price)
    setTime(Date.UTC(2026, 11, 22, 19, 10))
    const run = newRun(
      { description: 'Watch prices: a math tutor in Kazan for olympiad preparation, under 2000 rub per hour', hours: 0.25, maxLeads: 0, mode: 'find', watch: true, alertBelow: 1600 },
      time()
    )
    run.schedule = { at: '09:00', days: 2, sessionHours: 0.25, done: 0, nextAt: 0 }
    await store.putRun(run)
    const r = new FindRunner(deps, run.id)
    const planned = await r.plan()
    expect(planned.profile!.resultKind).toBe('offer')
    const day1 = await r.loop(new AbortController().signal)
    expect(day1.alert).toMatchObject({ name: 'Anna Ivanova', price: 1500 })
    const firstAlertAt = day1.alert!.at
    // the next day her price is above the line: no new alert
    price.value = '1700'
    setTime(day1.schedule!.nextAt)
    await r.startDay()
    const day2 = await r.loop(new AbortController().signal)
    expect(day2.alert!.at).toBe(firstAlertAt)
    expect(day2.alert!.at).toBeLessThan(day2.schedule!.sessionStart!)
  })

  it('offers the right ready-made tasks in each chat and writes them as the person\'s message', () => {
    expect(templatesFor([]).map((t) => t.id)).toEqual(['search', 'searcher', 'daily', 'watch'])
    expect(templatesFor(['sales']).map((t) => t.id)).toEqual(['leads', 'search', 'searcher', 'daily', 'watch'])
    expect(templateById('watch').defaults.daily?.sessionHours).toBe(0.25)
    expect(templateById('searcher').defaults).toMatchObject({ hours: 24, stopAt: 0 })
    const watch = { text: 'a flight Moscow to Kazan on January 10', hours: 1, stopAt: 0, watch: true, alertBelow: 5000, daily: { at: '09:00', days: 7, sessionHours: 0.25 } }
    expect(taskMessage(watch)).toBe('Watch prices: a flight Moscow to Kazan on January 10 · every day at 09:00 for 7 days (15 min each) · tell me below 5000')
    expect(taskReply(watch)).toContain('below 5000')
    expect(taskMessage({ text: 'авиабилет Москва — Казань', hours: 1, stopAt: 0, watch: true, alertBelow: 5000 })).toBe('Следить за ценой: авиабилет Москва — Казань · 1 ч · сообщить, если дешевле 5000')
    expect(taskMessage({ text: 'https://rixtrema.net', hours: 24, stopAt: 0, kind: 'leads' })).toBe('Find leads: https://rixtrema.net · 24 h')
    expect(isTaskRequest(watch)).toBe(true)
    expect(isTaskRequest({ ...watch, alertBelow: -1 })).toBe(false)
    expect(isTaskRequest({ ...watch, kind: 'other' })).toBe(false)
    expect(isTaskRequest({ text: 'x', hours: 24, stopAt: 0, kind: 'leads' })).toBe(true)
  })
})

describe('a price watch and dates (task test set: fare pages show prices for sample dates)', () => {
  it('tells a date condition from the others', () => {
    for (const d of ['January 10', 'Jan 10th', 'on 10 January', '10 января', '10.01', '10/01/2027']) expect(isDateCond(d), d).toBe(true)
    for (const d of ['one-way', 'в одну сторону', 'under 2000 rub per hour', '2019 or newer', 'шириной 45 см', 'Bosch']) expect(isDateCond(d), d).toBe(false)
    // a page about one route is no list of "new restaurants in"
    expect(looksLikeList({ title: 'JetBlue New York to Miami', url: 'https://jetblue.example/', snippet: '' })).toBe(false)
    expect(looksLikeList({ title: '12 new restaurants in Denver', url: 'https://eater.example/', snippet: '' })).toBe(true)
  })

  it('keeps a fare of the route for another date, marked and below the same-date ones, and never alerts on it', async () => {
    let t = Date.UTC(2026, 11, 22, 20, 0)
    const store = new MemoryStore()
    const pages: Record<string, string> = {
      'https://fares.example/library/trip/JFK,LGA-MIA':
        'Cheap flights from New York to Miami. Frontier: New York (LGA) to Miami, one-way $89, Jan 9. ' +
        'American Airlines: Dallas (DFW) to Miami, one-way $120, Jan 9. Delta: New York to Miami, round trip $140, Jan 9 - Jan 19. ' +
        'Prices were found in the last 72 hours and may change. '.repeat(3),
      'https://jetblue.example/nyc-mia': 'JetBlue one-way New York (JFK) to Miami on January 10 from $130.',
      // it1 12-24: a flight-tracking API's price list came first and raised the alert ("$0.050/result")
      'https://flightaware.example/aeroapi': 'AeroAPI: flight status and tracking data API. Pricing: $0.050 per result query. Start for free.',
    }
    const llm = async (p: Prompt): Promise<unknown> => {
      if (p.system.startsWith('You plan a long web search')) {
        return { goal: 'a one-way flight New York to Miami on January 10', item: 'one-way flight', kinds: ['airline fare', 'fare site'], must: ['one-way', 'January 10'], places: ['New York', 'Miami'], fields: ['price', 'airline'], languages: ['en'], resultKind: 'offer' }
      }
      if (p.system.startsWith('You plan web searches for a long search')) return { queries: [] }
      if (p.system.includes('For each web search result')) {
        const lines = p.user.split('\n').filter((l) => /^\d+\. /.test(l))
        return { kinds: lines.map((l) => (l.includes('Trip library') ? 'list' : 'one')), types: lines.map(() => 1) }
      }
      if (p.system.includes('The page lists, ranks or recommends')) {
        return {
          entries: [
            { name: 'Frontier', website: 'flyfrontier.com', location: 'New York', note: 'New York (LGA) to Miami, one-way $89, Jan 9', facts: { price: '$89', airline: 'Frontier' }, must: ['yes', 'no'] },
            { name: 'American Airlines', website: '', location: 'Dallas', note: 'Dallas (DFW) to Miami, one-way $120, Jan 9', facts: { price: '$120' }, must: ['yes', 'no'] },
            { name: 'Delta', website: '', location: 'New York', note: 'New York to Miami, round trip $140, Jan 9 - Jan 19', facts: { price: '$140' }, must: ['no', 'no'] },
          ],
        }
      }
      if (p.system.includes('You read one web page and describe')) {
        if (p.user.includes('flightaware')) return { single: true, type: 1, name: 'AeroAPI', what: 'Flight status & tracking data API', location: '', facts: { price: '$0.050/result', airline: 'FlightAware' }, must: ['unknown', 'unknown'], why: 'flight data' }
        return { single: true, type: 1, name: 'JetBlue', what: 'one-way fare', location: 'New York', facts: { price: '$130', airline: 'JetBlue' }, must: ['yes', 'yes'], why: 'one-way New York to Miami on January 10' }
      }
      if (p.system.includes('You sum up a long search')) return '1. JetBlue $130.'
      throw new Error('unexpected prompt ' + p.system.slice(0, 60))
    }
    const deps: Deps = {
      llm,
      search: async () => [
        // a fare page whose title and address name no word of the plan: its priced entries still count
        { title: 'Trip library: JFK, LGA, EWR - MIA', url: 'https://fares.example/library/trip/JFK,LGA-MIA', snippet: 'fares from $89' },
        { title: 'JetBlue New York to Miami', url: 'https://jetblue.example/nyc-mia', snippet: 'book a flight' },
        { title: 'AeroAPI flight tracking', url: 'https://flightaware.example/aeroapi', snippet: 'flight data API' },
      ],
      fetch: async (url) => {
        const k = Object.keys(pages).find((p) => urlKey(p) === urlKey(url))
        if (!k) throw { message: 'HTTP 404' }
        return { title: '', content: pages[k] }
      },
      engines: ['duckduckgo'],
      store,
      now: () => t,
      sleep: async (ms) => {
        t += ms
      },
    }
    const run = newRun({ description: 'One-way flight from New York to Miami on January 10', hours: 0.25, maxLeads: 0, mode: 'find', watch: true, alertBelow: 150 }, t)
    await store.putRun(run)
    const r = new FindRunner(deps, run.id)
    await r.plan()
    const done = await r.loop(new AbortController().signal)
    const leads = (await store.leads(run.id)).sort((a, b) => b.fit - a.fit)
    // an offer that names neither the route nor the date is kept below, never good, never an alert
    expect(leads.map((l) => l.name).filter((n) => n !== 'AeroAPI')).toEqual(['JetBlue', 'Frontier'])
    const api = leads.find((l) => l.name === 'AeroAPI')
    if (api) expect(api.fit).toBeLessThan(GOOD_FIT)
    expect(leads[1].differs).toEqual(['January 10'])
    expect(leads[0].differs).toBeUndefined()
    // a cheaper fare for another date is no news for the 10th
    expect(done.alert).toMatchObject({ name: 'JetBlue', price: 130 })
    // the card counts what was kept (a batch of pages once wrote back the count from before)
    expect(done.stats.leads).toBe(api ? 3 : 2)
    // Dallas to Miami is another route
    expect(store.events.some((e) => e.text.includes('1 other routes'))).toBe(true)
    expect(store.events.some((e) => e.text.includes('skipped Delta'))).toBe(true)
  })
})

describe('list pages (task test set: a franchise catalogue gave "cosmetics suppliers", a station timetable gave Moscow-Sochi)', () => {
  it('keeps entries about what we look for, and on a trip only the route asked', () => {
    const plan = asPlan(
      { item: 'поставщики профессиональной косметики', kinds: ['дистрибьюторы косметики для салонов'], places: ['Россия'], resultKind: 'business' },
      { description: 'Найди поставщиков профессиональной косметики для салонов красоты оптом по России', hours: 1, maxLeads: 0, mode: 'find' }
    )
    expect(aboutPlan('Логистика и доставка крупногабаритных товаров', plan)).toBe(false)
    expect(aboutPlan('Estel Professional — косметика для салонов оптом', plan)).toBe(true)
    expect(aboutPlan('Каталог: дистрибьюторы профессиональной косметики', plan)).toBe(true)
    expect(isRoute('Каждый день ищи, как дешевле всего добраться из Москвы в Казань')).toBe(true)
    expect(isRoute('Нужно купить билет на самолёт Москва — Казань на 10 января')).toBe(true)
    expect(isRoute('One-way flight from New York to Miami on January 10')).toBe(true)
    expect(isRoute('Find a licensed plumber in Denver or Boulder')).toBe(false)
  })
})

describe('conditions a small model writes (task test set: a Bosch dishwasher search kept 0 in 20 minutes)', () => {
  it('a wish ranks results, a brand the request names stays a condition', () => {
    for (const w of ['подешевле', 'недорого', 'cheaper', 'with good reviews', 'best price']) expect(isPreference(w), w).toBe(true)
    for (const w of ['до 2000 рублей в час', 'under $22,000', 'ширина 45 см', 'one-way', 'household goods']) expect(isPreference(w), w).toBe(false)
    expect(latinNames('Хочу купить посудомоечную машину Bosch шириной 45 см', 'посудомоечная машина')).toEqual(['Bosch'])
    expect(latinNames('Хочу купить посудомоечную машину Bosch', 'посудомоечная машина Bosch')).toEqual([])
    expect(latinNames('Find a used Toyota RAV4', 'car')).toEqual([])
    expect(latinNames('Найди покупателей: https://rixtrema.net', 'софт')).toEqual([])
    const plan = asPlan(
      { item: 'посудомоечная машина', kinds: ['посудомоечная машина Bosch'], must: ['ширина 45 см', 'подешевле', 'с доставкой'], places: ['Казань'], resultKind: 'offer' },
      { description: 'Хочу купить посудомоечную машину Bosch шириной 45 см в Казани, подешевле, с доставкой', hours: 1, maxLeads: 0, mode: 'find' }
    )
    // the kind of thing is no condition (owner 12-24: the small model said "no" to real flights for "flight"); the brand is
    // the size as the request writes it, checked by code (it5 12-24)
    expect(plan.must).toEqual(['шириной 45 см', 'Bosch', 'с доставкой'])
    expect(plan.triggers).toContain('подешевле')
  })

  it('reads the part of a page about the thing, not its style sheet, login form or menu', () => {
    const css = '._1CmZN{background:url(x)}._3Nhjo{padding:10px}.l6Do4{position:relative;padding:5px}'.repeat(40)
    const menu = 'Вход Регистрация Логин Пароль Забыли пароль? Каталог Доставка Оплата Контакты. '.repeat(60)
    const goods = 'Посудомоечная машина Bosch SPV2HKX42E 45 см — 32 990 ₽. Посудомоечная машина Bosch SPS2HMW58E 45 см — 38 490 ₽. '
    const read = focusText(css + menu + goods + menu, ['посудомоечная машина Bosch 45 см'], 1200)
    expect(read).toContain('SPV2HKX42E')
    expect(read).toContain('32 990 ₽')
    expect(read).not.toContain('{')
    expect(focusText('short page', ['x'], 1200)).toBe('short page')
  })

  it('a list of goods does not say delivery for each entry; a "no" stands when the text says so', () => {
    expect(doubtfulNo('с доставкой', 'Midea MID45S130i 32 990 ₽')).toBe(true)
    expect(doubtfulNo('с доставкой', 'Midea MID45S130i 32 990 ₽, только самовывоз')).toBe(false)
    expect(doubtfulNo('free delivery', 'Bosch SPV2HKX42E $499, no delivery to your area')).toBe(false)
    expect(doubtfulNo('2019 or newer', '2016 Toyota RAV4 2019 model year review')).toBe(false)
    for (const r of ['Find me a used Toyota RAV4, 2019 or newer, under $22,000 near Denver', 'Хочу купить посудомоечную машину Bosch', 'Нужно купить билет на самолёт', 'iPhone 15 for sale in Austin']) expect(wantsToBuy(r), r).toBe(true)
    for (const r of ['Найди репетитора по математике до 2000 рублей в час', 'Find a licensed plumber in Denver', 'Найди поставщиков профессиональной косметики оптом', 'Каждый день ищи, как дешевле всего добраться из Москвы в Казань']) expect(wantsToBuy(r), r).toBe(false)
    // 12-27 Forta live test: a price limit in words is a purchase too, a rate is not
    for (const r of ['Find a used Toyota RAV4 under 15000 dollars in Denver, search for 15 minutes', 'used Honda Civic below 12k dollars', 'a sofa under 500 euros in Berlin', 'Найди ноутбук до 60 000 рублей', 'б/у Камри до 1,5 млн руб в Казани']) expect(wantsToBuy(r), r).toBe(true)
    for (const r of ['Find an English tutor under 30 dollars per hour', 'Найди репетитора до 1500 рублей за занятие', 'a cleaner in Leeds under 20 pounds an hour']) expect(wantsToBuy(r), r).toBe(false)
    expect(doubtfulNo('в одну сторону', 'Победа летают ежедневно от 1 195 ₽')).toBe(true)
    expect(doubtfulNo('one-way', 'Delta: New York to Miami, round trip $140')).toBe(false)
    expect(doubtfulNo('в одну сторону', 'Аэрофлот туда и обратно от 9 800 ₽')).toBe(false)
  })
})

describe('a name a list gives without a site (12-23 soak: "Essity N/A", "Амедис unknown")', () => {
  it('drops a town the model wrote it does not know', () => {
    for (const x of ['N/A', 'n/a', 'unknown', 'Not specified', 'не указано', 'Неизвестно', '-', 'none']) expect(placeOf(x)).toBe('')
    expect(placeOf(' Казань ')).toBe('Казань')
    expect(placeOf('Raleigh, NC')).toBe('Raleigh, NC')
  })

  it('is looked up with what we look for, unless its name says it', () => {
    expect(lookupQuery('Essity', 'профессиональная косметика для салонов', 'N/A')).toBe('Essity профессиональная косметика для')
    expect(lookupQuery('Проф Косметикс', 'профессиональная косметика', 'Москва')).toBe('Проф Косметикс Москва')
    expect(lookupQuery('Победа DP 6841', undefined, 'Москва')).toBe('Победа DP 6841 Москва')
  })
})

describe('a task request with something to look for (real-app run 01-01: «Найди ар» was planned as "art supplies")', () => {
  it('needs words beyond the asking ones', () => {
    for (const t of ['Найди ар', 'найди', 'find', 'please find me a', '  ', 'ищи 12']) expect(hasSubject(t), t).toBe(false)
    for (const t of ['Find a vet', 'найди iPhone 15', 'аренда минивэна в Минске', 'Найди репетитора по математике', 'bulk olive oil', 'ЖК']) expect(hasSubject(t), t).toBe(t !== 'ЖК')
  })
})

describe('private people\'s ads asked for (owner 01-01: a minivan rental in Minsk never reached Kufar)', () => {
  it('searches the words their ads use, in each place; a plain request does not', () => {
    const brief = { description: 'Найди аренду минивэна в Минске на выходные от частных лиц, из рук в руки', hours: 0.25, maxLeads: 25 }
    const p = asPlan({ item: 'аренда минивэна', kinds: ['аренда минивэнов'], places: ['Минск'], must: ['на выходные'], resultKind: 'any' }, brief)
    const qs = seedQueries(p, brief).map((q) => q.text)
    expect(qs).toContain('аренда минивэна Минск от собственника')
    expect(qs).toContain('аренда минивэна Минск частные объявления')
    const en = { description: 'minivan rental in Warsaw from private people', hours: 0.25, maxLeads: 25 }
    const pe = asPlan({ item: 'minivan rental', kinds: ['minivan rental'], places: ['Warsaw'], resultKind: 'any' }, en)
    expect(seedQueries(pe, en).map((q) => q.text)).toContain('minivan rental Warsaw by owner')
    const plain = { description: 'Найди аренду минивэна в Минске на выходные', hours: 0.25, maxLeads: 25 }
    expect(seedQueries(asPlan({ item: 'аренда минивэна', places: ['Минск'], resultKind: 'any' }, plain), plain).some((q) => q.angle === 'private')).toBe(false)
  })
})

describe('private people asked for, left open by a page (real-app run 8: 4 «good» results the answer did not confirm)', () => {
  it('the condition the code adds is checked by code too (real-app run 9: a van fleet counted as 2 good results)', async () => {
    const { privateAsked } = await import('./pipeline')
    const en = { description: 'Find a minivan to rent in Denver this weekend from private owners, not rental companies', hours: 0.25, maxLeads: 25 }
    const p = asPlan({ item: 'minivan rental', kinds: ['minivan rental'], places: ['Denver'], must: ['this weekend'], resultKind: 'offer' }, en)
    expect(p.checks?.seller).toBeUndefined()
    const q = privateAsked(p, en.description, false)
    expect(q.must).toEqual(['this weekend', 'from private people'])
    expect(q.checks?.seller).toEqual({ cond: 'from private people' })
    // the model wrote it: checked as it wrote it, no second one
    const ru = { description: 'Найди аренду минивэна в Минске от частных лиц', hours: 0.25, maxLeads: 25 }
    const r = asPlan({ item: 'аренда минивэна', places: ['Минск'], must: ['от частных лиц'], resultKind: 'offer' }, ru)
    expect(privateAsked(r, ru.description, true)).toEqual({})
    expect(r.checks?.seller).toEqual({ cond: 'от частных лиц' })
    // not asked: nothing
    expect(privateAsked(asPlan({ item: 'аренда минивэна', places: ['Минск'], must: ['на выходные'], resultKind: 'offer' }, { ...ru, description: 'аренда минивэна в Минске' }), 'аренда минивэна в Минске', true)).toEqual({})
  })

  it('is never a good result, whatever the kind', async () => {
    const { sellerOpen } = await import('./pipeline')
    const checks = requestChecks('аренда минивэна в Минске от частных лиц', ['на выходные', 'от частных лиц'], 'аренда минивэна')
    expect(sellerOpen(['от частных лиц'], checks)).toBe(true)
    expect(sellerOpen(['на выходные'], checks)).toBe(false)
    expect(sellerOpen(['от частных лиц'], requestChecks('аренда минивэна в Минске', ['на выходные'], 'аренда минивэна'))).toBe(false)
  })
})

describe('plans a small model gives with kinds that name nothing (12-23 full run)', () => {
  it('searches the thing, not "компании Москва", for cosmetics suppliers', () => {
    const brief = { description: 'Найди поставщиков профессиональной косметики для салонов красоты оптом по России', hours: 1, maxLeads: 0 }
    const p = asPlan({ item: 'поставщики косметики', kinds: ['компании', 'сервисы'], places: ['Москва'], must: ['оптом'], resultKind: 'business' }, brief)
    expect(p.segments).toEqual(['поставщики косметики'])
    const qs = seedQueries(p, brief).map((q) => q.text)
    expect(qs).toContain('поставщики косметики Москва')
    expect(qs.some((q) => /^(компании|сервисы) /.test(q))).toBe(false)
  })

  it('searches the suppliers of a whole country in the country, with the words of the trade (olive oil, 12-23)', () => {
    const brief = { description: 'Keep looking for suppliers of cold-pressed olive oil in Spain that export in bulk to the US', hours: 1, maxLeads: 0 }
    const p = asPlan({ item: 'supplier of olive oil', kinds: ['olive oil exporter', 'olive oil mill'], places: ['Spain'], must: ['exports in bulk'], resultKind: 'business' }, brief)
    const qs = seedQueries(p, brief).map((q) => q.text)
    expect(qs.slice(0, 3)).toEqual(['olive oil producers Spain', 'olive oil exporters Spain', 'bulk olive oil wholesale Spain'])
    expect(qs).toContain('olive oil exporter Spain')
    expect(qs.some((q) => /Madrid|Barcelona/.test(q))).toBe(false)
    const ruBrief = { description: 'Найди поставщиков оливкового масла в Испании оптом', hours: 1, maxLeads: 0 }
    const ru = asPlan({ item: 'поставщики оливкового масла', kinds: ['производители оливкового масла'], places: ['Испания'], resultKind: 'business' }, ruBrief)
    expect(seedQueries(ru, ruBrief).map((q) => q.text).slice(0, 3)).toEqual([
      'поставщики оливкового масла оптом Испания',
      'производители оливкового масла Испания',
      'экспортёры оливкового масла Испания',
    ])
    // a tutor in a country is still searched city by city
    const tutor = asPlan({ item: 'math tutor', kinds: ['math tutor'], places: ['Spain'], resultKind: 'person' }, { description: 'math tutor in Spain', hours: 1, maxLeads: 0 })
    expect(seedQueries(tutor, { description: 'math tutor in Spain', hours: 1, maxLeads: 0 }).map((q) => q.text)).toContain('math tutor Madrid')
  })

  it('a firm is not checked for the kind it was found as (it8 12-25: "olive oil" unknown on every producer)', () => {
    const brief = { description: 'Keep looking for suppliers of cold-pressed olive oil in Spain that export in bulk to the US', hours: 1, maxLeads: 0 }
    const p = asPlan({ item: 'olive oil supplier', kinds: ['olive oil exporter'], places: ['Spain'], must: ['cold-pressed', 'olive oil', 'export'], resultKind: 'business' }, brief)
    expect(p.must).not.toContain('olive oil')
    expect(p.must).toContain('cold-pressed')
    // a brand stays a condition
    const b = { description: 'Find suppliers of Bosch dishwashers in Kazan', hours: 1, maxLeads: 0 }
    expect(asPlan({ item: 'Bosch dishwasher supplier', kinds: ['appliance wholesaler'], places: ['Kazan'], must: ['Bosch dishwasher'], resultKind: 'business' }, b).must).toContain('Bosch dishwasher')
  })

  it('keeps a company whose page never mentions a condition, ranked lower (olive oil, 12-23)', () => {
    const page = 'Oleofanum: extra virgin olive oil from Jaén, Spain. Bulk tankers and IBCs for distributors.'
    expect(doubtfulNo('cold-pressed', page, true)).toBe(true)
    expect(doubtfulNo('US', page, true)).toBe(true)
    expect(doubtfulNo('cold-pressed', page)).toBe(false) // tutors, flats, tickets: as before
    expect(doubtfulNo('under $5 per liter', page, true)).toBe(false) // a limit still needs saying
    expect(doubtfulNo('January 10', page, true)).toBe(false) // and a date
  })

  it('searches a trip with both its ends and its kinds as the thing', () => {
    const brief = { description: 'Каждый день ищи, как дешевле всего добраться из Москвы в Казань: поезд, автобус, самолёт', hours: 1, maxLeads: 0 }
    const p = asPlan({ item: 'транспорт', kinds: ['поезд', 'автобус', 'самолёт', 'попутчики'], places: ['Москва', 'Казань'] }, brief)
    expect(p.item).toBe('поезд / автобус / самолёт')
    const qs = seedQueries(p, brief).map((q) => q.text)
    expect(qs).toEqual(expect.arrayContaining(['поезд Москва Казань', 'автобус Москва Казань', 'самолёт Москва Казань']))
    expect(qs).not.toContain('поезд Москва')
    expect(qs.some((q) => /транспорт/.test(q))).toBe(false)
  })
})


describe('the same result written two ways (12-23 run: 21 trains of a daily Moscow-Kazan route came twice)', () => {
  it('takes a town by its first word', () => {
    for (const l of ['Москва — Казань', 'Москва – Казань', 'Москва, Казань', 'москва - казань']) expect(townKey(l), l).toBe('москва')
    expect(townKey('')).toBe('')
  })

  it('reads a street address as the town it names (it11 12-25: a craigslist RAV4 twice)', () => {
    expect(samePlace('4301 MORRISON RD DENVER CO 80219', 'Denver, CO')).toBe(true)
    expect(samePlace('Denver, CO', '4301 MORRISON RD DENVER CO 80219')).toBe(true)
    expect(samePlace('Aurora, CO', 'Denver, CO')).toBe(false)
    expect(samePlace('4301 Main St, Aurora', '4301 Elm St, Denver')).toBe(false)
    expect(searchLike('https://www.craigslist.org/search/area/denver?cat=cta')).toBe(true)
    expect(searchLike('https://www.craigslist.org/view/d/denver-2025-toyota-rav4-hybrid-le-awd/e1pG')).toBe(false)
  })

  it('keeps one entry for one train and price, and two for two prices', async () => {
    let t = Date.UTC(2026, 11, 23, 6, 0)
    const store = new MemoryStore()
    const pages: Record<string, string> = {
      'https://rzd.example/moskva-kazan':
        'Расписание поездов Москва — Казань на 10 января. Поезд 024М, Москва — Казань, 2 500 ₽. Ласточка 752, Москва – Казань, 3 100 ₽. ' +
        'Цены указаны за место в плацкарте и могут меняться. '.repeat(3),
      'https://tickets.example/train/moscow-kazan':
        'Билеты на поезд Москва Казань 10 января. Поезд 024М: Москва, Казань, 2 500 ₽. Ласточка 752: Москва, Казань, 4 200 ₽, бизнес-класс. ' +
        'Купить билет на поезд онлайн без комиссии. '.repeat(3),
    }
    const entries: Record<string, unknown[]> = {
      'rzd.example': [
        { name: 'Поезд 024М', website: '', location: 'Москва — Казань', note: 'Москва — Казань, 10 января, 2 500 ₽', facts: { price: '2 500 ₽' }, must: ['yes'] },
        { name: 'Ласточка 752', website: '', location: 'Москва – Казань', note: 'Москва — Казань, 10 января, 3 100 ₽', facts: { price: '3 100 ₽' }, must: ['yes'] },
      ],
      'tickets.example': [
        { name: 'Поезд 024М', website: '', location: 'Москва, Казань', note: 'Москва — Казань, 10 января, 2 500 ₽', facts: { price: '2 500 ₽' }, must: ['yes'] },
        { name: 'Ласточка 752', website: '', location: 'Москва, Казань', note: 'Москва — Казань, 10 января, бизнес-класс 4 200 ₽', facts: { price: '4 200 ₽' }, must: ['yes'] },
      ],
    }
    const llm = async (p: Prompt): Promise<unknown> => {
      if (p.system.startsWith('You plan a long web search')) {
        return { goal: 'поезд Москва — Казань на 10 января', item: 'билет на поезд', kinds: ['поезд'], must: ['10 января'], places: ['Москва', 'Казань'], fields: ['price'], languages: ['ru'], resultKind: 'offer' }
      }
      if (p.system.startsWith('You plan web searches for a long search')) return { queries: [] }
      if (p.system.includes('For each web search result')) {
        const lines = p.user.split('\n').filter((l) => /^\d+\. /.test(l))
        return { kinds: lines.map(() => 'list'), types: lines.map(() => 1) }
      }
      if (p.system.includes('The page lists, ranks or recommends')) return { entries: entries[p.user.includes('rzd.example') ? 'rzd.example' : 'tickets.example'] }
      if (p.system.includes('You sum up a long search')) return '1. Поезд 024М, 2 500 ₽.'
      throw new Error('unexpected prompt ' + p.system.slice(0, 60))
    }
    const deps: Deps = {
      llm,
      search: async () => [
        { title: 'Расписание поездов Москва — Казань', url: 'https://rzd.example/moskva-kazan', snippet: 'поезда и цены' },
        { title: 'Билеты на поезд Москва Казань', url: 'https://tickets.example/train/moscow-kazan', snippet: 'от 2 500 ₽' },
      ],
      fetch: async (url) => {
        const k = Object.keys(pages).find((p) => urlKey(p) === urlKey(url))
        if (!k) throw { message: 'HTTP 404' }
        return { title: '', content: pages[k] }
      },
      engines: ['duckduckgo'],
      store,
      now: () => t,
      sleep: async (ms) => {
        t += ms
      },
    }
    const run = newRun({ description: 'Поезд Москва — Казань на 10 января', hours: 0.25, maxLeads: 0, mode: 'find' }, t)
    await store.putRun(run)
    const r = new FindRunner(deps, run.id)
    await r.plan()
    await r.loop(new AbortController().signal)
    const leads = await store.leads(run.id)
    const named = leads.map((l) => `${l.name} ${priceOf(l.facts)?.price}`).sort()
    expect(named).toEqual(['Ласточка 752 3100', 'Ласточка 752 4200', 'Поезд 024М 2500'])
    // the second page is one more source of the same train
    expect(leads.find((l) => l.name === 'Поезд 024М')!.sources).toHaveLength(2)
  })
})

describe('a shop in another country (12-23 run: a Bosch dishwasher in Kazan gave bosch-home.com/kz at 349 990 ₸ and a shop in Minsk)', () => {
  const ru = 'Хочу купить посудомоечную машину Bosch шириной 45 см в Казани, подешевле, с доставкой'
  it('reads the country from the address, the money and the town', () => {
    expect(marketOf('https://www.bosch-home.com/kz/ru/product/posudomoechnye-mashiny/x', '349 990,00 ₸', 'Казань')).toBe('kz')
    expect(marketOf('https://www.teono.by/dishwasher/bosch/sps4emi24e', '2 743,09 р.руб.', 'Минск')).toBe('by')
    expect(marketOf('https://shop.example/item', '', 'Минск')).toBe('by')
    expect(marketOf('https://kazan.kaprionika.ru/catalog/detail/x', '84 900 ₽', 'Казань')).toBe('ru')
    expect(marketOf('https://www.kayak.com.au/flight-routes/New-York-NYC/Miami-MIA', '$140', 'New York')).toBe('au')
    // a language part of an address is no country: /uk/ is Ukrainian, /ca/ Catalan
    expect(marketOf('https://shop.example/uk/item', '', '')).toBeUndefined()
    expect(marketOf('https://www.wingie.com/flights/new-york-to-miami/', '$89', '')).toBeUndefined()
    expect([...namedMarkets('Самарканд')]).toEqual(['uz'])
    expect(namedMarkets('a usable list').has('us')).toBe(false)
  })

  it('skips it when the person is in Russia or the US and the request does not name its country', () => {
    expect(otherMarket(ru, ['Казань'], 'https://www.bosch-home.com/kz/ru/product/x', '349 990,00 ₸', 'Казань')).toBe('kz')
    expect(otherMarket(ru, ['Казань'], 'https://www.teono.by/dishwasher/bosch/x', '2 743,09 р.руб.', 'Минск')).toBe('by')
    expect(otherMarket(ru, ['Казань'], 'https://market.yandex.ru/card/x', '', 'Казань')).toBeUndefined()
    // sent from abroad through a UK shop (it8 12-25)
    const mcr = 'an adult bike, used is fine, in Manchester, under £80'
    expect(otherMarket(mcr, ['Manchester'], 'https://www.ebay.co.uk/itm/1', '65.86 £', 'from United States')).toBe('us')
    expect(otherMarket(mcr, ['Manchester'], 'https://www.ebay.co.uk/itm/2', '7.89 £', 'from China')).toBe('china')
    expect(otherMarket(mcr, ['Manchester'], 'https://www.ebay.co.uk/itm/3', '20 £', 'from United Kingdom')).toBeUndefined()
    expect(otherMarket(mcr, ['Manchester'], 'https://www.ebay.co.uk/itm/4', '20 £', 'Collection from Eltham')).toBeUndefined()
    expect(otherMarket(ru, ['Казань'], 'https://www.avito.ru/kazan?q=x', '25 000 ₽', 'Площадь Тукая')).toBeUndefined()
    // a trip to Almaty is priced in tenge, a flat in Minsk is in Belarus
    expect(otherMarket('Билет на самолёт Москва — Алматы на 10 января', ['Москва', 'Алматы'], 'https://aviasales.kz/x', '45 000 ₸', '')).toBeUndefined()
    expect(otherMarket('Снять квартиру в Минске на неделю', ['Минск'], 'https://realt.by/x', '120 BYN', 'Минск')).toBeUndefined()
    const en = 'One-way flight from New York to Miami on January 10'
    expect(otherMarket(en, ['New York', 'Miami'], 'https://www.kayak.com.au/flight-routes/New-York-NYC/Miami-MIA', 'A$212', '')).toBe('au')
    expect(otherMarket(en, ['New York', 'Miami'], 'https://www.kayak.com/flight-routes/New-York-NYC/Miami-MIA', '$140', '')).toBeUndefined()
    // where the person is is not known: nothing is skipped
    expect(otherMarket('Used Honda Civic under $9,000 in Halifax', ['Halifax'], 'https://www.autotrader.ca/x', 'C$8,500', '')).toBeUndefined()
    expect(otherMarket('Plumber in London with good reviews', ['London'], 'https://www.checkatrade.co.uk/x', '£80', '')).toBeUndefined()
  })
})

describe('it5 12-24 tyre and dishwasher plans', () => {
  const TYRES = 'Нужны зимние шины 205/55 R16, комплект из 4 штук, можно б/у, в Новосибирске. Где дешевле всего?'
  it('"где дешевле всего" is a purchase (the tyre run answered in prose and recommended a spare wheel)', () => {
    expect(wantsToBuy(TYRES)).toBe(true)
    expect(wantsToBuy('What is the cheapest 55" TV in Denver?')).toBe(true)
    expect(wantsToBuy('Найди репетитора по математике в Казани')).toBe(false)
  })

  it('"можно б/у" allows used tyres, it does not ask for them; the size is checked whole', () => {
    expect(allowedOnly('б/у', TYRES)).toBe(true)
    expect(allowedOnly('б/у', 'Нужны б/у шины R16')).toBe(false)
    expect(allowedOnly('used', 'a Toyota RAV4, new or used, under $25,000')).toBe(true)
    expect(allowedOnly('used', 'a used Toyota RAV4 under $25,000')).toBe(false)
    const plan = asPlan({ item: 'зимние шины', must: ['R16', 'б/у'], places: ['Новосибирск'], resultKind: 'any' }, { description: TYRES } as never)
    expect(plan.must).toEqual(['205/55 R16', 'комплект из 4 штук'])
    expect(plan.checks?.quantity).toEqual({ cond: 'комплект из 4 штук', n: 4 })
    expect(plan.triggers).toContain('б/у')
    expect(plan.checks?.trip).toBeUndefined()
    expect(plan.checks?.specs?.[0].values).toEqual([205, 55, 16])
  })
})

describe('it6 12-24 ru-bike-week: a forum poster as the offer, the shops not read left unsaid', () => {
  const bike = { item: 'велосипед', segments: ['велосипед'], keywords: [], resultKind: 'offer' } as never
  it('an offer listed under its poster is named by what it sells', () => {
    expect(offerName('mfreeze', 'Велосипед Scott Voltage YZ1 Disc 2005. Цена 7000. Состояние неизвестно.', bike)).toBe('Велосипед Scott Voltage YZ1 Disc 2005')
    expect(offerName('Велосипед Stels Navigator', 'Цена 5000', bike)).toBe('Велосипед Stels Navigator')
    expect(offerName('mfreeze', 'Цена 7000, звоните', bike)).toBe('mfreeze')
  })
  it('reads the sites the shop step could not read', () => {
    const line = 'shops of RU: 7 offers kept; not read: avito.ru: the shop limited access ("доступ ограничен"); ozon.ru: asks to confirm you are human (the page shows a CAPTCHA); not passed; dns-shop.ru: the shop refused the visit (error 403)'
    expect(shopsNotRead(line)).toEqual(['avito.ru', 'ozon.ru', 'dns-shop.ru'])
    expect(shopsNotRead('shops of RU: 7 offers kept')).toEqual([])
    // the trip step's sites (phone run 9 12-30: Yandex Schedules' human check was never named)
    expect(shopsNotRead('rasp.yandex.ru: 0 trips kept (blocked: a human check (SmartCaptcha))')).toEqual(['rasp.yandex.ru'])
    expect(shopsNotRead('kiwi.com: 0 fares kept (blocked: Access Denied)')).toEqual(['kiwi.com'])
    expect(shopsNotRead('blocked: www.tutu.ru (HTTP 403), skipped for this run')).toEqual(['www.tutu.ru'])
    expect(shopsNotRead('rasp.yandex.ru: 12 trips kept')).toEqual([])
  })
})

describe('it6 12-24 en-bike-week: US eBay bikes for Manchester', () => {
  const bike = "I'm looking for a bicycle, really cheap: an adult bike, used is fine, in Manchester, under £80. Look for me for a week."
  it('an English request is at home in the one country its places are in', () => {
    expect(otherMarket(bike, ['Manchester'], 'https://www.ebay.com/itm/227674884879', '30 $', 'United States')).toBe('us')
    expect(otherMarket(bike, ['Manchester'], 'https://www.ebay.co.uk/itm/1', '£45', 'Salford')).toBeUndefined()
    expect(otherMarket(bike, ['Manchester'], 'https://www.gumtree.com/p/bicycles/x', '£60', 'Manchester')).toBeUndefined()
    // a trip between two countries has no one home
    expect(otherMarket('Flights from London to Moscow under £200', ['London', 'Moscow'], 'https://x.com', '₽9 000', 'Moscow')).toBeUndefined()
  })
})

describe('one itinerary sold twice at a near price (it6 12-24: Kiwi\'s 113 € and 114 € Frontier EWR→MIA as two lines)', () => {
  it('a timed itinerary within 3% is one; without times or further apart, two', () => {
    expect(sameFare('Frontier Airlines: EWR→MIA 06:03–16:18', 113, 114)).toBe(true)
    expect(sameFare('JetBlue Airways + Frontier Airlines: JFK→MIA 16:35–13:38', 165, 166)).toBe(true)
    expect(sameFare('Frontier Airlines: EWR→MIA 06:03–13:38', 107, 113)).toBe(false)
    expect(sameFare('Delta', 199, 201)).toBe(false)
    expect(sameFare('Ласточка 752', 3100, 3150)).toBe(false)
  })
})

describe('a shop\'s product is no firm (it6 12-24: an Amazon bottle and "Olive Oil Merula 500ml" kept as bulk suppliers)', () => {
  it('tells marketplaces and pack sizes', () => {
    expect(retailHost('https://www.amazon.com/spanish-olive-oil-spain/s?k=spanish+olive+oil')).toBe(true)
    expect(retailHost('https://www.ebay.co.uk/itm/1')).toBe(true)
    expect(retailHost('https://www.ozon.ru/product/1')).toBe(true)
    expect(retailHost('https://pons1945.com')).toBe(false)
    expect(retailHost('https://www.avito.ru/kazan/predlozheniya_uslug')).toBe(false)
    expect(retailHost('https://www.targetoils.example/')).toBe(false)
    expect(productName('Olive Oil Merula 500ml')).toBe(true)
    expect(productName('Olive Oil Melgarejo Clásico Coupage 2,5 L')).toBe(true)
    expect(productName('Artajo 8 Arróniz Organic Olive Oil 2.5L Tin')).toBe(true)
    expect(productName('PONS')).toBe(false)
    expect(productName('Aceites de las Heras, S. L. U')).toBe(false)
    expect(productName('Grupo Migasa')).toBe(false)
    expect(productName('Bodega 1898')).toBe(false)
  })
})

describe('a fare calendar\'s cell (it9 12-25: booking.com "Sun 25" at €103 as a ticket)', () => {
  it('reads the day of a weekday-and-number cell and judges it against days in one month', () => {
    expect(dayCell('Sun 25')).toBe(25)
    expect(dayCell('Сб, 26')).toBe(26)
    expect(dayCell('Sunday flight 25 Dec')).toBeUndefined()
    expect(cellInRange(25, { from: '12-27', to: '12-28' })).toBe(false)
    expect(cellInRange(27, { from: '12-27', to: '12-28' })).toBe(true)
    expect(cellInRange(2, { from: '12-30', to: '01-03' })).toBe(true)
  })
})

describe('a schedule row\'s weekdays against the asked days (a1 runsOn; it9 12-25: Икар «сб» for Sunday the 10th)', () => {
  const now = Date.UTC(2026, 11, 25)
  it('turns the asked days into dates: the request\'s year, else the next time the day comes', () => {
    expect(askedDays({ from: '01-10', to: '01-10' }, 'билет Москва — Казань на 10 января', now)).toEqual(['2027-01-10'])
    expect(askedDays({ from: '12-27', to: '12-28' }, 'going on December 27 or 28, 2026', now)).toEqual(['2026-12-27', '2026-12-28'])
    expect(askedDays({ from: '12-30', to: '01-02' }, 'from December 30 to January 2', now)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])
  })
  it('rules a row out only when none of its weekdays is an asked day', () => {
    const sunday = askedDays({ from: '01-10', to: '01-10' }, 'на 10 января', now)
    expect(weekdaysRuleOut('Икар EO 63 16:10 Шереметьево 17:45 Казань сб', sunday)).toBe(true)
    expect(weekdaysRuleOut('Аэрофлот SU 1276 ежедневно', sunday)).toBe(false)
    expect(weekdaysRuleOut('Победа DP 6843 SVO 07:05 → KZN', sunday)).toBe(false)
    expect(weekdaysRuleOut('Икар EO 63 10 января, вс', sunday)).toBe(false)
    // it15 12-30: a fact echoing the asked day hides the row's weekdays, so the row's own words are judged first
    const row = 'Рейс DP 6843 07:20 Шереметьево 09:00 Казань вт, чт 1 ч 40 м в пути 3 506 ₽'
    expect(weekdaysRuleOut(row, sunday)).toBe(true)
    expect(weekdaysRuleOut(`${row} расписание: в трат 10 января`, sunday)).toBe(false)
  })
})

describe('one car on two pages, labels and other trades (it9 12-25)', () => {
  it('a mileage written the same is one unit, whatever the price', () => {
    const a = [{ label: 'price', value: '$11,499' }, { label: 'mileage', value: '40,387 mi' }]
    const b = [{ label: 'price', value: '$13,450' }, { label: 'Mileage', value: '40387 mi' }]
    expect(sameUnit(a, b)).toBe(true)
    expect(sameUnit(a, [{ label: 'mileage', value: '41,781 mi' }])).toBe(false)
    expect(sameUnit([{ label: 'owners', value: '1' }], [{ label: 'owners', value: '1' }])).toBe(false)
  })
  it('a protected origin name is no firm', () => {
    expect(originLabel('Aceite Campo de Calatrava PDO', 'Protected Denomination of Origin (PDO)')).toBe(true)
    expect(originLabel('Aceite de Jaén', 'Protected Designation of Origin (PGI)')).toBe(true)
    expect(originLabel('Almazara De Bornos SL', 'In their oil mill, they produce PDO Extra Virgin Olive Oil')).toBe(false)
  })
  it('a firm that describes another trade', () => {
    const item = 'supplier of olive oil'
    expect(otherTrade(item, 'TRUFASA', 'Specializes in the production and marketing of black truffles. Plantations are located in Castellón.')).toBe(true)
    expect(otherTrade(item, 'AXIS INNOVATE CONNECT THRIVE SL', 'Specialized in the production, packaging, and marketing of refined sunflower oil fortified with vitamin A.')).toBe(true)
    expect(otherTrade(item, 'Olinexo Alcaraz', 'Largest distributor of Organic Extra Virgin Olive Oil (EVOO) in Castilla-La Mancha.')).toBe(false)
    expect(otherTrade(item, 'Aceites Padilla', 'Productores de aceite de oliva virgen extra en Jaén desde 1950.')).toBe(false)
    // a page that said nothing, or too little, is not another trade
    expect(otherTrade(item, 'Almazaras de la Subbética S.L.', 'Full Ranking for 2019. No specific information on price, quality, export experience, or contact information is given.')).toBe(false)
    expect(otherTrade(item, 'Aceites Abril', 'N/A')).toBe(false)
  })
})

describe('a sentence that prices the asked day (it10 12-25: «На 10 января цена 1 694 ₽» in a December 28 row)', () => {
  it('gives that day\'s price, only from a sentence of asked days', () => {
    const jan10 = { from: '01-10', to: '01-10', text: '10 января' }
    expect(askedDayPrice('Рейс 28 декабря Пн, без пересадок, 1 ч 50 мин, цена 1 194 ₽. На 10 января цена 1 694 ₽.', jan10)).toEqual({ price: '1 694 ₽', said: 'На 10 января цена 1 694 ₽.' })
    expect(askedDayPrice('Рейс 28 декабря Пн, цена 1 194 ₽.', jan10)).toBeUndefined()
    expect(askedDayPrice('С 28 декабря по 10 января от 1 194 ₽.', jan10)).toBeUndefined()
    expect(askedDayPrice('На 10 января мест нет.', jan10)).toBeUndefined()
  })
})

describe('a firm search keeps the request\'s own "that …" ask (it10 12-25: no condition, seven firms "met every condition")', () => {
  it('takes the clause when the plan gave none', () => {
    const d = 'Keep looking for suppliers of cold-pressed olive oil in Spain that export in bulk to the US'
    expect(firmMust('business', [], d)).toEqual(['export in bulk to the US'])
    // a condition cut out of the clause is the clause (it15 12-30: "export" lost "in bulk to the US")
    expect(firmMust('business', ['export to US'], d)).toEqual(['export in bulk to the US'])
    expect(firmMust('business', ['cold-pressed', 'export'], d)).toEqual(['cold-pressed', 'export in bulk to the US'])
    expect(firmMust('business', ['organic', 'FDA registered'], d)).toEqual(['organic', 'FDA registered'])
    expect(firmMust('business', ['опт'], 'Найди поставщиков сыра в Казани, которые работают с ресторанами')).toEqual(['опт'])
    expect(firmMust('offer', [], d)).toEqual([])
    expect(firmMust('business', [], 'Найди поставщиков сыра в Казани, которые работают с ресторанами')).toEqual(['работают с ресторанами'])
  })
})

describe('a name of codes only says nothing of what it is (it10 12-25: transistors as a bike)', () => {
  it('codes and numbers, not words', () => {
    expect(wordless('ГТ703 ГТ705 КТ602Б ГТ402 1Т910АД')).toBe(true)
    expect(wordless('X-200 4/16')).toBe(true)
    expect(wordless('Stels 230')).toBe(false)
    expect(wordless('BMX 20')).toBe(false)
    expect(wordless('Горный велосипед PHILLIPS')).toBe(false)
  })
})

describe('a four-letter plan word in its other forms (it10 12-25)', () => {
  it('bike / bikes, шина / шины', () => {
    const plan = (item: string) => asPlan({ item, kinds: [item], places: [], must: [], resultKind: 'offer' }, { description: item, hours: 1, maxLeads: 0 })
    expect(aboutPlan('Bikes for sale in Manchester | Gumtree', plan('bike'))).toBe(true)
    expect(aboutPlan('Зимние шины R16', plan('шина'))).toBe(true)
    expect(aboutPlan('Щенки мальтипу', plan('велосипед'))).toBe(false)
  })
})

describe('a name with a word more in front is one ad (it11 12-25: «стелс 230 алюминиевый» twice)', () => {
  it('words within', () => {
    expect(wordsWithin('стелс 230 алюминиевый', 'велосипед стелс 230 алюминиевый')).toBe(true)
    expect(wordsWithin('Stels 230', 'Stels Navigator 300')).toBe(false)
    expect(wordsWithin('230 26', 'стелс 230 26')).toBe(false)
  })
})

describe('a fare names a carrier, a time or a ticket; a denied day is no day (it11 12-25: Prosecco "closest" to tickets)', () => {
  it('fareLike', () => {
    expect(fareLike('Canella Prosecco DOC Extra Dry 200ml 11%')).toBe(false)
    expect(fareLike('Astoria Butterfly Prosecco Treviso Millesimato Veneto, Italy')).toBe(false)
    expect(fareLike('Рейс DP 6843 10 января')).toBe(true)
    expect(fareLike('DP-6843')).toBe(true)
    expect(fareLike('Ryanair')).toBe(true)
    expect(fareLike('TIA - MXP')).toBe(true)
    expect(fareLike('Departs 11:44, arrives 16:27')).toBe(true)
  })
  it('deniedDate', () => {
    const jan10 = requestChecks('билет на самолёт Москва — Казань на 10 января', ['10 января']).dates!
    expect(deniedDate('Указано расписание рейсов в декабре 2026 года, но не для 10 января', jan10)).toBe(true)
    expect(deniedDate('Летает в 10 января (в расписании указано)', jan10)).toBe(false)
  })
})

describe("a site's ruble sign read as the letter R (01-01 phone run 34: ufs-online «от 2 865 R (валюта не указана)»)", () => {
  it('a price after a number: roubles; the rand (R before the number) and other facts stay', async () => {
    const { readFacts } = await import('./prompts')
    expect(readFacts(['цена', 'вагон'], { цена: 'от 2 865 R', вагон: 'купе R' })).toEqual([
      { label: 'цена', value: 'от 2 865 ₽' },
      { label: 'вагон', value: 'купе R' },
    ])
    expect(readFacts(['price'], { price: 'R 2,865' })).toEqual([{ label: 'price', value: 'R 2,865' }])
    expect(readFacts(['price'], { price: '1 200 RUB' })).toEqual([{ label: 'price', value: '1 200 RUB' }])
  })
})

describe('run 13 01-02: the model\'s condition verdicts are no part of a result\'s description', () => {
  it('«Условие \'…\' соблюдается» sentences are taken out; the offer\'s own words stay', () => {
    expect(noVerdicts("Продаются б/у. Цена 2 500 ₽. Условие 'до 15 000 рублей' соблюдается. Условие 'от частных лиц' соблюдается по контексту объявления.")).toBe('Продаются б/у. Цена 2 500 ₽.')
    expect(noVerdicts('Used, $4,250. Condition "from private people" is not stated.')).toBe('Used, $4,250.')
    expect(noVerdicts('Коляска в хорошем состоянии, 9 800 ₽')).toBe('Коляска в хорошем состоянии, 9 800 ₽')
  })
})
