import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { localStorageKey } from '@/constants/localStorage'
import { backendStorage } from '@/lib/backendStorage'
import { getServiceHub } from '@/hooks/useServiceHub'

export type WebSearchProviderMeta = {
  id: string
  label: string
  keyless: boolean
  secretKey: string
  homepage: string
  requiresEndpoint?: boolean
}

export const WEB_SEARCH_PROVIDERS: WebSearchProviderMeta[] = [
  // Bastywin: the default. DuckDuckGo, Startpage and Exa at once, every request through Tor, so no search
  // engine sees the person's address or location (see docs/PRIVATE_SEARCH.md).
  {
    id: 'private',
    label: 'DuckDuckGo · Startpage · Exa (Tor)',
    keyless: true,
    secretKey: '',
    homepage: 'torproject.org',
  },
  {
    id: 'exa',
    label: 'Exa',
    keyless: true,
    secretKey: 'exa-api-key',
    homepage: 'exa.ai',
  },
  {
    id: 'tavily',
    label: 'Tavily',
    keyless: false,
    secretKey: 'tavily-api-key',
    homepage: 'tavily.com',
  },
  {
    id: 'searxng',
    label: 'SearXNG',
    keyless: true,
    secretKey: '',
    homepage: 'searxng.org',
    requiresEndpoint: true,
  },
  {
    id: 'you',
    label: 'You.com',
    keyless: true,
    secretKey: 'you-api-key',
    homepage: 'you.com',
  },
]

export const DEFAULT_SEARCH_PROVIDER = 'private'

/** Searches go through Tor: no engine sees who or where the person is. */
export const isPrivateSearch = (id: string): boolean => id === 'private'

/** The engines private search can ask (ids as the Rust side knows them). All on unless the person turns some off. */
export const PRIVATE_ENGINES = [
  { id: 'duckduckgo', label: 'DuckDuckGo' },
  { id: 'startpage', label: 'Startpage (Google)' },
  { id: 'bing', label: 'Bing' },
  { id: 'exa', label: 'Exa' },
] as const
export const ALL_PRIVATE_ENGINES: string[] = PRIVATE_ENGINES.map((e) => e.id)

export const providerFavicon = (meta: WebSearchProviderMeta): string =>
  `${meta.homepage.startsWith('http') ? meta.homepage : `https://${meta.homepage}`}/favicon.ico`

export const getProviderMeta = (id: string): WebSearchProviderMeta =>
  WEB_SEARCH_PROVIDERS.find((p) => p.id === id) ?? WEB_SEARCH_PROVIDERS[0]

type WebSearchConfigState = {
  webSearchEnabled: boolean
  searchProvider: string
  /** Private search also covers .onion sites (Ahmia). Off by default: slower, and a different kind of web. */
  onionSites: boolean
  setOnionSites: (value: boolean) => void
  /** Ask before reading directly a page that turns Tor away. Off by default: such pages are read directly (owner 12-22). */
  warnTorBlocked: boolean
  setWarnTorBlocked: (value: boolean) => void
  /** Which private-search engines are asked; never empty. */
  searchEngines: string[]
  toggleSearchEngine: (id: string, on: boolean) => void
  apiKeys: Record<string, string>
  endpoints: Record<string, string>
  setWebSearchEnabled: (value: boolean) => void
  setSearchProvider: (value: string) => void
  setApiKey: (providerId: string, value: string) => void
  setEndpoint: (providerId: string, value: string) => void
}

export const useWebSearchConfig = create<WebSearchConfigState>()(
  persist(
    (set, get) => ({
      // Off unless the person turns it on (owner 12-21): the libraries answer offline, and on a weak computer the
      // web tools alone are ~600 more tokens to read before every answer.
      webSearchEnabled: false,
      searchProvider: DEFAULT_SEARCH_PROVIDER,
      onionSites: false,
      setOnionSites: (onionSites) => set({ onionSites }),
      warnTorBlocked: false,
      setWarnTorBlocked: (warnTorBlocked) => set({ warnTorBlocked }),
      searchEngines: ALL_PRIVATE_ENGINES,
      toggleSearchEngine: (id, on) => {
        const next = on
          ? ALL_PRIVATE_ENGINES.filter((e) => e === id || get().searchEngines.includes(e))
          : get().searchEngines.filter((e) => e !== id)
        // the last engine cannot be turned off: a search must go somewhere (turn web search off instead)
        if (next.length > 0) set({ searchEngines: next })
      },
      apiKeys: {},
      endpoints: {},
      setWebSearchEnabled: (webSearchEnabled) => set({ webSearchEnabled }),
      setSearchProvider: (searchProvider) => set({ searchProvider }),
      setApiKey: (providerId, value) => {
        set({ apiKeys: { ...get().apiKeys, [providerId]: value } })
        const secretKey = getProviderMeta(providerId).secretKey
        if (!secretKey) return
        // Canonical secret store is the OS keyring, not settings.json.
        getServiceHub()
          .core()
          .invoke('set_secret', { key: secretKey, value })
          .catch((err) =>
            console.warn('Failed to persist web search API key to keyring:', err)
          )
      },
      // Instance URLs are not secrets; they persist in settings.json.
      setEndpoint: (providerId, value) =>
        set({ endpoints: { ...get().endpoints, [providerId]: value } }),
    }),
    {
      name: localStorageKey.settingWebSearch,
      storage: createJSONStorage(() => backendStorage),
      // 1: private search over Tor replaced Exa as the default (12-21); Exa was nobody's own choice before.
      // 2: web search off for everyone once (owner 12-21: speed on weak computers); the button turns it back on.
      version: 2,
      migrate: (persisted, version) => {
        const s = (persisted ?? {}) as Partial<WebSearchConfigState>
        if (version < 1 && (!s.searchProvider || s.searchProvider === 'exa')) s.searchProvider = DEFAULT_SEARCH_PROVIDER
        if (version < 2) s.webSearchEnabled = false
        return s as WebSearchConfigState
      },
      skipHydration: true,
      // Never write API keys to plaintext settings.json; they live in the keyring.
      partialize: (state) => ({
        webSearchEnabled: state.webSearchEnabled,
        searchProvider: state.searchProvider,
        onionSites: state.onionSites,
        warnTorBlocked: state.warnTorBlocked,
        searchEngines: state.searchEngines,
        endpoints: state.endpoints,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return
        for (const provider of WEB_SEARCH_PROVIDERS) {
          if (!provider.secretKey) continue
          getServiceHub()
            .core()
            .invoke<string | null>('get_secret', { key: provider.secretKey })
            .then((value) => {
              if (!value) return
              useWebSearchConfig.setState((s) => ({
                apiKeys: { ...s.apiKeys, [provider.id]: value },
              }))
            })
            .catch(() => {})
        }
      },
    }
  )
)
