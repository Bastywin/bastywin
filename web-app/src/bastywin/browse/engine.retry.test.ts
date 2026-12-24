import { describe, expect, it } from 'vitest'
import { FixtureEngine, fixtureClock } from './__tests__/fixtureEngine'
import { Trace } from './trace'
import { SiteWindow, type BrowseDeps } from './engine'
import type { Route } from './types'

/** A site whose first `breaks` direct visits fail with `error` (it5 12-24: minsk.repetitors.info, HTTP2 error once). */
class Flaky extends FixtureEngine {
  constructor(private breaks: number, private error: string) {
    super([{ match: (u) => u.includes('kufar.by'), file: 'kufar-velosiped.html' }])
  }
  async open(url: string, route: Route) {
    if (this.breaks-- > 0) {
      this.opened.push({ url, route })
      throw new Error(`could not open: ${this.error}`)
    }
    return super.open(url, route)
  }
}

const URL_ = 'https://www.kufar.by/l/r~minsk/velosipedy'
const depsFor = (engine: FixtureEngine, trace = new Trace()): BrowseDeps => ({ engine, trace, interactive: false, routes: { first: async () => 'direct' as Route, afterTor: async () => false }, ...fixtureClock() })

describe('opening a site directly: a connection that broke on the way', () => {
  it('is tried once more, and the page is read', async () => {
    const engine = new Flaky(1, 'net::ERR_HTTP2_PROTOCOL_ERROR')
    const trace = new Trace()
    const win = await SiteWindow.open(depsFor(engine, trace), URL_)
    expect(win.site).toBe('kufar.by')
    expect(engine.opened.map((o) => o.route)).toEqual(['direct', 'direct'])
    expect(trace.steps.some((s) => s.kind === "note" && /connection broke \(net::ERR_HTTP2_PROTOCOL_ERROR\): trying once more/.test(s.text))).toBe(true)
  })

  it('only once: a second break gives the site up with the error', async () => {
    const engine = new Flaky(2, 'net::ERR_CONNECTION_RESET')
    await expect(SiteWindow.open(depsFor(engine), URL_)).rejects.toThrow(/ERR_CONNECTION_RESET/)
    expect(engine.opened).toHaveLength(2)
  })

  it('a site that does not answer at all is not asked again', async () => {
    const engine = new Flaky(5, 'net::ERR_TIMED_OUT')
    await expect(SiteWindow.open(depsFor(engine), URL_)).rejects.toThrow(/ERR_TIMED_OUT/)
    expect(engine.opened).toHaveLength(1)
  })
})
