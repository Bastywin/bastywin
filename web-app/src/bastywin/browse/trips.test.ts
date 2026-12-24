import { describe, expect, it } from 'vitest'
import { departureResults, flightResults, transportOf, tripOf } from './trips'
import { planSearches, type FlightResult } from './recipes/kiwi'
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
    expect(oneWay).toEqual(['2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30'])
    expect(plan.some((s) => s.kind === 'round')).toBe(true)
    // a return named: a round trip, no extra days
    const r = await tripOf('flights Dubrovnik to Milan, out December 26, back December 30', ['Dubrovnik', 'Milan'], today)
    expect(r?.flexOut).toBeUndefined()
    const ow = await tripOf('flights Dubrovnik to Milan December 26-30, one way', ['Dubrovnik', 'Milan'], today)
    expect(ow).toMatchObject({ back: undefined })
    expect(ow?.flexOut).toBeUndefined()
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
    const d = departureResults(
      [
        { site: 'bus.example', url: 'https://bus.example/r', date: '2026-12-25', dep: '06:40', arr: '09:05', price: 12, currency: 'EUR', priceText: '12 €', text: 'RegioJet' },
        { site: 'bus.example', url: 'https://bus.example/r', date: '2026-12-25', dep: '10:15', arr: '12:40', price: 9, currency: 'EUR', priceText: '9 €', text: 'FlixBus' },
        { site: 'bus.example', url: 'https://bus.example/r', date: '2026-12-25', text: 'no time, no price' },
      ],
      { from: 'Острава', to: 'Брно' },
      'ru'
    )
    expect(d.map((x) => [x.name, x.fit, x.facts?.[1].value])).toEqual([
      ['bus.example: Острава → Брно 06:40–09:05', 72, '25.12 06:40 → 09:05'],
      ['bus.example: Острава → Брно 10:15–12:40', 80, '25.12 10:15 → 12:40'],
    ])
  })
})
