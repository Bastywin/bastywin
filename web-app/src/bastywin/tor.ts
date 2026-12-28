import { invoke } from '@tauri-apps/api/core'
import { create } from 'zustand'
import { BW_SERVER } from './config'

/**
 * Private web search runs through Tor. The app downloads the Tor Project's own Tor once from our server (the
 * engine checks it against the checksum the Tor Project signs), starts it in the background, and every search
 * goes through it. No search engine sees the person's address or location.
 *
 * This module only starts Tor and follows its progress for the screen; the engine does the rest.
 */

export type TorState = 'absent' | 'downloading' | 'starting' | 'ready' | 'failed'

export type TorStatus = {
  state: TorState
  /** Tor's own connection progress, 0-100 */
  progress: number
  /** connecting through bridges (Tor is blocked directly where the person is) */
  bridges: boolean
  message: string
  downloaded: number
  total: number
}

export const useTor = create<{ status: TorStatus | null }>(() => ({ status: null }))

/** A failed setup is tried again at most this often (a download failing at once must not hammer the server). */
const RETRY_MS = 60_000
const POLL_MS = 1000

let preparing: Promise<void> | null = null
let lastPrepare = 0
let polling = false

/** Where Tor is blocked (Russia, Belarus) bridges get going faster than a direct try that times out first. */
function preferBridges(): boolean {
  if (typeof navigator === 'undefined') return false
  const langs = [navigator.language, ...(navigator.languages ?? [])].map((l) => (l ?? '').toLowerCase())
  return langs.some((l) => l.startsWith('ru') || l.startsWith('be'))
}

export async function torStatus(): Promise<TorStatus> {
  const s = await invoke<TorStatus>('plugin:websearch|tor_status')
  useTor.setState({ status: s })
  return s
}

/** Follows Tor while it downloads or connects, for the progress shown on the web search button. */
function pollWhileStarting(onReady: (ok: boolean) => void): void {
  if (polling) return
  polling = true
  const tick = async () => {
    try {
      const s = await torStatus()
      if (s.state === 'downloading' || s.state === 'starting' || preparing) {
        setTimeout(tick, POLL_MS)
        return
      }
      // "ready" only says Tor started; with the internet cut (12-23 offline test: tor.exe blocked) it still says
      // so, and the app went "online" for a whole offline run: ask whether it reaches the web first
      // the answer goes back either way: "still connecting" (null) must end as online or offline, never stay unknown
      if (s.state === 'ready') onReady(await invoke<boolean>('plugin:websearch|tor_check').catch(() => false))
      else if (s.state === 'failed') onReady(false)
    } catch {
      /* engine not up yet: the next online check tries again */
    }
    polling = false
  }
  void tick()
}

/**
 * The private search path is ready. Starts Tor when it is not running (downloading it the first time), and
 * reports progress through `useTor` until it is ready.
 */
/**
 * Whether private search can be used now: true (connected and reaching the web), false (failed, or connected but
 * reaching nothing), null while Tor is still downloading or starting: not known yet, which is not "offline" (12-28 demo
 * recording: the button said "Web search paused (offline)" for a few seconds between "Connecting privately 95%" and
 * "Private web search on").
 */
export async function torReady(onReady: (ok: boolean) => void): Promise<boolean | null> {
  let s: TorStatus
  try {
    s = await torStatus()
  } catch {
    return false
  }
  // A connected Tor still says "ready" after the internet is gone: ask whether it reaches the web now.
  if (s.state === 'ready') return invoke<boolean>('plugin:websearch|tor_check').catch(() => false)
  const retryDue = s.state !== 'failed' || Date.now() - lastPrepare > RETRY_MS
  if ((s.state === 'absent' || s.state === 'failed') && !preparing && retryDue) {
    lastPrepare = Date.now()
    preparing = invoke<TorStatus>('plugin:websearch|tor_prepare', { server: BW_SERVER, preferBridges: preferBridges() })
      .then((st) => void useTor.setState({ status: st }))
      .catch((e) => console.warn('[bastywin] private search could not start', e))
      .finally(() => {
        preparing = null
      })
  }
  pollWhileStarting(onReady)
  return s.state === 'failed' ? false : null
}

/** What the web search button says while private search gets ready, as an i18n key and its values. */
export function torProgress(s: TorStatus | null): { key: string; values: Record<string, string | number> } | undefined {
  if (s?.state === 'downloading') {
    const mb = (n: number) => Math.round(n / 1_000_000)
    return s.total > 0
      ? { key: 'bastywin:privacy.torDownloading', values: { done: mb(s.downloaded), total: mb(s.total) } }
      : { key: 'bastywin:privacy.torDownloadingNoSize', values: { done: mb(s.downloaded) } }
  }
  if (s?.state === 'starting') return { key: 'bastywin:privacy.torConnecting', values: { percent: s.progress } }
  return undefined
}
