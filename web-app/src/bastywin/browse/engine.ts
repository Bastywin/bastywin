import { decodeResult, extractCall, pageCall } from './pageScript'
import type { Action, ActResult, BotCheck, Probe, Route, SiteEngine, Snapshot } from './types'
import type { Trace } from './trace'

/**
 * One site window for one step of a task (owner 12-24): open a page, wait until it settles, read it, act on it,
 * close it. Routing (Tor first; the person decides once per site about going direct) and human checks (the person
 * passes them, the agent never does) happen here, so every recipe and the generic navigator get them for free.
 */

export type RouteChooser = {
  /** The route to try first for a site: Tor, unless the person said "directly" for it before. */
  first(host: string): Promise<Route>
  /**
   * Tor could not open the site (timeout, error, a human check shown to Tor's address). Asks the person once per
   * site whether to open it directly from their own address; remembers the answer. False: report it as blocked.
   */
  afterTor(host: string, why: string, interactive: boolean): Promise<boolean>
}

export type HumanCheck = (site: string, why: string, win: { show(): Promise<void>; hide(): Promise<void>; cleared(): Promise<boolean> }) => Promise<boolean>

export type BrowseDeps = {
  engine: SiteEngine
  routes: RouteChooser
  trace: Trace
  /** A person is waiting for the answer (chat): they may be asked. A background task asks nobody. */
  interactive: boolean
  /** Shows the window for a human check and waits until it is passed (true) or the person declines (false). */
  human?: HumanCheck
  sleep: (ms: number) => Promise<void>
  now: () => number
  /** Stop everything (the person stopped the task). */
  signal?: AbortSignal
}

export const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export type OpenOptions = {
  /** A recipe's results: wait (up to `waitMs`) until this selector matches. */
  waitFor?: string
  waitMs?: number
  /** Longest wait for the page to settle (default 30 s). */
  settleMs?: number
  /**
   * A refusal page instead of the site ("disable the VPN", error 403): its reason, else undefined. Asked only of
   * short pages. Over Tor it counts like a failure to open (the person may allow opening directly).
   */
  refused?: (title: string, text: string) => string | undefined
}

/** Why a site could not be read: a human check nobody passed, a refusal page, or it did not open at all. */
export type BlockKind = 'check' | 'refused' | 'unreachable'

export class Blocked extends Error {
  constructor(
    readonly site: string,
    readonly why: string,
    readonly kind: BlockKind = 'unreachable',
    /** The page that was tried, for the person to open by hand. */
    readonly url?: string
  ) {
    super(`${site}: ${why}`)
  }
}

/** A site the window could not read, with the page tried (answers name it, so the person can open it by hand). */
export type BlockedSite = { site: string; why: string; url?: string }

const NOT_DIRECT = /;\s*not opened directly \(your choice\)/

/**
 * The answer's lines for sites that did not open: "⚠ <site> не открылся (<why>): <page tried>", and once, when any
 * of them was not opened directly from the person's address, that it can be (never past a human check).
 */
export function blockedLines(list: BlockedSite[], lang: 'en' | 'ru'): string[] {
  const ru = lang === 'ru'
  const lines = list.map((b) => {
    const why = b.why.replace(NOT_DIRECT, '').trim()
    return `⚠ ${b.site} ${ru ? 'не открылся' : 'could not be read'}${why ? ` (${why})` : ''}${b.url ? `: ${b.url}` : ''}`
  })
  if (list.some((b) => NOT_DIRECT.test(b.why))) lines.push(ru ? 'Bastywin может открыть его напрямую с вашего адреса, если разрешите' : 'Bastywin can open it directly from your address if you allow it')
  return lines
}

/** A connection that broke on the way (not a refusal): worth one more try. */
const TRANSIENT = /net::ERR_(?:HTTP2_PROTOCOL_ERROR|QUIC_PROTOCOL_ERROR|CONNECTION_RESET|CONNECTION_CLOSED|EMPTY_RESPONSE|NETWORK_CHANGED|SSL_PROTOCOL_ERROR)/

