import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWebSearchConfig } from '@/hooks/useWebSearchConfig'
import { checkOnline, probeUrl, refreshWebSearchActive, useOnline, webSearchActive } from './online'

const torReadyMock = vi.fn()
vi.mock('./tor', () => ({ torReady: (cb: () => void) => torReadyMock(cb), torStatus: vi.fn() }))

const fetchMock = vi.fn()

describe('web search only with internet', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true })
    useOnline.setState({ online: null, checkedAt: 0 })
    useWebSearchConfig.setState({ webSearchEnabled: true, searchProvider: 'exa', endpoints: {} })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('offers web search when the provider answers', async () => {
    fetchMock.mockResolvedValue(new Response(null))
    expect(await refreshWebSearchActive()).toBe(true)
    expect(webSearchActive()).toBe(true)
    expect(fetchMock.mock.calls[0][0]).toBe('https://mcp.exa.ai/mcp')
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ mode: 'no-cors' })
  })

  it('falls back to the library when the provider cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    expect(await refreshWebSearchActive()).toBe(false)
    expect(webSearchActive()).toBe(false)
  })

  it('does not even try when the system says it is offline', async () => {
    Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true })
    expect(await checkOnline(true)).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('stays off when the user switched web search off, without probing', async () => {
    useWebSearchConfig.setState({ webSearchEnabled: false })
    expect(await refreshWebSearchActive()).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    useOnline.setState({ online: true, checkedAt: Date.now() })
    expect(webSearchActive()).toBe(false)
  })

  it('never contacts the search service while web search is off', async () => {
    useWebSearchConfig.setState({ webSearchEnabled: false })
    expect(await checkOnline(true)).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reuses a recent answer instead of probing on every message', async () => {
    fetchMock.mockResolvedValue(new Response(null))
    await checkOnline()
    await checkOnline()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('probes the user own SearXNG instance, and counts an unset one as unreachable', async () => {
    useWebSearchConfig.setState({ searchProvider: 'searxng', endpoints: {} })
    expect(probeUrl()).toBeUndefined()
    expect(await checkOnline(true)).toBe(false)
    useWebSearchConfig.setState({ endpoints: { searxng: 'http://192.168.1.5:8080' } })
    expect(probeUrl()).toBe('http://192.168.1.5:8080')
  })

  it('private search still connecting is "not known yet", never "offline" (12-28: the button flashed "paused (offline)")', async () => {
    useWebSearchConfig.setState({ searchProvider: 'private' })
    torReadyMock.mockResolvedValueOnce(null)
    expect(await checkOnline(true)).toBe(false)
    expect(useOnline.getState().online).toBeNull()
    torReadyMock.mockResolvedValueOnce(true)
    expect(await checkOnline(true)).toBe(true)
    expect(useOnline.getState().online).toBe(true)
    torReadyMock.mockResolvedValueOnce(false)
    expect(await checkOnline(true)).toBe(false)
    expect(useOnline.getState().online).toBe(false)
  })
})
