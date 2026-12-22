import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ webFetch: vi.fn(), openExternalUrl: vi.fn() }))
vi.mock('@janhq/tauri-plugin-websearch-api', () => ({ webFetch: h.webFetch, TOR_TURNED_AWAY: 'TOR_TURNED_AWAY' }))
vi.mock('@/lib/externalLink', async (orig) => ({
  ...(await orig<typeof import('@/lib/externalLink')>()),
  openExternalUrl: h.openExternalUrl,
}))

import { useWebSearchConfig } from '@/hooks/useWebSearchConfig'
import { closeReader, isOnion, openAnswerLink, useReader } from './reader'

describe('links in answers', () => {
  beforeEach(() => {
    h.webFetch.mockReset()
    h.openExternalUrl.mockReset()
    closeReader()
  })

  it('open inside the app through Tor while private search is on', async () => {
    useWebSearchConfig.setState({ webSearchEnabled: true, searchProvider: 'private' })
    h.webFetch.mockResolvedValue({ url: 'https://example.org/a', title: 'A', content: 'text', truncated: false })
    openAnswerLink('https://example.org/a')
    await vi.waitFor(() => expect(useReader.getState().page?.content).toBe('text'))
    expect(h.webFetch).toHaveBeenCalledWith('https://example.org/a', undefined, 'private', undefined, true)
    expect(h.openExternalUrl).not.toHaveBeenCalled()
  })

  it('open in the browser when web search is off or not private', () => {
    useWebSearchConfig.setState({ webSearchEnabled: false, searchProvider: 'private' })
    openAnswerLink('https://example.org/b')
    useWebSearchConfig.setState({ webSearchEnabled: true, searchProvider: 'searxng' })
    openAnswerLink('https://example.org/c')
    expect(h.webFetch).not.toHaveBeenCalled()
    expect(h.openExternalUrl).toHaveBeenCalledTimes(2)
  })

  it('show an error instead of a page when Tor cannot read it', async () => {
    useWebSearchConfig.setState({ webSearchEnabled: true, searchProvider: 'private' })
    h.webFetch.mockRejectedValue(new Error('blocked'))
    openAnswerLink('https://example.org/d')
    await vi.waitFor(() => expect(useReader.getState().error).toContain('blocked'))
  })

  it('knows onion addresses', () => {
    expect(isOnion('http://abc.onion/x')).toBe(true)
    expect(isOnion('https://example.org')).toBe(false)
  })
})
