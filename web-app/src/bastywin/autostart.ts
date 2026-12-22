import { invoke } from '@tauri-apps/api/core'

/**
 * "Start with the computer" for daily tasks (owner 12-22: tasks every day at a set time). The app then opens
 * minimized, and a due daily run starts by itself. Offered on Windows only: there the installed app keeps one path;
 * a Linux AppImage runs from a new path each time, so a start entry would point nowhere.
 */
const BY_TASKS = 'bw-autostart-by-tasks'

// IS_WINDOWS is set only when the Tauri CLI builds the page (a release); the test build reads the WebView itself
export const autostartOffered = (): boolean =>
  (typeof IS_WINDOWS !== 'undefined' && IS_WINDOWS) || (typeof navigator !== 'undefined' && /Windows NT/i.test(navigator.userAgent))

export async function autostartOn(): Promise<boolean> {
  try {
    return await invoke<boolean>('plugin:autostart|is_enabled')
  } catch {
    return false
  }
}

export async function setAutostart(on: boolean): Promise<boolean> {
  try {
    await invoke(on ? 'plugin:autostart|enable' : 'plugin:autostart|disable')
    if (on) localStorage.setItem(BY_TASKS, '1')
    else localStorage.removeItem(BY_TASKS)
    return true
  } catch {
    return false
  }
}

/** Switched on for daily tasks, it goes off again once none is left: nobody has to remember it. */
export async function autostartAfterTasks(anyDaily: boolean): Promise<void> {
  if (anyDaily || localStorage.getItem(BY_TASKS) !== '1') return
  await setAutostart(false)
}
