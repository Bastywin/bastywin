import type { Contact } from '../agents/leads/types'
import { withSite, hostOf, type BrowseDeps, type SiteWindow } from './engine'
import { addressIn, contactsOnPage, CONTACT_LINK, pickLinks, REVIEW_LINK } from './navigator'
import { parsePrice, refusal } from './recipes/shops'
import type { SnapButton, SnapField, Snapshot } from './types'

/**
 * A page a task found by search, read in a site window the way a person reads it (owner 12-24 "build it for
 * everything"): the page as shown, its contacts page or contact form, its reviews, and on a ticket site the route
 * and date typed into its own search form. Every result then rests on what the opened page itself says, not on
 * the search snippet. Code does the work, no model; the words typed into a site are shown in "What I did".
 */

/** A trip to type into a ticket site's own form: places as the person named them, dates as yyyy-mm-dd. */
export type RouteAsk = { from: string; to: string; date: string; back?: string; lang: 'en' | 'ru' }

/** One departure as a ticket site lists it after the route and date were typed in. */
export type Departure = { site: string; url: string; date: string; dep?: string; arr?: string; price?: number; currency?: string; priceText?: string; text: string }

export type TaskPage = {
  /** The address asked for, and where the window ended. */
  url: string
  final: string
  title: string
  /** The page's own text as it shows it. */
  text: string
  /** Phones, e-mails, messengers: from the page, then from its contacts page. */
  contacts: Contact[]
  contactsPage?: string
  address?: string
  /** A page with a form to write to them. */
  form?: string
  reviews?: { url?: string; rating?: number; count?: number; text?: string }
  /** A ticket site: the route typed into its form and the departures it then listed. */
  route?: { ask: RouteAsk; entered: boolean; url: string; departures: Departure[]; note?: string }
  /** The page's links to its own site (a writer reads its About and services pages next). */
  links: Array<{ url: string; text: string }>
  /** What a pipeline reads: the text, then the contacts, reviews and departures found, each under its heading. */
  content: string
}

export type TaskPageOptions = {
  /** Find the contacts page when the page itself shows no phone or e-mail. */
  contacts: boolean
  /** Read the reviews (rating on the page, the site's reviews page). */
  reviews: boolean
  /** A ticket task: type the route into the site's own search form when it has one. */
  route?: RouteAsk
  /** The language of the headings added to the page text. */
  lang?: 'en' | 'ru'
  maxText?: number
}

const MONTHS_RU = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** A date as sites write it: 2026-12-25, 25.12.2026, 25 декабря 2026, December 25, 2026, ... */
export function dateForms(iso: string): { dmy: string; forms: string[]; short: string[] } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return { dmy: iso, forms: [iso], short: [iso] }
  const [, y, mo, d] = m
  const day = String(Number(d))
  const i = Number(mo) - 1
  const dmy = `${d}.${mo}.${y}`
  return {
    dmy,
    forms: [iso, dmy, `${d}/${mo}/${y}`, `${d}-${mo}-${y}`, `${day} ${MONTHS_RU[i]} ${y}`, `${MONTHS_EN[i]} ${day}, ${y}`, `${day} ${MONTHS_EN[i]} ${y}`],
    short: [`${d}.${mo}`, `${day} ${MONTHS_RU[i].slice(0, 3)}`, `${MONTHS_EN[i].slice(0, 3)} ${day}`, `${day} ${MONTHS_EN[i].slice(0, 3)}`],
  }
}

const DATE_F = /дата|date|когда|calendar|календар|\bwhen\b|день|tag|datum/i
const BACK_F = /обратн|return|\bback\b|rückfahrt|retour/i
const FROM_F = /откуда|отправлени|\bfrom\b|origin|departure|leaving|выезд|start|von\b|\bde\b|skąd|^from|from_?city|city_?from|station_?from|dep_?city|точка отправ/i
const TO_F = /(?<!от)куда|прибыти|назначени|\bto\b|destination|arrival|arrive|going|приезд|nach\b|dokąd|^to|to_?city|city_?to|station_?to|arr_?city/i

