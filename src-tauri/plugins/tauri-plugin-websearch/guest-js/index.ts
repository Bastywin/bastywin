import { invoke } from '@tauri-apps/api/core'
import { SearchResult, FetchedPage } from './types'

export { SearchResult, FetchedPage } from './types'

export async function webSearch(
  query: string,
  count?: number,
  apiKey?: string,
  provider?: string,
  endpoint?: string,
  /** Private search only: also search .onion sites (Ahmia). */
  onion?: boolean,
  /** Private search only: which engines to ask (duckduckgo, startpage, bing, exa); none = all. */
  engines?: string[]
): Promise<SearchResult[]> {
  return await invoke('plugin:websearch|web_search', {
    query,
    count,
    provider,
    apiKey,
    endpoint,
    onion,
    engines,
  })
}

export async function webFetch(
  url: string,
  apiKey?: string,
  provider?: string,
  endpoint?: string,
  /** Private search only: a page that turns Tor away may be read directly (default yes). */
  direct?: boolean
): Promise<FetchedPage> {
  return await invoke('plugin:websearch|web_fetch', {
    url,
    provider,
    apiKey,
    endpoint,
    direct,
  })
}

/** In the error of a page Tor could not read when reading it directly was not allowed. */
export const TOR_TURNED_AWAY = 'TOR_TURNED_AWAY'
