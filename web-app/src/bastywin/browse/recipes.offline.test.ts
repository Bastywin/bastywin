import { describe, expect, it } from 'vitest'
import { FixtureEngine, fixtureClock } from './__tests__/fixtureEngine'
import type { BrowseDeps } from './engine'
import { readIntent } from './intent'
import { runBrowse } from './agent'
import { memoryStore, RouteMemory } from './routes'
import { Trace, stepLine } from './trace'
import { BROWSE_SCENARIOS } from './scenarios'
import { flightAnswer, searchFlights } from './recipes/kiwi'

/**
 * Whole requests, from the person's words to the answer, over the saved real pages (offline: live browsing from
 * our machines is on hold, owner 12-24 12:11). The live versions of these are "pending: run from an American
 * machine".
 */

const kiwiPages = [
  { match: (u: string) => u.includes('/dubrovnik-croatia/milan-italy/2026-12-26/2026-12-30') && u.includes('sortBy=price'), file: 'kiwi-rt-dbv-mil-price.html' },
  { match: (u: string) => u.includes('/dubrovnik-croatia/milan-italy/2026-12-26/2026-12-30') && u.includes('sortBy=duration'), file: 'kiwi-rt-dbv-mil-duration.html' },
  { match: (u: string) => u.includes('/milan-italy/dubrovnik-croatia/2026-12-30/no-return'), file: 'kiwi-ow-mil-dbv.html' },
  { match: (u: string) => u.includes('/tivat-montenegro/milan-italy/2026-12-26/no-return'), file: 'kiwi-ow-tiv-mil.html' },
  // the other searches of the plan: a results page with nothing on it
  { match: (u: string) => u.includes('kiwi.com/en/search/results/'), file: 'kiwi-empty-country.html' },
]

