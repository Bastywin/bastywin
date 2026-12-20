import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import type { L10n, Lang } from './types'

export function useBwLang(): Lang {
  const lang = useGeneralSetting((s) => s.currentLanguage)
  return lang === 'ru' ? 'ru' : 'en'
}

export function pick(l: L10n | undefined, lang: Lang): string {
  if (!l) return ''
  return (lang === 'ru' ? l.ru : l.en) || l.en || l.ru || ''
}

/**
 * Readable text for a failure. Server errors carry a stable code that is translated here; the server's
 * own (English) message is the fallback for codes this version does not know yet.
 */
export function errorText(e: unknown, t: (key: string, opts?: Record<string, unknown>) => string): string {
  const code = (e as { code?: unknown } | null)?.code
  if (typeof code === 'string' && /^[a-z_]+$/.test(code)) {
    const key = `bastywin:errors.${code}`
    const text = t(key)
    if (text && text !== key && !text.endsWith(`errors.${code}`)) return text
  }
  return e instanceof Error ? e.message : String(e)
}
