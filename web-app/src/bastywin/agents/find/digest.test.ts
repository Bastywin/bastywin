import { describe, expect, it } from 'vitest'
import { firmsDigest, listLink, offerDigest, sameOffer, shownUrl, tidyFact, unnamedPart, withoutClocks } from './digest'
import { requestChecks } from './conditions'
import { ownPrice, priceOf } from './prompts'
import type { Lead, Profile } from '../leads/types'

const p = { must: ['under 100 euro', 'December 26–30'] } as Profile
const lead = (name: string, price: string, fit: number, url: string, extra: Partial<Lead> = {}): Lead => ({
  key: name,
  runId: 'r',
  kind: 'business',
  name,
  what: '',
  location: '',
  fit,
  why: '',
  url,
  contacts: [],
  people: [],
  sources: [url],
  query: '',
  engine: '',
  foundAt: 0,
  facts: [
    { label: 'price', value: price },
    { label: 'departs', value: 'Sat 26 Dec 06:00' },
  ],
  ...extra,
})

describe('a purchase is answered with prices and links, by code (owner 12-24: concrete results)', () => {
  it('cheapest fitting offers first, other dates apart, nothing invented', () => {
    const text = offerDigest(
      p,
      [
        lead('Ryanair DBV → STN', '€36.99', 70, 'https://ryanair.example/stn'),
        lead('Ryanair DBV → KRK', '€29.79', 66, 'https://ryanair.example/krk'),
        lead('Croatia Airlines DBV → ZAG', '€58', 64, 'https://croatia.example/zag', { differs: ['December 26–30'] }),
      ],
      { ru: false, good: 60, queries: 12, pages: 40 }
    )
    const lines = text.split('\n')
    expect(lines[0]).toBe('Meet every condition (under 100 euro, December 26–30): 2. Cheapest first:')
    expect(lines[1]).toBe('1. Ryanair DBV → KRK — €29.79 · Sat 26 Dec 06:00 — https://ryanair.example/krk')
    expect(lines[2]).toContain('€36.99')
    expect(text).toContain('Prices for other dates:')
    expect(text).toContain('not December 26–30')
    expect(lines[lines.length - 1]).toBe('Searches: 12, pages read: 40.')
  })

  it('says first when nothing meets everything, then the closest and what they lack', () => {
    const text = offerDigest(p, [lead('kiwi.com fare', '€45', 50, 'https://kiwi.example/', { unknown: ['December 26–30'] })], { ru: true, good: 60, queries: 3, pages: 9 })
    expect(text.split('\n')[0]).toBe('Ничего не выполняет все условия (under 100 euro, December 26–30).')
    expect(text).toContain('не подтверждено: December 26–30')
    expect(text).toContain('https://kiwi.example/')
  })

  it('the closest are offers with a price, not sites or the limit written back (it8 12-25 tickets)', () => {
    const tp = { must: ['до 200 евро'], checks: requestChecks('билеты из Тивата в Милан до 200 €', ['до 200 евро']) } as Profile
    const text = offerDigest(
      tp,
      [
        lead('Trip.com', 'до 200 евро', 50, 'https://trip.com'),
        lead('edreams.it', 'цена не указана', 50, 'https://edreams.it'),
        lead('Air Serbia JU 683 TIV → MXP', '€118', 50, 'https://airserbia.example/ju683', { unknown: ['27–28 декабря'] }),
      ],
      { ru: true, good: 60, queries: 3, pages: 9 }
    )
    expect(text).toContain('Air Serbia JU 683')
    expect(text).not.toContain('Trip.com')
    expect(text).not.toContain('edreams.it')
  })

  it('a whole trip through a nearby airport is a way of its own, its road named (it8 12-25: Podgorica for Tivat)', () => {
    const tp = { must: ['under 200 €', 'December 27–28'], checks: requestChecks('tickets from Dubrovnik or Tivat to Milan, December 27 or 28, under 200 €', []) } as Profile
    const row = lead('Air Serbia + Wizz Air: TGD→BGY 19:10–23:00, MXP→TGD 20:40–22:25', '135 €', 50, 'https://www.kiwi.com/en/search/results/podgorica-montenegro/milan-italy/2026-12-27/no-return', {
      facts: [
        { label: 'price', value: '135 €' },
        { label: 'out', value: 'TGD→BGY 27.12 19:10–23:00, 3h 50m, 1 stop (Belgrade)' },
        { label: 'back', value: 'MXP→TGD 31.12 20:40–22:25, 1h 45m, direct' },
        { label: 'ground', value: 'Podgorica (TGD): about 1 h 30 min by car or bus to Tivat' },
      ],
    })
    const text = offerDigest(tp, [row], { ru: false, good: 60, queries: 3, pages: 9 })
    expect(text).toContain('Through a nearby airport')
    expect(text).toMatch(/135 € · TGD→BGY.* · Podgorica \(TGD\): about 1 h 30 min by car or bus to Tivat — https:\/\/www\.kiwi\.com/)
    expect(text).not.toContain('Closest, but')
    // a1's Russian label
    const ruRow = { ...row, facts: [...row.facts!.slice(0, 3), { label: 'наземный путь', value: 'Подгорица (TGD): около 1,5 ч до Тивата (80 км)' }] }
    const ruText = offerDigest(tp, [ruRow], { ru: true, good: 60, queries: 3, pages: 9 })
    expect(ruText).toContain('Через ближний аэропорт')
    expect(ruText).toContain('Подгорица (TGD): около 1,5 ч до Тивата')
  })

  it('adds the road to the flight against the longest trip asked, and counts the round trips\' way home (it9 12-25)', () => {
    const tp = {
      must: ['under 200 €', 'trip time at most 5 h', 'December 27–28'],
      checks: requestChecks('tickets from Dubrovnik or Tivat to Milan, December 27 or 28, back December 31, under 200 € total, total trip time no more than five hours', []),
    } as Profile
    const row = lead('Ryanair / Wizz Air Malta: TIA→MXP 06:20–08:25, MXP→TGD 20:40–22:25', '55 €', 50, 'https://www.kiwi.com/en/search/results/tirana-albania/milan-italy/2026-12-27/no-return', {
      facts: [
        { label: 'price', value: '55 €' },
        { label: 'flight', value: 'TIA→MXP 27.12 06:20–08:25, 2h 05m, direct, Ryanair' },
        { label: 'back', value: 'MXP→TGD 31.12 20:40–22:25, 1h 45m, direct, Wizz Air Malta' },
        { label: 'ground', value: 'Tirana (TIA): about 4 h by car or bus to Tivat (200 km, Albania–Montenegro border)' },
      ],
    })
    const text = offerDigest(tp, [row], { ru: false, good: 60, queries: 3, pages: 9 })
    expect(text).toContain('Albania–Montenegro border) · there with the road ≈ 6h 5m, over 5h — https://www.kiwi.com')
    expect(text).toContain('Round trips (both ways, one price) are in the list above.')
    expect(text).not.toContain('No fare home was found')
    const near = { ...row, facts: [...row.facts!.slice(0, 3), { label: 'ground', value: 'Podgorica (TGD): about 1,5 h by car to Tivat' }] }
    expect(offerDigest(tp, [near], { ru: false, good: 60, queries: 3, pages: 9 })).toContain('there with the road ≈ 3h 35m, within 5h')
  })

  it('a price no one would ask for the thing is not a match (it3: "$500 Inc. dealer fees" for a 2025 RAV4)', () => {
    const car = { must: ['under $22,000'] } as Profile
    const cars = [
      lead('2019 RAV4 LE', '$21,423', 64, 'https://a.example/1'),
      lead('2019 RAV4 XLE', '$20,985', 64, 'https://a.example/2'),
      lead('2020 RAV4', '$21,900', 64, 'https://a.example/3'),
      lead('2019 RAV4 Adventure', '$18,700', 64, 'https://a.example/4'),
      lead('2025 RAV4 LE', '$500 Inc. dealer fees', 64, 'https://a.example/5'),
    ]
    const text = offerDigest(car, cars, { ru: false, good: 60, queries: 1, pages: 1 })
    expect(text.split('\n')[1]).toContain('$18,700')
    expect(text).toContain('Meet every condition (under $22,000): 4.')
    expect(text).not.toContain('2025 RAV4 LE')
    // a cheap fare among dearer ones stays a fare
    const fares = ['€9.99', '€60', '€72', '€85', '€99'].map((p, i) => lead(`fare ${i}`, p, 66, `https://f.example/${i}`))
    expect(offerDigest(p, fares, { ru: false, good: 60, queries: 1, pages: 1 }).split('\n')[1]).toContain('€9.99')
  })

  it('shows the price the buyer pays, not the market value (it3: Groove Toyota)', async () => {
    const { withPrice } = await import('./prompts')
    const facts = withPrice([{ label: 'price', value: 'Market Price: $20,820' }], 'Market Price: $20,820. Groove Discount: - $5,620. E-Price: $15,999. Mileage: 162,903.')
    expect(facts[0].value).toBe('$15,999')
    expect(withPrice([{ label: 'price', value: '$18,700' }], 'E-Price: $15,999')[0].value).toBe('$18,700')
    expect(withPrice([{ label: 'цена', value: 'Старая цена 45 990 ₽' }], 'Старая цена 45 990 ₽, цена со скидкой 39 990 ₽')[0].value).toBe('39 990 ₽')
  })

  it("a line with no facts says the offer's own route and dates (it3: 'Ryanair flight — $39' said nothing)", () => {
    const l = lead('Ryanair flight', '$39', 52, 'https://expedia.example/', {
      facts: [{ label: 'price', value: '$39' }, { label: 'schedule', value: '' }],
      what: 'Roundtrip flight departing Mon, Aug 3 from Dubrovnik to Rome, returning Mon, Aug 31, priced at $39. Recommended as the cheapest option.',
      differs: ['December 26–30'],
    })
    const text = offerDigest(p, [l], { ru: false, good: 60, queries: 1, pages: 1 })
    expect(text).toContain('Ryanair flight — $39 · Roundtrip flight departing Mon, Aug 3 from Dubrovnik to Rome, returning Mon, Aug 31 · not December 26–30')
    expect(text).not.toContain('Recommended')
  })
})

