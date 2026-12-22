import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { Banner, Catalog, InstalledPack, Specialist, User } from './types'
import { withBuiltIns } from './sales/specialist'

/**
 * Everything Bastywin remembers between launches. Lists from the server are cached here so the app
 * keeps working offline with the last copy it saw.
 */
type BastywinState = {
  token?: string
  user?: User
  specialists: Specialist[]
  specialistsAt: number
  catalog?: Catalog
  catalogAt: number
  banners: Banner[]
  bannersAt: number
  rotateSeconds: number
  installed: Record<string, InstalledPack>
  /** model chosen per specialist; '' = the global default */
  modelFor: Record<string, string>
  /** installed-version reports that failed while offline, retried on the next sync */
  pendingReports: Record<string, number>
  /** Voice typing: 'ask' = mic shown, model offered on first press; 'on' = chosen; 'hidden' = the user
   *  dictates with something else (Win+H, Mac Dictation, ...): no mic, nothing downloaded. */
  voiceTyping: 'ask' | 'on' | 'hidden'

  setSession: (token: string, user: User) => void
  setUser: (user: User) => void
  signOutLocal: () => void
  setSpecialists: (s: Specialist[]) => void
  setCatalog: (c: Catalog) => void
  setBanners: (b: Banner[], rotateSeconds: number) => void
  setInstalled: (id: string, p: InstalledPack | undefined) => void
  setModelFor: (id: string, modelId: string) => void
  setPendingReport: (id: string, version: number | undefined) => void
  setVoiceTyping: (v: 'ask' | 'on' | 'hidden') => void
}

export const useBastywin = create<BastywinState>()(
  persist(
    (set) => ({
      specialists: withBuiltIns([]),
      specialistsAt: 0,
      catalogAt: 0,
      banners: [],
      bannersAt: 0,
      rotateSeconds: 20,
      installed: {},
      modelFor: {},
      pendingReports: {},
      voiceTyping: 'ask',

      setSession: (token, user) => set({ token, user }),
      setUser: (user) => set({ user }),
      signOutLocal: () => set({ token: undefined, user: undefined }),
      setSpecialists: (specialists) => set({ specialists: withBuiltIns(specialists), specialistsAt: Date.now() }),
      setCatalog: (catalog) => set({ catalog, catalogAt: Date.now() }),
      setBanners: (banners, rotateSeconds) =>
        set({ banners, bannersAt: Date.now(), rotateSeconds: Math.max(5, rotateSeconds || 20) }),
      setInstalled: (id, p) =>
        set((s) => {
          const installed = { ...s.installed }
          if (p) installed[id] = p
          else delete installed[id]
          return { installed }
        }),
      setVoiceTyping: (voiceTyping) => set({ voiceTyping }),
      setModelFor: (id, modelId) => set((s) => ({ modelFor: { ...s.modelFor, [id]: modelId } })),
      setPendingReport: (id, version) =>
        set((s) => {
          const pendingReports = { ...s.pendingReports }
          if (version === undefined) delete pendingReports[id]
          else pendingReports[id] = version
          return { pendingReports }
        }),
    }),
    {
      name: 'bastywin-state',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      // built-in specialists come from the app, not from the saved copy of the server list
      merge: (saved, current) => {
        const s = (saved ?? {}) as Partial<BastywinState>
        return { ...current, ...s, specialists: withBuiltIns(s.specialists ?? []) }
      },
    }
  )
)

export function specialistById(id: string): Specialist | undefined {
  return useBastywin.getState().specialists.find((s) => s.id === id)
}
