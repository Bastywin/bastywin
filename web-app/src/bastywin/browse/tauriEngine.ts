import { invoke } from '@tauri-apps/api/core'
import { torReady } from '../tor'
import type { Route, SiteEngine } from './types'

/**
 * The site window inside the app: a hidden window of the computer's own web engine (WebView2 on Windows,
 * WebKitGTK on Linux, WKWebView on macOS), opened by the Rust commands in src-tauri/src/core/browse. It has no
 * access to the app (no IPC), it is closed after every step, and it goes through the app's Tor unless the person
 * allowed a site directly. No stealth of any kind: a site that asks "are you human" is shown to the person.
 */
export class TauriEngine implements SiteEngine {
  private caps?: Promise<{ torProxy: boolean }>

  async open(url: string, route: Route): Promise<{ id: string; loaded: boolean }> {
    if (route === 'tor') {
      if (!(await this.torProxy())) throw new Error('this computer cannot send the site window through Tor yet')
      // starts Tor when it is not running; the Rust side then waits up to 30 s for it to connect
      await torReady(() => undefined).catch(() => false)
    }
    const r = await invoke<{ id: string; loaded: boolean }>('bw_site_open', { url, route })
    return { id: r.id, loaded: r.loaded }
  }

  eval(id: string, js: string, timeoutMs?: number): Promise<unknown> {
    return invoke<string>('bw_site_eval', { id, js, timeoutMs })
  }

  async show(id: string, show: boolean, title?: string): Promise<void> {
    await invoke('bw_site_show', { id, show, title })
  }

  async close(id: string): Promise<void> {
    await invoke('bw_site_close', { id })
  }

  /** Closes every site window (the app's chat stopped or quit mid-task). */
  async closeAll(): Promise<void> {
    await invoke('bw_site_close', { id: null }).catch(() => undefined)
  }

  async torProxy(): Promise<boolean> {
    this.caps ??= invoke<{ torProxy: boolean }>('bw_site_caps').catch(() => ({ torProxy: false }))
    return (await this.caps).torProxy
  }
}

let engine: TauriEngine | undefined
export const tauriEngine = () => (engine ??= new TauriEngine())