describe('the sites not read are named (it5 12-24: Avito refused the visit, the answer did not say)', () => {
  it('names them once, before the counts', () => {
    const text = offerDigest(p, [lead('kiwi.com fare', '€45', 70, 'https://kiwi.example/')], { ru: true, good: 60, queries: 3, pages: 9, blocked: ['avito.ru', 'avito.ru', 'dns-shop.ru'] })
    expect(text).toContain('Не прочитаны (сайт не пустил): avito.ru, dns-shop.ru.')
    expect(offerDigest(p, [], { ru: false, good: 60, queries: 1, pages: 1 })).not.toContain('Not read')
  })
})

describe('an offer line says only what the page says (it6 12-24: "15 000*₽* · yes")', () => {
  it('drops markup around the money and bare yes/unknown fields', () => {
    const l = lead('Goodyear Ice Navi 6, 205/55 R16', '15 000*₽*', 70, 'https://baza.drom.ru/novosibirsk/wheel/tire/goodyear-91234567.html', { facts: [{ label: 'price', value: '15 000*₽*' }, { label: 'наличие', value: 'yes' }, { label: 'состояние', value: 'неизвестно' }] })
    const text = offerDigest({ must: ['205/55 R16'] } as Profile, [l], { ru: true, good: 60, queries: 1, pages: 1 })
    expect(text).toContain('Goodyear Ice Navi 6, 205/55 R16 — 15 000₽ — https://baza.drom.ru/novosibirsk/wheel/tire/goodyear-91234567.html')
    expect(text).not.toMatch(/· yes|неизвестно|\*/)
  })
})

describe("a trip's ways on the asked days with no fare (it6 12-24: exa.ai's Dubrovnik-Milan itineraries dropped)", () => {
  const trip = {
    must: ['trip time at most 5 h', 'under 200 €', 'December 26–27'],
    checks: { trip: { from: ['Dubrovnik', 'Tivat'], to: ['Milan'] }, dates: { from: '12-26', to: '12-27', text: 'December 26–27' } },
  } as unknown as Profile
  it('lists them apart, shortest first, after the offers', () => {
    const way = (name: string, what: string) => lead(name, '', 50, 'https://exa.ai/library/flights/trip/DBV-BGY,LIN,MXP', { facts: [], what, meets: ['December 26–27', 'trip time at most 5 h'], unknown: ['under 200 €'] })
    const text = offerDigest(
      trip,
      [
        lead('Air Serbia JU 683', '€105', 70, 'https://aviasurf.com/x', { meets: ['December 26–27', 'under 200 €', 'trip time at most 5 h'] }),
        way('Air Serbia JU 723 + JU 418', 'DBV 15:05 → BEG → MXP 19:50, 4h 45m, Sun, Dec 27'),
        way('Croatia Airlines OU 669 + Ryanair FR 6000', 'DBV 13:05 → ZAG → BGY 16:10, 3h 5m, Sat, Dec 26'),
      ],
      { ru: false, good: 60, queries: 3, pages: 9 }
    )
    expect(text).toContain('Ways to make the trip on your dates')
    const ways = text.slice(text.indexOf('Ways to make'))
    expect(ways.indexOf('OU 669')).toBeLessThan(ways.indexOf('JU 723'))
    expect(text).not.toContain('Closest, but')
  })
  it('says where a way goes (it9 12-25: "OU 661 · Scheduled", Zagreb unsaid)', () => {
    const board = lead('OU 661', '', 50, 'https://exa.ai/library/flights/board/DBV?direction=departures&date=2026-12-27', { facts: [], what: 'Scheduled', location: 'Velika Gorica (ZAG)', meets: ['December 26–27'], unknown: ['under 200 €'] })
    const text = offerDigest(trip, [board], { ru: false, good: 60, queries: 3, pages: 9 })
    expect(text).toContain('1. OU 661 → Velika Gorica (ZAG) · Scheduled — https://exa.ai/')
  })
  it('a way with no fare that meets everything is listed once, among the ways (12-30 phone run 11: 024М twice)', () => {
    const train = {
      must: ['поездом', '2 января'],
      checks: { trip: { from: ['Москвы'], to: ['Казань'] }, dates: { from: '01-02', to: '01-02', text: '2 января' } },
    } as unknown as Profile
    const text = offerDigest(
      train,
      [
        lead('Поезд 130Х', 'от 1 810 ₽', 80, 'https://rasp.ru/moskva/kazan_pass_stantsiya/train', { meets: ['поездом', '2 января'] }),
        lead('024М скорый', '', 80, 'https://traintickets.ru/raspisanie/poezd_024_moskva_-_kazan', { facts: [], what: 'Москва Казанский вокзал 23:00 → Казань-Пасс 11:52', location: 'Москва Казанский вокзал', meets: ['поездом', '2 января'] }),
      ],
      { ru: true, good: 60, queries: 3, pages: 9 }
    )
    expect(text).toContain('Подходят по всем условиям (поездом, 2 января): 1.')
    expect(text.match(/024М/g)?.length).toBe(1)
    expect(text.slice(text.indexOf('Как можно добраться'))).toContain('1. 024М скорый · ')
    // the trip «из Москвы»: «Москва Казанский вокзал» is its start, not where the train goes
    expect(text).not.toContain('→ Москва Казанский вокзал')
  })
  it('a fare row says only what its name does not, and a way priced above is not listed again (12-31 phone run 16)', () => {
    const train = {
      must: ['поездом', '1 января'],
      checks: { trip: { from: ['Москвы'], to: ['Казань'] }, dates: { from: '01-01', to: '01-01', text: '1 января' } },
    } as unknown as Profile
    const dated = 'https://www.tutu.ru/poezda/Moskva/Kazan/?date=01.01.2027&travelers=1'
    const text = offerDigest(
      train,
      [
        lead('tutu.ru: 130Х Казанский вокзал Казань Пасс 00:20–13:27', '1 716 ₽', 80, dated, {
          facts: [
            { label: 'price', value: '1 716 ₽' },
            { label: 'поезд', value: '130Х Казанский вокзал Казань Пасс 01.01 00:20–13:27' },
          ],
          meets: ['поездом', '1 января'],
        }),
        lead('tutu.ru: 128М Казанский вокзал Казань Пасс 19:16–07:50', '1 962 ₽', 80, dated, { meets: ['поездом', '1 января'] }),
        lead('128М', '', 80, 'https://www.tutu.ru/poezda/Moskva/Kazan/', { facts: [], what: 'N/A', meets: ['поездом', '1 января'] }),
        lead('096Н', '', 80, 'https://www.tutu.ru/poezda/Moskva/Kazan/', { facts: [], what: 'N/A', meets: ['поездом', '1 января'] }),
      ],
      { ru: true, good: 60, queries: 2, pages: 7 }
    )
    expect(text).toContain('1. tutu.ru: 130Х Казанский вокзал Казань Пасс 00:20–13:27 — 1 716 ₽ · 01.01 — ')
    expect(text.match(/128М/g)?.length).toBe(1)
    expect(text).toContain('1. 096Н — https://www.tutu.ru/')
    expect(text).not.toContain('N/A')
  })
  it('one train at one price is listed once; a way from a Moscow station is not said to go there (12-31 phone run 18)', () => {
    const train = {
      must: ['поездом', '1 января'],
      checks: { trip: { from: ['Москвы'], to: ['Казань'] }, dates: { from: '01-01', to: '01-01', text: '1 января' } },
    } as unknown as Profile
    const text = offerDigest(
      train,
      [
        lead('raspisanija.ru: 130Х Москва — Казань · РЖД/ФПК Казанский вокзал Казань-Пасс. 00:20–13:27', '1 683 ₽', 80, 'https://raspisanija.ru/train/130h-moskva-kazan/', { meets: ['поездом', '1 января'] }),
        lead('130Х', '1 683 ₽', 75, 'https://raspisanija.ru/train/moskva/kazan/', { meets: ['поездом', '1 января'] }),
        lead('raspisanija.ru: 112М Москва — Круглое Поле · Казань-2 16:15–04:52', '1 683 ₽', 80, 'https://raspisanija.ru/train/112m-moskva-krugloe-pole/', { meets: ['поездом', '1 января'] }),
        lead('Москва — Казань фирменный «Премиум»', '', 80, 'https://rasp.yandex.ru/train/moscow--kazan', { facts: [], what: '20:40 отправление, 08:00 прибытие, 11 ч 20 мин в пути', location: 'Казанский вокзал', meets: ['поездом', '1 января'] }),
      ],
      { ru: true, good: 60, queries: 1, pages: 9 }
    )
    expect(text).toContain('Подходят по всем условиям (поездом, 1 января): 2.')
    expect(text.match(/130Х/g)?.length).toBe(1)
    expect(text).toContain('112М')
    expect(text).toContain('1. Москва — Казань фирменный «Премиум» · 20:40')
    expect(text).not.toContain('→ Казанский вокзал')
  })
  it("a way says no timetable calendar and not its name twice (12-31 phone run 18)", () => {
    const train = {
      must: ['поездом', '2 января'],
      checks: { trip: { from: ['Москвы'], to: ['Казань'] }, dates: { from: '01-02', to: '01-02', text: '2 января' } },
    } as unknown as Profile
    const text = offerDigest(
      train,
      [
        lead('Москва — Казань фирменный «Премиум»', '', 80, 'https://rasp.yandex.ru/train/moscow--kazan', {
          facts: [],
          what: '20:40 отправление, 08:00 прибытие, 11 ч 20 мин в пути, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20',
          meets: ['поездом', '2 января'],
        }),
        lead('Москва — Казань', '', 80, 'https://rasp.yandex.ru/train/moscow--kazan', {
          facts: [],
          what: '19:16 отправление, 07:50 прибытие, 12 ч 34 мин в пути, 31 декабря, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13',
          meets: ['поездом', '2 января'],
        }),
        lead('Отправление: суббота, 2 января 2027 г', '', 80, 'https://www.rome2rio.com/ru/x', {
          facts: [],
          what: 'Отправление: суббота, 2 января 2027 г. 12:20 AM → 1:27 PM, 13 ч 7 мин',
          meets: ['поездом', '2 января'],
        }),
      ],
      { ru: true, good: 60, queries: 1, pages: 6 }
    )
    expect(text).toContain('1. Москва — Казань фирменный «Премиум» · 20:40 отправление, 08:00 прибытие, 11 ч 20 мин в пути — ')
    expect(text).toContain('Москва — Казань · 19:16 отправление, 07:50 прибытие, 12 ч 34 мин в пути — ')
    expect(text).toContain('Отправление: суббота, 2 января 2027 г · 12:20 AM → 1:27 PM, 13 ч 7 мин — ')
    expect(text).not.toMatch(/\d, \d, \d/)
    expect(text.match(/Отправление/g)?.length).toBe(1)
  })
  it("a departure time that is the row's arrival shows both times (12-31 phone run 21)", () => {
    const train = {
      must: ['поездом', '1 января'],
      checks: { trip: { from: ['Москвы'], to: ['Казань'] }, dates: { from: '01-01', to: '01-01', text: '1 января' } },
    } as unknown as Profile
    const text = offerDigest(
      train,
      [
        lead('024М «Двухэтажный Состав»', 'от 8 659 ₽', 80, 'https://www.onetwotrip.com/ru/poezda/moskva_kazan/', {
          facts: [
            { label: 'цена', value: 'от 8 659 ₽' },
            { label: 'время отправления', value: '10:49' },
          ],
          what: 'Детали и маршрут 4.5 1 янв 23:23 11 ч 26 мин 2 янв 10:49 Москва, Казанский вкз',
          meets: ['поездом', '1 января'],
        }),
      ],
      { ru: true, good: 60, queries: 1, pages: 4 }
    )
    expect(text).toContain('024М «Двухэтажный Состав» — от 8 659 ₽ · 23:23–10:49')
    expect(text).not.toContain('₽ · 10:49')
  })
  it('a non-trip purchase has no such part', () => {
    const text = offerDigest(p, [lead('kiwi.com fare', '', 50, 'https://kiwi.example/', { facts: [] })], { ru: false, good: 60, queries: 3, pages: 9 })
    expect(text).not.toContain('Ways to make')
  })
})

