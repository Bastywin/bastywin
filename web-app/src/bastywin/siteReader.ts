import type { FetchedPage } from '@janhq/tauri-plugin-websearch-api'

/**
 * Reads a website the way a person would before writing to its owner (owner 12-22: "I can put a website in and say,
 * write a marketing email to this business, and the details of the website should be used"). The page given, and
 * for a home page also its About page and its services, menu or news page, all through Tor. Used by every chat (a
 * link or a bare domain in the person's message) and by the Sales writer (each lead's site before its message).
 */

export type ReadPage = (url: string) => Promise<FetchedPage>

export type SiteRead = {
  url: string
  title: string
  /** The pages read, cut to the budget, each under its own heading. */
  text: string
  pages: string[]
  error?: string
}

const TLD =
  'com|net|org|io|co|ai|app|dev|biz|info|pro|shop|store|online|site|tech|fun|me|tv|xyz|club|agency|studio|' +
  'ru|su|рф|de|uk|fr|es|it|nl|eu|us|ca|au|ch|at|be|pl|cz|ua|by|kz|uz|ge|am|in|jp|cn|br|mx|ar|se|no|fi|dk|il|tr|ae|' +
  'sg|nz|ie|pt|gr|ro|hu|bg|lt|lv|ee|rs|hr|sk|si'
const FULL_URL = /https?:\/\/[^\s<>"'`)\]]+/giu
// a bare domain ("rioja.com", "www.rioja.com/menu"), never an e-mail address or a file name like notes.md
const BARE = new RegExp(`(?<![@/\\p{L}\\p{N}._-])((?:www\\.)?(?:[\\p{L}\\p{N}-]+\\.)+(?:${TLD}))(/[^\\s<>"'\`)\\]]*)?(?![\\p{L}\\p{N}_-])`, 'giu')

function tidy(raw: string): string | undefined {
  try {
    const u = new URL(raw.replace(/[.,;:!?)»”]+$/u, ''))
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined
    u.hash = ''
    return u.href
  } catch {
    return undefined
  }
}

const keyOf = (url: string) => {
  try {
    const u = new URL(url)
    return `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/$/, '')}${u.search}`.toLowerCase()
  } catch {
    return url
  }
}

/** The web addresses in a message, full or bare, each once, in order. */
export function linksIn(text: string, max = 3): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const add = (u: string | undefined) => {
    if (!u || out.length >= max) return
    const k = keyOf(u)
    if (seen.has(k)) return
    seen.add(k)
    out.push(u)
  }
  const found: Array<[number, string | undefined]> = []
  for (const m of text.matchAll(FULL_URL)) found.push([m.index ?? 0, tidy(m[0])])
  for (const m of text.matchAll(BARE)) found.push([m.index ?? 0, tidy(`https://${m[1]}${m[2] ?? ''}`)])
  for (const [, u] of found.sort((a, b) => a[0] - b[0])) add(u)
  return out
}

const KINDS: Array<[string, RegExp]> = [
  ['about', /about|company|who-?we-?are|our-?story|team|mission|o-?nas|o-?kompanii|kompaniya|о нас|о компании|команда|история/iu],
  ['offer', /services?|products?|menu|catalog|pricing|prices|solutions|what-?we-?do|offer|uslugi|ceny|tseny|katalog|menyu|услуги|цены|каталог|меню|продукц/iu],
  ['news', /news|blog|press|events|updates|novosti|новости|блог|события|акции/iu],
]

/** The site's About page, then its services (or menu, or prices), then its news: the pages worth reading. */
export function innerPages(links: Array<{ url: string; text: string }>, n: number): string[] {
  const out: string[] = []
  for (const [, re] of KINDS) {
    if (out.length >= n) break
    const hit = links.find((l) => {
      if (out.includes(l.url)) return false
      let path = ''
      try {
        path = decodeURIComponent(new URL(l.url).pathname)
      } catch {
        return false
      }
      // a section page, not a blog post or a product deep down
      return path.split('/').filter(Boolean).length <= 2 && (re.test(path) || re.test(l.text))
    })
    if (hit) out.push(hit.url)
  }
  return out
}

