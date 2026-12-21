import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { localStorageKey } from '@/constants/localStorage'
import { backendStorage } from '@/lib/backendStorage'

type ChatShellState = {
  /**
   * Whether the main chat offers the model its sandboxed shell. On by default,
   * since the sandbox confines it; but a command runner is something a user must
   * be able to refuse outright (#9222), so it is a switch and not a given.
   * Cowork owns its own tool set and does not read this.
   */
  shellEnabled: boolean
  setShellEnabled: (value: boolean) => void
}

export const useChatShell = create<ChatShellState>()(
  persist(
    (set) => ({
      // Bastywin: off unless the person turns it on (owner 12-21: a console flashed during chat on Windows;
      // small local models also read the shell tool before every answer)
      shellEnabled: false,
      setShellEnabled: (shellEnabled) => set({ shellEnabled }),
    }),
    {
      name: localStorageKey.settingChatShell,
      storage: createJSONStorage(() => backendStorage),
      // 1: off for everyone once (Bastywin 0.1.6); the switch under the message box turns it back on
      version: 1,
      migrate: (persisted, version) => {
        const s = (persisted ?? {}) as Partial<ChatShellState>
        if (version < 1) s.shellEnabled = false
        return s as ChatShellState
      },
      skipHydration: true,
    }
  )
)
