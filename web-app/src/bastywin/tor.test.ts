import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  invoke: vi.fn(),
  reachable: true,
  status: { state: 'absent', progress: 0, bridges: false, message: '', downloaded: 0, total: 0 } as Record<string, unknown>,
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: h.invoke }))

import { BW_SERVER } from './config'

// Fresh modules for every test: Tor's progress polling lives in the module.
let cfg: typeof import('@/hooks/useWebSearchConfig')
let online: typeof import('./online')
let tor: typeof import('./tor')

const fetchMock = vi.fn()

function setTor(state: string, extra: Record<string, unknown> = {}) {
  h.status = { state, progress: 0, bridges: false, message: '', downloaded: 0, total: 0, ...extra }
}

describe('private search through Tor', () => {
  beforeEach(async () => {
    vi.resetModules()
    cfg = await import('@/hooks/useWebSearchConfig')
    online = await import('./online')
    tor = await import('./tor')
    vi.useFakeTimers()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true })
    online.useOnline.setState({ online: null, checkedAt: 0 })
    cfg.useWebSearchConfig.setState({ webSearchEnabled: true, searchProvider: 'private', endpoints: {} })
    h.invoke.mockReset()
    h.reachable = true
    h.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'plugin:websearch|tor_status') return h.status
      if (cmd === 'plugin:websearch|tor_check') return h.status.state === 'ready' && h.reachable
      if (cmd === 'plugin:websearch|tor_prepare') {
        setTor('starting', { progress: 10 })
        return h.status
      }
      throw new Error(`unexpected ${cmd}`)
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('is the default, and people who had Exa by default are moved to it', async () => {
    expect(cfg.DEFAULT_SEARCH_PROVIDER).toBe('private')
    const persist = (cfg.useWebSearchConfig as unknown as { persist: { getOptions: () => { migrate: (s: unknown, v: number) => { searchProvider: string } } } }).persist
    const migrate = persist.getOptions().migrate
    expect(migrate({ webSearchEnabled: true, searchProvider: 'exa' }, 0).searchProvider).toBe('private')
    expect(migrate({ webSearchEnabled: true, searchProvider: 'searxng' }, 0).searchProvider).toBe('searxng')
  })

  it('is off by default, and the update turns it off once for people who had it on', () => {
    const persist = (cfg.useWebSearchConfig as unknown as { persist: { getOptions: () => { migrate: (s: unknown, v: number) => { webSearchEnabled: boolean } } } }).persist
    const migrate = persist.getOptions().migrate
    expect(migrate({ webSearchEnabled: true, searchProvider: 'private' }, 1).webSearchEnabled).toBe(false)
    expect(migrate({ webSearchEnabled: true, searchProvider: 'private' }, 2).webSearchEnabled).toBe(true)
  })

  it('never asks a search service whether it is there: only the local engine, which starts Tor', async () => {
    setTor('absent')
    expect(await online.checkOnline(true)).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    const prepare = h.invoke.mock.calls.find((c) => c[0] === 'plugin:websearch|tor_prepare')
    expect(prepare?.[1]).toMatchObject({ server: BW_SERVER })
    expect(typeof prepare?.[1].preferBridges).toBe('boolean')
  })

  it('turns web search on by itself once Tor has connected', async () => {
    setTor('absent')
    await online.checkOnline(true)
    expect(online.webSearchActive()).toBe(false)
    setTor('ready', { progress: 100 })
    await vi.advanceTimersByTimeAsync(1500)
    expect(online.webSearchActive()).toBe(true)
  })

  it('a connected Tor that cannot reach the internet any more counts as offline', async () => {
    setTor('ready', { progress: 100 })
    expect(await online.checkOnline(true)).toBe(true)
    h.reachable = false
    expect(await online.checkOnline(true)).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a Tor that finishes starting while the internet is cut does not turn the app online (12-23 offline test)', async () => {
    setTor('absent')
    h.reachable = false
    expect(await online.checkOnline(true)).toBe(false)
    setTor('ready', { progress: 100 })
    await vi.advanceTimersByTimeAsync(1500)
    expect(online.useOnline.getState().online).toBe(false)
    expect(document.documentElement.dataset.bwOnline).toBe('false')
  })

  it('knows the internet is out for jobs that need it (the lead search), whatever the chat\'s web search', async () => {
    cfg.useWebSearchConfig.setState({ webSearchEnabled: false })
    setTor('ready', { progress: 100 })
    expect(await online.knownOffline()).toBe(false)
    h.reachable = false
    expect(await online.knownOffline()).toBe(true)
    setTor('starting', { progress: 40 })
    expect(await online.knownOffline()).toBe(false) // still connecting: the job waits, not "offline"
    setTor('failed', { message: 'no connection' })
    expect(await online.knownOffline()).toBe(true)
    setTor('ready', { progress: 100 })
    h.reachable = true
    Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true })
    expect(await online.knownOffline()).toBe(true)
  })

  it('a Tor that failed is not started again more than once a minute', async () => {
    setTor('failed', { message: 'no connection' })
    h.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'plugin:websearch|tor_status') return h.status
      if (cmd === 'plugin:websearch|tor_prepare') throw new Error('tor_download: offline')
    })
    await online.checkOnline(true)
    await vi.advanceTimersByTimeAsync(10)
    await online.checkOnline(true)
    await online.checkOnline(true)
    expect(h.invoke.mock.calls.filter((c) => c[0] === 'plugin:websearch|tor_prepare').length).toBeLessThanOrEqual(1)
  })

  it('the button shows the download, then the connection', () => {
    expect(tor.torProgress({ state: 'downloading', progress: 0, bridges: false, message: '', downloaded: 12_400_000, total: 23_900_000 }))
      .toEqual({ key: 'bastywin:privacy.torDownloading', values: { done: 12, total: 24 } })
    expect(tor.torProgress({ state: 'starting', progress: 45, bridges: true, message: '', downloaded: 0, total: 0 }))
      .toEqual({ key: 'bastywin:privacy.torConnecting', values: { percent: 45 } })
    expect(tor.torProgress({ state: 'ready', progress: 100, bridges: false, message: '', downloaded: 0, total: 0 })).toBeUndefined()
    expect(tor.torProgress(null)).toBeUndefined()
  })
})

describe('search engine choice', () => {
  it('turns engines off and on in a fixed order, never all off', async () => {
    const { useWebSearchConfig, ALL_PRIVATE_ENGINES } = await import('@/hooks/useWebSearchConfig')
    const s = useWebSearchConfig.getState
    useWebSearchConfig.setState({ searchEngines: ALL_PRIVATE_ENGINES })
    s().toggleSearchEngine('bing', false)
    expect(s().searchEngines).toEqual(['duckduckgo', 'startpage', 'exa'])
    s().toggleSearchEngine('bing', true)
    expect(s().searchEngines).toEqual(ALL_PRIVATE_ENGINES)
    for (const e of ['duckduckgo', 'startpage', 'bing']) s().toggleSearchEngine(e, false)
    s().toggleSearchEngine('exa', false)
    expect(s().searchEngines).toEqual(['exa'])
  })
})
