import { describe, expect, it } from 'vitest'
import { MemoryStore } from '../leads/memoryStore'
import { newRun, type Deps } from '../leads/pipeline'
import type { Prompt } from '../leads/prompts'
import { FindRunner, GOOD_FIT, searchPage } from './pipeline'
import type { TaskBrowse } from '../../browse/taskBrowse'

const OWNER = 'Find me tickets from Dubrovnik or Tivat on days December 26th through December 30th to any European city that are under 100 euro'

describe('a site window\'s fares meet the same checks (it2 12-24: US–Dubrovnik round trips at $660 kept for "under 100 euro")', () => {
  it('drops fares over the limit or of another route, keeps the route\'s fares, ranks a row that names no place last', async () => {
    let t = Date.UTC(2026, 11, 24, 18, 0)
    const store = new MemoryStore()
    const lead = (key: string, name: string, what: string, price: string, fit = 72) => ({
      key,
      runId: '',
      kind: 'business' as const,
      name,
      what,
      location: '',
      fit,
      why: '',
      url: 'https://fares.example/',
      contacts: [],
      people: [],
      sources: ['https://fares.example/'],
      query: 'trip',
      engine: 'fares.example',
      foundAt: t,
      facts: [
        { label: 'price', value: price },
        { label: 'departs', value: '26.12 6:40' },
      ],
    })
    const browse: TaskBrowse = {
      open: async () => {
        throw new Error('no pages here')
      },
      begin: async (run, s) => {
        await s.putLead({ ...lead('a', 'kayak.com: Dubrovnik → any European city', "Sat, Mar 20 - Thu, Mar 25 6:30 pm ORD Chicago O'Hare", '$660', 80), runId: run.id })
        await s.putLead({ ...lead('b', 'kiwi.com: Dubrovnik → Kraków 06:00', 'Dubrovnik DBV → Kraków KRK, Sat 26 Dec, Ryanair', '29 €'), runId: run.id })
        await s.putLead({ ...lead('c', 'kiwi.com: Dubrovnik → any European city 9:15', 'Ryanair 9:15 – 11:05, 1h 50m', '45 €'), runId: run.id })
        await s.putLead({ ...lead('d', 'kiwi.com: Tivat → Belgrade 14:00', 'Tivat TIV → Belgrade BEG, Jan 3', '60 €'), runId: run.id })
        // the same fare under another address is one fare
        await s.putLead({ ...lead('b2', 'kiwi.com: Dubrovnik → Kraków 06:00', 'Dubrovnik DBV → Kraków KRK, Sat 26 Dec, Ryanair', '29 €'), url: 'https://fares.example/?ref=2', runId: run.id })
        // a results page's row with airport codes only: its address names the search (it2: Kiwi's real fares)
        await s.putLead({
          ...lead('e', 'Ryanair: DBV→STN 10:05–12:00', 'kiwi.com · one way', '37 €'),
          url: 'https://www.kiwi.com/en/search/results/dubrovnik-croatia/anywhere/2026-12-27/no-return',
          facts: [
            { label: 'price', value: '37 €' },
            { label: 'flight', value: 'DBV→STN 27.12 10:05–12:00, 2h 55m' },
          ],
          runId: run.id,
        })
        // one flight by its times seen again at a near price under another address takes that price (it9 12-25)
        await s.putLead({
          ...lead('e2', 'Ryanair: DBV→STN 10:05–12:00', 'kiwi.com · one way', '38 €'),
          url: 'https://www.kiwi.com/en/search/results/dubrovnik-croatia/anywhere/2026-12-27/no-return?sortBy=duration',
          facts: [
            { label: 'price', value: '38 €' },
            { label: 'flight', value: 'DBV→STN 27.12 10:05–12:00, 2h 55m' },
          ],
          runId: run.id,
        })
        // a row with no day of its own: the day is open, not met (12-30 phone run 14: raspisanija.ru)
        await s.putLead({
          ...lead('f', 'kiwi.com: Dubrovnik → Kraków 08:00', 'Dubrovnik DBV → Kraków KRK, Ryanair', '31 €'),
          facts: [
            { label: 'price', value: '31 €' },
            { label: 'route', value: 'Dubrovnik → Kraków 08:00–10:10' },
          ],
          runId: run.id,
        })
        // the ticket sites' own searches count (12-28: a tyre task with 29 shop offers said "Searches: 0, pages read: 0")
        return { queries: 2, pages: 2 }
      },
      end: async () => undefined,
    }
    const llm = async (p: Prompt): Promise<unknown> => {
      if (p.system.startsWith('You plan a long web search')) {
        return { goal: OWNER, item: 'flight', kinds: ['airline fare'], must: ['under 100 euro'], places: ['Dubrovnik', 'Tivat'], fields: ['price'], languages: ['en'], resultKind: 'offer' }
      }
      if (p.system.startsWith('You plan web searches for a long search')) return { queries: [] }
      if (!p.schema) return '1. Ryanair Dubrovnik – Kraków 29 €.'
      return {}
    }
    const deps: Deps = {
      llm,
      search: async () => [],
      fetch: async () => {
        throw { message: 'HTTP 404' }
      },
      engines: ['duckduckgo'],
      store,
      now: () => t,
      sleep: async (ms) => {
        t += ms
      },
      browse,
    }
    const run = newRun({ description: OWNER, hours: 0.1, maxLeads: 0, mode: 'find' }, t)
    await store.putRun(run)
    const r = new FindRunner(deps, run.id)
    await r.plan()
    await r.loop(new AbortController().signal)
    const leads = await store.leads(run.id)
    const by = (k: string) => leads.find((l) => l.key === k)
    expect(by('a')).toBeUndefined()
    expect(by('b')?.fit).toBeGreaterThanOrEqual(GOOD_FIT)
    expect(by('c')!.fit).toBeLessThan(GOOD_FIT)
    expect(by('d')?.differs).toEqual(['December 26–30'])
    expect(by('f')?.unknown).toEqual(['December 26–30'])
    expect(by('f')!.fit).toBeLessThan(GOOD_FIT)
    expect(by('e')?.fit).toBeGreaterThanOrEqual(GOOD_FIT)
    expect(by('b2')).toBeUndefined()
    expect(by('e2')).toBeUndefined()
    expect(by('e')?.facts?.find((f) => f.label === 'price')?.value).toBe('38 €')
    expect(by('e')?.history?.[0]?.facts.find((f) => f.label === 'price')?.value).toBe('37 €')
    expect(store.events.some((e) => e.text.includes('over the price limit ($660)'))).toBe(true)
    const done = await store.getRun(run.id)
    expect(done!.stats.queries).toBeGreaterThanOrEqual(2)
    expect(done!.stats.pages).toBeGreaterThanOrEqual(2)
  })
})

