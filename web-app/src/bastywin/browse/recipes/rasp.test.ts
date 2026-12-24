import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { FixtureEngine, fixtureClock } from '../__tests__/fixtureEngine'
import { Trace } from '../trace'
import type { BrowseDeps } from '../engine'
import { raspCountry, raspExtract, raspTrips, raspUrl, searchRasp, type RaspSearch } from './rasp'
import { raspPlan, raspResults, type TripAsk } from '../trips'

/** Real results pages rendered 2026-12-24 (see each file's note), trimmed; the human check is made up. */
const page = (name: string) => new DOMParser().parseFromString(readFileSync(join(__dirname, '..', 'fixtures', name), 'utf8'), 'text/html')
const deps = (engine: FixtureEngine, trace = new Trace()): BrowseDeps => ({ engine, trace, interactive: false, routes: { first: async () => 'direct', afterTor: async () => false }, ...fixtureClock() })
const search = (kind: RaspSearch['kind'], from: string, to: string, day: string): RaspSearch => ({ kind, from, to, day, url: raspUrl(kind, from, to, day) })
const ask = (o: Partial<TripAsk>): TripAsk => ({ from: 'Москва', to: 'Казань', fromEn: { city: 'Moscow', country: 'Russia' }, toEn: { city: 'Kazan', country: 'Russia' }, out: '2027-01-10', transport: 'any', lang: 'ru', toKind: 'place', ...o })

