import { api } from './api'
import { idbGet, idbKeep, idbSet } from './idb'
import { reportInstalled, verifyInstalledPacks } from './packs'
import { useBastywin } from './store'
import type { Lang } from './types'

let running: Promise<void> | null = null

/** Refreshes everything that comes from the server. Safe to call often; offline it does nothing harmful. */
export function syncNow(lang: Lang): Promise<void> {
  running ??= (async () => {
    const st = useBastywin.getState()
    await Promise.allSettled([
      api.specialists().then((r) => st.setSpecialists(r.specialists)),
      api.catalog().then((c) => st.setCatalog(c)),
      api.banners(lang).then(async (r) => {
        st.setBanners(r.banners, r.rotate_seconds)
        const urls = r.banners.map((b) => b.image_url).filter((u): u is string => Boolean(u))
        for (const u of urls) {
          if (await idbGet(u).catch(() => undefined)) continue
          const res = await fetch(u).catch(() => undefined)
          if (res?.ok) await idbSet(u, await res.blob()).catch(() => undefined)
        }
        await idbKeep(urls).catch(() => undefined)
      }),
      st.token ? api.me().then((u) => st.setUser(u)) : Promise.resolve(),
    ])
    if (useBastywin.getState().token) {
      for (const [id, v] of Object.entries(useBastywin.getState().pendingReports)) await reportInstalled(id, v)
    }
    await verifyInstalledPacks()
  })().finally(() => {
    running = null
  })
  return running
}

export async function bannerImageUrl(url: string): Promise<string | undefined> {
  const blob = await idbGet(url).catch(() => undefined)
  return blob ? URL.createObjectURL(blob) : undefined
}