describe('a site window\'s offers meet the market, part and code checks (it7 12-25: US eBay bikes and helmets for Manchester)', () => {
  it('drops another country\'s shop, an accessory and a child\'s bike; keeps the adult bike at home', async () => {
    let t = Date.UTC(2026, 11, 25, 1, 0)
    const store = new MemoryStore()
    const ask = "I'm looking for a bicycle, really cheap: an adult bike, used is fine, in Manchester, under £80."
    const lead = (key: string, name: string, url: string, price: string, location: string) => ({
      key,
      runId: '',
      kind: 'business' as const,
      name,
      what: '',
      location,
      fit: 80,
      why: '',
      url,
      contacts: [],
      people: [],
      sources: [url],
      query: 'adult bike shops',
      engine: 'ebay',
      foundAt: t,
      facts: [{ label: 'price', value: price }],
    })
    const browse: TaskBrowse = {
      open: async () => {
        throw new Error('no pages here')
      },
      begin: async (run, s) => {
        await s.putLead({ ...lead('us', 'Adult Bike Trek Burgandy color', 'https://www.ebay.com/itm/127376282639', '65 $', 'United States'), runId: run.id })
        await s.putLead({ ...lead('helmet', 'Retrospec Remi Adult Bike Helmet for Men & Women', 'https://www.ebay.co.uk/itm/1', '£25', 'Manchester'), runId: run.id })
        await s.putLead({ ...lead('kid', "Kids' bike 20 inch, boys", 'https://www.ebay.co.uk/itm/2', '£40', 'Salford'), runId: run.id })
        await s.putLead({ ...lead('ok', 'Carrera Subway adult hybrid bike, used', 'https://www.ebay.co.uk/itm/3', '£60', 'Manchester'), runId: run.id })
      },
      end: async () => undefined,
    }
    const llm = async (p: Prompt): Promise<unknown> => {
      if (p.system.startsWith('You plan a long web search')) {
        return { goal: ask, item: 'adult bike', kinds: ['used bike listing'], must: ['under £80', 'adult bike'], places: ['Manchester'], fields: ['price'], languages: ['en'], resultKind: 'offer' }
      }
      if (p.system.startsWith('You plan web searches for a long search')) return { queries: [] }
      if (!p.schema) return '1. Carrera £60.'
      return {}
    }
    const deps: Deps = {
      llm,
      search: async () => [],
      fetch: async () => {
        throw { message: 'HTTP 404' }
      },
      engines: ['duckduckgo'],
      store,
      now: () => t,
      sleep: async (ms) => {
        t += ms
      },
      browse,
    }
    const run = newRun({ description: ask, hours: 0.1, maxLeads: 0, mode: 'find' }, t)
    await store.putRun(run)
    const r = new FindRunner(deps, run.id)
    await r.plan()
    await r.loop(new AbortController().signal)
    const keys = (await store.leads(run.id)).map((l) => l.key)
    expect(keys).toEqual(['ok'])
    expect(store.events.some((e) => e.text.includes('a shop in another country (us)'))).toBe(true)
    expect(store.events.some((e) => e.text.includes('a part or an accessory'))).toBe(true)
  })
})

