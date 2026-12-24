import type { RouteChooser } from './engine'
import type { Route } from './types'

/**
 * Tor or directly, per site (owner 12-24): every site is opened through Tor first; when a site blocks Tor or times
 * out (Belarusian and Russian catalogues refuse foreign addresses, Tor's included), it is opened directly from the
 * person's own address (owner 12-24 evening: "yes, access sites directly when necessary"; DirectPolicy 'auto', the
 * app's default). The person can set a site to "no" (never directly) or "direct" (always), kept across app starts.
 * With policy 'ask' the person is asked once per site and a background task never waits for an answer.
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

/**
 * When a site will not open over Tor: 'auto' opens it directly at once (owner 12-24 evening: "yes, access sites
 * directly when necessary": the app's default, background tasks too), 'ask' asks the person once per site, 'never'
 * reports it blocked (the Tor-only test runs). A site the person set to "no" is never opened directly; a human check
 * is never got around on either route.
 */
export type DirectPolicy = 'auto' | 'ask' | 'never'

export class RouteMemory implements RouteChooser {
  /** Sites that refused Tor in this app session ('auto'): their next pages go direct first, not to Tor again. */
  private refusedTor = new Set<string>()

  constructor(
    private store: RouteStore,
    /** Asks the person (true = open directly, undefined = no answer: not kept, asked again next time). Not called for background work. */
    private ask: (site: string, why: string) => Promise<boolean | undefined>,
    /** Called when a background task met a site that needs the person's answer. */
    private notice?: (site: string, why: string) => void,
    private policy: DirectPolicy = 'ask'
  ) {}

  async first(host: string): Promise<Route> {
    const k = siteKey(host)
    // where the webview cannot use Tor (macOS for now) opening fails with proxy_unsupported, and afterTor asks
    return this.store.get()[k] === 'direct' || this.refusedTor.has(k) ? 'direct' : 'tor'
  }

  async afterTor(host: string, why: string, interactive: boolean): Promise<boolean> {
    const k = siteKey(host)
    const known = this.store.get()[k]
    if (known === 'direct') return true
    if (known === 'no') return false
    if (this.policy === 'never') return false
    if (this.policy === 'auto') {
      this.refusedTor.add(k)
      return true
    }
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
