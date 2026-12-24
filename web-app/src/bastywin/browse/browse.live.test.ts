import { describe, expect, it } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { CdpEngine } from './__tests__/cdpEngine'
import type { BrowseDeps } from './engine'
import { Trace, stepLine } from './trace'
import { flightAnswer, kiwiPlace, searchFlights } from './recipes/kiwi'
import { addDays, isoDay } from './dates'
import { memoryStore, RouteMemory } from './routes'
import { cityOf, searchTutors, subjectOf, tutorAnswer, wantsExam, type TutorQuery } from './recipes/tutors'
import { buyAnswer, searchShops, type BuyQuery } from './recipes/shops'
import { contactsAnswer, siteContacts } from './navigator'

/**
 * Recipes against the live sites, without a model. Skipped unless BROWSE_LIVE=1. From our own machines only through
 * e2e/browse_chrome.sh (Chromium with Tor as its only way out, owner 12-24 12:28):
 *   BROWSE_CDP=http://127.0.0.1:9222  BROWSE_TOR=socks5://<tor>:9050  BROWSE_DIRECT= (unset: there is no direct route)
 *   BROWSE_ROUTE=tor|direct (first route)  BROWSE_ALLOW_DIRECT=1 (the person says yes to "open directly?")
 *   BROWSE_ONLY=flights,...  BROWSE_OUT=/out
 */
const live = process.env.BROWSE_LIVE === '1'
const only = (process.env.BROWSE_ONLY ?? '').split(',').filter(Boolean)
const want = (id: string) => !only.length || only.includes(id)

export function liveDeps(trace: Trace, engine = new CdpEngine()): BrowseDeps {
  return {
    engine,
    trace,
    interactive: true,
    // as in the app: Tor first; a site that blocks Tor is asked about once ("open directly?"), and the answer is kept
    routes:
      process.env.BROWSE_ROUTE === 'direct'
        ? { first: async () => 'direct', afterTor: async () => false }
        : new RouteMemory(memoryStore(), async (site, why) => {
            console.log(`[asked] open ${site} directly? (${why}) -> ${process.env.BROWSE_ALLOW_DIRECT === '1' ? 'yes' : 'no'}`)
            return process.env.BROWSE_ALLOW_DIRECT === '1'
          }),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
  }
}

function save(id: string, data: unknown) {
  const out = process.env.BROWSE_OUT
  if (!out) return
  mkdirSync(out, { recursive: true })
  writeFileSync(`${out}/${id}.json`, JSON.stringify(data, null, 1))
}

describe.skipIf(!live)('Browsing recipes, live', () => {
  it.skipIf(!want('flights'))(
    'flights Dubrovnik or Tivat to Milan, out in 2 days, back 4 days later, max 5 h each way',
    async () => {
      const trace = new Trace()
      trace.onStep((s) => console.log(stepLine(s, 'en')))
      const out = isoDay(addDays(new Date(), 2))
      const back = isoDay(addDays(new Date(), 6))
      const engine = new CdpEngine()
      const r = await searchFlights(liveDeps(trace, engine), { from: [kiwiPlace('Dubrovnik'), kiwiPlace('Tivat')], to: [kiwiPlace('Milan')], out, back, maxMinutes: 300 }, 'en', 2)
      engine.shutdown()
      const text = flightAnswer(r, 'en')
      console.log(text)
      save('flights', { answer: text, options: r.options.filter((o) => o.meets).concat(r.options.filter((o) => !o.meets).slice(0, 10)), steps: trace.steps })
      expect(r.options.length + r.blocked.length).toBeGreaterThan(0)
    },
    20 * 60_000
  )

  for (const [id, text] of [
    ['tutors', 'найди лучшего репетитора по математике в Минске, подготовка к ЦТ/ЦЭ, с отзывами и контактами'],
    ['tutors-msk', 'найди репетитора по математике в Москве для подготовки к ЕГЭ, с отзывами'],
  ])
  it.skipIf(!want(id))(
    text,
    async () => {
      const trace = new Trace()
      trace.onStep((s) => console.log(stepLine(s, 'ru')))
      const c = cityOf(text)!
      const q: TutorQuery = { text, country: c.country, city: c.key, subject: subjectOf(text), exam: wantsExam(text) }
      const engine = new CdpEngine()
      const r = await searchTutors(liveDeps(trace, engine), q, { top: 4 })
      engine.shutdown()
      const answer = tutorAnswer(r, 'ru')
      console.log(answer)
      save(id, { answer, providers: r.providers, rejected: r.rejected, blocked: r.blocked, steps: trace.steps })
      expect(r.providers.length + r.blocked.length).toBeGreaterThan(0)
    },
    20 * 60_000
  )

  for (const [id, q] of [
    ['shops-eu', { product: 'airpods pro 2', country: 'EU', text: 'find the cheapest airpods pro 2' }],
    ['shops-by', { product: 'велосипед', country: 'BY', city: 'minsk', text: 'ищу велосипед очень дёшево в Минске' }],
    ['shops-ru', { product: 'iphone 15', country: 'RU', text: 'где дешевле купить iphone 15' }],
  ] as Array<[string, BuyQuery]>) {
    it.skipIf(!want(id))(
      `every shop of ${q.country}: ${q.product}`,
      async () => {
        const trace = new Trace()
        const lang = /[а-я]/i.test(q.text) ? 'ru' : 'en'
        trace.onStep((s) => console.log(stepLine(s, lang)))
        const engine = new CdpEngine()
        const r = await searchShops(liveDeps(trace, engine), q, 2)
        engine.shutdown()
        const answer = buyAnswer(r, lang)
        console.log(answer)
        save(id, { answer, offers: r.offers, reads: r.reads.map((x) => ({ site: x.shop.host, status: x.status, why: x.why, n: x.listings.length, url: x.url })), rejected: r.rejected.slice(0, 40), steps: trace.steps })
        expect(r.reads.length).toBeGreaterThan(0)
      },
      20 * 60_000
    )
  }

  // a site without a recipe: its contacts page found and read (BROWSE_SITES=https://a.by,https://b.com)
  for (const site of (process.env.BROWSE_SITES ?? '').split(',').filter(Boolean)) {
    it.skipIf(!want('contacts'))(
      `contacts of ${site}`,
      async () => {
        const trace = new Trace()
        trace.onStep((s) => console.log(stepLine(s, 'ru')))
        const engine = new CdpEngine()
        const r = await siteContacts(liveDeps(trace, engine), site)
        engine.shutdown()
        const answer = contactsAnswer(r, 'ru')
        console.log(answer)
        save(`contacts-${new URL(site).hostname}`, { answer, result: r, steps: trace.steps })
        expect(r.site).toBeTruthy()
      },
      5 * 60_000
    )
  }
})