describe('a site window\'s fares home on a return trip (it7 12-25: a round trip answered with fares out only)', () => {
  it('keeps a fare home on the days back as the way back, drops one on another day', async () => {
    let t = Date.UTC(2026, 11, 25, 2, 0)
    const store = new MemoryStore()
    const ask = 'Find tickets from Dubrovnik or Tivat to Milan, going on December 27 or 28, 2026, and coming back on December 31, 2026 or January 1, 2027. Find me the best prices: under 200 € total.'
    const fare = (key: string, name: string, what: string, price: string) => ({
      key,
      runId: '',
      kind: 'business' as const,
      name,
      what,
      location: '',
      fit: 72,
      why: '',
      url: `https://fares.example/${key}`,
      contacts: [],
      people: [],
      sources: [`https://fares.example/${key}`],
      query: 'trip',
      engine: 'fares.example',
      foundAt: t,
      facts: [{ label: 'price', value: price }],
    })
    const browse: TaskBrowse = {
      open: async () => {
        throw new Error('no pages here')
      },
      begin: async (run, s) => {
        await s.putLead({ ...fare('out', 'Air Serbia: DBV→MXP', 'DBV→MXP Sun 27 Dec 15:05, 4h 45m', '€105'), runId: run.id })
        await s.putLead({ ...fare('back', 'Ryanair: BGY→DBV', 'BGY→DBV Thu 31 Dec 10:05, 1h 50m', '€60'), runId: run.id })
        await s.putLead({ ...fare('late', 'Ryanair: BGY→DBV', 'BGY→DBV Tue 5 Jan 10:05, 1h 50m', '€30'), runId: run.id })
        // a1's Kiwi round trip: both legs in one row, the price for both
        await s.putLead({
          ...fare('whole', 'Wizz / Wizz: DBV→MXP 07:00–08:30, MXP→DBV 19:10–20:40', 'kiwi.com · round trip', '€150'),
          facts: [
            { label: 'price', value: '€150' },
            { label: 'flight', value: 'DBV→MXP 27.12 07:00–08:30, 1h 30m' },
            { label: 'back', value: 'MXP→DBV 31.12 19:10–20:40, 1h 30m' },
          ],
          runId: run.id,
        })
      },
      end: async () => undefined,
    }
    const llm = async (p: Prompt): Promise<unknown> => {
      if (p.system.startsWith('You plan a long web search')) {
        return { goal: ask, item: 'flight', kinds: ['airline fare'], must: ['under 200 €'], places: ['Dubrovnik', 'Tivat', 'Milan'], fields: ['price'], languages: ['en'], resultKind: 'offer' }
      }
      if (p.system.startsWith('You plan web searches for a long search')) return { queries: [] }
      return {}
    }
    const deps: Deps = {
      llm,
      search: async () => [],
      fetch: async () => {
        throw { message: 'HTTP 404' }
      },
      engines: ['duckduckgo'],
      store,
      now: () => t,
      sleep: async (ms) => {
        t += ms
      },
      browse,
    }
    const run = newRun({ description: ask, hours: 0.1, maxLeads: 0, mode: 'find' }, t)
    await store.putRun(run)
    const r = new FindRunner(deps, run.id)
    await r.plan()
    const done = await r.loop(new AbortController().signal)
    const leads = await store.leads(run.id)
    expect(leads.find((l) => l.key === 'out')?.leg).toBeUndefined()
    expect(leads.find((l) => l.key === 'back')?.leg).toBe('back')
    expect(leads.find((l) => l.key === 'late')).toBeUndefined()
    expect(leads.find((l) => l.key === 'whole')?.leg).toBeUndefined()
    expect(leads.find((l) => l.key === 'whole')!.fit).toBeGreaterThanOrEqual(GOOD_FIT)
    expect(done.summary).toContain('Cheapest there and back')
  })
})

