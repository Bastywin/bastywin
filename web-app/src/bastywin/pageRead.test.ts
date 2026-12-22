import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ webFetch: vi.fn(), warn: false, toast: vi.fn() }))
vi.mock('@janhq/tauri-plugin-websearch-api', () => ({ webFetch: h.webFetch, TOR_TURNED_AWAY: 'TOR_TURNED_AWAY' }))
vi.mock('@/hooks/useWebSearchConfig', () => ({ useWebSearchConfig: { getState: () => ({ warnTorBlocked: h.warn }) } }))
vi.mock('@/i18n/react-i18next-compat', () => ({ i18n: { t: (k: string) => k } }))
vi.mock('sonner', () => {
  const toast = Object.assign(h.toast, { dismiss: vi.fn() })
  return { toast }
})

import { isTurnedAway, readPage } from './pageRead'

const page = { url: 'https://habr.com/a', title: 'A', content: 'text', truncated: false }

describe('reading a page that may turn Tor away', () => {
  beforeEach(() => {
    h.webFetch.mockReset()
    h.toast.mockReset()
    h.warn = false
  })

  it('reads directly without asking by default', async () => {
    h.webFetch.mockResolvedValue(page)
    await readPage('https://habr.com/a', { interactive: true })
    expect(h.webFetch).toHaveBeenCalledWith('https://habr.com/a', undefined, 'private', undefined, true)
    expect(h.toast).not.toHaveBeenCalled()
  })

  it('with the warning on, asks before reading directly, and remembers the yes for that site', async () => {
    h.warn = true
    h.webFetch.mockRejectedValueOnce(new Error('TOR_TURNED_AWAY: HTTP 403')).mockResolvedValue(page)
    h.toast.mockImplementation((_m: string, o: { action: { onClick: () => void } }) => {
      setTimeout(() => o.action.onClick(), 0)
      return 1
    })
    expect(await readPage('https://habr.com/a', { interactive: true })).toEqual(page)
    expect(h.webFetch.mock.calls.map((c) => c[4])).toEqual([false, true])
    await readPage('https://www.habr.com/b', { interactive: true })
    expect(h.webFetch.mock.calls[2][4]).toBe(true) // asked once per site
    expect(h.toast).toHaveBeenCalledTimes(1)
  })

  it('with the warning on, a background read never asks and gives up on that page', async () => {
    h.warn = true
    h.webFetch.mockRejectedValue(new Error('TOR_TURNED_AWAY: HTTP 403'))
    await expect(readPage('https://2gis.ru/x')).rejects.toThrow('TOR_TURNED_AWAY')
    expect(h.toast).not.toHaveBeenCalled()
    expect(h.webFetch).toHaveBeenCalledTimes(1)
  })

  it('"Skip" keeps the page unread', async () => {
    h.warn = true
    h.webFetch.mockRejectedValue(new Error('TOR_TURNED_AWAY: HTTP 403'))
    h.toast.mockImplementation((_m: string, o: { cancel: { onClick: () => void } }) => {
      setTimeout(() => o.cancel.onClick(), 0)
      return 1
    })
    await expect(readPage('https://yandex.ru/x', { interactive: true })).rejects.toThrow('TOR_TURNED_AWAY')
    expect(h.webFetch).toHaveBeenCalledTimes(1)
    expect(isTurnedAway(new Error('TOR_TURNED_AWAY: x'))).toBe(true)
  })
})
