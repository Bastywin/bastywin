import { toast } from 'sonner'
import { TOR_TURNED_AWAY, webFetch, type FetchedPage } from '@janhq/tauri-plugin-websearch-api'
import { useWebSearchConfig } from '@/hooks/useWebSearchConfig'
import { i18n } from '@/i18n/react-i18next-compat'

/**
 * Reading a web page. With private search, pages go through Tor; a site that turns Tor away (Yandex, 2GIS, Habr)
 * is read directly from this computer, without asking (owner 12-22). A person who wants to be asked first turns
 * on "Warn me when a site turns Tor away" in Settings > Web search; then the app asks before reading it directly
 * (only for pages the person is waiting for: a background lead search skips such a page instead).
 */

const allowed = new Set<string>() // sites the person said yes to, until the app closes

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** The question in a toast: true for "Read directly", false for "Skip" or no answer in 60 s. */
function askDirect(host: string): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false
    const finish = (v: boolean) => {
      if (done) return
      done = true
      clearTimeout(timer)
      toast.dismiss(id)
      resolve(v)
    }
    const id = toast(i18n.t('bastywin:links.directAsk', { host }), {
      duration: 60_000,
      action: { label: i18n.t('bastywin:links.directYes'), onClick: () => finish(true) },
      cancel: { label: i18n.t('bastywin:links.directNo'), onClick: () => finish(false) },
      onDismiss: () => finish(false),
      onAutoClose: () => finish(false),
    })
    const timer = setTimeout(() => finish(false), 61_000)
  })
}

export const isTurnedAway = (e: unknown) => String((e as { message?: string })?.message ?? e).includes(TOR_TURNED_AWAY)

export type ReadOptions = {
  /** The person is waiting for this page (chat link, reader, the answer's own web tool): may be asked. */
  interactive?: boolean
  provider?: string
  apiKey?: string
  endpoint?: string
}

export async function readPage(url: string, opts: ReadOptions = {}): Promise<FetchedPage> {
  const provider = opts.provider ?? 'private'
  const warn = useWebSearchConfig.getState().warnTorBlocked
  const host = hostOf(url)
  const direct = !warn || allowed.has(host)
  try {
    return await webFetch(url, opts.apiKey, provider, opts.endpoint, direct)
  } catch (e) {
    if (!(isTurnedAway(e) && opts.interactive && (await askDirect(host)))) throw e
    allowed.add(host)
    return webFetch(url, opts.apiKey, provider, opts.endpoint, true)
  }
}