describe('whole requests over saved pages', () => {
  it('flights: Dubrovnik or Tivat to Milan, out in 2 days, back 4 days later, max 5 h each way', async () => {
    const intent = await readIntent('Find flights from Dubrovnik or Tivat to Milan, out in 2 days, back 4 days later, max 5 h each way', new Date(2026, 11, 24))
    expect(intent?.kind).toBe('flights')
    const engine = new FixtureEngine(kiwiPages)
    const trace = new Trace()
    const deps = { engine, trace, interactive: true, routes: new RouteMemory(memoryStore(), async () => true), ...fixtureClock() } satisfies BrowseDeps
    const a = await runBrowse(intent!, deps)
    const lines = trace.steps.map((s) => stepLine(s, 'en'))
    // what was typed into the site is shown, search by search
    expect(lines).toContain('Sent to kiwi.com: Dubrovnik ⇄ Milan, 2026-12-26 – 2026-12-30, cheapest first')
    expect(engine.opened.every((o) => o.route === 'tor')).toBe(true)
    expect(a.text).toMatch(/\*\*Dubrovnik or Tivat → Milan, 26\.12 – 30\.12\*\* \(max 5 h each way\)/)
    expect(a.text).toMatch(/\[kiwi\.com\]\(https:\/\/www\.kiwi\.com\/en\/search\/results\//)
    expect(a.text).toMatch(/```bastywin-did\nd[a-z0-9]+\n```$/)
    expect(a.summary).toMatch(/^Sites: 1, searches typed into sites: \d+/)
  })

  it('tutors: Minsk, maths, ЦТ/ЦЭ — the catalogues refuse Tor, the person allows them directly once', async () => {
    const intent = await readIntent('найди лучшего репетитора по математике в Минске, подготовка к ЦТ/ЦЭ, с отзывами и контактами', new Date(2026, 11, 24))
    const engine = new FixtureEngine(
      [
        { match: (u) => u === 'https://minsk.repetitors.info/repetitor/ct-po-matematike/', file: 'repetitors-minsk-ct.html' },
        { match: (u) => u.startsWith('https://profi-bel.by/repetitor/'), file: 'profi-bel-minsk-ct.html' },
        { match: (u) => u.includes('/repetitor/p/LarkinAV/reviews/'), file: 'repetitors-reviews-larkin.html' },
      ],
      ['repetitors.info', 'profi-bel.by']
    )
    const asked: string[] = []
    const trace = new Trace()
    const deps = { engine, trace, interactive: true, routes: new RouteMemory(memoryStore(), async (site) => (asked.push(site), true)), ...fixtureClock() } satisfies BrowseDeps
    const a = await runBrowse(intent!, deps)
    expect(asked).toEqual(['repetitors.info', 'profi-bel.by'])
    expect(a.text).toContain('**Андрей Викторович Ларькин** — 4,96★, 90 отзывов')
    expect(a.text).toContain('Цена: ЦТ по математике')
    expect(a.text).toMatch(/Отзывы: прочитал 8\d, оценок 3 и ниже: \d/)
    expect(a.text).toContain('https://minsk.repetitors.info/repetitor/p/LarkinAV/')
    expect(a.text).not.toMatch(/₽|ЕГЭ/)
    const lines = trace.steps.map((s) => stepLine(s, 'ru'))
    expect(lines).toContain('Отправил на minsk.repetitors.info: математика, ЦТ/ЦЭ, Минск')
    expect(lines.some((l) => /^Не открылся — minsk\.repetitors\.info: did not open over Tor/.test(l))).toBe(true)
  })

  it('tutors: profi-bel opens on its order form with no tutors; its tutors tab is read', async () => {
    const intent = await readIntent('найди лучшего репетитора по математике в Минске, подготовка к ЦТ/ЦЭ, с отзывами и контактами', new Date(2026, 11, 24))
    const engine = new FixtureEngine([
      { match: (u) => u === 'https://minsk.repetitors.info/repetitor/ct-po-matematike/', file: 'repetitors-minsk-ct.html' },
      { match: (u) => u === 'https://profi-bel.by/repetitor/ct/ct-po-matematike/?seamless=1&tabName=PROFILES', file: 'profi-bel-minsk-ct.html' },
      { match: (u) => u === 'https://profi-bel.by/repetitor/ct/ct-po-matematike/', file: 'profi-bel-no-profiles-standin.html' },
      { match: (u) => u.includes('/repetitor/p/LarkinAV/reviews/'), file: 'repetitors-reviews-larkin.html' },
    ])
    const trace = new Trace()
    const deps = { engine, trace, interactive: false, routes: new RouteMemory(memoryStore(), async () => false), ...fixtureClock() } satisfies BrowseDeps
    await runBrowse(intent!, deps)
    const profi = trace.steps.filter((s) => s.site === 'profi-bel.by' && s.kind === 'checked').map((s) => s.text)
    expect(profi[0]).toBe('0 tutors listed')
    expect(Number(profi[1]?.match(/^(\d+) tutors listed/)?.[1])).toBeGreaterThan(0)
    expect(engine.opened.map((o) => o.url)).toContain('https://profi-bel.by/repetitor/ct/ct-po-matematike/?seamless=1&tabName=PROFILES')
  })

  it('the live grader passes scenario (a) on the saved pages', async () => {
    const today = new Date(2026, 11, 24)
    const s = BROWSE_SCENARIOS.find((x) => x.id === 'a-flights-dbv-tiv-milan')!
    const intent = await readIntent(s.request, today)
    const deps = { engine: new FixtureEngine(kiwiPages), trace: new Trace(), interactive: false, routes: new RouteMemory(memoryStore(), async () => false), ...fixtureClock() } satisfies BrowseDeps
    if (intent?.kind !== 'flights') throw new Error('not flights')
    const flights = await searchFlights(deps, intent.trip, 'en', 2)
    const g = s.grade({ intent, flights, answer: flightAnswer(flights, 'en') }, today)
    expect(g.notes.filter((n) => n.startsWith('FAIL'))).toEqual([])
    expect(g.pass).toBe(true)
  })
})