function isHome(url: string): boolean {
  try {
    return new URL(url).pathname.replace(/\/+$/, '') === ''
  } catch {
    return false
  }
}

/**
 * The words a visitor reads, without the menu: lone links ("* [Menu]"), logos, heading marks and lines already seen
 * on this site, so the budget goes to what the business says about itself.
 */
export function pageWords(text: string, seen = new Set<string>()): string {
  const out: string[] = []
  for (const raw of text.split('\n')) {
    const line = raw
      .replace(/^#+\s*/, '')
      .replace(/\*\*/g, '')
      .replace(/\[\s*\[[^\]]*\]\s*\]/g, '')
      .trim()
    const bare = line.replace(/^[*\-•]\s*/, '').replace(/[\u200b-\u200d\ufeff]/g, '').trim()
    // the link list html2text adds at the end (": https://…")
    if (/^:\s*\S+:/.test(bare)) continue
    if (!bare || /^\[[^\]]{0,60}\]$/.test(bare) || /^[\d\s()+.-]{7,}$/.test(bare.replace(/[[\]]/g, ''))) continue
    const key = bare.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(line.replace(/\[([^\]]{1,80})\]/g, '$1'))
  }
  return out.join('\n')
}

function cut(text: string, max: number): string {
  const t = text.replace(/\n{3,}/g, '\n\n').trim()
  return t.length <= max ? t : `${t.slice(0, max).replace(/\s+\S*$/, '')} …`
}

// ---- cache: the same read for the same link, so later turns send the same text (and llama.cpp keeps its cache)

const CACHE_KEY = 'bw-site-cache-v1'
const CACHE_DAYS = 7
const CACHE_MAX = 40
const memory = new Map<string, { at: number; read: SiteRead }>()

function stored(): Record<string, { at: number; read: SiteRead }> {
  try {
    return typeof localStorage === 'undefined' ? {} : JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}')
  } catch {
    return {}
  }
}

export function cachedRead(key: string, now = Date.now()): SiteRead | undefined {
  const hit = memory.get(key) ?? stored()[key]
  if (!hit || now - hit.at > CACHE_DAYS * 86_400_000) return undefined
  memory.set(key, hit)
  return hit.read
}

function remember(key: string, read: SiteRead, now = Date.now()) {
  memory.set(key, { at: now, read })
  if (typeof localStorage === 'undefined') return
  try {
    const all = { ...stored(), [key]: { at: now, read } }
    const keep = Object.entries(all)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, CACHE_MAX)
    localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(keep)))
  } catch {
    // storage full: the memory copy still serves this session
  }
}

export function forgetSiteCache() {
  memory.clear()
  try {
    localStorage?.removeItem(CACHE_KEY)
  } catch {
    // no storage
  }
}

export type ReadOptions = { pages?: number; maxChars?: number; now?: () => number }

/** Reads `url` (and, for a home page, up to two more pages of the site). Never throws: a failure is in `error`. */
export async function readSite(url: string, read: ReadPage, opts: ReadOptions = {}): Promise<SiteRead> {
  const pages = opts.pages ?? 3
  const maxChars = opts.maxChars ?? 5000
  const key = `${keyOf(url)}|${pages}|${maxChars}`
  const now = opts.now?.() ?? Date.now()
  const hit = cachedRead(key, now)
  if (hit) return hit
  let first: FetchedPage
  try {
    // a Tor route that fails to connect is common and passing: once more on a new one
    first = await read(url).catch((e) => {
      if (/sending request|timed? ?out|connect|reset|closed/i.test(String(e))) return read(url)
      throw e
    })
  } catch (e) {
    const failed: SiteRead = { url, title: '', text: '', pages: [], error: String(e).replace(/^Error:\s*/, '').slice(0, 200) }
    remember(key, failed, now)
    return failed
  }
  const got: FetchedPage[] = [first]
  if (pages > 1 && isHome(url)) {
    for (const next of innerPages(first.links ?? [], pages - 1)) {
      try {
        got.push(await read(next))
      } catch {
        // a missing About page is no reason to lose the home page
      }
    }
  }
  // the page asked for gets half the budget; the others share the rest
  const shares = got.map((_, i) => (got.length === 1 ? maxChars : i === 0 ? maxChars / 2 : maxChars / 2 / (got.length - 1)))
  const seen = new Set<string>()
  const text = got.map((p, i) => `=== ${p.title || p.url} (${p.url}) ===\n${cut(pageWords(p.content, seen), Math.floor(shares[i]))}`).join('\n\n')
  const result: SiteRead = { url, title: first.title, text, pages: got.map((p) => p.url) }
  remember(key, result, now)
  return result
}