describe('a daily answer keeps the good offers of earlier days (it6 12-24: a CAPTCHA on day 2, and "nothing fits")', () => {
  it('marks an offer not seen again today, and a new one as new', () => {
    const since = 1000
    const text = offerDigest(
      { must: ['10 января'] } as Profile,
      [
        lead('DP 6843 Москва — Казань', '1 694 ₽', 80, 'https://travel.example/dp', { foundAt: 10, seenAt: 20 }),
        lead('SU 1282 Москва — Казань', '4 537 ₽', 72, 'https://travel.example/su', { foundAt: 1200, seenAt: 1200 }),
      ],
      { ru: true, good: 60, since, queries: 5, pages: 9 }
    )
    expect(text).toContain('DP 6843 Москва — Казань — 1 694 ₽')
    expect(text).toMatch(/DP 6843.*найдено раньше, сегодня не перепроверено/)
    expect(text).toMatch(/SU 1282.*НОВОЕ/)
  })
  it('an offer that differs on its place is no "price for other dates"', () => {
    const car = { must: ['used Toyota RAV4', 'near Denver'] } as Profile
    const text = offerDigest(car, [lead('2021 Toyota RAV4', '$18,609', 64, 'https://cargurus.example/1', { differs: ['near Denver'] })], { ru: false, good: 60, queries: 5, pages: 9 })
    expect(text).not.toContain('Prices for other dates')
    expect(text).not.toContain('cargurus')
  })
  it('a fare of a class with no seats left is not listed (12-31 phone run 31: «130Х — 1 763 ₽ · Сидячий Мест нет»)', () => {
    const train = { must: ['поезд 130Х', '2 января'] } as Profile
    const facts = (price: string, seats: string) => [{ label: 'цена', value: price }, { label: 'доступность', value: seats }]
    const text = offerDigest(
      train,
      [
        lead('130Х', '1 763 ₽', 70, 'https://www.tutu.ru/poezda/Kazanskiy_vokzal/', { facts: facts('1 763 ₽', 'Сидячий Мест нет') }),
        lead('128М', '15 268 ₽', 64, 'https://www.tutu.ru/poezda/Moskva/Kazan/', { facts: facts('15 268 ₽', 'осталось 6 мест') }),
      ],
      { ru: true, good: 60, queries: 1, pages: 3 }
    )
    expect(text).not.toContain('1 763')
    expect(text).toContain('15 268 ₽')
  })
  it('a trip\'s offer named only by dates is no offer (12-31 phone run 31: «Отправление 31 декабря, 1 января, 2 января»)', () => {
    const trip = { must: ['поездом', '1 января'], checks: requestChecks('Найди билеты на поезд из Москвы в Казань на 1 января подешевле', ['поездом', '1 января']) } as Profile
    const text = offerDigest(
      trip,
      [
        lead('Отправление 31 декабря, 1 января, 2 января', 'от 1 574 ₽', 70, 'https://www.tutu.ru/poezda/Moskva/Kazan/'),
        lead('tutu.ru: 128М Казанский вокзал Казань Пасс 19:16–07:50', '2 871 ₽', 66, 'https://www.tutu.ru/poezda/Moskva/Kazan/?date=01.01.2027'),
      ],
      { ru: true, good: 60, queries: 1, pages: 3 }
    )
    expect(text).not.toContain('Отправление 31 декабря')
    expect(text).toContain('128М')
  })
  it('a fare for another date meets every other condition (12-31 phone run 30: a flat ad on a station page)', () => {
    const train = { must: ['поезд 128М', '2 января'] } as Profile
    const text = offerDigest(
      train,
      [
        lead('2-х комнатная квартира на улице: Глинищевский переулок 5/7', '16 671 ₽', 42, 'https://www.tutu.ru/poezda/Kazanskiy_vokzal/', { differs: ['2 января'], unknown: ['поезд 128М'] }),
        lead('Поезд 128М', 'от 1 898 ₽', 52, 'https://rasp.example/128m', { differs: ['2 января'], meets: ['поезд 128М'] }),
      ],
      { ru: true, good: 60, queries: 1, pages: 3 }
    )
    expect(text).toContain('Цены этого маршрута на другие даты:')
    expect(text).toContain('Поезд 128М')
    expect(text).not.toContain('квартира')
  })
})

describe('firms are answered by code (it6 12-24: the model said none met every condition while PONS met all three)', () => {
  it('those that meet everything first, then the likely ones with what to confirm, each with a contact and link', () => {
    const p = { must: ['cold-pressed', 'olive oil', 'export'] } as Profile
    const firm = (name: string, fit: number, unknown: string[], extra: Partial<Lead> = {}) =>
      lead(name, '', fit, `https://${name.toLowerCase().replace(/\W+/g, '')}.example/`, { facts: [{ label: 'quality', value: 'premium extra virgin olive oil' }], unknown, ...extra })
    const text = firmsDigest(
      p,
      [
        firm('PONS', 100, [], { contacts: [{ type: 'email', value: 'export@pons.example', source: 'page', confidence: 'high' }] }),
        firm('Coreysa Osuna', 56, ['cold-pressed', 'export'], { location: 'Spain' }),
        firm('Faraway Oils', 70, [], { differs: ['export'] }),
      ],
      { ru: false, good: 60, queries: 12, pages: 115 }
    )
    const lines = text.split('\n')
    expect(lines[0]).toBe('Meet every condition (cold-pressed, olive oil, export): 1.')
    expect(lines[1]).toBe('1. PONS · premium extra virgin olive oil · export@pons.example — https://pons.example/')
    expect(text).toContain('Likely fits; confirm with them:')
    expect(text).toContain('1. Coreysa Osuna (Spain) · premium extra virgin olive oil · to confirm: cold-pressed, export — https://coreysaosuna.example/')
    expect(text).not.toContain('Faraway')
    expect(lines.at(-1)).toBe('Searches: 12, pages read: 115.')
  })
})

