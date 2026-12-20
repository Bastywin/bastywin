import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { act } from '@testing-library/react'
import { useReleaseNotes } from '../useReleaseNotes'

const mockFetch = vi.fn()

describe('useReleaseNotes (Bastywin: from our server, never GitHub)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', mockFetch)
    mockFetch.mockReset()
    useReleaseNotes.setState({ release: null, loading: false, error: null })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reads the notes from the update feed on ai.bastyon.mobi', async () => {
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ version: '0.1.1', notes: 'Bastywin 0.1.1' }), { status: 200 })
    )
    await act(() => useReleaseNotes.getState().fetchLatestRelease(false))
    const url = String(mockFetch.mock.calls[0][0])
    expect(url).toBe('https://ai.bastyon.mobi/dl/update/latest.json')
    expect(url).not.toContain('github')
    expect(useReleaseNotes.getState().release).toMatchObject({ tag_name: 'v0.1.1', body: 'Bastywin 0.1.1' })
    expect(useReleaseNotes.getState().loading).toBe(false)
  })

  it('reports an error instead of falling back anywhere else', async () => {
    mockFetch.mockResolvedValue(new Response('nope', { status: 503 }))
    await act(() => useReleaseNotes.getState().fetchLatestRelease(true))
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(useReleaseNotes.getState().release).toBeNull()
    expect(useReleaseNotes.getState().error).toBeTruthy()
  })
})
