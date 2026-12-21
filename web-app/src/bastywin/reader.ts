import { create } from 'zustand'
import { webFetch } from '@janhq/tauri-plugin-websearch-api'
import { isPrivateSearch, useWebSearchConfig } from '@/hooks/useWebSearchConfig'
import { externalHref, openExternalUrl } from '@/lib/externalLink'

/**
 * Links in answers (citations, the sources list, links in the text) open inside Bastywin while private search is
 * on: the page text is read through Tor, so the site does not see the person's address. The reader offers the
 * normal browser as a second step, saying that it opens outside Tor. .onion pages can only be read this way.
 */

export type ReaderPage = { url: string; title: string; content: string; truncated: boolean }

type ReaderState = {
  url: string | null
  page: ReaderPage | null
  error: string | null
  loading: boolean
}

export const useReader = create<ReaderState>(() => ({ url: null, page: null, error: null, loading: false }))

let seq = 0

/** Reads `url` through Tor into the reader. */
export async function readInApp(url: string): Promise<void> {
  const mine = ++seq
  useReader.setState({ url, page: null, error: null, loading: true })
  try {
    const page = await webFetch(url, undefined, 'private')
    if (mine === seq) useReader.setState({ page, loading: false })
  } catch (e) {
    if (mine === seq) useReader.setState({ error: String((e as { message?: string })?.message ?? e), loading: false })
  }
}

export function closeReader(): void {
  seq++
  useReader.setState({ url: null, page: null, error: null, loading: false })
}

/** Opens a web link from an answer: inside the app through Tor when private search is on, else in the browser. */
export function openAnswerLink(href: string): void {
  const url = externalHref(href)
  if (!url) return
  const { webSearchEnabled, searchProvider } = useWebSearchConfig.getState()
  if (url.startsWith('http') && webSearchEnabled && isPrivateSearch(searchProvider)) {
    void readInApp(url)
    return
  }
  openExternalUrl(url)
}

/** .onion addresses open only in Tor Browser: the normal browser cannot. */
export const isOnion = (url: string): boolean => {
  try {
    return new URL(url).hostname.endsWith('.onion')
  } catch {
    return false
  }
}