describe('the quickest trip and the close ones (it6 12-24: 18-27 h connections ranked by price only)', () => {
  const trip = { must: ['January 10'], checks: { trip: { from: ['New York'], to: ['Miami'] }, dates: { from: '01-10', to: '01-10', text: 'January 10' } } } as unknown as Profile
  const fare = (name: string, price: string, dur: string, extra: Partial<Lead> = {}) =>
    lead(name, price, 80, `https://kiwi.example/${encodeURIComponent(name)}`, { facts: [{ label: 'price', value: price }, { label: 'flight', value: `10.01, ${dur}` }], ...extra })
  it('adds the quickest fit when the cheapest five all take longer', () => {
    const text = offerDigest(
      trip,
      [
        fare('Frontier EWR→MIA 06:00–16:00', '100 €', '10h'),
        fare('Frontier EWR→MIA 07:00–16:00', '110 €', '9h'),
        fare('Frontier EWR→MIA 08:00–16:00', '120 €', '8h'),
        fare('JetBlue JFK→MIA 09:00–16:00', '130 €', '7h'),
        fare('Delta LGA→MIA 10:00–16:00', '140 €', '6h'),
        fare('American LGA→MIA 07:00–10:12', '189 €', '3h 12m'),
      ],
      { ru: false, good: 60, queries: 3, pages: 9 }
    )
    expect(text).toMatch(/^Quickest: American LGA→MIA 07:00–10:12 — 189 €/m)
    expect(text).not.toContain('more, each dearer')
  })
  it('orders fares in dollars and euros by their worth, not dollars first (it12 12-27 en-flight-watch: $815 above 116 €)', () => {
    const text = offerDigest(
      trip,
      [
        fare('American JFK→MIA 10:32–20:51', '$815', '10h 19m'),
        fare('Spirit LGA→MIA 06:00–09:10', '$129', '3h 10m'),
        fare('Delta JFK→MIA 08:00–11:05', '$160', '3h 5m'),
        fare('Frontier EWR→MIA 06:03–13:38', '116 €', '7h 35m'),
      ],
      { ru: false, good: 60, queries: 3, pages: 9 }
    )
    expect(text).toMatch(/^1\. Frontier EWR→MIA 06:03–13:38 — 116 €/m)
    expect(text).toMatch(/^2\. Spirit LGA→MIA 06:00–09:10 — \$129/m)
    // dearer and far longer than another dollar fare: counted, not listed
    expect(text).toContain('1 more, each costing no less than one above and taking far longer ($815, 10h 19m on the way).')
  })
  it('counts, not lists, the ways that cost more and take longer than another (it8 12-25 en-flight-watch)', () => {
    const text = offerDigest(
      trip,
      [
        fare('Frontier EWR→MIA 11:30–15:21', '157 €', '27h 51m'),
        fare('Frontier LGA→MIA 20:55–10:29', '157 €', '13h 34m'),
        fare('Frontier LGA→MIA 20:38–13:38', '159 €', '17h'),
        fare('JetBlue JFK→MIA 16:35–13:38', '165 €', '21h 3m'),
        fare('Frontier EWR→MIA 22:24–13:38', '174 €', '15h 14m'),
        fare('American LGA→MIA 07:00–10:12', '189 €', '3h 12m'),
      ],
      { ru: false, good: 60, queries: 3, pages: 9 }
    )
    expect(text).toMatch(/^1\. Frontier LGA→MIA 20:55–10:29 — 157 €/m)
    expect(text).toMatch(/^2\. Frontier EWR→MIA 22:24–13:38 — 174 €/m)
    expect(text).toMatch(/^3\. American LGA→MIA 07:00–10:12 — 189 €/m)
    expect(text).toContain('3 more, each costing no less than one above and taking far longer (157–165 €, 17h–27h 51m on the way).')
    expect(text).not.toContain('27h 51m, ')
    expect(text).not.toContain('Quickest')
    // a dearer airline at about the same time stays (baggage, the carrier)
    const air = offerDigest(trip, [fare('Победа DP 1', '1 694 ₽', '1h 40m'), fare('Аэрофлот SU 2', '6 735 ₽', '2h 5m'), fare('Аэрофлот SU 3', '7 371 ₽', '1h 40m')], { ru: true, good: 60, queries: 3, pages: 9 })
    expect(air).toMatch(/^3\. Аэрофлот SU 3/m)
    expect(air).not.toContain('Ещё')
    const train = offerDigest(trip, [fare('Поезд 001', '2 000 ₽', '8h'), fare('Поезд 333', '2 500 ₽', '30h')], { ru: true, good: 60, queries: 3, pages: 9 })
    expect(train).toContain('Ещё 1: каждый не дешевле одного из вариантов выше и намного дольше в пути (2 500 ₽, 30 ч).')
    // «от» fares (12-30 phone run 8: «(3 653 от ₽, 17 ч 39 мин)»)
    const from = offerDigest(trip, [fare('082И', 'от 961 ₽', '11h 12m'), fare('Поезд 333', 'от 3 653 ₽', '17h 39m')], { ru: true, good: 60, queries: 3, pages: 9 })
    expect(from).toContain('(от 3 653 ₽, 17 ч 39 мин)')
  })
  it('a price in other money or none named comes after the rest (it8 12-25: rupees among euro fares)', () => {
    const text = offerDigest(
      trip,
      [fare('Delta JFK→MIA 07:00–10:20', '20452', '3h 20m'), fare('Delta JFK→MIA 08:00–11:20', '₹20452', '3h 20m'), fare('Frontier EWR→MIA 06:03–09:10', '107 €', '3h 7m'), fare('American LGA→MIA 07:00–10:12', '189 €', '3h 12m')],
      { ru: false, good: 60, queries: 3, pages: 9 }
    )
    expect(text).toMatch(/^1\. Frontier EWR→MIA 06:03–09:10 — 107 €/m)
    expect(text).toMatch(/^2\. American LGA→MIA 07:00–10:12 — 189 €/m)
    expect(text).toContain('— 20452 (currency not shown)')
    expect(text).toContain('— ₹20452 · ')
  })
  it('no quickest line when a shown one is already the quickest', () => {
    const text = offerDigest(trip, [fare('Frontier EWR→MIA 06:03–09:10', '107 €', '3h 7m'), fare('American LGA→MIA 07:00–10:12', '189 €', '3h 12m')], { ru: false, good: 60, queries: 3, pages: 9 })
    expect(text).not.toContain('Quickest')
  })
  it('with fewer than three fits, the close ones follow', () => {
    const car = { must: ['near Denver'] } as Profile
    const text = offerDigest(
      car,
      [lead('2019 Toyota RAV4 LE', '$15,999', 64, 'https://carsforsale.example/1'), lead('2021 Toyota RAV4', '$19,819', 50, 'https://cargurus.example/2', { unknown: ['near Denver'] })],
      { ru: false, good: 60, queries: 3, pages: 9 }
    )
    expect(text).toContain('Also close, but the page does not confirm everything:')
    expect(text).toContain('not confirmed: near Denver — https://cargurus.example/2')
  })
})

describe('a set asked for, priced one by one (it7 12-25: a 25 051 ₽ used set "cheapest" beside new tyres at 3 837 ₽ each)', () => {
  it('counts the set\'s cost for an offer that does not say it is a set, and says so', () => {
    const tyres = { must: ['205/55 R16', 'комплект из 4 штук'], checks: { quantity: { cond: 'комплект из 4 штук', n: 4 } } } as unknown as Profile
    const text = offerDigest(
      tyres,
      [
        lead('Nordman 5 205/55 R16 БУ КОМПЛЕКТ 4ШТ', '25051 ₽', 85, 'https://wb.example/1', { facts: [{ label: 'цена', value: '25051 ₽' }] }),
        lead('MIRAGE MR-W662 205/55 R16', '3837 ₽', 64, 'https://market.example/2', { facts: [{ label: 'цена', value: '3837 ₽' }], unknown: ['комплект из 4 штук'] }),
      ],
      { ru: true, good: 60, queries: 4, pages: 64 }
    )
    expect(text).toContain('Подходят по всем условиям (205/55 R16, комплект из 4 штук): 1.')
    expect(text).toContain('Возможно, подходят (страница подтверждает не всё), сначала дешёвые:')
    expect(text).toContain('MIRAGE MR-W662 205/55 R16 — 3837 ₽ за шт. · 4 шт. ≈ 15 348 ₽')
  })
  it('a shop row that says nothing of a set is one piece (it9 12-25: tyres at 3 876 ₽ "met" a set of 4)', () => {
    const tyres = { must: ['205/55 R16', 'комплект из 4 штук'], checks: { quantity: { cond: 'комплект из 4 штук', n: 4 } } } as unknown as Profile
    const text = offerDigest(
      tyres,
      [
        lead('Шины зимние ATTAR W01 205/55 R16 91T', '3876 ₽', 85, 'https://market.example/1', { facts: [{ label: 'цена', value: '3876 ₽' }], meets: ['205/55 R16'] }),
        lead('Nordman 5 205/55 R16 комплект 4 шт', '14 000 ₽', 84, 'https://market.example/2', { facts: [{ label: 'цена', value: '14 000 ₽' }], meets: ['205/55 R16'] }),
      ],
      { ru: true, good: 60, queries: 4, pages: 64 }
    )
    expect(text).toMatch(/^1\. Nordman 5 205\/55 R16 комплект 4 шт — 14 000 ₽ /m)
    expect(text).toMatch(/^2\. Шины зимние ATTAR W01 205\/55 R16 91T — 3876 ₽ за шт\. · 4 шт\. ≈ 15 504 ₽/m)
  })
  it('"meets every condition" holds only what the page confirms', () => {
    const bike = { must: ['under £80', 'adult bike'] } as Profile
    const text = offerDigest(
      bike,
      [
        lead('Carrera Valour', '£30', 80, 'https://gumtree.example/1', { unknown: ['adult bike'] }),
        lead('Mountain Bike rock rider 100', '£35', 80, 'https://gumtree.example/2'),
      ],
      { ru: false, good: 60, queries: 4, pages: 64 }
    )
    const fitsPart = text.slice(0, text.indexOf('May fit'))
    expect(fitsPart).toContain('Mountain Bike rock rider 100')
    expect(fitsPart).not.toContain('Carrera')
    expect(text.slice(text.indexOf('May fit'))).toContain('Carrera Valour — £30')
  })
})

