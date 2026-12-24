import type { Route, SiteEngine } from '../types'

/**
 * The site window for tests and the live suite: a real Chromium (the engine of WebView2, the app's browser on
 * Windows) driven over the DevTools protocol. Chromium runs as a normal browser started by the test script (no
 * automation flags), each step in its own browser context, so the page script and the recipes run exactly as in
 * the app. Node only (uses the `ws` package).
 *
 * Routes, like the app: "tor" = a context through the Tor SOCKS port (BROWSE_TOR, default socks5://127.0.0.1:9050);
 * "direct" = the computer's own address, or BROWSE_DIRECT when set (the live suite sets our Russian server, so
 * Belarusian and Russian sites see a local visitor, as a person there would be: geography, not a way around checks).
 */

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void }

export class CdpEngine implements SiteEngine {
  private ws: import('ws').WebSocket | undefined
  private seq = 0
  private pending = new Map<number, Pending>()
  private events: Array<{ method: string; params: Record<string, unknown>; sessionId?: string }> = []
  private waiters: Array<{ match: (e: { method: string; sessionId?: string }) => boolean; resolve: () => void }> = []
  private sessions = new Map<string, { sessionId: string; targetId: string; contextId: string }>()

  constructor(
    private endpoint = process.env.BROWSE_CDP ?? 'http://127.0.0.1:9222',
    private tor = process.env.BROWSE_TOR ?? 'socks5://127.0.0.1:9050',
    private direct = process.env.BROWSE_DIRECT ?? ''
  ) {}

  private async connect() {
    if (this.ws) return
    const v = (await (await fetch(`${this.endpoint}/json/version`)).json()) as { webSocketDebuggerUrl: string }
    const { default: WebSocket } = await import('ws')
    const ws = new WebSocket(v.webSocketDebuggerUrl, { maxPayload: 256 * 1024 * 1024 })
    await new Promise<void>((res, rej) => {
      ws.once('open', () => res())
      ws.once('error', rej)
    })
    ws.on('message', (data) => {
      const m = JSON.parse(String(data)) as { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: Record<string, unknown>; sessionId?: string }
      if (m.id !== undefined) {
        const p = this.pending.get(m.id)
        if (!p) return
        this.pending.delete(m.id)
        if (m.error) p.reject(new Error(m.error.message))
        else p.resolve(m.result)
      } else if (m.method) {
        const e = { method: m.method, params: m.params ?? {}, sessionId: m.sessionId }
        this.events.push(e)
        if (this.events.length > 500) this.events.shift()
        this.waiters = this.waiters.filter((w) => {
          if (!w.match(e)) return true
          w.resolve()
          return false
        })
      }
    })
    this.ws = ws
  }

  private send<T>(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeoutMs = 30_000): Promise<T> {
    const id = ++this.seq
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${method} timed out`))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(t)
          resolve(v as T)
        },
        reject: (e) => {
          clearTimeout(t)
          reject(e)
        },
      })
      this.ws!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  }

  private waitEvent(match: (e: { method: string; sessionId?: string }) => boolean, timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter)
        resolve(false)
      }, timeoutMs)
      const waiter = {
        match,
        resolve: () => {
          clearTimeout(t)
          resolve(true)
        },
      }
      this.waiters.push(waiter)
    })
  }

  async torProxy(): Promise<boolean> {
    return true
  }

  async open(url: string, route: Route): Promise<{ id: string; loaded: boolean }> {
    await this.connect()
    const proxy = route === 'tor' ? this.tor : this.direct
    const { browserContextId } = await this.send<{ browserContextId: string }>('Target.createBrowserContext', {
      disposeOnDetach: false,
      ...(proxy ? { proxyServer: proxy } : {}),
    })
    const { targetId } = await this.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank', browserContextId, width: 1280, height: 900 })
    const { sessionId } = await this.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
    await this.send('Page.enable', {}, sessionId)
    await this.send('Runtime.enable', {}, sessionId)
    const id = `cdp-${this.seq}`
    this.sessions.set(id, { sessionId, targetId, contextId: browserContextId })
    const load = this.waitEvent((e) => e.method === 'Page.loadEventFired' && e.sessionId === sessionId, 30_000)
    const nav = await this.send<{ errorText?: string }>('Page.navigate', { url }, sessionId, 45_000).catch((e: Error) => ({ errorText: e.message }))
    if (nav.errorText) {
      await this.close(id)
      throw new Error(`could not open: ${nav.errorText}`)
    }
    return { id, loaded: await load }
  }

  async eval(id: string, js: string, timeoutMs = 15_000): Promise<unknown> {
    const s = this.sessions.get(id)
    if (!s) throw new Error('site window closed')
    const r = await this.send<{ result: { value?: unknown }; exceptionDetails?: { text: string } }>(
      'Runtime.evaluate',
      { expression: js, returnByValue: true, awaitPromise: false },
      s.sessionId,
      timeoutMs
    )
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text)
    return r.result.value
  }

  async show(): Promise<void> {
    // headless in the tests: nobody to show it to (a human check is reported as blocked)
  }

  async close(id: string): Promise<void> {
    const s = this.sessions.get(id)
    if (!s) return
    this.sessions.delete(id)
    await this.send('Target.closeTarget', { targetId: s.targetId }).catch(() => undefined)
    await this.send('Target.disposeBrowserContext', { browserContextId: s.contextId }).catch(() => undefined)
  }

  shutdown() {
    this.ws?.close()
    this.ws = undefined
  }
}
