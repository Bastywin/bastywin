import { describe, expect, it } from 'vitest'
import { requestQuery } from './find/prompts'
import { MemoryStore } from './leads/memoryStore'
import { newRun, urlKey, type Deps } from './leads/pipeline'
import type { Prompt } from './leads/prompts'
import type { Hit, Lead, LeadKind } from './leads/types'
import { FindRunner } from './find/pipeline'
import { checkPrice, priceLimit } from './find/conditions'
import { SCENARIOS, type Scenario } from './scenarios'
import { leadsTaskReply, isTaskRequest, taskHint, taskMessage, taskReply, type TaskRequest } from '../tasks'
import { suggestTemplate, templateById } from '../taskTemplates'
import { channelFor, leadsToWrite } from '../sales/writer'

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
type ListEntry = { name: string; website: string; location: string; note: string; facts: string[]; must: string[] }

function scriptedWeb(s: Scenario, list?: ListEntry[]) {
  const ru = s.lang === 'ru'
  const priced = Boolean(s.watch || s.expect.priceShare)
  // one fare under the request's own limit (or its alert price) and one over it
  const cap = s.alertBelow ?? priceLimit(s.request)?.max
  const low = cap ? Math.round(cap * 0.9) : 1000
  const high = cap ? Math.round(cap * 1.3) : 3000
  const cur = ru ? '₽' : '$'
  const pages: Record<string, string> = {
    'https://alpha.example/': `Alpha. ${s.request}. ${priced ? `${low} ${cur}` : ''} Phone +1 555 0101`,
    'https://beta.example/': `Beta. ${s.request}. ${priced ? `${high} ${cur}` : ''} Phone +1 555 0102`,
  }
  const hits: Hit[] = [
    { title: 'Alpha', url: 'https://alpha.example/', snippet: s.request },
    { title: 'Beta', url: 'https://beta.example/', snippet: s.request },
    { title: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Thing', snippet: '' },
    ...(list ? [{ title: `Лучшие модели 2026: рейтинг — ${s.request.slice(0, 60)}`, url: 'https://review.example/best', snippet: 'рейтинг и цены' }] : []),
  ]
  if (list) pages['https://review.example/best'] = `Рейтинг. ${list.map((e) => `${e.name}: ${e.note}`).join('. ')}. `.repeat(3)
  const sent: string[] = []
  const summaryLangs: string[] = []
  let t = Date.UTC(2026, 11, 22, 19, 10)
  const llm = async (p: Prompt): Promise<unknown> => {
    if (p.system.startsWith('You plan a long web search')) {
      return {
        goal: s.request,
        // a list test looks for Bosch dishwashers: the item is named by the condition, so it is not added again
        item: list ? 'Bosch' : ru ? 'вариант' : 'option',
        kinds: ru ? ['магазин', 'частный мастер'] : ['shop', 'local business'],
        must: list ? ['Bosch'] : [],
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
      return { kinds: lines.map((l) => (l.includes('wikipedia') ? 'noise' : l.includes('review.example') ? 'list' : 'one')), types: lines.map(() => 1) }
    }
    if (p.system.includes('The page lists, ranks or recommends')) return { entries: list ?? [] }
    if (p.system.includes('You read one web page and describe')) {
      const alpha = p.user.includes('alpha.example')
      return {
        single: true,
        type: 1,
        name: alpha ? 'Alpha' : 'Beta',
        what: ru ? 'подходящий вариант' : 'a matching option',
        location: ru ? 'Казань' : 'Denver',
        facts: [priced ? `${alpha ? low : high} ${cur}` : alpha ? '+1 555 0101' : '+1 555 0102'],
        must: list ? ['yes'] : [],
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
  return { deps, store, sent, summaryLangs, low, high, cur, setTime: (ms: number) => (t = ms), time: () => t }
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

describe('task test set: the Sales cases', () => {
  const sales = SCENARIOS.filter((x) => x.kind === 'leads')
  it('covers small businesses in Russia, Europe and elsewhere, half of them in Russian (owner 12-23)', () => {
    expect(sales.length).toBeGreaterThanOrEqual(12)
    expect(sales.filter((x) => x.lang === 'ru').length).toBeGreaterThanOrEqual(sales.length / 2 - 1)
    expect(new Set(sales.map((x) => x.id)).size).toBe(sales.length)
  })
  for (const s of sales) {
    it(`${s.id}: names what its buyer profile must show, and what a good lead is`, () => {
      expect(s.profileShows).toBeTruthy()
      expect(() => new RegExp(s.profileShows!, 'i')).not.toThrow()
      // the yardstick says who is NOT a buyer too: the seller's competitors
      expect(s.good).toMatch(/\bnot (clients|buyers|customers)\b/)
    })
  }
})

describe('task test set: everyday needs under the strict rules (owner 12-24: "treat them like real ... concrete pricing and the link")', () => {
  const strict = SCENARIOS.filter((x) => x.must)
  const lead = (kind: LeadKind, url: string): Lead => ({
    key: url, runId: 'r', kind, name: kind, what: '', location: '', fit: 50, why: '', url, people: [], sources: [url], query: '', foundAt: 0,
    contacts: kind === 'business' ? [{ type: 'email', value: 'info@a.example', source: url, confidence: 'page' }] : [],
  })

  it('is mostly Russian: clients, messages, group posts, cheap buys watched for a week, the owner\'s ticket task in both languages', () => {
    expect(strict.length).toBeGreaterThanOrEqual(12)
    expect(strict.filter((x) => x.lang === 'ru').length / strict.length).toBeGreaterThanOrEqual(0.75)
    expect(strict.filter((x) => x.write?.channel === 'post').length).toBeGreaterThanOrEqual(2)
    expect(strict.filter((x) => x.write && x.write.channel !== 'post').length).toBeGreaterThanOrEqual(2)
    expect(strict.filter((x) => x.id.endsWith('tickets-dbv-milan')).map((x) => x.lang).sort()).toEqual(['en', 'ru'])
    expect(strict.filter((x) => x.id.endsWith('bike-week')).every((x) => x.template === 'watch' && x.days === 7)).toBe(true)
  })

  it('writes trip dates relative to the run day, as people write them, so the ticket task never goes stale', async () => {
    const { dayPair } = await import('./scenarios')
    // the owner's own dates (out 26 or 27 December 2026, back 30 or 31) from the day he asked
    const asked = new Date(Date.UTC(2026, 11, 24))
    expect(dayPair(asked, 2, 'ru')).toBe('26 или 27 декабря 2026')
    expect(dayPair(asked, 6, 'ru')).toBe('30 или 31 декабря 2026')
    expect(dayPair(asked, 2, 'en')).toBe('December 26 or 27, 2026')
    expect(dayPair(asked, 6, 'en')).toBe('December 30 or 31, 2026')
    expect(dayPair(new Date(Date.UTC(2027, 0, 17)), 14, 'ru')).toBe('31 января или 1 февраля 2027')
    expect(dayPair(new Date(Date.UTC(2026, 11, 17)), 14, 'en')).toBe('December 31, 2026 or January 1, 2027')
    for (const s of strict.filter((x) => x.id.endsWith('tickets-dbv-milan'))) {
      expect(s.request).toContain(dayPair(new Date(), 2, s.lang))
      expect(s.request).toContain(dayPair(new Date(), 6, s.lang))
      // the budget for the whole trip is a condition next to the time limit (owner 11:25 CET)
      expect(s.request).toMatch(/(до|under) 200 €/)
      expect(s.must!.join(' ')).toMatch(/budget/)
    }
  })

  for (const s of strict) {
    it(`${s.id}: says what every result must show and what fails it${s.write ? `, and writes ${s.write.channel === 'post' ? 'posts for the groups' : 'messages to the leads'}` : ''}`, () => {
      expect(s.must!.length).toBeGreaterThan(0)
      expect(s.mustNot!.length).toBeGreaterThan(0)
      // a link to the one thing found is always asked for, and an invented price, contact or a general answer always fails
      expect(s.must!.join(' ')).toMatch(/link/)
      expect(s.mustNot!.join(' ')).toMatch(/invented|competitor/)
      expect(s.expect.minStrong).toBeGreaterThan(0)
      expect(s.expect.minStrong).toBeLessThanOrEqual(s.expect.minUseful)
      for (const c of s.covers ?? []) expect(() => new RegExp(c, 'i')).not.toThrow()
      if (s.kind === 'find') expect(s.expect.priceShare).toBeGreaterThanOrEqual(0.7)
      if (s.kind === 'leads' && !s.write?.kinds.includes('group')) expect(s.expect.contactShare).toBeGreaterThan(0)
      // a week asked for is a week of runs
      if (/недел|\bweek\b/i.test(s.request)) expect(s.days).toBe(7)
      if (!s.write) return
      expect(s.kind).toBe('leads')
      expect(s.write.minGood).toBeLessThanOrEqual(s.write.count)
      expect(s.write.rules.must.length).toBeGreaterThan(0)
      expect(s.write.rules.mustNot.join(' ')).toMatch(/spam/)
      expect(s.write.card.description).toBeTruthy()
      // the writer picks the leads the scenario asks for: posts go to the groups only
      const picked = leadsToWrite([lead('business', 'https://a.example/'), lead('group', 'https://vk.com/club1'), lead('person', 'https://forum.example/t/1')], {
        channel: s.write.channel,
        count: s.write.count,
        kinds: s.write.kinds,
      })
      if (s.write.channel === 'post') expect(picked.map((l) => channelFor(l, 'post'))).toEqual(['post'])
      else expect(picked.length).toBeGreaterThan(0)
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
      // over the request's own price limit, Beta goes (the code compares the price: owner 12-24)
      const limit = priceLimit(s.request)
      const priced = Boolean(s.watch || s.expect.priceShare)
      const fits = (price: number) => !priced || !limit || checkPrice(limit, `${price} ${w.cur}`) !== 'no'
      expect(results.map((l) => l.name).sort()).toEqual([...(fits(w.low) ? ['Alpha'] : []), ...(fits(w.high) ? ['Beta'] : [])])
      // searches: the request itself first for offers; a Russian request gets no English filler words
      const queries = w.sent.map((q) => q.split(':').slice(1).join(':'))
      expect(queries.length).toBeGreaterThan(0)
      if (planned.profile!.resultKind === 'offer') expect(queries).toContain(requestQuery(s.request))
      if (s.lang === 'ru') for (const q of queries) expect(q).not.toMatch(EN_FILLER)
      // the summary is in the request's language, once a day for daily tasks; a purchase's is written by code, with
      // the prices and links
      if (planned.profile!.resultKind === 'offer') {
        expect(w.summaryLangs.length).toBe(0)
        expect(/[а-яё]/i.test(done.summary ?? '')).toBe(s.lang === 'ru')
        expect(done.summary).toContain('https://alpha.example/')
      } else if (planned.profile!.resultKind === 'business') {
        // firms too: by code, each with its link
        expect(w.summaryLangs.length).toBe(0)
        expect(/[а-яё]/i.test(done.summary ?? '')).toBe(s.lang === 'ru')
        expect(done.summary).toMatch(/https?:\/\//)
      } else {
        expect(w.summaryLangs.length).toBe(s.days ?? 1)
        expect(new Set(w.summaryLangs)).toEqual(new Set([s.lang]))
      }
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

describe('a task whose searches get no answer (owner 12-23: a ticket task said "completed" at once)', () => {
  const tickets = SCENARIOS.find((x) => x.id === 'en-plumber')!
  const start = async (failFirst: number) => {
    const w = scriptedWeb(tickets)
    const search = w.deps.search
    let calls = 0
    w.deps.search = async (q, engine) => {
      if (++calls <= failFirst) throw new Error('Tor is not connected yet')
      return search(q, engine)
    }
    const run = newRun({ description: tickets.request, hours: 0.25, maxLeads: 0, mode: 'find' }, w.time())
    await w.store.putRun(run)
    const r = new FindRunner(w.deps, run.id)
    await r.plan()
    const t0 = w.time()
    const done = await r.loop(new AbortController().signal)
    return { w, done, minutes: (w.time() - t0) / 60_000, run }
  }

  it('is not "nothing left to search": it tries again until its time is up, then says search did not answer', async () => {
    const { done, minutes, w, run } = await start(Infinity)
    expect(done.status).toBe('done')
    expect(done.note).toBe('no_search')
    expect(minutes).toBeGreaterThanOrEqual(15)
    expect(await w.store.leads(run.id)).toHaveLength(0)
  })

  it('goes on normally once the connection is there', async () => {
    const { done, w, run } = await start(30)
    expect(done.note).not.toBe('no_search')
    expect((await w.store.leads(run.id)).map((l) => l.name).sort()).toEqual(['Alpha', 'Beta'])
  })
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

describe('a list page in a shopping task (the live suite: a "cheap dishwashers" article flooded the results)', () => {
  it('keeps only listed offers that meet the conditions and have a price, at most 8, with the price in its field', async () => {
    const s = SCENARIOS.find((x) => x.id === 'ru-buy-dishwasher')!
    const entry = (name: string, note: string, must: string, price = ''): ListEntry => ({ name, website: '', location: 'Казань', note, facts: [price], must: [must] })
    const list = [
      entry('Kuppersberg GLM 4575', 'узкая, 45 см, 24 990 ₽', 'no', '24 990 ₽'),
      entry('Bosch SPV2HKX1DR', 'встраиваемая, 45 см, тихая', 'yes'),
      ...Array.from({ length: 12 }, (_, i) => entry(`Bosch SPS${i + 10}`, `отдельностоящая, 45 см, от ${30 + i} 990 ₽`, 'yes')),
      entry('Bosch', 'общий раздел каталога, от 9 990 ₽', 'yes'),
    ]
    const w = scriptedWeb(s, list)
    const run = newRun({ description: s.request, hours: 0.25, maxLeads: 0, mode: 'find' }, w.time())
    await w.store.putRun(run)
    const r = new FindRunner(w.deps, run.id)
    await r.plan()
    await r.loop(new AbortController().signal)
    const fromList = (await w.store.leads(run.id)).filter((l) => l.key.startsWith('list:'))
    expect(fromList.some((l) => l.name.startsWith('Kuppersberg'))).toBe(false)
    expect(fromList.some((l) => l.name === 'Bosch SPV2HKX1DR')).toBe(false)
    // 'Bosch' alone is the plan's item itself: the catalogue's own page, not one offer
    expect(fromList.some((l) => l.name === 'Bosch')).toBe(false)
    expect(fromList.length).toBe(8)
    for (const l of fromList) {
      expect(l.facts![0].value).toMatch(/₽/)
      expect(l.meets).toEqual(expect.arrayContaining(['Bosch']))
    }
    expect(w.store.events.some((e) => e.text.includes('skipped Kuppersberg'))).toBe(true)
  })

  it('reads a price out of a note or a description when the price field is empty', async () => {
    const { moneyIn, withPrice } = await import('./find/prompts')
    expect(moneyIn('Летает ежедневно от 1 194 ₽')).toBe('от 1 194 ₽')
    expect(moneyIn('from $1,299 a night')).toBe('from $1,299')
    expect(moneyIn('15 000 руб. за курс')).toBe('15 000 руб.')
    expect(moneyIn('рейтинг 4,8, 120 отзывов')).toBeUndefined()
    expect(withPrice([{ label: 'цена', value: '' }, { label: 'авиакомпания', value: 'Победа' }], 'Летает ежедневно от 1 194 ₽')).toEqual([
      { label: 'цена', value: 'от 1 194 ₽' },
      { label: 'авиакомпания', value: 'Победа' },
    ])
    expect(withPrice([{ label: 'price', value: '$99' }], 'from $1,299')).toEqual([{ label: 'price', value: '$99' }])
  })
})

describe('Sales for a business that serves private people (the live suite: a salon got other salons as "clients")', () => {
  it('drops businesses like the seller from the buyers and from the leads', async () => {
    const { competitorText, cleanProfile } = await import('./leads/places')
    const kinds = ['салон красоты', 'nail studio', 'beauty salon', 'spa']
    expect(competitorText('Салон красоты DeVille', kinds)).toBe(true)
    expect(competitorText('local beauty salons', kinds)).toBe(true)
    expect(competitorText('SPA-центр «Лотос»', kinds)).toBe(true)
    expect(competitorText('свадебные агентства Казани', kinds)).toBe(false)
    expect(competitorText('hotels that need staff uniforms', ['uniform maker'])).toBe(false)
    const profile = cleanProfile(
      {
        offer: 'уход за лицом, маникюр, массаж',
        sellerWords: [],
        sellerKinds: kinds,
        summary: 'жители Казани и организации',
        buyerKind: 'both',
        segments: ['салоны красоты Казани', 'свадебные агентства', 'компании для корпоративных подарков'],
        roles: [],
        triggers: [],
        areas: ['Казань'],
        languages: ['ru'],
        keywords: [],
        exclude: [],
      },
      { description: 'У меня косметический салон в Казани', hours: 1, maxLeads: 0 }
    )
    expect(profile.segments).toEqual(['свадебные агентства', 'компании для корпоративных подарков'])
    // buyers by age, sex or income are not searchable (they turned into lists of the richest women)
    const { demographicSegment } = await import('./leads/places')
    expect(demographicSegment('женщины 25-55 лет')).toBe(true)
    expect(demographicSegment('женщины с высоким доходом')).toBe(true)
    expect(demographicSegment('high-income women')).toBe(true)
    expect(demographicSegment('люди, которые ищут мастера маникюра в Казани')).toBe(false)
    expect(demographicSegment('wedding agencies in Austin')).toBe(false)
    expect(demographicSegment('fitness clubs')).toBe(false)
    expect(demographicSegment('aged care facilities')).toBe(false)
    expect(demographicSegment('любители парного массажа')).toBe(false)
  })

  it('asks again in Russian when a Russian business gets an English buyer profile', async () => {
    const { LeadRunner } = await import('./leads/pipeline')
    const store = new MemoryStore()
    const systems: string[] = []
    const answer = (segments: string[]) => ({
      offer: 'x', sellerWords: [], sellerKinds: ['салон красоты'], summary: 's', buyerKind: 'both', segments,
      roles: [], triggers: [], areas: ['Казань'], languages: ['ru'], keywords: [], exclude: [],
    })
    const deps = {
      llm: async (p: Prompt) => {
        systems.push(p.system)
        return systems.length === 1 ? answer(['local beauty salons', 'wedding agencies']) : answer(['свадебные агентства', 'отели Казани'])
      },
      search: async () => [],
      fetch: async () => ({ title: '', content: '' }),
      engines: ['duckduckgo'],
      store,
      now: () => 0,
      sleep: async () => undefined,
    } as unknown as Deps
    const run = newRun({ description: 'У меня косметический салон в Казани: уход за лицом, маникюр, массаж. Нужно найти клиентов.', hours: 1, maxLeads: 0 }, 0)
    await store.putRun(run)
    const done = await new LeadRunner(deps, run.id).makeProfile()
    expect(systems).toHaveLength(2)
    expect(systems[0]).toMatch(/^Пиши все поля по-русски/)
    expect(systems[1]).toMatch(/^ВАЖНО/)
    // the Russian answer's organisations are kept (a salon's profile is then built the same way every time)
    expect(done.profile!.segments).toEqual(expect.arrayContaining(['свадебные агентства', 'отели Казани']))
    expect(done.profile!.segments.every((x) => /[А-Яа-яЁё]/.test(x))).toBe(true)
  })
})

describe('conditions a small model wrongly says "no" to (the live suite: Pobeda\'s own Moscow-Kazan page was "not Москва, Казань")', () => {
  it('drops conditions that only name a place, and doubts a "no" the text bears out, except about a limit', async () => {
    const { asPlan, doubtfulNo, placeOnly } = await import('./find/prompts')
    expect(placeOnly('Казань', ['Москва', 'Казань'])).toBe(true)
    expect(placeOnly('в Казани', ['Казань'])).toBe(true)
    expect(placeOnly('10 января', ['Москва', 'Казань'])).toBe(false)
    const plan = asPlan(
      { goal: 'билет', item: 'авиабилет', kinds: ['авиакомпании'], must: ['Москва', 'Казань', '10 января', 'в одну сторону'], places: ['Москва', 'Казань'], fields: ['цена'], resultKind: 'offer' },
      { description: 'билет Москва — Казань на 10 января', hours: 1, maxLeads: 0, mode: 'find' }
    )
    // an offer: the thing itself first, then the request's own conditions (places dropped)
    // a kind of thing ("авиабилет") is no condition (owner 12-24); the date is checked by code and written last
    expect(plan.must).toEqual(['в одну сторону', '10 января'])
    expect(doubtfulNo('10 января', 'Москва — Казань, 10 января, от 3 592 ₽')).toBe(true)
    expect(doubtfulNo('в одну сторону', 'Билеты в одну сторону от 1 194 ₽')).toBe(true)
    expect(doubtfulNo('10 января', 'Москва — Казань, 15 февраля')).toBe(false)
    expect(doubtfulNo('under 2000 rub per hour', 'Elite tutor, 5000 rub per hour')).toBe(false)
    expect(doubtfulNo('до 2000 рублей в час', 'занятие 3000 рублей в час')).toBe(false)
    expect(doubtfulNo('Bosch', 'Kuppersberg GLM 4575 узкая 45 см')).toBe(false)
  })
})

describe('the chat before a task (the Windows test: a flight watch from "+" was planned as the tutor task before it)', () => {
  it('leaves earlier tasks out of the background, and says the request decides', async () => {
    const { taskContext } = await import('../tasks')
    const { planPrompt } = await import('./find/prompts')
    expect(
      taskContext([
        { role: 'user', text: 'I live in Kazan' },
        { role: 'user', text: 'Task: Find a math tutor in Kazan · 15 min' },
        { role: 'assistant', text: 'Task started' },
        { role: 'user', text: 'Watch prices: a flight Moscow to Kazan · every day at 09:00 for 7 days (15 min each)' },
      ])
    ).toBe('I live in Kazan')
    const p = planPrompt({ description: 'a flight Moscow to Kazan', context: 'I live in Kazan', hours: 1, maxLeads: 0, mode: 'find' })
    expect(p.user).toContain('the request decides what to look for')
  })
})

describe('facts and the thing itself (the live suite: "price=price; condition=21,590", a Polestar as a used RAV4)', () => {
  it('reads facts by name, drops values that are only a field name, and makes the item an offer\'s first condition', async () => {
    const { readFacts, offerMust } = await import('./find/prompts')
    const fields = ['price', 'condition', 'mileage']
    expect(readFacts(fields, { price: '$21,590', condition: 'used', mileage: 'condition' })).toEqual([
      { label: 'price', value: '$21,590' },
      { label: 'condition', value: 'used' },
      { label: 'mileage', value: '' },
    ])
    expect(readFacts(fields, ['price', '21,590', 'unknown'])).toEqual([
      { label: 'price', value: '' },
      { label: 'condition', value: '21,590' },
      { label: 'mileage', value: '' },
    ])
    expect(offerMust('used Toyota RAV4', ['2019 or newer', 'under $22,000'])).toEqual(['used Toyota RAV4', '2019 or newer', 'under $22,000'])
    // "Bosch 45 см" alone would pass a Bosch fridge: the dishwasher goes first
    expect(offerMust('посудомоечная машина Bosch', ['Bosch 45 см', 'с доставкой'])).toEqual(['посудомоечная машина Bosch', 'Bosch 45 см', 'с доставкой'])
    expect(offerMust('Toyota RAV4', ['Toyota RAV4 2019 or newer'])).toEqual(['Toyota RAV4 2019 or newer'])
    expect(offerMust('', ['x'])).toEqual(['x'])
  })
})