describe('a return trip is answered both ways, with the whole trip\'s cost (it7 12-25)', () => {
  const trip = {
    must: ['under 200 €', 'December 27–28'],
    checks: { price: { max: 200, cur: 'EUR' }, trip: { from: ['Dubrovnik', 'Tivat'], to: ['Milan'] }, dates: { from: '12-27', to: '12-28', text: 'December 27–28' }, back: { from: '12-31', to: '01-01', text: 'December 31 – January 1' } },
  } as unknown as Profile
  it('lists the fares home apart and adds the cheapest pair up', () => {
    const text = offerDigest(
      trip,
      [
        lead('Air Serbia DBV → MXP', '€105', 72, 'https://fares.example/out', { facts: [{ label: 'price', value: '€105' }] }),
        lead('Ryanair MXP → DBV', '€60', 72, 'https://fares.example/back', { facts: [{ label: 'price', value: '€60' }], leg: 'back' }),
      ],
      { ru: false, good: 60, queries: 8, pages: 64 }
    )
    expect(text.slice(0, text.indexOf('Back ('))).not.toContain('Ryanair')
    expect(text).toContain('Back (December 31 – January 1):\n1. Ryanair MXP → DBV — €60')
    expect(text).toContain('Cheapest there and back: Air Serbia DBV → MXP + Ryanair MXP → DBV ≈ 165 € — within the limit.')
  })
  it('says when no fare home was found', () => {
    const text = offerDigest(trip, [lead('Air Serbia DBV → MXP', '€105', 72, 'https://fares.example/out')], { ru: false, good: 60, queries: 8, pages: 64 })
    expect(text).toContain('No fare home was found for these days')
  })
})

describe('a link without its tracking parts (it9 12-25: a 1 400-character market.yandex.ru card link)', () => {
  it('drops ad and show ids, keeps what picks the page and the offer', () => {
    expect(shownUrl('https://market.yandex.ru/card/shina-attar-w01-r16-205-55-91-t/4678656413?ogV=432&do-waremd5=SfL4ZBhzM5OWIfLEf9GIjw&sponsored=1&cpc=sw8zTbAomPx&cc=CiBlMj&show-uid=1798&cpa=1&sponsoredUrl=%2FUPX')).toBe(
      'https://market.yandex.ru/card/shina-attar-w01-r16-205-55-91-t/4678656413?do-waremd5=SfL4ZBhzM5OWIfLEf9GIjw'
    )
    expect(shownUrl('https://shop.example/item?id=42&utm_source=x')).toBe('https://shop.example/item?id=42')
    expect(shownUrl('https://www.kiwi.com/en/search/results/a/b/2027-01-10/no-return?currency=eur&sortBy=price')).toBe('https://www.kiwi.com/en/search/results/a/b/2027-01-10/no-return?currency=eur&sortBy=price')
    expect(shownUrl('not a url')).toBe('not a url')
    expect(shownUrl('https://фотостори.fun/истории?id=1')).toBe('https://фотостори.fun/истории?id=1')
  })
})

describe('a price far under the rest (it9 12-25: a 2024 RAV4 XLE at $9,000 first among $11,000-21,000 ones)', () => {
  it('is noted and listed after the believable ones; a trip\'s cheap fare is not', () => {
    const car = (name: string, price: string) => lead(name, price, 64, `https://cars.example/${encodeURIComponent(name)}`, { facts: [{ label: 'price', value: price }], meets: ['under $22,000'] })
    const cars = [car('2024 Toyota RAV4 XLE', '$9,000'), car('2019 RAV4 LE', '$15,999'), car('2020 RAV4 XLE', '$20,790'), car('2022 RAV4 LE', '$19,950'), car('2023 RAV4 XLE Premium', '$17,950')]
    const text = offerDigest({ must: ['under $22,000'] } as Profile, cars, { ru: false, good: 60, queries: 3, pages: 9 })
    const lines = text.split('\n')
    expect(lines[1]).toContain('2019 RAV4 LE')
    expect(lines.find((l) => l.includes('$9,000'))).toContain('far cheaper than the others')
    expect(lines.findIndex((l) => l.includes('$9,000'))).toBeGreaterThan(lines.findIndex((l) => l.includes('$20,790')))
    const trip = offerDigest({ must: ['under 100 euro'], checks: requestChecks('a flight Dubrovnik - London under 100 euro on December 26', ['under 100 euro']) } as Profile, [
      lead('Ryanair DBV → STN', '€19', 70, 'https://r.example/1'), lead('BA DBV → LGW', '€80', 70, 'https://r.example/2'), lead('easyJet DBV → LGN', '€70', 70, 'https://r.example/3'),
      lead('Jet2 DBV → LBA', '€75', 70, 'https://r.example/4'), lead('Wizz DBV → LTN', '€90', 70, 'https://r.example/5'),
    ], { ru: false, good: 60, queries: 3, pages: 9 })
    expect(trip).not.toContain('far cheaper')
  })
})

describe('firms: one that meets everything before one still to confirm (it9 12-25: COOSUR shipping to the US at 54 hidden)', () => {
  it('orders the likely ones by what is left to confirm', () => {
    const firm = (name: string, fit: number, unknown: string[]) => lead(name, '', fit, `https://${name.toLowerCase().replace(/\W+/g, '')}.example`, { facts: [], unknown, meets: unknown.length ? [] : ['export to US'] })
    const text = firmsDigest({ must: ['export to US'] } as Profile, [firm('Caparros', 72, ['export to US']), firm('COOSUR', 54, []), firm('Coreysa', 59, ['export to US'])], { ru: false, good: 60, queries: 3, pages: 9 })
    const lines = text.split('\n')
    // 12-28: it meets every condition, so it is said so (not «none confirms every condition»), and comes first
    expect(lines[0]).toBe('1 meet the conditions (export to US), but the place or details are not confirmed on their pages; check:')
    expect(lines[1]).toContain('COOSUR')
    expect(text).not.toContain('None confirms')
    expect(lines[2]).toBe('Likely fits; confirm with them:')
  })
  it('12-28 phone demo: Istanbul hotels under 100 euros, each condition confirmed, scored under 60', () => {
    const hotel = (name: string, price: string) => lead(name, price, 54, `https://booking.example/${encodeURIComponent(name)}`, { facts: [{ label: 'цена', value: price }], unknown: [], meets: ['до 100 евро за ночь'] })
    const text = firmsDigest({ must: ['до 100 евро за ночь'] } as Profile, [hotel('Diamond Beyazit Hotel', '€ 53.86'), hotel('Hotel Esve Istanbul', '€ 63.18')], { ru: true, good: 60, queries: 1, pages: 7 })
    expect(text).not.toContain('Ни один не подтверждает')
    expect(text.split('\n')[0]).toBe('Условия (до 100 евро за ночь) выполнены у 2, но место или детали не подтверждены на их страницах — проверьте:')
    expect(text).toContain('Diamond Beyazit Hotel')
    expect(text).not.toContain('Похоже, подходят')
  })
})

describe('firms: own page with a contact before a directory row (it11 12-25: ensun.io rows above Spain Oil)', () => {
  it('ranks a contactable firm with two open conditions above a directory row with one', () => {
    const firm = (name: string, fit: number, unknown: string[], key: string, email = '') =>
      ({ ...lead(name, '', fit, `https://${name.toLowerCase().replace(/\W+/g, '')}.example`, { facts: [], unknown, meets: unknown.length < 2 ? ['cold-pressed'] : [] }), key, contacts: email ? [{ type: 'email', value: email, source: '', confidence: 'page' }] : [] }) as Lead
    const text = firmsDigest({ must: ['cold-pressed', 'export to US'] } as Profile, [
      firm('Coreysa', 53, ['export to US'], 'list:coreysa|spain|'),
      firm('Mueloliva', 53, ['export to US'], 'list:mueloliva|spain|'),
      firm('Spain Oil', 84, ['cold-pressed', 'export to US'], 'spainoil.com', 'sales@spainoil.example'),
      firm('Acesur', 72, ['cold-pressed', 'export to US'], 'acesur.com', 'info@acesur.example'),
      firm('Albert', 78, ['export to US'], 'aceitesalbert.com', 'aceites@albert.example'),
    ], { ru: false, good: 60, queries: 3, pages: 9 })
    const lines = text.split('\n')
    expect(lines[2]).toContain('Albert')
    expect(lines[3]).toContain('Spain Oil')
    expect(lines.findIndex((l) => l.includes('Acesur'))).toBeLessThan(lines.findIndex((l) => l.includes('Coreysa')))
  })
})

describe('roubles written «р.» are roubles (it10 12-25: «50 778 р.» "currency not shown")', () => {
  it('compares them with ₽ prices and drops the ad tag from links', () => {
    const text = offerDigest({ must: [] } as unknown as Profile, [
      lead('Bosch SPV2IKX10E', '40703 ₽', 70, 'https://wb.example/1', { facts: [{ label: 'price', value: '40703 ₽' }] }),
      lead('Bosch SPS 68M62', '50 778 р.', 70, 'https://kazan.example/2', { facts: [{ label: 'price', value: '50 778 р.' }] }),
    ], { ru: true, good: 60, queries: 1, pages: 2 })
    expect(text).not.toContain('валюта не указана')
    expect(shownUrl('https://market.yandex.ru/card/x/1?do-waremd5=abc&cpm-adv=1')).toBe('https://market.yandex.ru/card/x/1?do-waremd5=abc')
  })
})