describe('Yandex Schedules (rasp.yandex.ru): trips inside Russia and its neighbours, read by address', () => {
  it('plans a search per kind of transport and day, in the person\'s own words when Cyrillic, only for its countries', () => {
    expect(raspCountry('Russia')).toBe(true)
    expect(raspCountry('Republic of Belarus')).toBe(true)
    expect(raspCountry('Czechia')).toBe(false)
    // "any" transport: plane, train and bus
    const any = raspPlan(ask({}))
    expect(any.map((s) => [s.kind, s.from, s.to, s.day])).toEqual([
      ['plane', 'Москва', 'Казань', '2027-01-10'],
      ['train', 'Москва', 'Казань', '2027-01-10'],
      ['bus', 'Москва', 'Казань', '2027-01-10'],
    ])
    expect(any[0].url).toBe('https://rasp.yandex.ru/search/plane/?fromName=%D0%9C%D0%BE%D1%81%D0%BA%D0%B2%D0%B0&toName=%D0%9A%D0%B0%D0%B7%D0%B0%D0%BD%D1%8C&when=2027-01-10')
    // typed in Latin letters: the English city (rasp takes "Moscow"); a flight is the plane page only
    expect(raspPlan(ask({ from: 'Moscow', to: 'Kazan', transport: 'flight', lang: 'en' })).map((s) => s.url)).toEqual(['https://rasp.yandex.ru/search/plane/?fromName=Moscow&toName=Kazan&when=2027-01-10'])
    // a return day: the same kinds the other way on that day
    const back = raspPlan(ask({ from: 'Минск', to: 'Гродно', fromEn: { city: 'Minsk', country: 'Belarus' }, toEn: { city: 'Grodno', country: 'Belarus' }, out: '2026-12-27', back: '2026-12-30', transport: 'train' }))
    expect(back.map((s) => [s.kind, s.from, s.to, s.day])).toEqual([
      ['train', 'Минск', 'Гродно', '2026-12-27'],
      ['train', 'Гродно', 'Минск', '2026-12-30'],
    ])
    // a range of days with no return named: each day, at most 6 searches in all
    expect(raspPlan(ask({ out: '2027-01-10', back: '2027-01-14', flexOut: true })).map((s) => s.day)).toEqual(['2027-01-10', '2027-01-10', '2027-01-10', '2027-01-11', '2027-01-11', '2027-01-11'])
    // not its countries, no English names, or no one place to go to: nothing
    expect(raspPlan(ask({ from: 'Острава', to: 'Брно', fromEn: { city: 'Ostrava', country: 'Czechia' }, toEn: { city: 'Brno', country: 'Czechia' } }))).toEqual([])
    expect(raspPlan(ask({ fromEn: undefined }))).toEqual([])
    expect(raspPlan(ask({ toKind: 'anywhere', toEn: undefined }))).toEqual([])
  })

  it('reads a plane page: number, carrier, model, day, times, airports, time on the way, price, the link to buy', () => {
    const s = search('plane', 'Москва', 'Казань', '2027-01-10')
    const p = raspExtract(page('rasp-plane-moscow-kazan.html'))
    expect(p.rows).toHaveLength(5)
    expect(p.empty).toBe(false)
    expect(p.day).toBe('10 янв., вс')
    expect(p.rows[0]).toMatchObject({ number: 'DP 6843', carrier: 'Победа', model: 'Boeing 737-800', date: '10 янв.', dep: '07:05', arr: '08:45', from: 'Шереметьево', to: 'Казань', duration: '1 ч 40 мин' })
    const t = raspTrips(p, s)
    expect(t.map((x) => [x.number, x.date, x.dep, x.arrDate, x.arr, x.price, x.currency])).toEqual([
      ['DP 6843', '2027-01-10', '07:05', '2027-01-10', '08:45', 1694, 'RUB'],
      ['DP 6841', '2027-01-10', '07:30', '2027-01-10', '09:10', 3211, 'RUB'],
      ['SU 1276', '2027-01-10', '08:50', '2027-01-10', '10:30', 4537, 'RUB'],
      ['SU 1284', '2027-01-10', '09:25', '2027-01-10', '11:00', 4537, 'RUB'],
      ['FV 6199', '2027-01-10', '10:10', '2027-01-10', '12:00', 4537, 'RUB'],
    ])
    expect(t[0].route).toBe('Москва — Казань')
    expect(t[0].url).toMatch(/^https:\/\/travel\.yandex\.ru\/avia\/order\/\?forward=DP\+6843/)
    const k = raspResults(t, 'ru')[0]
    expect(k).toMatchObject({ name: 'DP 6843 Победа: Шереметьево → Казань', what: 'rasp.yandex.ru · самолёт · Москва — Казань · Boeing 737-800', fit: 85, why: '', url: t[0].url })
    expect(k.key.startsWith('trip:rasp|plane|DP 6843|2027-01-10|07:05|')).toBe(true)
    expect(k.facts).toEqual([
      { label: 'цена', value: '1694 ₽' },
      { label: 'отправление', value: '10.01 07:05, Шереметьево' },
      { label: 'прибытие', value: '10.01 08:45, Казань' },
      { label: 'в пути', value: '1 ч 40 мин' },
    ])
  })

  it('a train has a price per class: the lowest is the price, all classes are listed; a row with no price says so', () => {
    const t = raspTrips(raspExtract(page('rasp-train-minsk-grodno.html')), search('train', 'Минск', 'Гродно', '2026-12-27'))
    expect(t.map((x) => [x.number, x.price, x.fares.length])).toEqual([
      ['679Ф', 664, 2],
      ['731Б', undefined, 0],
      ['629Б', 424, 3],
      ['633Б', 417, 3],
    ])
    // the night train: the arrival's own day
    expect(t[3]).toMatchObject({ date: '2026-12-27', dep: '23:27', arrDate: '2026-12-28', arr: '05:44', from: 'Минск-Пасс.', to: 'Гродно' })
    expect(t[3].url).toMatch(/^https:\/\/travel\.yandex\.ru\/trains\/order\/\?coachType=sitting/)
    // a row with no fare: the search page is its link
    expect(t[1].url).toBe(raspUrl('train', 'Минск', 'Гродно', '2026-12-27'))
    const kept = raspResults(t, 'ru')
    expect(kept.map((k) => [k.name, k.fit])).toEqual([
      ['633Б: Минск-Пасс. → Гродно', 85],
      ['629Б: Минск-Пасс. → Гродно', 84],
      ['679Ф: Минск-Пасс. → Гродно', 83],
      ['731Б: Минск-Пасс. → Гродно', 55],
    ])
    expect(kept[0].facts).toEqual([
      { label: 'цена', value: '417 ₽' },
      { label: 'отправление', value: '27.12 23:27, Минск-Пасс.' },
      { label: 'прибытие', value: '28.12 05:44, Гродно' },
      { label: 'в пути', value: '6 ч 17 мин' },
      { label: 'классы', value: 'сидячие 417 ₽; плацкарт 616 ₽; купе 1090 ₽' },
    ])
    expect(kept[0].what).toBe('rasp.yandex.ru · поезд · Минск — Гродно')
    expect(kept[3].why).toBe('цена на сайте не указана')
  })

  it('a bus page in a site window: the day written once carries down, a city stop as plain text, the next-morning arrival', async () => {
    const engine = new FixtureEngine([{ match: (u) => u.startsWith('https://rasp.yandex.ru/search/bus/'), file: 'rasp-bus-minsk-grodno.html' }])
    const trace = new Trace()
    const plan = [search('bus', 'Минск', 'Гродно', '2026-12-27')]
    const r = await searchRasp(deps(engine, trace), plan)
    expect(r.blocked).toEqual([])
    expect(r.trips.map((x) => [x.carrier, x.from, x.to, x.date, x.dep, x.arrDate, x.arr, x.price])).toEqual([
      ['Радуга Дорог', 'Автовокзал Центральный', 'Автовокзал Гродно', '2026-12-27', '05:30', '2026-12-27', '09:20', 1256],
      ['Радуга Дорог', 'Метро «Кунцевщина»', 'Гродно', '2026-12-27', '05:48', '2026-12-27', '09:19', 1256],
      ['Радуга Дорог', 'Автовокзал Центральный', 'Гродно', '2026-12-27', '06:00', '2026-12-27', '09:49', 1256],
      ['Радуга Дорог', 'Автовокзал Центральный', 'Автовокзал Гродно', '2026-12-27', '23:50', '2026-12-28', '04:05', 1256],
    ])
    // the ticket link is the page's own, made whole
    expect(r.trips[0].url).toMatch(/^https:\/\/rasp\.yandex\.ru\/buses\/redirect\/\?from=minsk/)
    expect(raspResults(r.trips, 'en')[1]).toMatchObject({ name: 'Радуга Дорог: Метро «Кунцевщина» → Гродно', what: expect.stringMatching(/^rasp\.yandex\.ru · bus · Минск — Гродно · .+Zhong Tong$/) })
    expect(trace.steps.map((s) => s.text)).toEqual(expect.arrayContaining(['Минск → Гродно, 2026-12-27 (bus)', '4 bus trips on 2026-12-27']))
  })

  it('a page with no trips says so; Yandex\'s human check is never passed: the site is blocked, with the page tried', async () => {
    const none = await searchRasp(deps(new FixtureEngine([{ match: (u) => u.includes('rasp.yandex.ru/search/train/'), file: 'rasp-train-none.html' }])), [search('train', 'Острава', 'Брно', '2026-12-27')])
    expect(none).toMatchObject({ trips: [], blocked: [] })
    const engine = new FixtureEngine([{ match: (u) => u.includes('rasp.yandex.ru/search/'), file: 'rasp-captcha.html' }])
    const plan = [search('plane', 'Москва', 'Казань', '2027-01-10'), search('train', 'Москва', 'Казань', '2027-01-10')]
    const r = await searchRasp(deps(engine), plan)
    expect(r.trips).toEqual([])
    expect(r.blocked).toEqual([{ site: 'rasp.yandex.ru', why: expect.stringMatching(/^asks to confirm you are human/), url: plan[0].url }])
    // not asked again for the next search
    expect(engine.opened.map((o) => o.url)).toEqual([plan[0].url])
  })
})
