import { useEffect, useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { openExternalUrl } from '@/lib/externalLink'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useBastywin } from '../store'
import { bannerImageUrl } from '../sync'
import type { Banner } from '../types'

/** Banner height in px. Images should be 1200 x 96 (12.5 : 1). */
export const BANNER_HEIGHT = 48

function pickWeighted(list: Banner[], skip?: number): Banner | undefined {
  const pool = list.length > 1 ? list.filter((b) => b.id !== skip) : list
  const total = pool.reduce((s, b) => s + Math.max(1, b.weight), 0)
  let r = Math.random() * total
  for (const b of pool) {
    r -= Math.max(1, b.weight)
    if (r <= 0) return b
  }
  return pool[0]
}

/**
 * Strip at the top of the app promoting the owner's other apps (Photo Story, Listen Learn, ...).
 * Banners come from the Bastywin server and are cached, so they rotate offline too. Hidden for the session
 * with the close button; space is reserved only while a banner is shown.
 */
export function BannerStrip() {
  const { t } = useTranslation()
  const banners = useBastywin((s) => s.banners)
  const rotate = useBastywin((s) => s.rotateSeconds)
  const live = useMemo(() => banners.filter((b) => !b.ends_at || b.ends_at * 1000 > Date.now()), [banners])
  const [current, setCurrent] = useState<Banner | undefined>()
  const [img, setImg] = useState<string | undefined>()
  const [hidden, setHidden] = useState(false)

  useEffect(() => {
    setCurrent(pickWeighted(live))
    if (live.length < 2) return
    const id = setInterval(() => setCurrent((c) => pickWeighted(live, c?.id)), rotate * 1000)
    return () => clearInterval(id)
  }, [live, rotate])

  useEffect(() => {
    let url: string | undefined
    let cancelled = false
    setImg(undefined)
    if (current?.image_url) {
      bannerImageUrl(current.image_url).then((u) => {
        if (cancelled) {
          if (u) URL.revokeObjectURL(u)
          return
        }
        url = u
        setImg(u ?? current.image_url ?? undefined)
      })
    }
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [current])

  if (hidden || !current) return null
  return (
    <div
      className="relative z-40 shrink-0 overflow-hidden"
      // the window buttons (Windows/Linux) sit at the top-right corner; keep the banner clear of them
      style={{ height: BANNER_HEIGHT, marginRight: IS_WINDOWS || IS_LINUX ? 140 : 0 }}
      data-testid="bastywin-banner"
    >
      <button
        type="button"
        className="block size-full cursor-pointer bg-gradient-to-r from-[#2a55b8] to-[#5a9bff] text-white"
        onClick={() => openExternalUrl(current.link_url)}
        title={current.text || current.target_url}
      >
        {img ? (
          <img src={img} alt={current.text} className="size-full object-cover" draggable={false} />
        ) : (
          <span className="px-12 text-sm font-semibold">{current.text}</span>
        )}
      </button>
      <span className="pointer-events-none absolute left-2 top-1 rounded bg-black/30 px-1.5 text-[10px] text-white/90">
        {t('bastywin:banner.ad')}
      </span>
      <button
        type="button"
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/30 p-1 text-white hover:bg-black/50"
        onClick={() => setHidden(true)}
        aria-label={t('bastywin:banner.close')}
        title={t('bastywin:banner.close')}
      >
        <X className="size-3.5" />
      </button>
    </div>
  )
}