describe('one offer from its card and a category page is listed once (it11 12-25: MIRAGE at 4 125 ₽ in both lists)', () => {
  it('kept where it meets everything', () => {
    const tyre = (name: string, url: string, unknown: string[]) => lead(name, '4125 ₽', 70, url, { facts: [{ label: 'цена', value: '4125 ₽' }], unknown, meets: unknown.length ? ['205/55 R16'] : ['205/55 R16', 'комплект из 4 штук'] })
    const card = tyre('Шины зимние MIRAGE MR-W662 205/55 R16 91H шипованная зимняя резина', 'https://market.example/card/1', [])
    const row = tyre('MIRAGE MR-W662 205/55 R16 91H шипованная зимняя резина', 'https://market.example/category', ['комплект из 4 штук'])
    expect(sameOffer(card, row)).toBe(true)
    const text = offerDigest({ must: ['205/55 R16', 'комплект из 4 штук'] } as Profile, [card, row], { ru: true, good: 60, queries: 1, pages: 2 })
    expect(text).not.toContain('Возможно, подходят')
    const other = lead('American Airlines: EWR→MIA 12:20–15:39', '182 €', 70, 'https://k.example/2')
    expect(sameOffer(lead('American Airlines: EWR→MIA 06:00–09:15', '182 €', 70, 'https://k.example/1'), other)).toBe(false)
  })
})

describe('it12 12-27: notes that say nothing go; a service is answered with its price', () => {
  it('keeps only the sentences of a note that tell something', () => {
    expect(tidyFact('Цена 3 900 ₽. Состояние неизвестно. Доступность неизвестна. Место продажи неизвестно', '3 900 ₽')).toBe('')
    expect(tidyFact('Цена с картой Яндекс Пэй 37363 ₽ вместо 37 363 ₽, Рейтинг товара: 5.0 из 5 Оценок: (1) · 22 купили 5.0 (1) ·…', '37363 ₽')).toBe('')
    expect(tidyFact('£35. Condition: good to fair condition. Availability: unknown.', '£35')).toBe('Condition: good to fair condition.')
    expect(tidyFact('Шипованная зимняя резина. Цена с картой Яндекс Пэй 4125 ₽ вместо 4 125 ₽', '4125 ₽')).toBe('Шипованная зимняя резина.')
    expect(tidyFact('possible deliver if local', '£65')).toBe('possible deliver if local')
    expect(tidyFact('4 ч 45 м · Открыть Ostrovok.ru в новой вкладке', '4 782 ₽')).toBe('4 ч 45 м')
    expect(tidyFact('Found', '€91')).toBe('')
  })
  it('an offer row shows no junk and no "was" of the same price', () => {
    const p0 = { must: ['взрослый'] } as Profile
    const a = lead('Велосипед Stels Navigator 750', '3 900 ₽', 70, 'https://komissionki.ru/x', {
      facts: [{ label: 'цена', value: '3 900 ₽' }, { label: 'описание', value: 'Цена 3 900 ₽. Состояние неизвестно. Доступность неизвестна.' }],
      meets: ['взрослый'],
      history: [{ at: 0, facts: [{ label: 'цена', value: '3900' }] }],
    })
    const text = offerDigest(p0, [a], { ru: true, good: 60, queries: 1, pages: 1 })
    expect(text).toContain('1. Велосипед Stels Navigator 750 — 3 900 ₽ — https://komissionki.ru/x')
    expect(text).not.toMatch(/неизвест|было/)
  })
  it("a service's rows carry their price; with no conditions the heading says best matches; a platform's home page is no answer", () => {
    const pt = { must: [], fields: ['цена', 'опыт'] } as unknown as Profile
    const tutor = lead('Математики.бел', '75 Br', 82, 'https://yandex.by/maps/org/matematiki_bel/134890126549/', {
      location: 'ул. Притыцкого, 97, Минск',
      facts: [{ label: 'цена', value: '75 Br' }, { label: 'опыт', value: 'Стаж 25 лет' }],
      contacts: [{ type: 'phone', value: '+375296342465', source: 'x', confidence: 'page' }],
    })
    const platform = lead('Preply', '18 $', 64, 'https://preply.com', { facts: [{ label: 'цена', value: 'USD' }] })
    const text = firmsDigest(pt, [tutor, platform], { ru: true, good: 60, queries: 3, pages: 48 })
    expect(text).toContain('Лучше всего подходят: 1.')
    expect(text).toContain('1. Математики.бел (ул. Притыцкого, 97, Минск) · 75 Br · Стаж 25 лет · +375296342465 — https://yandex.by/maps/org/matematiki_bel/134890126549/')
    expect(text).not.toMatch(/по всем условиям/)
    expect(text.indexOf('Preply')).toBeGreaterThan(text.indexOf('Похоже'))
    // a price glued by the page is spaced, a sentence with a number is no price, the same price seen before is no change
    const t2 = firmsDigest(pt, [
      lead('Сергиенко В.О.', '30 Br90 мин', 80, 'https://yandex.by/maps/org/1/', { location: 'Минск', facts: [{ label: 'цена', value: '30 Br90 мин' }] }),
      lead('Тягушева И. А.', '', 80, 'https://yandex.by/maps/org/2/', { location: 'Минск', facts: [{ label: 'цена', value: 'актуальна при покупке абонемента на 8 занятий' }] }),
      lead('Математики.бел', '', 82, 'https://yandex.by/maps/org/3/', { location: 'Минск', facts: [{ label: 'цена', value: '75 Br' }], history: [{ at: 0, facts: [{ label: 'цена', value: '75 Br1 ак.час' }] }] }),
    ], { ru: true, good: 60, queries: 3, pages: 48 })
    expect(t2).toContain('Сергиенко В.О. (Минск) · 30 Br 90 мин —')
    expect(t2).toContain('Тягушева И. А. (Минск) —')
    expect(t2).toContain('Математики.бел (Минск) · 75 Br —')
    // cheapest of the best first (it12 12-27)
    expect(t2.indexOf('Сергиенко')).toBeLessThan(t2.indexOf('Математики.бел'))
    expect(t2.indexOf('Математики.бел')).toBeLessThan(t2.indexOf('Тягушева'))
  })
  it("a tutor naming only Russia's exams for a Minsk request is noted and shown last (it12 12-27 ru-math-parent-minsk)", () => {
    const pm = { must: [], fields: ['цена'], areas: ['Минск'] } as unknown as Profile
    const rows = [
      lead('Светлана Леонидовна', '20 Br', 80, 'https://minsk.repetit.ru/repetitor.aspx?id=320173', { what: 'Еще: ОГЭ, ЕГЭ, школьный курс', location: 'Минск', facts: [{ label: 'цена', value: '20 Br' }] }),
      lead('Губанов Н. Н.', '34 Br', 70, 'https://minsk.repetitors.info/1', { what: '34 — 37 Br/60 мин. по ЦТ по математике. 40 Br/60 мин. по ЕГЭ', location: 'Минск', facts: [{ label: 'цена', value: '34 Br' }] }),
      lead('Дубкович А. А.', '18 Br', 70, 'https://minsk.repetitors.info/2', { what: 'Математика 18 — 26 Br/60 мин', location: 'Минск', facts: [{ label: 'цена', value: '18 — 26 Br/60 мин' }] }),
    ]
    const text = firmsDigest(pm, rows, { ru: true, good: 60, queries: 3, pages: 9 })
    expect(text).toMatch(/3\. Светлана Леонидовна .*готовит к ОГЭ\/ЕГЭ — это экзамены России/)
    expect(text).toMatch(/1\. Дубкович/)
    expect(text).not.toMatch(/Губанов.*ОГЭ\/ЕГЭ — это/)
    expect(firmsDigest({ ...pm, areas: ['Москва'] } as Profile, rows, { ru: true, good: 60, queries: 3, pages: 9 })).not.toContain('экзамены России')
  })
  it('a tutor of another subject is no answer to a maths request (it12 12-27: «Преподаватель немецкого языка»)', () => {
    const pm = { must: [], fields: ['цена'], areas: ['Минск'], item: 'репетитор по математике' } as unknown as Profile
    const german = lead('Алмазова Екатерина Юрьевна', '60 Br', 56, 'https://zoon.by/minsk/p-repetitor/ekaterina_yurevna_almazova/', { what: 'Отличный специалист. Преподаватель немецкого языка.', location: 'Минск' })
    const both = lead('Светлана Алексеевна', '153 руб', 56, 'https://minsk.repetit.ru/1', { what: 'Преподает математику, информатику, физику', location: 'Минск' })
    const algebra = lead('Иванова', '20 Br', 56, 'https://minsk.repetit.ru/2', { what: 'Алгебра и геометрия, 7-11 класс', location: 'Минск' })
    const plain = lead('Петрова', '25 Br', 56, 'https://minsk.repetit.ru/3', { what: 'Стаж 20 лет', location: 'Минск' })
    const text = firmsDigest(pm, [german, both, algebra, plain], { ru: true, good: 60, queries: 3, pages: 9 })
    expect(text).not.toContain('Алмазова')
    expect(text).toContain('Светлана Алексеевна')
    expect(text).toContain('Иванова')
    expect(text).toContain('Петрова')
  })
})

describe('it12 12-27: a firm only an article names is not shown beside firms with their own pages', () => {
  it('drops a list row with no contact when three own pages are there', () => {
    const pb = { must: ['cold-pressed', 'export', 'US'], resultKind: 'business' } as unknown as Profile
    const firm = (name: string, extra: Partial<Lead> = {}) =>
      lead(name, '', 70, `https://${name.toLowerCase().replace(/\W+/g, '')}.example/`, { facts: [], unknown: ['cold-pressed'], contacts: [{ type: 'email', value: `info@${name.toLowerCase()}.example`, source: 'page', confidence: 'page' }], ...extra })
    const rows = [firm('Spain Oil'), firm('Aperoliva'), firm('Heras'), firm('Branche', { key: 'list:branche|southern|40', contacts: [], url: 'https://www.mashed.com/1901858/best-worst-olive-oil-brands/' })]
    const text = firmsDigest(pb, rows, { ru: false, good: 60, queries: 7, pages: 93 })
    expect(text).toContain('Spain Oil')
    expect(text).not.toContain('Branche')
    expect(firmsDigest(pb, rows.slice(2), { ru: false, good: 60, queries: 7, pages: 93 })).toContain('Branche')
  })
})