/** The fields of a route search form on any site: where from, where to, the date (and the return date). */
export function routeFields(fields: SnapField[]): { from: SnapField; to: SnapField; date?: SnapField; back?: SnapField } | undefined {
  const usable = fields.filter((f) => (f.tag === 'input' && /^(text|search|date|)$/.test(f.type)) || f.type === 'editable' || f.tag === 'div')
  const words = (f: SnapField) => `${f.name.replace(/[_-]/g, ' ')} ${f.name} ${f.label}`
  const dates = usable.filter((f) => f.type === 'date' || DATE_F.test(words(f)))
  const places = usable.filter((f) => !dates.includes(f))
  const froms = places.filter((f) => FROM_F.test(words(f)) && !TO_F.test(f.label))
  const tos = places.filter((f) => TO_F.test(words(f)) && !froms.includes(f))
  // the pair in one form when the page has several (a hotel form beside the bus form)
  for (const from of froms) {
    const to = tos.find((t) => t.form === from.form) ?? (from.form === undefined ? tos[0] : undefined)
    if (!to) continue
    const inForm = dates.filter((d) => d.form === from.form || from.form === undefined)
    const back = inForm.find((d) => BACK_F.test(words(d)))
    const date = inForm.find((d) => d !== back)
    return { from, to, date, back }
  }
  return undefined
}

/** The button that sends a form: the submit button of the form, else one that says "search" / "найти". */
export function submitButton(buttons: SnapButton[], form?: number): SnapButton | undefined {
  const SEARCH = /найти|поиск|искать|подобрать|показать|search|find|show|go\b|suchen|szukaj|rechercher|buscar/i
  return (
    buttons.find((b) => b.form !== undefined && b.form === form && b.submit) ??
    buttons.find((b) => (b.form === form || form === undefined) && SEARCH.test(b.text)) ??
    buttons.find((b) => SEARCH.test(b.text))
  )
}

/** Clicks the suggestion a site offers under a place field that starts like the typed place (runs in the page). */
export function chooseSuggestion(doc: Document, _url: string, arg?: unknown): { chose: string } {
  const a = (arg || {}) as { value: string }
  const norm = (s: unknown) =>
    String(s == null ? '' : s)
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/\s+/g, ' ')
      .trim()
  const want = norm(a.value)
  const stem = want.slice(0, Math.max(3, Math.min(5, want.length - 1)))
  const shown = (el: Element) => {
    for (let e: Element | null = el; e; e = e.parentElement) {
      const h = e as HTMLElement
      if (h.hidden || e.getAttribute('aria-hidden') === 'true' || /display:\s*none|visibility:\s*hidden/.test(e.getAttribute('style') || '')) return false
    }
    return true
  }
  const BOX = /suggest|autocomplete|autosuggest|typeahead|dropdown|popup|popover|listbox|variants|options|подсказ/i
  const items: Element[] = []
  for (const el of Array.from(doc.querySelectorAll('[role="option"], li, [class*="item"], [class*="option"]'))) {
    let inBox = el.getAttribute('role') === 'option'
    for (let e: Element | null = el.parentElement; e && !inBox && e !== doc.body; e = e.parentElement) {
      if (e.getAttribute('role') === 'listbox' || BOX.test(`${e.getAttribute('class') || ''} ${e.id || ''}`)) inBox = true
    }
    if (inBox && shown(el)) items.push(el)
  }
  const fit = items.filter((el) => {
    const t = norm(el.textContent)
    return t && t.length < 160 && (t.startsWith(stem) || t.split(/[\s,()–—-]+/).some((w) => w.startsWith(stem)))
  })
  // the innermost item (a city line, not the whole list)
  const best = fit.find((el) => !fit.some((o) => o !== el && el.contains(o)))
  if (!best) return { chose: '' }
  for (const type of ['mousedown', 'mouseup', 'click']) best.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
  return { chose: norm(best.textContent).slice(0, 80) }
}

/** Clicks the day in a site's calendar (by its date attributes or label) when typing the date was not taken. */
export function clickDay(doc: Document, _url: string, arg?: unknown): { clicked: string } {
  const a = (arg || {}) as { forms: string[] }
  const forms = a.forms.map((f) => f.toLowerCase())
  for (const el of Array.from(doc.querySelectorAll('[data-date], [data-day], [data-value], [aria-label], [title], time[datetime]'))) {
    const vals = ['data-date', 'data-day', 'data-value', 'aria-label', 'title', 'datetime'].map((k) => (el.getAttribute(k) || '').toLowerCase()).filter(Boolean)
    if (!vals.some((v) => forms.some((f) => v === f || v.startsWith(f) || v.includes(f)))) continue
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) continue
    for (const type of ['mousedown', 'mouseup', 'click']) el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
    return { clicked: (el.getAttribute('aria-label') || el.getAttribute('data-date') || el.textContent || '').trim().slice(0, 60) }
  }
  return { clicked: '' }
}