describe('a site window\'s row leaves open what it does not say (it8 12-25: WB\'s "велосипед горный" 3 000 ₽ as meeting «взрослый», a chain and a Bristol bike)', () => {
  it('keeps an open row below the fits, drops a component and another town\'s used bike', async () => {
    let t = Date.UTC(2026, 11, 25, 4, 0)
    const store = new MemoryStore()
    const ask = "I'm looking for a bicycle, really cheap: an adult bike, used is fine, in Manchester, under £80."
    const row = (key: string, name: string, price: string, location = '') => ({
      key, runId: '', kind: 'business' as const, name, what: '', location, fit: 80, why: '', url: `https://www.ebay.co.uk/itm/${key}`,
      contacts: [], people: [], sources: [], query: 'bike', engine: 'ebay', foundAt: t, facts: [{ label: 'price', value: price }],
    })
    const browse: TaskBrowse = {
      open: async () => {
        throw new Error('no pages here')
      },
      begin: async (run, s) => {
        await s.putLead({ ...row('mtb', 'Mountain bike 26 gears', '£30'), runId: run.id })
        await s.putLead({ ...row('adult', "Men's Adult Apollo Mountain Bike", '£18', 'Manchester'), runId: run.id })
        await s.putLead({ ...row('pads', '8 Pcs Disc Brake Pads for Mountain Bike Cycling', '£7.89'), runId: run.id })
        await s.putLead({ ...row('bristol', 'Apollo Slant Adult Mountain Bike Red - Bristol', '£20', 'Bristol'), runId: run.id })
        await s.putLead({ ...row('usa', 'Huffy Rock Creek 26 inch Adult Mountain Bike - 56301P7 (Blue)', '£68.61', 'from United States'), runId: run.id })
        await s.putLead({ ...row('israel', 'Unisex BMX MTB Racing Adult Mountain Bike', '£22.81', 'from Israel'), runId: run.id })
        await s.putLead({ ...row('frame', 'Carrera Hellcat 29 Large Adult Mountain bike frame', '£25.71'), runId: run.id })
        await s.putLead({ ...row('seat', 'Bike Buddy Adult Rated Passenger Seat - For 14mm Axles', '£52.25'), runId: run.id })
        await s.putLead({ ...row('auction', 'Used Adult Mountain Bike', '£38.21'), what: 'ebay.co.uk · used', runId: run.id })
        await s.putLead({ ...row('marple', 'Adult Puch Alu City Bike, used', '£60', 'Marple, Manchester'), what: 'used', runId: run.id })
      },
      end: async () => undefined,
    }
    const llm = async (p: Prompt): Promise<unknown> => {
      if (p.system.startsWith('You plan a long web search')) {
        return { goal: ask, item: 'bike', kinds: ['used bike listing'], must: ['under £80', 'adult bike'], places: ['Manchester'], fields: ['price'], languages: ['en'], resultKind: 'offer' }
      }
      if (p.system.startsWith('You plan web searches for a long search')) return { queries: [] }
      if (!p.schema) return '1. Apollo £18.'
      return {}
    }
    const deps: Deps = {
      llm, search: async () => [], fetch: async () => { throw { message: 'HTTP 404' } }, engines: ['duckduckgo'], store, now: () => t,
      sleep: async (ms) => { t += ms }, browse,
    }
    const run = newRun({ description: ask, hours: 0.1, maxLeads: 0, mode: 'find' }, t)
    await store.putRun(run)
    const r = new FindRunner(deps, run.id)
    await r.plan()
    await r.loop(new AbortController().signal)
    const leads = await store.leads(run.id)
    const by = (k: string) => leads.find((l) => l.key === k)
    expect(by('pads')).toBeUndefined()
    expect(by('bristol')).toBeUndefined()
    expect(by('adult')!.fit).toBeGreaterThanOrEqual(GOOD_FIT)
    expect(by('mtb')!.fit).toBeLessThan(GOOD_FIT)
    expect(by('mtb')!.unknown?.join(' ')).toMatch(/adult/)
    // sent from abroad, a part named last, a used one with no town (it8 12-25)
    expect(by('usa')).toBeUndefined()
    expect(by('israel')).toBeUndefined()
    expect(by('frame')).toBeUndefined()
    expect(by('seat')).toBeUndefined()
    expect(by('auction')!.fit).toBeLessThan(GOOD_FIT)
    expect(by('auction')!.unknown?.join(' ')).toMatch(/Manchester/)
    expect(by('marple')!.fit).toBeGreaterThanOrEqual(GOOD_FIT)
  })
})