describe('it12 12-27: a model year far newer than others at the same money is doubted', () => {
  it('notes it and lists it after the others', () => {
    const pc = { must: ['used Toyota RAV4', 'under $22,000'] } as Profile
    const car = (name: string, price: string, url: string) => lead(name, price, 80, url, { facts: [{ label: 'price', value: price }], meets: ['used Toyota RAV4', 'under $22,000'] })
    const text = offerDigest(pc, [
      car('2025 Toyota RAV4 Hybrid LE AWD (Natl)', '$16,950', 'https://craigslist.example/1'),
      car('2019 Toyota RAV4 LE', '$16,895', 'https://autolist.example/2'),
      car('2019 Toyota RAV4 XLE', '$17,900', 'https://autolist.example/3'),
      car('2020 Toyota RAV4', '$21,723', 'https://cars.example/4'),
    ], { ru: false, good: 60, queries: 12, pages: 113 })
    expect(text).toContain('2025 Toyota RAV4 Hybrid LE AWD (Natl) — $16,950 · far newer than others at the same price')
    expect(text.indexOf('2025 Toyota')).toBeGreaterThan(text.indexOf('2020 Toyota'))
    expect(text).not.toMatch(/2019 Toyota RAV4 LE — \$16,895 · far newer/)
  })
})