// (12-25, rixtrema-42: baza.drom.ru sent every list to my.drom.ru/sign «Вход на сайт или регистрация») a sign-in page
// in place of the page asked for is reported as a refusal, never read: Bastywin never signs in for the person. A sign-in
// address the person asked for themselves is not one.
const AUTH_URL = /\/\/(?:passport|login|auth|sso|accounts?)\.|\/(?:sign|signin|sign-in|sign_in|login|log-in|auth|authorize|passport)(?:[/?#.]|$)/i
const AUTH_TITLE = /вход на сайт|войдите|вход или регистрация|вход и регистрация|авторизаци|^вход$|^sign in\b|^log in\b|^login\b|sign in to continue|log in to continue|^anmelden|^zaloguj/i
export function signInWall(title: string, finalUrl: string, askedUrl: string, textLen: number): string | undefined {
  if (AUTH_URL.test(askedUrl)) return undefined
  if ((AUTH_URL.test(finalUrl) && textLen < 4000) || (AUTH_TITLE.test(title.trim()) && textLen < 2500)) {
    return `the site shows a sign-in page instead of the page${title ? ` ("${title.trim().slice(0, 60)}")` : ''}; Bastywin never signs in for you`
  }
  return undefined
}

export class SiteWindow {
  private constructor(
    private deps: BrowseDeps,
    readonly id: string,
    readonly site: string,
    readonly route: Route
  ) {}

  /**
   * Opens `url` and waits until it settles. Throws `Blocked` when the site cannot be read: it does not open over
   * Tor and the person did not allow going direct, or it shows a human check nobody passed.
   */
  static async open(deps: BrowseDeps, url: string, opts: OpenOptions = {}): Promise<SiteWindow> {
    const site = hostOf(url)
    let route = await deps.routes.first(site)
    let kind: BlockKind = 'unreachable'
    let again = false
    for (let attempt = 0; attempt < 2; attempt++) {
      let win: SiteWindow | undefined
      let why = ''
      kind = 'unreachable'
      try {
        const opened = await deps.engine.open(url, route)
        win = new SiteWindow(deps, opened.id, site, route)
        const probe = await win.settle(opts.settleMs)
        if (opts.waitFor) await win.waitFor(opts.waitFor, opts.waitMs ?? 20_000)
        const check = await win.botcheck()
        if (!probe || (probe.textLen < 40 && !check)) why = opened.loaded ? 'the page stayed empty' : 'the page did not load in 30 s'
        else if (check) {
          kind = 'check'
          if (route === 'tor' && attempt === 0) why = `${check.why} (shown to Tor's address)`
          else if (await win.passHuman(check)) return win
          else {
            await win.close()
            throw new Blocked(site, `asks to confirm you are human (${check.why}); not passed`, 'check', url)
          }
        } else {
          const head = opts.refused && probe.textLen < 2500 ? await win.snapshot({ maxText: 800, maxLinks: 1 }).catch(() => undefined) : undefined
          const refused = signInWall(probe.title, probe.url, url, probe.textLen) ?? (head ? opts.refused!(head.title, head.text) : undefined)
          if (!refused) return win
          kind = 'refused'
          if (route === 'tor' && attempt === 0) why = `${refused} (shown to Tor's address)`
          else {
            await win.close()
            throw new Blocked(site, refused, 'refused', url)
          }
        }
      } catch (e) {
        if (e instanceof Blocked) throw e
        why = String((e as Error)?.message ?? e).replace(/^Error:\s*/, '').slice(0, 160)
      }
      await win?.close()
      // (it5 12-24: minsk.repetitors.info gave net::ERR_HTTP2_PROTOCOL_ERROR on one direct visit) a connection that
      // broke on the way is tried once more on the same route before the site is given up
      if (route === 'direct' && !again && TRANSIENT.test(why)) {
        again = true
        deps.trace.add('note', `the connection broke (${why.match(TRANSIENT)![0]}): trying once more`, site, url)
        await deps.sleep(2000)
        attempt--
        continue
      }
      if (route === 'direct' || attempt > 0) throw new Blocked(site, why, kind, url)
      deps.trace.add('blocked', `did not open over Tor: ${why}`, site, url)
      if (!(await deps.routes.afterTor(site, why, deps.interactive))) throw new Blocked(site, `${why}; not opened directly (your choice)`, kind, url)
      route = 'direct'
      deps.trace.add('note', 'opening it directly from your address (it did not open over Tor)', site)
    }
    throw new Blocked(site, 'could not open', kind, url)
  }

  private async call<T>(js: string, timeoutMs?: number): Promise<T> {
    const out = decodeResult<T & { error?: string }>(await this.deps.engine.eval(this.id, js, timeoutMs))
    if (out && typeof out === 'object' && 'error' in out && out.error && Object.keys(out).length === 1) throw new Error(out.error)
    return out
  }

  async probe(): Promise<Probe | undefined> {
    try {
      return await this.call<Probe>(pageCall('probe'), 8000)
    } catch {
      return undefined
    }
  }

  /** Waits until the page is loaded, its DOM stopped changing and no new resources arrive (at most `maxMs`). */
  async settle(maxMs = 30_000): Promise<Probe | undefined> {
    const t0 = this.deps.now()
    let last: Probe | undefined
    let lastRes = -1
    let resSince = t0
    while (this.deps.now() - t0 < maxMs && !this.deps.signal?.aborted) {
      const p = await this.probe()
      if (p) {
        last = p
        if (p.res !== lastRes) {
          lastRes = p.res
          resSince = this.deps.now()
        }
        const elapsed = this.deps.now() - t0
        const quiet = p.quietMs >= 800 && this.deps.now() - resSince >= 1000
        if ((p.ready === 'complete' || elapsed > 8000) && quiet && p.textLen > 0) return p
      }
      await this.deps.sleep(400)
    }
    return last
  }

  /** Waits until `selector` matches a visible element (results rendered), then lets the page settle briefly. */
  async waitFor(selector: string, maxMs = 20_000): Promise<boolean> {
    const t0 = this.deps.now()
    while (this.deps.now() - t0 < maxMs && !this.deps.signal?.aborted) {
      const r = await this.call<{ n: number }>(pageCall('count', selector), 8000).catch(() => ({ n: 0 }))
      if (r.n > 0) {
        await this.settle(4000)
        return true
      }
      await this.deps.sleep(500)
    }
    return false
  }

  async snapshot(opts?: { maxText?: number; maxLinks?: number }): Promise<Snapshot> {
    return this.call<Snapshot>(pageCall('snapshot', opts ?? {}), 15_000)
  }

  async botcheck(): Promise<BotCheck | null> {
    try {
      return (await this.snapshot({ maxText: 200, maxLinks: 1 })).botcheck
    } catch {
      return null
    }
  }

  /** Acts in the page, then waits for it to settle (a click may load a new page or more results). */
  async act(action: Action, settleMs = 15_000): Promise<ActResult> {
    const r = await this.call<ActResult>(pageCall('act', action), 10_000).catch((e) => ({ ok: false, error: String(e?.message ?? e) }))
    if (r.ok) await this.settle(settleMs)
    return r
  }

  /** Runs a recipe's extractor in the page. */
  async extract<T>(fn: (doc: Document, url: string, arg?: unknown) => T, arg?: unknown): Promise<T> {
    return this.call<T>(extractCall(fn as (doc: Document, url: string, arg?: unknown) => unknown, arg), 20_000)
  }

  async url(): Promise<string> {
    return (await this.probe())?.url ?? ''
  }

  /** Puts the window in front of the person until they pass the check (or decline). Never solves it. */
  private async passHuman(check: BotCheck): Promise<boolean> {
    this.deps.trace.add('blocked', `asks to confirm you are human (${check.why})`, this.site)
    if (!this.deps.interactive || !this.deps.human) return false
    const ok = await this.deps.human(this.site, check.why, {
      show: () => this.deps.engine.show(this.id, true, `${this.site} — Bastywin`),
      hide: () => this.deps.engine.show(this.id, false),
      cleared: async () => !(await this.botcheck()),
    })
    await this.deps.engine.show(this.id, false).catch(() => undefined)
    if (ok) {
      this.deps.trace.add('note', 'you passed the check; continuing', this.site)
      await this.settle(15_000)
    }
    return ok
  }

  async close(): Promise<void> {
    await this.deps.engine.close(this.id).catch(() => undefined)
  }
}

/** Opens, runs `work`, always closes: one window per step. */
export async function withSite<T>(deps: BrowseDeps, url: string, opts: OpenOptions, work: (w: SiteWindow) => Promise<T>): Promise<T> {
  const w = await SiteWindow.open(deps, url, opts)
  try {
    return await work(w)
  } finally {
    await w.close()
  }
}
