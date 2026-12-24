import { readFileSync } from 'node:fs'
import { join } from 'node:path'
// @ts-expect-error jsdom ships no types here; only the test engine uses it
import { JSDOM } from 'jsdom'
import type { Route, SiteEngine } from '../types'

/**
 * A site window over saved real pages, for offline tests of whole recipes (live browsing is on hold, owner 12-24
 * 12:11). Each URL is served from its fixture in its own jsdom window at that URL, so the page script and the
 * extractors run as in a real window. A URL without a fixture times out, as a site that refuses a visitor would;
 * `torBlocked` hosts time out over Tor only (the Belarusian catalogues).
 */
export class FixtureEngine implements SiteEngine {
  readonly opened: Array<{ url: string; route: Route }> = []
  private wins = new Map<string, { window: { eval(js: string): unknown; close(): void } }>()
  private seq = 0

  constructor(
    /** `submit`: a search form sent on this page shows that page at that address (no scripts run in these tests). */
    private pages: Array<{ match: (url: string) => boolean; file: string; submit?: { url: string; file: string } }>,
    private torBlocked: string[] = []
  ) {}

  async open(url: string, route: Route): Promise<{ id: string; loaded: boolean }> {
    this.opened.push({ url, route })
    const host = new URL(url).hostname
    if (route === 'tor' && this.torBlocked.some((h) => host.endsWith(h))) throw new Error('could not open: net::ERR_TIMED_OUT')
    const page = this.pages.find((p) => p.match(url))
    if (!page) throw new Error('could not open: net::ERR_TIMED_OUT')
    const html = readFileSync(join(__dirname, '..', 'fixtures', page.file), 'utf8')
    const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true })
    if (page.submit) {
      const next = page.submit
      dom.window.document.addEventListener(
        'submit',
        (e: Event) => {
          e.preventDefault()
          const body = readFileSync(join(__dirname, '..', 'fixtures', next.file), 'utf8')
          dom.reconfigure({ url: next.url })
          dom.window.document.documentElement.innerHTML = body.replace(/^[\s\S]*?<html[^>]*>/i, '').replace(/<\/html>[\s\S]*$/i, '')
        },
        true
      )
    }
    const id = `f${++this.seq}`
    this.wins.set(id, dom)
    return { id, loaded: true }
  }

  async eval(id: string, js: string): Promise<unknown> {
    const w = this.wins.get(id)
    if (!w) throw new Error('window closed')
    return w.window.eval(js)
  }

  async show(): Promise<void> {}

  async close(id: string): Promise<void> {
    this.wins.get(id)?.window.close()
    this.wins.delete(id)
  }

  async torProxy(): Promise<boolean> {
    return true
  }
}

/** Deps for offline recipe runs: real timers are not waited for (the page is complete at once). */
export const fixtureClock = () => {
  let t = Date.parse('2026-12-24T09:00:00Z')
  return { now: () => t, sleep: async (ms: number) => void (t += ms) }
}