describe("a row whose link is a site's list (it12 12-27 en-used-rav4: two RAV4s on autolist's Denver page)", () => {
  it('is noted and comes after rows with their own ad link', () => {
    const pc = { must: ['used Toyota RAV4', '2019 or newer'] } as unknown as Profile
    const rows = [
      lead('2019 Toyota RAV4 LE', '$16,895', 80, 'https://www.autolist.com/toyota-rav4-denver-co'),
      lead('2019 Toyota RAV4 XLE', '$16,895', 80, 'https://www.autolist.com/toyota-rav4-denver-co'),
      lead('2020 Toyota RAV4 XLE', '$19,500', 80, 'https://denver.craigslist.org/cto/d/denver-2020-toyota-rav4-xle/7801234567.html'),
      lead('2019 Toyota RAV4', '$21,723', 80, 'https://www.cars.com/shopping/toyota-rav4/denver-co/'),
    ].map((l) => ({ ...l, facts: [{ label: 'price', value: priceOf(l.facts)!.value }] }))
    const text = offerDigest(pc, rows, { ru: false, good: 60, queries: 3, pages: 9 })
    expect(text, text).toMatch(/1\. 2020 Toyota RAV4 XLE — \$19,500 — https:\/\/denver\.craigslist/)
    expect(text).toMatch(/2019 Toyota RAV4 LE — \$16,895 · the link opens the site's list/)
    expect(text).toMatch(/2019 Toyota RAV4 — \$21,723 · the link opens the site's list/)
    expect(text).not.toMatch(/XLE — \$19,500 · the link/)
    expect(text).toContain("Cheapest first, those with a link to the ad itself first:")
    expect(listLink(lead('Bosch SPV2IKX10E', '40 703 ₽', 80, 'https://www.wildberries.ru/catalog/123456789/detail.aspx'), [])).toBe(false)
    expect(listLink(lead('Stels Navigator', '4 350 ₽', 80, 'https://shop.example/products/stels-navigator-300'), [])).toBe(false)
  })
})

describe('a fact that is the name again is not shown twice (phone run 9 12-30: raspisanija.ru train lines)', () => {
  it('drops the name repeated as a fact, keeps a fact with words of its own', () => {
    const name = 'raspisanija.ru: 130Х Москва — Казань · РЖД/ФПК Дешевле всех Казанский вокзал Казань-Пасс. 00:20–13:27'
    const again = lead(name, '1 683 ₽', 70, 'https://raspisanija.ru/train/130h-moskva-kazan/', {
      facts: [
        { label: 'price', value: '1 683 ₽' },
        { label: 'train', value: '130Х Москва — Казань РЖД/ФПК Дешевле всех Казанский вокзал К' },
      ],
    })
    const text = offerDigest({ must: ['поездом'] } as Profile, [again], { ru: true, good: 60, queries: 1, pages: 1 })
    expect(text).toContain(`${name} — 1 683 ₽ — https://raspisanija.ru/train/130h-moskva-kazan/`)
    const own = lead('130Х Москва — Казань', '1 683 ₽', 70, 'https://raspisanija.ru/train/130h-moskva-kazan/', {
      facts: [
        { label: 'price', value: '1 683 ₽' },
        { label: 'вагон', value: 'плацкарт, 13 ч 7 мин в пути' },
      ],
    })
    expect(offerDigest({ must: ['поездом'] } as Profile, [own], { ru: true, good: 60, queries: 1, pages: 1 })).toContain('· плацкарт, 13 ч 7 мин в пути')
  })
})

describe('an offer\'s own words that repeat its name (12-30 phone run 14: each train said twice on the phone)', () => {
  it('keeps only what the name does not say; words mostly new stay as they are', () => {
    const name = '130Х Москва — Казань · РЖД/ФПК Дешевле всех Казанский вокзал Казань-Пасс. 00:20–13:27'
    expect(unnamedPart('130Х Москва — Казань РЖД/ФПК Дешевле всех 00:20 Казанский вокзал 13 ч 07 мин 13:27 Казань-Пасс. Плацкарт 1', name)).toBe('13 ч 07 мин · Плацкарт 1')
    expect(unnamedPart('130Х Москва — Казань 00:20', name)).toBe('')
    expect(unnamedPart('Купе, бельё включено, 2 места у окна', name)).toBe('Купе, бельё включено, 2 места у окна')
  })
})

describe('a list entry\'s price is its own (12-31 phone run 22: three trains at biletyplus\'s headline «от 1539 р.»)', () => {
  const note = 'Отправление 13:00 Москва Казанский вокзал, Прибытие 00:27 Казань Казань-2 (Восстание-Пасс.). 11 ч 27 мин. Плацкарт от 2 411 ₽, Купе от 3 536 ₽, СВ от 13 057 ₽. Ежедневно по 29 апреля 2027.'
  it('a price its words do not have gives way to their lowest one', () => {
    expect(ownPrice([{ label: 'цена', value: 'от 1539 р. (самый дешевый)' }, { label: 'график', value: '' }], note)).toEqual([{ label: 'цена', value: 'от 2 411 ₽' }, { label: 'график', value: '' }])
  })
  it('a price its words have, words with no price, or another money: as it was', () => {
    const f = [{ label: 'цена', value: 'от 3 536 ₽' }]
    expect(ownPrice(f, note)).toBe(f)
    expect(ownPrice([{ label: 'цена', value: 'от 1539 р.' }], 'Отправление 13:00, прибытие 00:27')[0].value).toBe('от 1539 р.')
    expect(ownPrice([{ label: 'price', value: '€25' }], note)[0].value).toBe('€25')
  })
  it('an amount off or back is no price of it', () => {
    expect(ownPrice([{ label: 'цена', value: '3 000 ₽' }], 'Велосипед, скидка 500 ₽, кешбэк 171 ₽')[0].value).toBe('3 000 ₽')
  })
})

describe('clock times are no price (12-31 phone run 24: 082И «— 16:38 12 ч 32 м в пути 05:10 … (валюта не указана)» among the fits)', () => {
  it('a price field holding a row\'s times and stations has no price; times beside money do', () => {
    expect(priceOf([{ label: 'цена', value: '16:38 12 ч 32 м в пути 05:10 1 янв, пт Казанский вокзал 2 янв, сб Казань-2 − Восстание Пасс. Казань' }])).toBeUndefined()
    expect(priceOf([{ label: 'цена', value: '9,2 20:40 11 ч 20 м в пути 08:00 1 янв' }])).toBeUndefined()
    expect(priceOf([{ label: 'цена', value: '20:40–08:00 от 8 590 ₽' }])?.price).toBe(8590)
    expect(priceOf([{ label: 'price', value: '06:03 EWR – 13:38 MIA, 109 EUR' }])?.price).toBe(109)
    expect(priceOf([{ label: 'цена', value: '1 780' }])?.price).toBe(1780)
  })
})

describe('times that contradict the time on the way are not shown (12-31 phone run 32: rasp.ru 130Х «Отправление 13:00, прибытие 13:27. Время в пути 11 ч 10 мин»)', () => {
  it('drops the clock times and the words naming them', () => {
    expect(withoutClocks('Отправление 13:00, прибытие 13:27. Время в пути 11 ч 10 мин.')).toBe('Время в пути 11 ч 10 мин.')
    expect(withoutClocks('Рейс 9:40–18:00, 3 ч 25 мин')).toBe('Рейс 3 ч 25 мин')
  })
  it('in the list: the warning stays, the wrong hours go', () => {
    const trip = { must: ['поездом', '1 января'], checks: requestChecks('Найди билеты на поезд из Москвы в Казань на 1 января подешевле', ['поездом', '1 января']) } as Profile
    const what = 'Отправление 13:00, прибытие 13:27. Время в пути 11 ч 10 мин. Для Купе от 1 810 ₽.'
    const text = offerDigest(
      trip,
      [lead('Поезд 130Х', 'от 1 810 ₽ (Купе)', 64, 'https://rasp.ru/moskva_kazanskaya_stantsiya/kazan/train', { what, meets: ['поездом', '1 января'], facts: [{ label: 'цена', value: 'от 1 810 ₽ (Купе)' }, { label: 'расписание', value: 'Отправление 13:00, прибытие 13:27. Время в пути 11 ч 10 мин.' }] })],
      { ru: true, good: 60, queries: 1, pages: 3 }
    )
    expect(text).toContain('часы отправления и прибытия не сходятся со временем в пути — проверьте их на странице')
    expect(text).not.toContain('13:00')
    expect(text).toContain('11 ч 10 мин')
  })
})

describe("a route's summary is no ticket (12-31 phone run 33: rome2rio «Поезда — 28 € · курсируют 5 раз(а) в день»)", () => {
  it('is in no list; a named train stays, also one named in its text', () => {
    const trip = { must: ['поездом', '1 января'], checks: requestChecks('Найди билеты на поезд из Москвы в Казань на 1 января подешевле', ['поездом', '1 января']) } as Profile
    const text = offerDigest(
      trip,
      [
        lead('Поезда', '28 €', 45, 'https://www.rome2rio.com/ru/x', { what: 'курсируют 5 раз(а) в день между Москва и Казань', unknown: ['1 января'] }),
        lead('Ж/д билеты онлайн', 'от 2 566 ₽', 45, 'https://example.ru/', { unknown: ['1 января'] }),
        lead('Поезд', 'от 1 898 ₽', 45, 'https://www.tbank.ru/travel/trains/', { what: '128М Москва — Казань 19:40 Сидячий', unknown: ['1 января'] }),
        lead('tutu.ru: 128М Казанский вокзал Казань Пасс 19:16–07:50', '1 959 ₽', 66, 'https://www.tutu.ru/poezda/Moskva/Kazan/?date=01.01.2027'),
      ],
      { ru: true, good: 60, queries: 1, pages: 3 }
    )
    expect(text).not.toContain('28 €')
    expect(text).not.toContain('2 566')
    expect(text).toContain('1 898 ₽')
    expect(text).toContain('1 959 ₽')
  })
})

describe("a page's teaser or the railway alone is no ticket (01-01 phone run 34)", () => {
  it('«Самый быстрый поезд», «Russian Railways (РЖД)», «поезд 2.8» are in no list; a numbered train stays', () => {
    const trip = { must: ['поездом', '1 января'], checks: requestChecks('Найди билеты на поезд из Москвы в Казань на 1 января подешевле', ['поездом', '1 января']) } as Profile
    const text = offerDigest(
      trip,
      [
        lead('Самый быстрый поезд', '494 ₽', 45, 'https://example.ru/a', { what: 'Москва — Казань', unknown: ['1 января'] }),
        lead('Russian Railways (РЖД)', '50 €', 45, 'https://example.com/b', { what: 'Москва — Казань', unknown: ['1 января'] }),
        lead('поезд 2.8', 'от 2 865 ₽', 45, 'https://www.ufs-online.ru/x', { what: 'Москва — Казань', unknown: ['1 января'] }),
        lead('Поезд', 'от 1 898 ₽', 45, 'https://www.tbank.ru/travel/trains/', { what: '128М Москва — Казань 19:40 Сидячий', unknown: ['1 января'] }),
      ],
      { ru: true, good: 60, queries: 1, pages: 3 }
    )
    expect(text).not.toContain('494 ₽')
    expect(text).not.toContain('50 €')
    expect(text).not.toContain('2 865')
    expect(text).toContain('1 898 ₽')
  })
})

describe('private people asked for, a board marks the ads as companies\' (real-app run 01-01: Kufar minivan rentals in Minsk)', () => {
  const ad = (name: string, price: string, seller: 'private' | 'business', id: number) =>
    lead(name, price, seller === 'business' ? 72 : 85, `https://www.kufar.by/item/${id}`, {
      key: `board:https://www.kufar.by/item/${id}`,
      what: `kufar.by · Аренда и прокат · ${seller === 'business' ? 'компания или ИП' : 'частное лицо'}`,
      location: 'Минск, Фрунзенский',
      facts: [{ label: 'цена', value: price }],
      seller,
      evidence: 'page',
    })
  const pr = { must: ['на выходные', 'от частных лиц'], fields: ['цена'], resultKind: 'any', item: 'аренда минивэна', areas: ['Минск'] } as unknown as Profile
  const companies = [ad('Аренда микроавтобуса 7+1 мест Минск VW Caravelle', '250 р.', 'business', 1), ad('Развозка сотрудников на работу. Аренда минивэна 8 мест', '40 р.', 'business', 2)]

  it('they never meet «от частных лиц»: no private ad is said, theirs follow, cheapest first', () => {
    const text = firmsDigest(pr, companies, { ru: true, good: 60, queries: 3, pages: 5 })
    const lines = text.split('\n')
    expect(text).not.toMatch(/Условия \(на выходные, от частных лиц\) выполнены|Подходят по всем условиям/)
    expect(lines[0]).toBe('Ни один не подтверждает все условия (на выходные, от частных лиц).')
    expect(lines[1]).toBe('Объявлений частных лиц не нашлось: здесь это предлагают только компании и ИП. Их объявления (2), сначала дешёвые:')
    expect(lines[2]).toMatch(/^1\. Развозка сотрудников.*40 р\./)
    expect(lines[3]).toMatch(/^2\. Аренда микроавтобуса 7\+1.*250 р\./)
  })

  it('a private person\'s ad meets it and comes first; the companies\' after, said so', () => {
    const text = firmsDigest(pr, [...companies, ad('Минивэн напрокат на выходные, 7 мест', '90 р.', 'private', 3)], { ru: true, good: 60, queries: 3, pages: 5 })
    const lines = text.split('\n')
    expect(lines[0]).toBe('Подходят по всем условиям (на выходные, от частных лиц): 1.')
    expect(lines[1]).toMatch(/^1\. Минивэн напрокат/)
    expect(lines[2]).toBe('Ещё объявления компаний и ИП, не частных лиц (2):')
  })

  // real-app run 7: belcar.by «уточнить: от частных лиц» kept the answer from saying no private ad was found
  it('a page left to check is no private person\'s ad: none found is still said', () => {
    const web = lead('Renault Dokker', '', 58, 'https://belcar.by/arenda-minivena', { what: 'Минивен среднего класса, подойдет для 5 человек', location: 'Минск', unknown: ['от частных лиц'], evidence: 'page' })
    for (const digest of [firmsDigest, offerDigest]) {
      const text = digest({ ...pr, resultKind: 'offer' } as Profile, [...companies, web], { ru: true, good: 60, queries: 3, pages: 5 })
      expect(text).toContain('Объявлений частных лиц не нашлось. Объявления компаний и ИП (2), сначала дешёвые:')
      expect(text).not.toContain('Ещё объявления компаний')
    }
  })

  it('a result meeting «от частных лиц» says so on its line', () => {
    const web = lead('2002 Chrysler Town & Country Limited', '$4,250', 64, 'https://www.cars.com/shopping/minivan/denver-co/', { what: 'Private seller: D. Price: $4,250', location: 'Denver', meets: ['from private people'], evidence: 'page' })
    const en = { must: ['used', 'from private people'], fields: ['price'], resultKind: 'offer', item: 'used minivan', areas: ['Denver'] } as unknown as Profile
    const text = offerDigest(en, [web], { ru: false, good: 60, queries: 3, pages: 5 })
    expect(text).toMatch(/2002 Chrysler Town & Country Limited — \$4,250 .*private seller/)
    // a board's own mark already shown: not twice
    const priv = ad('Минивэн напрокат на выходные, 7 мест', '90 р.', 'private', 3)
    const ru = firmsDigest(pr, [priv], { ru: true, good: 60, queries: 3, pages: 5 })
    expect(ru.match(/частное лицо/g)).toHaveLength(1)
  })

  it('the boards with no such ad are said', () => {
    const text = offerDigest({ ...pr, resultKind: 'offer' } as Profile, companies, { ru: true, good: 60, queries: 3, pages: 5, empty: ['baraholka.onliner.by'] })
    expect(text).toContain('Подходящих объявлений нет на: baraholka.onliner.by.')
    expect(firmsDigest(pr, companies, { ru: false, good: 60, queries: 3, pages: 5, empty: ['craigslist.org'] })).toContain('No fitting ads on: craigslist.org.')
    // run 13 01-02: a board its step read is not also "not read" because a later page of it was refused
    const both = offerDigest({ ...pr, resultKind: 'offer' } as Profile, companies, { ru: true, good: 60, queries: 3, pages: 5, empty: ['avito.ru'], blocked: ['ozon.ru', 'avito.ru'] })
    expect(both).toContain('Не прочитаны (сайт не пустил): ozon.ru.')
    expect(both).toContain('Подходящих объявлений нет на: avito.ru.')
  })

  it('the offers\' answer too (a rental with a price limit is planned as offers)', () => {
    const text = offerDigest({ ...pr, resultKind: 'offer' } as Profile, companies, { ru: true, good: 60, queries: 3, pages: 5 })
    expect(text).not.toContain('Подходят по всем условиям')
    expect(text).toContain('Объявлений частных лиц не нашлось: здесь это предлагают только компании и ИП. Их объявления (2), сначала дешёвые:')
    // no condition about private people: company ads are plain results
    const plain = firmsDigest({ ...pr, must: ['на выходные'] } as Profile, companies, { ru: true, good: 60, queries: 3, pages: 5 })
    expect(plain).not.toContain('компании и ИП. Их объявления')
    expect(plain).toContain('Развозка сотрудников')
  })
})
