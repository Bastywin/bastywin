import { describe, expect, it } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { CdpEngine } from './cdpEngine'
import type { BrowseDeps } from './engine'
import { Trace, stepLine } from './trace'
import { flightAnswer, kiwiPlace, searchFlights } from './recipes/kiwi'
import { addDays, isoDay } from './dates'

/**
 * Recipes against the live sites, without a model (the full scenarios with the small model are in
 * agents/scenarios.ts + browse/suite.live.test.ts). Skipped unless BROWSE_LIVE=1:
 *   BROWSE_CDP=http://127.0.0.1:9222 (e2e/browse_chrome.sh)  BROWSE_TOR=socks5://127.0.0.1:9050  BROWSE_DIRECT=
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
    interactive: false,
    routes: {
      first: async () => (process.env.BROWSE_ROUTE === 'direct' ? 'direct' : 'tor'),
      afterTor: async () => process.env.BROWSE_ALLOW_DIRECT === '1',
    },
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
      save('flights', { answer: text, options: r.options.slice(0, 20), steps: trace.steps })
      expect(r.options.length + r.blocked.length).toBeGreaterThan(0)
    },
    20 * 60_000
  )
})
