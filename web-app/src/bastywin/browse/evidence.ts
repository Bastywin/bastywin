import type { LeadStore } from '../agents/leads/pipeline'
import type { Lead } from '../agents/leads/types'

/**
 * What a task's result rests on (owner 12-24): a result needs real evidence from a page that was opened (its price,
 * contact or date shown there). Results only a search snippet speaks for rank below every opened one and say so;
 * a price the opened page does not show is marked. Checked by code when a result is stored, no model.
 */

/** Below the lowest fit either pipeline keeps (45 leads, 50 find): every opened result ranks above. */
export const SNIPPET_FIT = 44
/** Below a good result (60): an opened page with no price, contact or date is not a good result. */
export const OPENED_FIT = 59

/**
 * A fit held under a cap without losing the order (it10 12-25 ru-atelier-district-posts: logged-out VK left every
 * district group unopened and Math.min(fit, 44) made them all 44, so the district's own groups and a Seattle group
 * ranked alike): a fit of 85 or more reaches the cap, each 4 points less is one point less, never above the fit itself.
 */
export function capFit(fit: number, cap: number): number {
  return Math.min(fit, cap, Math.round(cap - (85 - fit) / 4))
}

/** A page a task opened, as it was read (in memory only, for this run). */
export type BookPage = { url: string; final: string; text: string; via: 'window' | 'http'; departures?: number }

const keyOf = (url: string): string => {
  try {
    const u = new URL(url)
    const q = [...u.searchParams].filter(([k]) => !/^utm_|^fbclid$|^gclid$|^yclid$|^ref$/.test(k))
    return `${u.hostname.replace(/^www\./, '').toLowerCase()}${u.pathname.replace(/\/+$/, '')}${q.length ? '?' + q.map(([k, v]) => `${k}=${v}`).join('&') : ''}`
  } catch {
    return url.trim().toLowerCase()
  }
}

/** The pages opened in one run, by address (the one asked for and the one the window ended on). */
export class PageBook {
  private pages = new Map<string, BookPage>()
  constructor(private max = 400) {}

  put(p: BookPage) {
    for (const u of new Set([p.url, p.final])) {
      const k = keyOf(u)
      this.pages.delete(k)
      this.pages.set(k, p)
    }
    while (this.pages.size > this.max) this.pages.delete(this.pages.keys().next().value as string)
  }

  get(url: string): BookPage | undefined {
    return this.pages.get(keyOf(url))
  }

  get size() {
    return this.pages.size
  }
}

