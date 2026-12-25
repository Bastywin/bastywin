import { describe, expect, it } from 'vitest'
import { anywhereIn, anywhereResults, departureResults, flightResults, kiwiAddress, startsBeside, transportOf, tripFlights, tripOf } from './trips'
import { countryOfSlug, kiwiDestinationsExtract, planSearches, type FlightResult } from './recipes/kiwi'
import { FixtureEngine, fixtureClock } from './__tests__/fixtureEngine'
import { Trace } from './trace'
import type { BrowseDeps } from './engine'
import type { FlightOffer } from './types'

const today = new Date(Date.UTC(2026, 11, 24, 9))

describe('a trip in any task: the route and date go into the sites', () => {
  it('reads the route (as named, and in English for Kiwi), the date and the transport', async () => {
    const llm = async () => ({ from: { name: 'Острава', city: 'Ostrava', country: 'Czechia' }, to: { name: 'Брно', city: 'Brno', country: 'Czechia' } })
    const t = await tripOf('нужен билет на автобус из Остравы в Брно на 25 декабря', [], today, llm)
    expect(t).toMatchObject({ from: 'Острава', to: 'Брно', fromEn: { city: 'Ostrava', country: 'Czechia' }, out: '2026-12-25', transport: 'bus', lang: 'ru' })
    // no model answer: the places the task's plan named
    const plain = await tripOf('flights from Ostrava to Brno on December 27, one way', ['Ostrava, Czechia', 'Brno'], today)
    expect(plain).toMatchObject({ from: 'Ostrava', to: 'Brno', out: '2026-12-27', back: undefined, transport: 'flight' })
  })

  it('two dates and no return named: round trip AND one way on each of those days', async () => {
    const t = await tripOf('cheap flights from Dubrovnik to Milan, December 26-30, under 100 euro', ['Dubrovnik', 'Milan'], today)
    expect(t).toMatchObject({ out: '2026-12-26', back: '2026-12-30', flexOut: true })
    const plan = planSearches({ from: [{ slug: 'dubrovnik-croatia', name: 'Dubrovnik', ru: 'Дубровник', codes: ['DBV'] }], to: [{ slug: 'milan-italy', name: 'Milan', ru: 'Милан', codes: ['MXP'] }], out: t!.out, back: t!.back, flexOut: true, nearby: false })
    const oneWay = plan.filter((s) => s.kind === 'out').map((s) => s.url.match(/\d{4}-\d{2}-\d{2}/)![0])
    expect([...new Set(oneWay)]).toEqual(['2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30'])
    // the first day also fastest first, the way back too (it7 12-25: the cheapest page had no nonstop)
    expect(plan.filter((s) => s.url.includes('sortBy=duration') && s.url.includes('/no-return')).map((s) => `${s.kind} ${s.url.match(/\d{4}-\d{2}-\d{2}/)![0]}`)).toEqual(['out 2026-12-26', 'back 2026-12-30'])
    expect(plan.some((s) => s.kind === 'round')).toBe(true)
    // a return named: a round trip, no extra days
    const r = await tripOf('flights Dubrovnik to Milan, out December 26, back December 30', ['Dubrovnik', 'Milan'], today)
    expect(r?.flexOut).toBeUndefined()
    const ow = await tripOf('flights Dubrovnik to Milan December 26-30, one way', ['Dubrovnik', 'Milan'], today)
    expect(ow).toMatchObject({ back: undefined })
    expect(ow?.flexOut).toBeUndefined()
  })

  it('a region, a country or "anywhere" as the destination: no place to type into a form, Kiwi\'s anywhere page', async () => {
    expect(anywhereIn('tickets from Dubrovnik or Tivat to any European city under 100 euro')).toEqual({ region: 'Europe' })
    expect(anywhereIn('fly anywhere in Europe next week')).toEqual({ region: 'Europe' })
    expect(anywhereIn('билеты из Тивата в любой город Европы до 100 евро')).toEqual({ region: 'Europe' })
    expect(anywhereIn('улететь из Тивата куда угодно 26 декабря')).toEqual({ region: undefined })
    expect(anywhereIn('билеты из Тивата в Милан')).toBeUndefined()
    const llm = async () => ({
      from: [
        { name: 'Dubrovnik', city: 'Dubrovnik', country: 'Croatia' },
        { name: 'Tivat', city: 'Tivat', country: 'Montenegro' },
      ],
      to: { name: 'any European city', city: '', country: '', kind: 'region' },
    })
    const t = await tripOf('tickets from Dubrovnik or Tivat to any European city under 100 euro, December 26-30', [], today, llm)
    expect(t).toMatchObject({ from: 'Dubrovnik', toKind: 'anywhere', region: 'Europe', fromMore: [{ name: 'Tivat', city: 'Tivat', country: 'Montenegro' }], maxPrice: 100, currency: 'eur', out: '2026-12-26', back: '2026-12-30', flexOut: true })
    // the model calling "any European city" a place does not make it one
    const odd = await tripOf('tickets from Dubrovnik to any European city on December 26', [], today, async () => ({ from: [{ name: 'Dubrovnik', city: 'Dubrovnik', country: 'Croatia' }], to: { name: 'any European city', city: 'any European city', country: '', kind: 'place' } }))
    expect(odd).toMatchObject({ toKind: 'anywhere', region: 'Europe' })
    // a named city with "any" elsewhere in the request stays one place
    const one = await tripOf('flights from Ostrava to Brno on December 27, any airport there will do', [], today, async () => ({ from: [{ name: 'Ostrava', city: 'Ostrava', country: 'Czechia' }], to: { name: 'Brno', city: 'Brno', country: 'Czechia', kind: 'place' } }))
    expect(one).toMatchObject({ to: 'Brno', toKind: 'place' })
    // a country: its own address on Kiwi
    const c = await tripOf('flights from Tivat to Italy on December 27', [], today, async () => ({ from: [{ name: 'Tivat', city: 'Tivat', country: 'Montenegro' }], to: { name: 'Italy', city: '', country: 'Italy', kind: 'country' } }))
    expect(c).toMatchObject({ toKind: 'country', toEn: { country: 'Italy' } })
    // no model answer: the plan's start, anywhere
    expect(await tripOf('билеты из Тивата куда угодно 26 декабря', ['Тиват'], today)).toMatchObject({ from: 'Тиват', toKind: 'anywhere' })
  })

  it('a trip without English names still goes to Kiwi when Kiwi knows the places, the way back included (it7 12-25)', async () => {
    // the model named the places but gave no English city: Kiwi was never opened ("kiwi.com: 0 fares kept" in 1 ms)
    const ask = await tripOf('tickets from Dubrovnik to Milan, out Dec 27, back Dec 31, under 200 € total', [], today, async () => ({ from: [{ name: 'Dubrovnik' }], to: { name: 'Milan', kind: 'place' } }))
    expect(ask).toMatchObject({ from: 'Dubrovnik', to: 'Milan', back: '2026-12-31' })
    expect(ask!.fromEn).toBeUndefined()
    const engine = new FixtureEngine([])
    const deps: BrowseDeps = { engine, trace: new Trace(), interactive: false, routes: { first: async () => 'direct', afterTor: async () => false }, ...fixtureClock() }
    const r = await tripFlights(deps, ask!)
    expect(r.result?.trip).toMatchObject({ from: [{ slug: 'dubrovnik-croatia' }], to: [{ slug: 'milan-italy' }], back: '2026-12-31' })
    const urls = planSearches(r.result!.trip).map((s) => s.url)
    expect(urls).toEqual(expect.arrayContaining([
      expect.stringContaining('/search/results/dubrovnik-croatia/milan-italy/2026-12-27/2026-12-31'),
      expect.stringContaining('/search/results/milan-italy/dubrovnik-croatia/2026-12-31/no-return'),
      expect.stringContaining('/search/results/milan-italy/tivat-montenegro/2026-12-31/no-return'),
    ]))
    expect(kiwiAddress('Милан')?.slug).toBe('milan-italy')
    // a place Kiwi does not know and no English name: not searched, and said
    const odd = await tripFlights(deps, { ...ask!, to: 'Zzyzx' })
    expect(odd).toEqual({ results: [], note: 'not searched: no Kiwi address for "Zzyzx"' })
  })

  it('Kiwi\'s destination grid: each destination with its price is one result, the region\'s countries and the budget only', async () => {
    expect(countryOfSlug('barcelona-spain')).toBe('spain')
    expect(countryOfSlug('sarajevo-bosnia-and-herzegovina')).toBe('bosnia-and-herzegovina')
    expect(countryOfSlug('dubai-united-arab-emirates')).toBeUndefined()
    // the real grid of 12-24 (rendered for "anywhere"; served here for Europe's grid too)
    const engine = new FixtureEngine([{ match: (u) => u.includes('/search/tiles/dubrovnik-croatia/'), file: 'task-kiwi-anywhere.html' }])
    const trace = new Trace()
    const deps: BrowseDeps = { engine, trace, interactive: false, routes: { first: async () => 'direct', afterTor: async () => false }, ...fixtureClock() }
    const ask = await tripOf('tickets from Dubrovnik or Tivat to any European city under 200 euro on December 26', [], today, async () => ({
      from: [
        { name: 'Dubrovnik', city: 'Dubrovnik', country: 'Croatia' },
        { name: 'Tivat', city: 'Tivat', country: 'Montenegro' },
      ],
      to: { name: 'any European city', kind: 'region' },
    }))
    const r = await tripFlights(deps, ask!)
    // both starting places asked on Europe's grid (Tivat's has no saved page here: it does not open); never Kiwi's
    // result page for "anywhere", which takes one place only ("A departure and a destination must be filled in")
    const opened = engine.opened.map((o) => o.url)
    expect(opened).toEqual(expect.arrayContaining([expect.stringContaining('/search/tiles/dubrovnik-croatia/europe/2026-12-26/no-return'), expect.stringContaining('/search/tiles/tivat-montenegro/europe/2026-12-26/no-return')]))
    expect(opened.some((u) => u.includes('/search/results/'))).toBe(false)
    // Tel Aviv is outside Europe, 22 places over 200 €; the card's name and its own search link
    expect(r.results.map((k) => [k.name, k.facts[0].value])).toEqual([
      ['Dubrovnik → Zagreb, Croatia', '86 €'],
      ['Dubrovnik → Split, Croatia', '118 €'],
      ['Dubrovnik → Barcelona, Spain', '139 €'],
      ['Dubrovnik → Rome, Italy', '181 €'],
      ['Dubrovnik → Milan, Italy', '184 €'],
      ['Dubrovnik → Kraków, Poland', '195 €'],
      ['Dubrovnik → Warsaw, Poland', '198 €'],
    ])
    expect(r.results[2]).toMatchObject({ url: 'https://www.kiwi.com/en/search/results/dubrovnik-croatia/barcelona-spain/2026-12-26/no-return', what: 'kiwi.com · one way, the lowest price for the day', why: '' })
    expect(r.results[2].facts[1]).toEqual({ label: 'flight', value: 'Dubrovnik → Barcelona, Spain 26.12' })
    // a page Kiwi does not show is said, and Kiwi is not asked again in that run (as for any two places)
    expect(r.note).toBe('7 destinations, 1 outside Europe, 22 over 200; blocked: could not open: net::ERR_TIMED_OUT')
    // the page's own links to its search are not destinations
    const doc = new DOMParser().parseFromString('<a href="/en/search/results/dubrovnik-croatia/anywhere/2026-12-26/no-return">Anywhere from 20 €</a>', 'text/html')
    expect(kiwiDestinationsExtract(doc).items).toEqual([])
  })

  it('no date or no trip: nothing to type in, the search alone answers', async () => {
    expect(await tripOf('билет на автобус из Остравы в Брно', ['Острава', 'Брно'], today)).toBeUndefined()
    expect(await tripOf('найди настройщика пианино в Брно на завтра', ['Брно'], today)).toBeUndefined()
    expect(await tripOf('репетитор - математика на завтра', [], today, async () => ({ from: { name: 'репетитор', city: 'x', country: 'y' }, to: { name: 'математика', city: 'x', country: 'y' } }))).toBeUndefined()
    // the model answered in English for a Russian request: the plan's names for the site forms, its English for Kiwi
    const en = await tripOf('поезд из Остравы в Брно 27 декабря', ['Острава', 'Брно'], today, async () => ({ from: { name: 'Ostrava', city: 'Ostrava', country: 'Czechia' }, to: { name: 'Brno', city: 'Brno', country: 'Czechia' } }))
    expect(en).toMatchObject({ from: 'Острава', to: 'Брно', fromEn: { city: 'Ostrava' }, transport: 'train' })
    expect(transportOf('поезд или автобус')).toBe('bus')
    expect(transportOf('tickets Ostrava Brno')).toBe('any')
  })

  it('a row from a nearby airport says which and how far by land (12-25, it8 dbv-milan)', () => {
    const leg = (from: string, to: string) => ({ dep: '19:10', arr: '23:00', depAt: '2026-12-27T19:10', duration: '3h 50m', minutes: 230, stops: 0, via: [], from, to, carriers: ['Air Serbia'] })
    const near = { place: 'Podgorica (TGD)', placeRu: 'Подгорица (TGD)', text: 'about 3 h by car or bus to Dubrovnik (165 km, border)', textRu: 'около 3 ч на машине или автобусе до Дубровника (165 км, граница)' }
    const o = (from: string, to: string, price: number): FlightOffer => ({ site: 'kiwi.com', url: `https://www.kiwi.com/x/${from}`, price, currency: 'EUR', legs: [leg(from, to)], selfTransfer: false, search: 'one way' })
    const trip = { from: [], to: [], out: '2026-12-27', back: '2026-12-31' }
    const opt = { price: 135, currency: 'EUR', out: o('TGD', 'BGY', 80), back: o('MXP', 'TGD', 55), separate: true, openJaw: false, ground: [near.text], groundRu: [near.textRu], meets: true, misses: [], named: false, nearby: [near] }
    const r: FlightResult = { trip, options: [opt], oneWay: [], searched: [], blocked: [], checkedAt: 0 }
    expect(flightResults(r, 'en')[0].facts).toContainEqual({ label: 'ground', value: 'Podgorica (TGD): about 3 h by car or bus to Dubrovnik (165 km, border)' })
    expect(flightResults(r, 'ru')[0].facts).toContainEqual({ label: 'наземный путь', value: 'Подгорица (TGD): около 3 ч на машине или автобусе до Дубровника (165 км, граница)' })
    const named = flightResults({ ...r, options: [{ ...opt, nearby: undefined, named: true }] }, 'en')[0]
    expect(named.facts?.some((f) => f.label === 'ground')).toBe(false)
    const ow = flightResults({ ...r, trip: { ...trip, back: undefined }, options: [], oneWay: [{ ...o('TGD', 'BGY', 80), nearby: near }] }, 'en')[0]
    expect(ow.facts).toContainEqual({ label: 'ground', value: 'Podgorica (TGD): about 3 h by car or bus to Dubrovnik (165 km, border)' })
  })

  it('every fare and every departure is its own result, cheapest first', () => {
    const offer = (price: number, dep: string): FlightOffer => ({
      site: 'kiwi.com',
      url: `https://www.kiwi.com/en/search/results/ostrava-czechia/brno-czechia/2026-12-27/no-return?sortBy=price#${dep}`,
      price,
      currency: 'eur',
      legs: [{ dep, arr: '11:00', depAt: `2026-12-27T${dep}`, duration: '1h', minutes: 60, stops: 0, via: [], from: 'OSR', to: 'BRQ', carriers: ['Air X'] }],
      selfTransfer: false,
      search: 'one way',
    })
    const r: FlightResult = { trip: { from: [], to: [], out: '2026-12-27' }, options: [], oneWay: [offer(40, '07:00'), offer(55, '09:30')], searched: [], blocked: [], checkedAt: 0 }
    const list = flightResults(r, 'en')
    expect(list.map((x) => [x.name, x.facts?.[0].value, x.fit])).toEqual([
      ['Air X: OSR→BRQ 07:00–11:00', '40 €', 85],
      ['Air X: OSR→BRQ 09:30–11:00', '55 €', 84],
    ])
    expect(list.every((x) => x.key.startsWith('trip:'))).toBe(true)
    // (it7 12-25 NYC -> Miami) 20 cheap 1-stop fares of 7-27 h and two dearer 3 h nonstops: the nonstops are kept too
    const slow = (price: number, i: number): FlightOffer => ({ ...offer(price, `0${i % 10}:${10 + i}`), legs: [{ ...offer(price, '07:00').legs[0], dep: `0${i % 10}:${10 + i}`, minutes: 420 + i * 60, stops: 1, carriers: ['Frontier'] }] })
    const fast = (price: number, dep: string): FlightOffer => ({ ...offer(price, dep), legs: [{ ...offer(price, dep).legs[0], minutes: 185, carriers: ['Delta'] }] })
    const many = [...Array.from({ length: 20 }, (_, i) => slow(105 + i, i)), fast(180, '08:00'), fast(195, '12:00')].sort((a, b) => a.price - b.price)
    const kept = flightResults({ ...r, oneWay: many }, 'en')
    expect(kept).toHaveLength(15)
    expect(kept.filter((x) => x.name.startsWith('Delta')).map((x) => x.facts?.[0].value)).toEqual(['180 €', '195 €'])
    expect(kept[0].facts?.[0].value).toBe('105 €')
    const d = departureResults(
      [
        { site: 'bus.example', url: 'https://bus.example/r', date: '2026-12-25', dep: '06:40', arr: '09:05', price: 12, currency: 'EUR', priceText: '12 €', text: 'Острава ÚAN 06:40 → Брно 09:05 RegioJet 12 €', route: 'Острава ÚAN → Брно RegioJet' },
        { site: 'bus.example', url: 'https://bus.example/r', dep: '10:15', arr: '12:40', price: 9, currency: 'EUR', priceText: '9 €', text: 'Острава 10:15 → Брно 12:40 FlixBus 9 €', route: 'Острава → Брно FlixBus' },
        { site: 'bus.example', url: 'https://bus.example/r', date: '2026-12-25', text: 'no time, no price', route: '' },
      ],
      'ru'
    )
    // named and dated from the row; a row with no date of its own gets no date fact (never the asked day)
    expect(d.map((x) => [x.name, x.fit, x.facts?.[1]])).toEqual([
      ['bus.example: Острава ÚAN → Брно RegioJet 06:40–09:05', 72, { label: 'рейс', value: 'Острава ÚAN → Брно RegioJet 25.12 06:40–09:05' }],
      ['bus.example: Острава → Брно FlixBus 10:15–12:40', 70, { label: 'маршрут', value: 'Острава → Брно FlixBus 10:15–12:40' }],
    ])
  })
})