describe('a search engine\'s results page is never a result (it8 12-25: online.yandex.com/search kept as a fare)', () => {
  it('knows results pages, not the engines\' shops and travel sites', () => {
    expect(searchPage('https://online.yandex.com/search?text=%2B%D0%BC%D0%B0%D1%80%D1%88%D1%80%D1%83%D1%82%D1%8B&lr=21206')).toBe(true)
    expect(searchPage('https://yandex.ru/search/?text=tickets')).toBe(true)
    expect(searchPage('https://market.yandex.ru/category/shiny-zimniye-205-55-r16')).toBe(false)
    expect(searchPage('https://travel.yandex.ru/avia/search/result/?fromId=c10')).toBe(false)
    expect(searchPage('https://www.kiwi.com/en/search/results/tivat/milan')).toBe(false)
  })
})

describe('a site window\'s row by its way of travel (12-31 phone run 17: aviasales flights «Подходят … (поездом)»)', () => {
  it('drops a flight from a flight site, leaves a row that names no way open, keeps a train', async () => {
    let t = Date.UTC(2026, 11, 31, 6, 40)
    const store = new MemoryStore()
    const ASK = 'Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле.'
    const row = (key: string, name: string, what: string, price: string, url: string) => ({
      key, runId: '', kind: 'business' as const, name, what, location: '', fit: 80, why: '', url, contacts: [], people: [], sources: [url],
      query: 'trip', engine: 'site', foundAt: t,
      facts: [{ label: 'price', value: price }, { label: 'route', value: `Москва → Казань ${what}` }],
    })
    const browse: TaskBrowse = {
      open: async () => {
        throw new Error('no pages here')
      },
      begin: async (run, s) => {
        await s.putLead({ ...row('air', 'chipfly.ru: с багажом 10 кг Ручная кладь → KZN 1 15:30–17:15', '01.01 15:30–17:15', '6 079 ₽', 'https://www.aviasales.ru/search/MOW0101KZN1'), runId: run.id })
        await s.putLead({ ...row('bare', 'tickets.example: Москва → Казань 00:20–13:27', '01.01 00:20–13:27', '1 700 ₽', 'https://tickets.example/moskva-kazan/'), runId: run.id })
        await s.putLead({ ...row('train', 'tutu.ru: 130Х Казанский вокзал Казань Пасс 00:20–13:27', '01.01 00:20–13:27', '1 716 ₽', 'https://www.tutu.ru/poezda/Moskva/Kazan/?date=01.01.2027'), runId: run.id })
        return { queries: 1, pages: 1 }
      },
      end: async () => undefined,
    }
    const llm = async (p: Prompt): Promise<unknown> => {
      if (p.system.startsWith('You plan a long web search')) {
        return { goal: ASK, item: 'поезд', kinds: ['поезд'], must: ['поездом', '1 января'], places: ['Москва', 'Казань'], fields: ['цена'], languages: ['ru'], resultKind: 'offer' }
      }
      if (p.system.startsWith('You plan web searches for a long search')) return { queries: [] }
      if (!p.schema) return '1. 130Х 1 716 ₽.'
      return {}
    }
    const deps: Deps = { llm, search: async () => [], fetch: async () => { throw { message: 'HTTP 404' } }, engines: ['duckduckgo'], store, now: () => t, sleep: async (ms) => { t += ms }, browse }
    const run = newRun({ description: ASK, hours: 0.1, maxLeads: 0, mode: 'find' }, t)
    await store.putRun(run)
    const r = new FindRunner(deps, run.id)
    await r.plan()
    await r.loop(new AbortController().signal)
    const leads = await store.leads(run.id)
    const by = (k: string) => leads.find((l) => l.key === k)
    expect((await store.getRun(run.id))?.profile?.checks?.mode?.want).toBe('rail')
    expect(by('air')).toBeUndefined()
    expect(store.events.some((e) => e.text.includes('skipped chipfly.ru') && e.text.includes('not поездом'))).toBe(true)
    expect(by('bare')?.unknown).toContain('поездом')
    expect(by('bare')!.fit).toBeLessThan(GOOD_FIT)
    expect(by('train')?.meets).toContain('поездом')
    expect(by('train')?.unknown).toBeUndefined()
  })
})
