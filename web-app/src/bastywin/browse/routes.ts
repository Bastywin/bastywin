import type { RouteChooser } from './engine'
import type { Route } from './types'

/**
 * Tor or directly, per site (owner 12-24): every site is opened through Tor first; when a site blocks Tor or times
 * out (Belarusian and Russian catalogues refuse foreign addresses, Tor's included), the person is asked ONCE for that
 * site: "open <site> directly from your own address?". The answer is remembered for the site (also across app
 * starts). A background task never waits for an answer: it reports the site as blocked and asks in a notice; the next
 * run uses the answer.
 */

export type RouteStore = { get(): Record<string, Route | 'no'>; set(v: Record<string, Route | 'no'>): void }

export const memoryStore = (init: Record<string, Route | 'no'> = {}): RouteStore => {
  let v = { ...init }
  return { get: () => v, set: (x) => void (v = { ...x }) }
}

const KEY = 'bw-site-routes-v1'

export const localStore: RouteStore = {
  get: () => {
    try {
      return typeof localStorage === 'undefined' ? {} : JSON.parse(localStorage.getItem(KEY) ?? '{}')
    } catch {
      return {}
    }
  },
  set: (v) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(v))
    } catch {
      // storage full: asked again next time
    }
  },
}

/** The site as people name it: a catalogue's city subdomain counts as the catalogue (minsk.repetitors.info). */
export const siteKey = (host: string): string => {
  const h = host.toLowerCase().replace(/^www\./, '')
  const parts = h.split('.')
  return parts.length > 2 && !/^(co|com|org|net)$/.test(parts[parts.length - 2]) ? parts.slice(-2).join('.') : h
}

export class RouteMemory implements RouteChooser {
  constructor(
    private store: RouteStore,
    /** Asks the person (true = open directly, undefined = no answer: not kept, asked again next time). Not called for background work. */
    private ask: (site: string, why: string) => Promise<boolean | undefined>,
    /** Called when a background task met a site that needs the person's answer. */
    private notice?: (site: string, why: string) => void
  ) {}

  async first(host: string): Promise<Route> {
    const k = siteKey(host)
    // where the webview cannot use Tor (macOS for now) opening fails with proxy_unsupported, and afterTor asks
    return this.store.get()[k] === 'direct' ? 'direct' : 'tor'
  }

  async afterTor(host: string, why: string, interactive: boolean): Promise<boolean> {
    const k = siteKey(host)
    const known = this.store.get()[k]
    if (known === 'direct') return true
    if (known === 'no') return false
    if (!interactive) {
      this.notice?.(k, why)
      return false
    }
    const yes = await this.ask(k, why)
    if (yes === undefined) return false
    this.store.set({ ...this.store.get(), [k]: yes ? 'direct' : 'no' })
    return yes
  }

  /** The person changes their mind in Settings (or the card's "open directly" button). */
  setChoice(site: string, choice: Route | 'no' | undefined) {
    const all = { ...this.store.get() }
    if (choice) all[siteKey(site)] = choice
    else delete all[siteKey(site)]
    this.store.set(all)
  }
}
