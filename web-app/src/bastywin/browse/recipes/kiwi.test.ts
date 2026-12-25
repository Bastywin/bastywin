import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildOptions, flightAnswer, judge, kiwiExtract, kiwiPlace, kiwiUrl, planSearches, toOffers, type Trip } from './kiwi'

/** Real Kiwi.com result pages rendered 2026-12-24 (trimmed: scripts and styles out). */
const page = (name: string) => {
  const html = readFileSync(join(__dirname, '..', 'fixtures', name), 'utf8')
  return new DOMParser().parseFromString(html, 'text/html')
}

const RT = 'https://www.kiwi.com/en/search/results/dubrovnik-croatia/milan-italy/2026-12-26/2026-12-30?currency=eur&sortBy=price'
const OW = 'https://www.kiwi.com/en/search/results/milan-italy/dubrovnik-croatia/2026-12-31/no-return?currency=eur&sortBy=price'

describe('Kiwi.com recipe', () => {
  it('builds the result addresses the site uses', () => {
    expect(kiwiUrl('dubrovnik-croatia', 'milan-italy', '2026-12-26', '2026-12-30', 'price')).toBe(RT)
    expect(kiwiUrl('milan-italy', 'dubrovnik-croatia', '2026-12-31', undefined, 'price')).toBe(OW)
    expect(kiwiPlace('Тиват').slug).toBe('tivat-montenegro')
    expect(kiwiPlace('DBV').slug).toBe('dubrovnik-croatia')
    expect(kiwiPlace('Milano', 'Italy').slug).toBe('milano-italy')
    expect(kiwiPlace('Милана').slug).toBe('milan-italy')
  })

  it('reads every round-trip offer: times, duration, stops, airports, carriers, self-transfer, price', () => {
    const r = kiwiExtract(page('kiwi-rt-dbv-mil-price.html'))
    expect(r.offers).toHaveLength(3)
    expect(r.more).toBe(true)
    const o = toOffers(r.offers, RT, 'rt')[0]
    expect(o.price).toBe(346)
    expect(o.currency).toBe('EUR')
    expect(o.selfTransfer).toBe(true)
    expect(o.legs).toHaveLength(2)
    expect(o.legs[0]).toMatchObject({ dep: '20:55', arr: '07:45', plusDays: 1, duration: '10h 50m', minutes: 650, stops: 1, via: ['Barcelona'], from: 'DBV', to: 'BGY' })
    expect(o.legs[0].carriers).toEqual(['Vueling', 'Ryanair'])
    expect(o.legs[1]).toMatchObject({ from: 'MXP', to: 'DBV', stops: 3, via: ['Palermo', 'Tirana', 'Kraków'] })
    expect(o.legs[0].depAt).toMatch(/^2026-12-26T20:55/)
  })

  it('reads one-way offers with "seats left"', () => {
    const r = kiwiExtract(page('kiwi-ow-mil-dbv.html'))
    expect(r.offers.length).toBeGreaterThanOrEqual(3)
    const o = toOffers(r.offers, OW, 'ow')
    expect(o[0].legs).toHaveLength(1)
    expect(o[0]).toMatchObject({ price: 133, seatsLeft: 1, selfTransfer: true })
    expect(o[0].legs[0]).toMatchObject({ from: 'BGY', to: 'DBV', dep: '13:55', minutes: 22 * 60 + 30, via: ['Zagreb'] })
  })

  it('says when a page has no results (Kiwi did not know the place)', () => {
    const r = kiwiExtract(page('kiwi-empty-country.html'))
    expect(r.offers).toHaveLength(0)
  })

  const trip: Trip = {
    from: [kiwiPlace('Dubrovnik'), kiwiPlace('Tivat')],
    to: [kiwiPlace('Milan')],
    out: '2026-12-26',
    back: '2026-12-30',
    maxMinutes: 300,
    maxPrice: 200,
    currency: 'EUR',
  }

  it('plans round trips, each leg one way, nearby airports and open-jaw legs', () => {
    const p = planSearches(trip)
    expect(p.filter((s) => s.kind === 'round')).toHaveLength(4)
    expect(p.some((s) => s.url.includes('/tivat-montenegro/milan-italy/2026-12-26/no-return'))).toBe(true)
    expect(p.some((s) => s.url.includes('/milan-italy/dubrovnik-croatia/2026-12-30/no-return'))).toBe(true)
    // Podgorica is near both; it comes with its ground leg
    const pg = p.find((s) => s.url.includes('/podgorica-montenegro/milan-italy/'))
    expect(pg?.ground?.text).toMatch(/Tivat|Dubrovnik/)
    // a named airport is never searched again as "nearby"
    expect(p.filter((s) => s.url.includes('/tivat-montenegro/milan-italy/2026-12-26/no-return') && s.url.includes('sortBy=price'))).toHaveLength(1)
    expect(p.filter((s) => s.url.includes('/tivat-montenegro/milan-italy/2026-12-26/no-return')).every((s) => !s.ground)).toBe(true)
  })

  it('a nearby airport carries its name and code to the trips it makes (12-25, it8 dbv-milan Podgorica row)', () => {
    const plan = planSearches(trip)
    const pgOut = plan.find((s) => s.kind === 'out' && s.from === 'podgorica-montenegro')!
    const pgBack = plan.find((s) => s.kind === 'back' && s.to === 'podgorica-montenegro')!
    expect([pgOut.ground?.place, pgOut.ground?.placeRu]).toEqual(['Podgorica (TGD)', 'Подгорица (TGD)'])
    const out = toOffers(kiwiExtract(page('kiwi-ow-tiv-mil.html')).offers, 'https://x/out', 'out')
    const back = toOffers(kiwiExtract(page('kiwi-ow-mil-dbv.html')).offers, 'https://x/back', 'back')
    const opts = buildOptions([{ s: pgOut, offers: out }, { s: pgBack, offers: back }], { ...trip, maxMinutes: 24 * 60, maxPrice: 10_000 }, 'en')
    expect(opts.length).toBeGreaterThan(0)
    expect(opts.every((o) => o.nearby?.length === 1 && o.nearby[0].place === 'Podgorica (TGD)' && /by car or bus/.test(o.nearby[0].text))).toBe(true)
    const named = buildOptions([{ s: plan.find((s) => s.kind === 'out' && s.from === 'tivat-montenegro')!, offers: out }, { s: plan.find((s) => s.kind === 'back' && s.to === 'dubrovnik-croatia')!, offers: back }], { ...trip, maxMinutes: 24 * 60, maxPrice: 10_000 }, 'en')
    expect(named.every((o) => !o.nearby)).toBe(true)
  })

  it('another day allowed is searched one way too ("27 или 28 декабря")', () => {
    const p = planSearches({ ...trip, outAlso: ['2026-12-27'], backAlso: ['2026-12-31'] })
    expect(p.some((s) => s.kind === 'out' && s.url.includes('/2026-12-27/no-return'))).toBe(true)
    expect(p.some((s) => s.kind === 'back' && s.url.includes('/2026-12-31/no-return'))).toBe(true)
  })

  it('time and budget are hard conditions', () => {
    expect(judge([95, 100], 180, trip, 'en')).toEqual([])
    expect(judge([95, 320], 180, trip, 'en')[0]).toMatch(/5h 20m in the air/)
    expect(judge([95, 100], 250, trip, 'en')[0]).toMatch(/budget 200/)
  })

  it('pairs one-way tickets into trips (open-jaw named) and keeps those over the limits apart', () => {
    const out = toOffers(kiwiExtract(page('kiwi-ow-tiv-mil.html')).offers, 'https://x/out', 'out')
    const back = toOffers(kiwiExtract(page('kiwi-ow-mil-dbv.html')).offers, 'https://x/back', 'back')
    const rt = toOffers(kiwiExtract(page('kiwi-rt-dbv-mil-price.html')).offers, RT, 'rt')
    const plan = planSearches(trip)
    const opts = buildOptions(
      [
        { s: plan.find((s) => s.kind === 'round')!, offers: rt },
        { s: plan.find((s) => s.kind === 'out' && s.from === 'tivat-montenegro')!, offers: out },
        { s: plan.find((s) => s.kind === 'back' && s.to === 'dubrovnik-croatia')!, offers: back },
      ],
      { ...trip, maxMinutes: 24 * 60, maxPrice: 10_000 },
      'en'
    )
    expect(opts.length).toBeGreaterThan(3)
    const jaw = opts.find((o) => o.separate && o.openJaw)
    expect(jaw).toBeTruthy()
    expect(jaw!.price).toBe(jaw!.out.price + jaw!.back!.price)
    // with the person's real limits (5 h, 200 €) the 10-hour self-transfer trips are not matches
    const strict = buildOptions([{ s: plan[0], offers: rt }], trip, 'en')
    expect(strict.every((o) => !o.meets)).toBe(true)
    const text = flightAnswer({ trip, options: strict, oneWay: [], searched: plan, blocked: [{ site: 'airserbia.com', why: 'did not open over Tor: Cloudflare check; not opened directly (your choice)', url: 'https://www.airserbia.com/en' }], checkedAt: Date.UTC(2026, 11, 24, 10, 40) }, 'en')
    expect(text).toMatch(/Nothing meets your limits/)
    expect(text).toContain(RT)
    expect(text).toContain('⚠ airserbia.com could not be read (did not open over Tor: Cloudflare check): https://www.airserbia.com/en')
    expect(text).toContain('Bastywin can open it directly from your address if you allow it')
    expect(text).toMatch(/346 €/)
  })
})