describe('it8 trip readings (12-25)', () => {
  it('«поездка» is a trip, not a train; Russian word edges work', () => {
    expect(transportOf('Посмотри разные способы собрать эту поездку: Дубровник — Милан')).toBe('any')
    expect(transportOf('поездом из Москвы в Казань')).toBe('train')
    expect(transportOf('билеты ж/д Москва Казань')).toBe('train')
    expect(transportOf('ближайший рейс до Милана')).toBe('flight')
    expect(transportOf('trains from Milan to Rome')).toBe('train')
  })
  it('a start joined by "or" is kept even when the model leaves it out', () => {
    expect(startsBeside('Flights from Dubrovnik or Tivat to any European city under 100 €', 'Dubrovnik')).toEqual(['Tivat'])
    expect(startsBeside('Билеты из Дубровника или Тивата в любой город Европы', 'Дубровник')).toEqual(['Тивата'])
    expect(startsBeside('from Dubrovnik to Milan or Rome', 'Dubrovnik')).toEqual([])
  })
  it('any-city rows say the time and airline when the card shows them', () => {
    const row = anywhereResults([{ name: 'Dublin', price: 42, currency: 'EUR', date: '2026-12-27', url: 'https://www.kiwi.com/en/search/results/dubrovnik-croatia/dublin-ireland/2026-12-27/no-return', from: 'Dubrovnik', carriers: ['Ryanair'], dep: '07:05', arr: '09:40' }], 'Europe', 'en')[0]
    expect(row.facts).toContainEqual({ label: 'flight', value: 'Dubrovnik → Dublin 27.12 07:05–09:40 · Ryanair' })
  })
})