/**
 * Departures on a ticket site's results page (runs in the page): the smallest blocks that hold two times (leaves,
 * arrives) and a price, repeated beside each other. No site's own markup is assumed.
 */
export function departuresExtract(doc: Document): { items: Array<{ times: string[]; price: string; text: string; link: string }> } {
  const clean = (s: unknown) =>
    String(s == null ? '' : s)
      .replace(/[\s   ]+/g, ' ')
      .trim()
  const CUR = String.raw`(?:€|\$|£|zł|Br|BYN|бел\.?\s?руб\.?|руб\.?|р\.|₽|ƃ|Ҕ|EUR|USD|PLN|GBP|RUB|грн|₴|₸|лв)`
  const NUM = String.raw`(?:\d{1,3}(?:[    .,]\d{3})+(?:\s?[.,]\d{1,2})?|\d+(?:\s?[.,]\d{1,2})?)`
  const PRICE = new RegExp(String.raw`(?:${CUR}\s?${NUM})|(?:${NUM}\s?${CUR})`)
  const TIME = /(?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d(?![\d:])/g
  const body = doc.body
  if (!body) return { items: [] }
  const ok = (el: Element) => {
    if (/^(SCRIPT|STYLE|NOSCRIPT|SVG|SELECT|OPTION|HEAD)$/i.test(el.tagName)) return false
    const t = clean(el.textContent)
    return t.length >= 10 && t.length <= 700 && (t.match(TIME) || []).length >= 2 && PRICE.test(t)
  }
  const found = Array.from(body.querySelectorAll('*')).filter(ok)
  const smallest = found.filter((el) => !found.some((o) => o !== el && el.contains(o)))
  const sig = (el: Element) => el.tagName + '.' + Array.from(el.classList).filter((c) => !/\d/.test(c)).sort().slice(0, 3).join('.')
  const counts = new Map<string, number>()
  for (const el of smallest) counts.set(sig(el), (counts.get(sig(el)) || 0) + 1)
  const items = smallest
    .filter((el) => (counts.get(sig(el)) || 0) >= 2)
    .slice(0, 80)
    .map((el) => {
      const t = clean(el.textContent)
      const a = (el.closest('a[href]') || el.querySelector('a[href]')) as HTMLAnchorElement | null
      return { times: (t.match(TIME) || []).slice(0, 2), price: (PRICE.exec(t) || [''])[0], text: t.slice(0, 240), link: a ? a.href : '' }
    })
  return { items }
}

/** The rating a page states for itself in its structured data (schema.org AggregateRating). Runs in the page. */
export function ratingExtract(doc: Document): { rating?: number; count?: number } {
  for (const s of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    try {
      const walk = (x: unknown): { rating?: number; count?: number } | undefined => {
        if (!x || typeof x !== 'object') return undefined
        const o = x as Record<string, unknown>
        const ag = o.aggregateRating as Record<string, unknown> | undefined
        if (ag && (ag.ratingValue != null || ag.reviewCount != null)) return { rating: Number(ag.ratingValue) || undefined, count: Number(ag.reviewCount ?? ag.ratingCount) || undefined }
        for (const v of Object.values(o)) {
          const r = Array.isArray(v) ? v.map(walk).find(Boolean) : walk(v)
          if (r) return r
        }
        return undefined
      }
      const r = walk(JSON.parse(s.textContent || 'null'))
      if (r) return r
    } catch {
      // a broken block: the next one
    }
  }
  return {}
}

const hasForm = (s: Pick<Snapshot, 'fields'>) => s.fields.some((f) => f.tag === 'textarea') && s.fields.some((f) => /mail|phone|tel|телефон|почт|имя|name/i.test(`${f.type} ${f.name} ${f.label}`))
const sameHost = (a: string, b: string) => hostOf(a) === hostOf(b)

/** Types the route and date into the site's own form, picks its suggestions, sends it, reads the departures. */
async function enterRoute(deps: BrowseDeps, w: SiteWindow, snap: Snapshot, ask: RouteAsk): Promise<NonNullable<TaskPage['route']>> {
  const site = w.site
  const f = routeFields(snap.fields)!
  const d = dateForms(ask.date)
  deps.trace.sent(site, `${ask.from} → ${ask.to}, ${d.dmy}`, snap.url)
  const out: NonNullable<TaskPage['route']> = { ask, entered: false, url: snap.url, departures: [] }
  for (const [field, value] of [
    [f.from, ask.from],
    [f.to, ask.to],
  ] as const) {
    const r = await w.act({ kind: 'type', id: field.id, value }, 4000)
    if (!r.ok) return { ...out, note: `could not type "${value}": ${r.error ?? ''}` }
    await deps.sleep(1200)
    await w.extract(chooseSuggestion, { value }).catch(() => undefined)
  }
  if (f.date) {
    const typed = f.date.type === 'date' ? ask.date : d.dmy
    await w.act({ kind: 'type', id: f.date.id, value: typed }, 3000)
    const day = await w.extract(clickDay, { forms: d.forms }).catch(() => ({ clicked: '' }))
    if (!day.clicked && f.date.type !== 'date') deps.trace.add('note', `typed the date ${d.dmy} (no calendar day to click)`, site)
  }
  const btn = submitButton(snap.buttons, f.from.form)
  const sent = btn ? await w.act({ kind: 'click', id: btn.id }, 25_000) : await w.act({ kind: 'submit', id: f.to.id }, 25_000)
  if (!sent.ok) return { ...out, note: `the search form did not send: ${sent.error ?? ''}` }
  const after = await w.snapshot({ maxText: 200, maxLinks: 1 })
  out.url = after.url
  const page = await w.extract(departuresExtract).catch(() => ({ items: [] as Array<{ times: string[]; price: string; text: string; link: string }> }))
  out.departures = page.items.map((x) => {
    const p = x.price ? parsePrice(x.price, '') : undefined
    return { site, url: x.link || after.url, date: ask.date, dep: x.times[0], arr: x.times[1], price: p?.value, currency: p?.currency || undefined, priceText: x.price || undefined, text: x.text }
  })
  out.entered = true
  deps.trace.add('checked', `${out.departures.length} departures on ${d.dmy}`, site, after.url)
  return out
}

export function contactLines(p: Pick<TaskPage, 'contacts' | 'address' | 'form' | 'contactsPage'>, lang: 'en' | 'ru'): string {
  const ru = lang === 'ru'
  const lines = p.contacts.slice(0, 12).map((c) => `${c.type === 'phone' ? (ru ? 'Телефон' : 'Phone') : c.type === 'email' ? 'E-mail' : c.type}: ${c.value}`)
  if (p.address) lines.push(`${ru ? 'Адрес' : 'Address'}: ${p.address}`)
  if (p.form) lines.push(`${ru ? 'Форма для сообщения' : 'Contact form'}: ${p.form}`)
  return lines.join('\n')
}

/** The text a pipeline reads: the page, then each thing found beside it under its own heading. */
export function pageContent(p: Omit<TaskPage, 'content' | 'links'>, lang: 'en' | 'ru'): string {
  const ru = lang === 'ru'
  const parts = [`${p.title}\n${p.text}`]
  const contacts = contactLines(p, lang)
  if (contacts) parts.push(`[${ru ? 'Контакты' : 'Contacts'} — ${p.contactsPage ?? p.final}]\n${contacts}`)
  if (p.reviews && (p.reviews.rating || p.reviews.text)) {
    const head = p.reviews.rating ? `${ru ? 'Оценка' : 'Rating'} ${p.reviews.rating}${p.reviews.count ? ` (${p.reviews.count} ${ru ? 'отзывов' : 'reviews'})` : ''}` : ''
    parts.push(`[${ru ? 'Отзывы' : 'Reviews'} — ${p.reviews.url ?? p.final}]\n${[head, p.reviews.text ?? ''].filter(Boolean).join('\n')}`)
  }
  if (p.route?.entered) {
    const d = dateForms(p.route.ask.date).dmy
    const lines = p.route.departures.slice(0, 30).map((x) => `${x.dep ?? ''}–${x.arr ?? ''} · ${x.priceText ?? ''} · ${x.text.slice(0, 140)}`)
    parts.push(`[${ru ? `Рейсы ${p.route.ask.from} → ${p.route.ask.to} на ${d}` : `Departures ${p.route.ask.from} → ${p.route.ask.to} on ${d}`} — ${p.route.url}]\n${lines.join('\n') || (ru ? 'сайт не показал рейсов на эту дату' : 'the site listed no departures for this date')}`)
  }
  return parts.join('\n\n')
}

/**
 * Opens a page a task found and reads it as a person would: the page, its contacts page (when the page shows no
 * phone or e-mail), the contact form, the reviews, and on a ticket site the departures for the route and date.
 * Throws `Blocked` when the site cannot be read (a human check is never passed by the agent).
 */
export async function readTaskPage(deps: BrowseDeps, url: string, opts: TaskPageOptions): Promise<TaskPage> {
  const lang = opts.lang ?? opts.route?.lang ?? 'en'
  const main = await withSite(deps, url, { refused: (title, text) => refusal(text, title) }, async (w) => {
    let snap = await w.snapshot({ maxText: opts.maxText ?? 12_000, maxLinks: 300 })
    deps.trace.add('open', snap.title.slice(0, 120) || url, w.site, snap.url)
    const rating = opts.reviews ? await w.extract(ratingExtract).catch(() => ({}) as { rating?: number; count?: number }) : {}
    let route: TaskPage['route']
    if (opts.route && routeFields(snap.fields)) {
      route = await enterRoute(deps, w, snap, opts.route).catch((e) => ({ ask: opts.route!, entered: false, url: snap.url, departures: [], note: String((e as Error)?.message ?? e).slice(0, 120) }))
      if (route.note) deps.trace.add('note', route.note, w.site, snap.url)
      if (route.entered) snap = await w.snapshot({ maxText: opts.maxText ?? 12_000, maxLinks: 300 })
    }
    return { snap, rating, route }
  })
  const { snap, rating, route } = main
  const final = snap.url || url
  const page: Omit<TaskPage, 'content' | 'links'> = { url, final, title: snap.title, text: snap.text, contacts: contactsOnPage(snap, final), address: addressIn(snap.text), route }
  if (hasForm(snap)) page.form = final
  const host = hostOf(final)
  const reach = () => page.contacts.some((c) => c.type === 'phone' || c.type === 'email')
  if (opts.contacts && !reach()) {
    const link = pickLinks(snap.links, CONTACT_LINK, host).find((l) => l.href !== final && sameHost(l.href, final))
    if (link) {
      try {
        const c = await withSite(deps, link.href, {}, (w) => w.snapshot({ maxText: 6000, maxLinks: 200 }))
        page.contactsPage = c.url || link.href
        for (const x of contactsOnPage(c, page.contactsPage)) if (!page.contacts.some((y) => y.type === x.type && y.value === x.value)) page.contacts.push(x)
        page.address = addressIn(c.text) ?? page.address
        if (hasForm(c)) page.form = page.form ?? page.contactsPage
        deps.trace.add('checked', `contacts page: ${page.contacts.length} contacts${page.form ? ', a contact form' : ''}`, host, page.contactsPage)
      } catch (e) {
        deps.trace.add('note', `contacts page not read (${String((e as Error)?.message ?? e).slice(0, 80)})`, host, link.href)
      }
    }
  }
  if (opts.reviews) {
    page.reviews = { ...rating }
    const link = pickLinks(snap.links, REVIEW_LINK, host).find((l) => l.href !== final && sameHost(l.href, final))
    if (link) {
      page.reviews.url = link.href
      try {
        const r = await withSite(deps, link.href, {}, (w) => w.snapshot({ maxText: 2500, maxLinks: 1 }))
        page.reviews.text = r.text.slice(0, 2500)
        deps.trace.add('checked', 'reviews page', host, link.href)
      } catch (e) {
        deps.trace.add('note', `reviews page not read (${String((e as Error)?.message ?? e).slice(0, 80)})`, host, link.href)
      }
    }
  }
  const links = snap.links.filter((l) => /^https?:/.test(l.href) && sameHost(l.href, final)).slice(0, 80).map((l) => ({ url: l.href, text: l.text }))
  return { ...page, links, content: pageContent(page, lang) }
}