const PRICE_LABEL = /price|cost|fare|rate|fee|цен|стоимост|тариф|прайс|оплат|preis|prix|precio|cena/i
const CURRENCY = /€|\$|£|₽|ƃ|Ҕ|zł|\bBr\b|BYN|RUB|EUR|USD|GBP|PLN|руб|р\.|грн|₴|₸/i
const NUMBER = /\d{1,3}(?:[   .,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?/g

/** The whole-number part of every number written in a text ("1 299,90 р." -> 1299). */
export function numbersIn(text: string): number[] {
  const out: number[] = []
  for (const m of text.replace(/(\d)\s+([.,]\d{1,2})(?!\d)/g, '$1$2').match(NUMBER) ?? []) {
    const last = Math.max(m.lastIndexOf('.'), m.lastIndexOf(','))
    const decimal = last > 0 && m.length - last - 1 <= 2
    const whole = (decimal ? m.slice(0, last) : m).replace(/[   .,]/g, '')
    const n = Number(whole)
    if (Number.isFinite(n)) out.push(n)
  }
  return out
}

/** The group's handle from its address (t.me/kazan_podslushano, vk.com/club123, facebook.com/groups/x, ok.ru/group/x). */
export function groupHandle(url: string): string | undefined {
  try {
    const u = new URL(url)
    const parts = u.pathname.split('/').filter(Boolean)
    const h = /(^|\.)(facebook\.com|ok\.ru)$/.test(u.hostname) && /^groups?$/.test(parts[0] ?? '') ? parts[1] : parts[0] === 's' ? parts[1] : parts[0]
    return h && h.length >= 4 && !/^(joinchat|share|groups?|public|search)$/i.test(h) ? decodeURIComponent(h).toLowerCase() : undefined
  } catch {
    return undefined
  }
}

/** A group's opened page names it: its handle (t.me/<handle>, @<handle>) or its own name. */
function groupShown(lead: Lead, low: string): boolean {
  const h = groupHandle(lead.url)
  if (h && low.includes(h)) return true
  const name = lead.name.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim()
  return name.length >= 5 && low.replace(/ё/g, 'е').replace(/\s+/g, ' ').includes(name)
}

/** Marks a result by what its opened page shows; `before` is the same result as stored earlier. */
export function vouch(lead: Lead, book: PageBook, before?: Lead): Lead {
  const ru = /[а-яё]/i.test(`${lead.name} ${lead.what} ${lead.excerpt ?? ''}`)
  // read in site windows by a recipe (shops, flights, ticket sites): the price is the site's own
  // a shop's offer, a fare, a board's ad: read off the site's own results page (title, price, link), not a search snippet
  if (/^(shop|trip|board):/.test(lead.key)) return { ...lead, evidence: 'page' }
  const pages = [lead.url, ...lead.sources].map((u) => book.get(u)).filter((p): p is BookPage => Boolean(p))
  if (!pages.length) {
    // opened in an earlier session (or before the app restarted): what it showed then still stands
    if (before?.evidence === 'page' || before?.evidence === 'opened') {
      return { ...lead, evidence: before.evidence, unverified: before.unverified, fit: before.evidence === 'opened' ? capFit(lead.fit, OPENED_FIT) : lead.fit }
    }
    return { ...lead, evidence: 'snippet', fit: capFit(lead.fit, SNIPPET_FIT), unverified: [ru ? 'страница не открыта: только по результату поиска' : 'page not opened: only the search result'] }
  }
  const text = pages.map((p) => p.text).join('\n')
  const low = text.toLowerCase()
  const digits = text.replace(/\D/g, '')
  const numbers = new Set(numbersIn(text))
  const unverified: string[] = []
  let shown = 0
  for (const c of lead.contacts) {
    if (c.type === 'phone' && c.value.replace(/\D/g, '').length >= 7 && digits.includes(c.value.replace(/\D/g, '').slice(-9))) shown++
    else if (c.type === 'email' && low.includes(c.value.toLowerCase())) shown++
    else if (c.confidence === 'page' && c.type !== 'website' && c.type !== 'address') shown++
  }
  for (const f of lead.facts ?? []) {
    if (!f.value?.trim()) continue
    if (PRICE_LABEL.test(f.label) || CURRENCY.test(f.value)) {
      const first = numbersIn(f.value)[0]
      if (first !== undefined && numbers.has(first)) shown++
      else if (first !== undefined) unverified.push(ru ? `${f.label}: ${f.value} — нет на открытой странице` : `${f.label}: ${f.value} — not on the opened page`)
    } else if (/date|дата|когда|день|время|time|depart|отправ|вылет/i.test(f.label)) {
      const n = numbersIn(f.value)
      if (n.length && n.some((x) => numbers.has(x))) shown++
    }
  }
  if (pages.some((p) => (p.departures ?? 0) > 0)) shown++
  // (it4: Подслушано Казань, МамаЧат Ростов kept at 85 and capped at 59) a group is reached through its own page (you
  // join and post): its page showing the group's own handle or name is the evidence, as a phone is for a business
  if (lead.kind === 'group' && groupShown(lead, low)) shown++
  const evidence = shown > 0 ? 'page' : 'opened'
  return { ...lead, evidence, unverified: unverified.length ? unverified : undefined, fit: evidence === 'opened' ? capFit(lead.fit, OPENED_FIT) : lead.fit }
}

/** The run's store, with every stored result marked by what its opened page shows (no pipeline change needed). */
export function withEvidence(inner: LeadStore, book: PageBook): LeadStore {
  const putLead = async (lead: Lead) => {
    const before = await inner.getLead(lead.runId, lead.key)
    await inner.putLead(vouch(lead, book, before))
  }
  return new Proxy(inner, {
    get(target, prop) {
      if (prop === 'putLead') return putLead
      const v = Reflect.get(target, prop, target)
      return typeof v === 'function' ? v.bind(target) : v
    },
  })
}