// ---- chats: a link (or a bare domain) in the person's message is read and goes in with that message

export const CHAT_READ: ReadOptions = { pages: 3, maxChars: 5000 }
const CHAT_LINKS = 2

export function pagesBlock(reads: SiteRead[]): string {
  const ok = reads.filter((r) => r.text)
  const failed = reads.filter((r) => r.error)
  const parts: string[] = []
  if (ok.length) {
    parts.push(
      '[The app read the website(s) the person linked, just now and privately. Use their details: names, what they ' +
        'do, their own words, their news. Do not fetch them again.]',
      ...ok.map((r) => r.text)
    )
  }
  for (const r of failed) {
    parts.push(
      `[The app could not open ${r.url} privately (${r.error}). Say so in one line, offer to use the site's text if ` +
        'they paste it here, and answer from what they wrote.]'
    )
  }
  return parts.join('\n\n')
}

export type LinkedPagesOptions = {
  /** Web access is on: a new link may be read. Off: the person is told in one line. */
  canRead: boolean
  read: ReadPage
  /** Called with the sites about to be read (for a "Reading…" notice). */
  onReading?: (hosts: string[]) => void
  onDone?: () => void
}

/**
 * The request with each linked site's text after the message that linked it. A new link is read only in the latest
 * message; earlier ones come from the cache, so every turn sends the same text for them.
 */
export async function withLinkedPages<M extends { role: string; parts: unknown[] }>(messages: M[], opts: LinkedPagesOptions): Promise<M[]> {
  const lastUser = messages.map((m) => m.role).lastIndexOf('user')
  const out = [...messages]
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    if (m.role !== 'user') continue
    const text = (m.parts as Array<{ type?: string; text?: string }>).map((p) => (p.type === 'text' ? (p.text ?? '') : '')).join('\n')
    const links = linksIn(text, CHAT_LINKS)
    if (!links.length) continue
    const latest = i === lastUser
    let block = ''
    if (latest && !opts.canRead) {
      const cached = links.map((u) => cachedRead(`${keyOf(u)}|${CHAT_READ.pages}|${CHAT_READ.maxChars}`)).filter((r): r is SiteRead => !!r)
      block = cached.length
        ? pagesBlock(cached)
        : `[The person linked ${links.join(', ')}, but web access is switched off in Settings, so the app did not read it. ` +
          'Say so in one line (they can turn web search on), then answer from what they wrote.]'
    } else if (latest) {
      const fresh = links.filter((u) => !cachedRead(`${keyOf(u)}|${CHAT_READ.pages}|${CHAT_READ.maxChars}`))
      if (fresh.length) opts.onReading?.(fresh.map((u) => new URL(u).hostname.replace(/^www\./, '')))
      try {
        const reads: SiteRead[] = []
        for (const u of links) reads.push(await readSite(u, opts.read, CHAT_READ))
        block = pagesBlock(reads)
      } finally {
        if (fresh.length) opts.onDone?.()
      }
    } else {
      const cached = links.map((u) => cachedRead(`${keyOf(u)}|${CHAT_READ.pages}|${CHAT_READ.maxChars}`)).filter((r): r is SiteRead => !!r)
      block = pagesBlock(cached)
    }
    if (block) out[i] = { ...m, parts: [...m.parts, { type: 'text', text: `\n\n${block}` }] }
  }
  return out
}
