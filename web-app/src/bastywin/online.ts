import { create } from 'zustand'
import { isPrivateSearch, useWebSearchConfig } from '@/hooks/useWebSearchConfig'
import { invoke } from '@tauri-apps/api/core'
import { torReady, torStatus } from './tor'

/**
 * Bastywin: is the web search provider reachable right now?
 *
 * Web search is offered to the model only when the user has it on AND the provider answers. Without internet
 * the chat simply has no web tools, and a specialist answers from its offline library (RAG), which is always
 * added to specialist chats.
 *
 * Private search (the default) is reachable when Tor is connected; asking is local (the engine knows), and the
 * first ask starts Tor. Other providers: a no-cors request to the provider itself (or the user's SearXNG
 * instance, which may be on their own network): an opaque answer means the network path works, a rejection
 * means it does not.
 */

const PROBE_TIMEOUT_MS = 3500
const FRESH_ONLINE_MS = 30_000
const FRESH_OFFLINE_MS = 8_000
const WATCH_MS = 60_000

const PROVIDER_PROBE: Record<string, string> = {
  exa: 'https://mcp.exa.ai/mcp',
  you: 'https://api.you.com/mcp',
  tavily: 'https://api.tavily.com/',
}

type OnlineState = {
  /** null until the first check finishes. */
  online: boolean | null
  checkedAt: number
}

export const useOnline = create<OnlineState>()(() => ({ online: null, checkedAt: 0 }))

/** The URL the current web search provider is reached at, or undefined when it has none (SearXNG unset). */
export function probeUrl(): string | undefined {
  const { searchProvider, endpoints } = useWebSearchConfig.getState()
  if (searchProvider === 'searxng') {
    const ep = endpoints?.searxng?.trim()
    return ep || undefined
  }
  return PROVIDER_PROBE[searchProvider] ?? PROVIDER_PROBE.exa
}

let inFlight: Promise<boolean> | null = null

function setOnline(ok: boolean): void {
  useOnline.setState({ online: ok, checkedAt: Date.now() })
  // Visible to the end-to-end test (and handy in devtools): <html data-bw-online="true|false">.
  if (typeof document !== 'undefined') document.documentElement.dataset.bwOnline = String(ok)
}

/** true / false, or null while private search's Tor is still getting ready (not known yet). */
async function probe(): Promise<boolean | null> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false
  if (isPrivateSearch(useWebSearchConfig.getState().searchProvider)) {
    return torReady((ok) => {
      if (useWebSearchConfig.getState().webSearchEnabled) setOnline(ok)
    })
  }
  const url = probeUrl()
  if (!url) return false
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS)
  try {
    await fetch(url, { method: 'GET', mode: 'no-cors', cache: 'no-store', signal: ctrl.signal })
    return true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Checks reachability (reusing a recent answer) and stores it. Only while web search is on: with it off the
 * app contacts no search service at all, not even to ask whether it is there.
 */
export async function checkOnline(force = false): Promise<boolean> {
  if (!useWebSearchConfig.getState().webSearchEnabled) return false
  const { online, checkedAt } = useOnline.getState()
  const age = Date.now() - checkedAt
  if (!force && online !== null && age < (online ? FRESH_ONLINE_MS : FRESH_OFFLINE_MS)) return online
  if (!inFlight) {
    inFlight = probe()
      .then((ok) => {
        if (ok === null) {
          // Tor still connecting: not known yet, so the button keeps saying "connecting", never "offline"
          useOnline.setState({ online: null, checkedAt: Date.now() })
          return false
        }
        setOnline(ok)
        return ok
      })
      .finally(() => {
        inFlight = null
      })
  }
  return inFlight
}

/**
 * The internet is known to be out right now (for jobs that need the web whether or not the chat's web search is on,
 * like the Sales lead search): the system says offline, or private search's Tor is connected but reaches nothing,
 * or failed. Tor still downloading or starting is not known to be offline: the job waits for it.
 */
export async function knownOffline(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  if (!isPrivateSearch(useWebSearchConfig.getState().searchProvider)) return false
  try {
    const s = await torStatus()
    if (s.state === 'failed') return true
    if (s.state === 'ready') return !(await invoke<boolean>('plugin:websearch|tor_check').catch(() => false))
  } catch {
    /* the engine is not up: not known */
  }
  return false
}

/** Web search on in settings and the provider reachable at the last check. Synchronous, for prompt building. */
export function webSearchActive(): boolean {
  return useWebSearchConfig.getState().webSearchEnabled && useOnline.getState().online === true
}

/** Web search on and reachable, checked now (or within the last few seconds). Call once per request. */
export async function refreshWebSearchActive(): Promise<boolean> {
  if (!useWebSearchConfig.getState().webSearchEnabled) return false
  return checkOnline()
}

let watching = false

/**
 * Keeps the state current for the UI while web search is on: on start, on the browser's online/offline events,
 * and every minute. With web search off it does nothing (checkOnline returns at once).
 */
export function startOnlineWatch(): void {
  if (watching || typeof window === 'undefined') return
  watching = true
  void checkOnline(true)
  window.addEventListener('online', () => void checkOnline(true))
  window.addEventListener('offline', () => setOnline(false))
  setInterval(() => void checkOnline(), WATCH_MS)
  useWebSearchConfig.subscribe((s, prev) => {
    if (!s.webSearchEnabled && prev.webSearchEnabled) {
      useOnline.setState({ online: null, checkedAt: 0 })
      if (typeof document !== 'undefined') delete document.documentElement.dataset.bwOnline
    } else if (
      s.webSearchEnabled !== prev.webSearchEnabled ||
      s.searchProvider !== prev.searchProvider ||
      s.endpoints !== prev.endpoints
    ) {
      void checkOnline(true)
    }
  })
}
