/* eslint-disable @typescript-eslint/no-explicit-any */
// stores/useReleaseStore.ts
import { create } from 'zustand'
import { BW_SERVER } from '@/bastywin/config'

type Release = {
  tag_name: string
  prerelease: boolean
  draft: boolean
  [key: string]: any
}

type ReleaseState = {
  release: Release | null
  loading: boolean
  error: string | null
  fetchLatestRelease: (includeBeta: boolean) => Promise<void>
}

export const useReleaseNotes = create<ReleaseState>((set) => ({
  release: null,
  loading: false,
  error: null,

  // Bastywin: release notes come from our own server (the updater's latest.json), never GitHub.
  fetchLatestRelease: async () => {
    set({ loading: true, error: null })
    try {
      const res = await fetch(`${BW_SERVER}/dl/update/latest.json`, { cache: 'no-store' })
      if (!res.ok) throw new Error('Failed to fetch release notes')
      const j = (await res.json()) as { version?: string; notes?: string }
      if (!j.version) throw new Error('No release found')
      set({
        release: { tag_name: `v${j.version}`, prerelease: false, draft: false, body: j.notes ?? '' },
        loading: false,
      })
    } catch (err: any) {
      set({ error: err.message, loading: false })
    }
  },
}))
