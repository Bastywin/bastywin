import type { Contact } from '../agents/leads/types'
import { withSite, hostOf, type BrowseDeps, type SiteWindow } from './engine'
import { addressIn, contactsOnPage, CONTACT_LINK, pickLinks, REVIEW_LINK } from './navigator'
import { parsePrice, refusal } from './recipes/shops'
import type { SnapButton, SnapField, Snapshot } from './types'
import { stationCities } from './stations'

/**
 * A page a task found by search, read in a site window the way a person reads it (owner 12-24 "build it for
 * everything"): the page as shown, its contacts page or contact form, its reviews, and on a ticket site the route
 * and date typed into its own search form. Every result then rests on what the opened page itself says, not on
 * the search snippet. Code does the work, no model; the words typed into a site are shown in "What I did".
 */

/**
 * A trip to type into a ticket site's own form: places as the person named them, dates as yyyy-mm-dd. `fromNames` and
 * `toNames` are every way a row may name them (as named, in English, airport codes); `days` every day asked.
 */
export type RouteAsk = { from: string; to: string; date: string; back?: string; lang: 'en' | 'ru'; fromNames?: string[]; toNames?: string[]; days?: string[] }

/**
 * One departure as a ticket site lists it after the route and date were typed in: its date from its own row or the
 * results header (undefined: the site does not say), `route` the row's own words for where it goes.
 */
export type Departure = { site: string; url: string; date?: string; dep?: string; arr?: string; price?: number; currency?: string; priceText?: string; text: string; route: string }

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
    short: [`${d}.${mo}`, `${day} ${MONTHS_RU[i].slice(0, 3)}`, `${d} ${MONTHS_RU[i].slice(0, 3)}`, `${MONTHS_EN[i].slice(0, 3)} ${day}`, `${day} ${MONTHS_EN[i].slice(0, 3)}`],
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

/**
 * Clicks the day in a site's calendar (by its date attributes or label) when typing the date was not taken. The short
 * forms («2 янв», «02.01», "Jan 2") after the full ones, each a whole day: rasp.ru's day buttons are labelled «02 янв.
 * сб» (12-30 run 11), and «2 янв» is no part of «12 янв».
 */
export function clickDay(doc: Document, _url: string, arg?: unknown): { clicked: string } {
  const a = (arg || {}) as { forms: string[]; short?: string[] }
  const forms = a.forms.map((f) => f.toLowerCase())
  const esc = (f: string) => f.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const shorts = (a.short ?? []).map((f) => new RegExp(`(?<![\\d\\p{L}])${esc(f)}(?![\\d\\p{L}])`, 'u'))
  const els = Array.from(doc.querySelectorAll('[data-date], [data-day], [data-value], [aria-label], [title], time[datetime]')).filter((el) => !/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName))
  const vals = (el: Element) => ['data-date', 'data-day', 'data-value', 'aria-label', 'title', 'datetime'].map((k) => (el.getAttribute(k) || '').toLowerCase()).filter(Boolean)
  // a whole day: «2 января 2027» is no part of «12 января 2027» (12-30 phone run 13: biletyplus.ru's «31 декабря, 4, 8,
  // 12 января 2027» was clicked for 2 January)
  const whole = forms.map((f) => new RegExp(`(?<!\\d)${esc(f)}(?!\\d)`, 'u'))
  const el =
    els.find((x) => vals(x).some((v) => whole.some((re) => re.test(v)))) ??
    els.find((x) => vals(x).some((v) => shorts.some((re) => re.test(v))))
  if (!el) return { clicked: '' }
  for (const type of ['mousedown', 'mouseup', 'click']) el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
  return { clicked: (el.getAttribute('aria-label') || el.getAttribute('data-date') || el.textContent || '').trim().slice(0, 60) }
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
  // a class with no seats left shows its old price (12-31 phone run 22, tutu.ru: «Сидячий Мест нет ~ 1 659 ₽ Плацкарт
  // Мест нет ~ 2 734 ₽ Купе 3 ниж, 3 верх от 8 590 ₽»; 130Х was the Saturday answer at 1 659 ₽): the row's price is
  // its first one with seats, none when every class is gone
  const SOLD = /(?:мест\s+нет|нет\s+мест|билетов\s+нет|нет\s+билетов|распродан\p{L}*|sold\s*out|no\s+(?:seats|tickets)(?:\s+left)?)\s*[~≈]?\s*$/iu
  const firstPrice = (t: string) => {
    const re = new RegExp(PRICE.source, 'g')
    for (let m = re.exec(t); m; m = re.exec(t)) if (!SOLD.test(t.slice(Math.max(0, m.index - 30), m.index))) return m[0]
    return ''
  }
  // (12-25, it9) "<b>9:40</b>Внуково": a clock time is never part of a word
  const apart = (s: string) =>
    s.replace(/((?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d)(?=\p{L})/gu, '$1 ').replace(/(?<=\p{L})((?:[01]?\d|2[0-3]):[0-5]\d(?![\d:]))/gu, ' $1')
  const body = doc.body
  if (!body) return { items: [] }
  // (it6 12-24) a row's words as a person reads them: its cells apart. textContent ran the cells together
  // ("Москва — КазаньПобедаBoeing 737-800 Шереметьево1 Казань1 ч 40 мин"); only formatting inside a word joins.
  const INLINE = /^(B|I|EM|STRONG|U|S|MARK|SUP|SUB|WBR|SMALL|ABBR|FONT)$/i
  const words = (el: Node): string => {
    let out = ''
    el.childNodes.forEach((n) => {
      if (n.nodeType === 3) out += n.nodeValue || ''
      else if (n.nodeType === 1 && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/i.test((n as Element).tagName))
        out += INLINE.test((n as Element).tagName) ? words(n) : ` ${words(n)} `
    })
    return out
  }
  const ok = (el: Element) => {
    if (/^(SCRIPT|STYLE|NOSCRIPT|SVG|SELECT|OPTION|HEAD)$/i.test(el.tagName)) return false
    // run together, "Boeing 737-800" + "07:05" read "737-80007:05" and the time was not seen
    const t = apart(clean(words(el)))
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
      const t = apart(clean(words(el)))
      const a = (el.closest('a[href]') || el.querySelector('a[href]')) as HTMLAnchorElement | null
      return { times: (t.match(TIME) || []).slice(0, 2), price: firstPrice(t), text: t.slice(0, 240), link: a ? a.href : '' }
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

const MONTHS: Array<[RegExp, number]> = [
  [/^(jan|янв)/i, 1], [/^(feb|фев)/i, 2], [/^(mar|мар)/i, 3], [/^(apr|апр)/i, 4], [/^(may|ма[йя])/i, 5], [/^(jun|июн)/i, 6],
  [/^(jul|июл)/i, 7], [/^(aug|авг)/i, 8], [/^(sep|сен)/i, 9], [/^(oct|окт)/i, 10], [/^(nov|ноя)/i, 11], [/^(dec|дек)/i, 12],
]
const MON = String.raw`(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|янв|фев|мар|апр|ма[йя]|июн|июл|авг|сен|окт|ноя|дек)\p{L}*\.?`
const NOT_MONEY = String.raw`(?!\s?(?:€|\$|£|₽|р\.|руб|Br\b|BYN|EUR|USD|zł|Kč|CZK|грн))`
const ROW_TIME = /(?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d(?![\d:])/g
const ROW_PRICE = /(?:€|\$|£|zł|Br|BYN|руб\.?|р\.|₽|EUR|USD|PLN|GBP|RUB|CZK|Kč)\s?\d[\d\s.,]*|\d[\d\s.,]*\s?(?:€|\$|£|zł|Br|BYN|руб\.?|р\.|₽|EUR|USD|PLN|GBP|RUB|CZK|Kč)/g
const CURRENCY_CODES = /^(EUR|USD|GBP|PLN|RUB|BYN|CZK|UAH|KZT|CHF|SEK|NOK|DKK|HUF|RON|BGN|TRY|VIP|WIFI|USB)$/

/** The first date a row (or a results header) writes, as yyyy-mm-dd; the year from `near` when the row has none. */
export function dateInRow(text: string, near: string): string | undefined {
  const [ny, nm] = near.split('-').map(Number)
  const iso = (y: number | undefined, m: number, d: number) => {
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return undefined
    // "Mar 20" asked about in December is next March
    const year = y ? (y < 100 ? 2000 + y : y) : m < nm - 6 ? ny + 1 : m > nm + 6 ? ny - 1 : ny
    return `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  }
  const found: Array<{ at: number; date?: string }> = []
  const a = /(\d{4})-(\d{2})-(\d{2})/.exec(text)
  if (a) found.push({ at: a.index, date: iso(Number(a[1]), Number(a[2]), Number(a[3])) })
  const b = new RegExp(String.raw`(?<![\d.:,])(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?(?![\d:])` + NOT_MONEY).exec(text)
  if (b) found.push({ at: b.index, date: iso(b[3] ? Number(b[3]) : undefined, Number(b[2]), Number(b[1])) })
  const c = new RegExp(String.raw`(?<!\d)(\d{1,2})\s+${MON}(?:\s+(\d{4}))?`, 'iu').exec(text)
  if (c) found.push({ at: c.index, date: iso(c[3] ? Number(c[3]) : undefined, MONTHS.find(([re]) => re.test(c[2]))![1], Number(c[1])) })
  const d = new RegExp(String.raw`(?<!\p{L})${MON}\s+(\d{1,2})(?!\d)(?:,?\s+(\d{4}))?`, 'iu').exec(text)
  if (d) found.push({ at: d.index, date: iso(d[3] ? Number(d[3]) : undefined, MONTHS.find(([re]) => re.test(d[1]))![1], Number(d[2])) })
  return found.filter((x) => x.date).sort((x, y) => x.at - y.at)[0]?.date
}

/** Where a row first names a place (as named, in English, or its airport code), else -1. */
export function mentionAt(text: string, names: string[]): number {
  let best = -1
  for (const n of names) {
    const name = n.trim()
    if (!name) continue
    let at = -1
    if (/^[A-Z]{3}$/.test(name)) at = new RegExp(`(?<![A-Za-z])${name}(?![A-Za-z])`).exec(text)?.index ?? -1
    else {
      const word = name.split(/[^\p{L}\p{N}]+/u).sort((x, y) => y.length - x.length)[0] ?? ''
      if (word.length < 3) continue
      const stem = word.toLowerCase().replace(/ё/g, 'е').slice(0, Math.max(3, Math.min(5, word.length - 1)))
      at = new RegExp(`(?<!\\p{L})${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'iu').exec(text.replace(/ё/g, 'е'))?.index ?? -1
    }
    if (at >= 0 && (best < 0 || at < best)) best = at
  }
  return best
}

/** A row's own words for where it goes: without its times, prices, dates and durations. */
// (12-25, it8 ru-tickets-watch: "… Шереметьево Казань э коном от Купи") a row's name leaves out its buttons, the fare
// words left before a removed price, a first letter the page set apart ("э коном"), and is never cut inside a word
const ROW_BUTTONS = /(?<!\p{L})(?:купить(?:\s+билет\p{L}*)?|выбрать|подробнее|забронировать|buy(?:\s+now|\s+tickets?)?|book(?:\s+now)?|select|choose|show details|details)(?!\p{L})/giu
const FARE_TAIL = /(?:\s+(?:эконом\p{L}*|бизнес\p{L}*|комфорт\p{L}*|стандарт\p{L}*|economy|business|basic|standard|от|from|ab))+\s*$/iu
// a lone Russian letter that is no word of its own, then lower-case letters: one word the page split
const SPLIT_LETTER = /(?<!\p{L})([бгджзйлмнпрстфхцчшщэюБГДЖЗЙЛМНПРСТФХЦЧШЩЭЮ])\s+(\p{Ll}{2,})/gu
const cutWords = (t: string, n: number) => (t.length <= n ? t : t.slice(0, t.slice(0, n + 1).lastIndexOf(' ') > n / 2 ? t.slice(0, n + 1).lastIndexOf(' ') : n))

// a fare table's car classes with their seats left (12-31 phone run 26, onetwotrip.com: «Москва, Казанский вкз. Казань
// Пасс Сидячий 4 места от 1 925 ₽ Плацкарт 2 места от 3 471 ₽ СВ 7 мест от 16 021 ₽» named «… Сидячий 4 места от Плацкарт 2»)
const CAR_CLASS = String.raw`(?<!\p{L})(сидяч\p{L}*|плацкарт\p{L}*|купе|св|люкс|общ\p{L}*|seated|sleeper|couchette|standard|first|second)\s+\d+\s+(?:мест\p{L}*|seats?|places?)(?:\s+(?:от|from))?(?!\p{L})`

/** The car class the row's price is written after in its fare table («Сидячий 4 места от 1 925 ₽»), lower case; else ''. */
export function carClassOf(text: string, price: string): string {
  const at = price ? text.indexOf(price) : -1
  if (at < 0) return ''
  for (const m of text.matchAll(new RegExp(CAR_CLASS, 'giu')))
    if (m.index + m[0].length <= at && at - (m.index + m[0].length) <= 2) return m[1].toLowerCase()
  return ''
}

export function routeWords(text: string): string {
  const t = text
    .replace(new RegExp(CAR_CLASS, 'giu'), ' ')
    .replace(SPLIT_LETTER, (m, a: string, b: string) => (/^[сС]$/.test(a) ? m : a + b))
    .replace(ROW_TIME, ' ')
    .replace(ROW_PRICE, ' ')
    .replace(ROW_BUTTONS, ' ')
    .replace(/\d{4}-\d{2}-\d{2}|(?<![\d:])\d{1,2}[./]\d{1,2}(?:[./]\d{2,4})?/g, ' ')
    .replace(new RegExp(String.raw`(?<!\p{L})(?:(?:mon|tue|wed|thu|fri|sat|sun|пн|вт|ср|чт|пт|сб|вс)\p{L}*\.?,?\s+)?(?:\d{1,2}\s+${MON}|${MON}\s+\d{1,2})(?!\d)(?:,?\s+\d{4})?`, 'giu'), ' ')
    // how soon it leaves, with its word (12-31 phone run 25, tutu.ru: «Казанский вокзал Через 6 ч 9 м Казань Пасс»
    // named the train «130Х Казанский вокзал Через Казань Пасс» once the hours went)
    .replace(/(?<!\p{L})(?:через|(?:departs\s+|leaves\s+)?in)\s+(?:\d+\s*(?:д|дн\p{L}*|ч|час\p{L}*|м|мин\p{L}*|d|days?|h|hr|hrs|hours?|m|min|mins|minutes?)(?!\p{L})\.?\s*)+/giu, ' ')
    .replace(/(?<![\p{L}\d])\d+\s*(?:h|hr|hrs|m|min|ч|час\p{L}*|мин)(?!\p{L})\.?/giu, ' ')
    // tutu.ru's «7 м» (minutes): lower case after a space only, never a train's letter («056М»)
    .replace(/(?<![\p{L}\d])\d+\s+м(?!\p{L})\.?/gu, ' ')
    // what tutu.ru's rows add (12-30 phone run 15: «130Х 130Х 7,9 7 м в пути Казанский вокзал Казань Пасс 7 м в пути ,
    // пт Казанский» read out as the train's name): «в пути», a weekday left after its date, car numbers «7,9»
    .replace(/(?<!\p{L})(?:время\s+в\s+пути|в\s+пути|in\s+transit|travel\s+time)(?!\p{L})/giu, ' ')
    .replace(/(?<!\p{L})(?:пн|вт|ср|чт|пт|сб|вс)\.?(?!\p{L})/giu, ' ')
    .replace(/(?<![\p{L}\d-])\d+,\d+(?![\p{L}\d-])/gu, ' ')
    .replace(/(?<=^|\s)[,;]+(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(FARE_TAIL, '')
    .replace(/^[\s,·|–—→-]+|[\s,·|–—→-]+$/g, '')
  return cutWords(saidOnce(t), 80).replace(/[\s,·|–—→-]+$/g, '')
}

/**
 * A row's name with the asked end when its own words left it out: a train that goes on further (12-30 phone run 15,
 * raspisanija.ru: «056М Москва — Екатеринбург · РЖД/ФПК Быстрее всех Казанский вокзал на следующий», its Kazan
 * station past the name's 80 letters, was dropped as another route) → «… → Казань-Пасс».
 */
function withEnd(route: string, fromEnd: string, toNames: string[]): string {
  if (mentionAt(stationCities(route), toNames) >= 0) return route
  const end = /^[\p{L}\d.-]+(?:[\s-]+(?:Пасс\p{L}*\.?|Пассажирск\p{L}*|\d))?/u.exec(fromEnd)?.[0]?.replace(/[.,]+$/, '')
  return end ? `${route} → ${end}` : route
}

/** A train's name with the car class its price is for («…, сидячий»: a seat for the night is no berth). */
const withClass = (route: string, cls: string) => (cls && !new RegExp(`(?<!\\p{L})${cls}(?!\\p{L})`, 'iu').test(route) ? `${route}, ${cls}` : route)

/**
 * A row's words said once: a word twice in a row once («130Х 130Х»), and the row cut where it starts over (tutu.ru
 * writes each train's stations twice: «Казанский вокзал Казань Пасс … Казанский вокзал Москва»).
 */
function saidOnce(text: string): string {
  const toks = text.split(' ').filter((t, i, a) => i === 0 || t.toLowerCase() !== a[i - 1].toLowerCase())
  const pairs = new Set<string>()
  for (let i = 0; i + 1 < toks.length; i++) {
    const pair = `${toks[i].toLowerCase()} ${toks[i + 1].toLowerCase()}`
    if (pairs.has(pair) && i >= 2) return toks.slice(0, i).join(' ')
    pairs.add(pair)
  }
  return toks.join(' ')
}

export type RawRow = { times: string[]; price: string; text: string; link: string }

export { stationCities }

/**
 * The rows a form search really gave for the asked trip (owner's 12-24 run: a site's own static listings of other
 * routes and months were kept as departures on the asked day): rows that were on the page before the search are
 * not results; a row must name the start (and the end) itself, the first airport code it names must be the
 * start's; its date is its own or the results header's, and a date outside the asked days is not kept.
 */
export function formRows(rows: RawRow[], before: RawRow[], ask: RouteAsk, header: string, site: string, pageUrl: string): { departures: Departure[]; fresh: number; otherPlace: number; otherDate: number; placeSample?: string } {
  const norm = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase()
  const seen = new Set(before.map((r) => norm(r.text)))
  const fresh = rows.filter((r) => !seen.has(norm(r.text)))
  const fromNames = ask.fromNames?.length ? ask.fromNames : [ask.from]
  const toNames = ask.toNames?.length ? ask.toNames : [ask.to]
  const fromCodes = fromNames.filter((n) => /^[A-Z]{3}$/.test(n))
  const days = ask.days?.length ? ask.days : [ask.date, ...(ask.back ? [ask.back] : [])]
  const headerDate = dateInRow(header, ask.date)
  const out: Departure[] = []
  let otherPlace = 0
  let otherDate = 0
  let placeSample: string | undefined
  for (const r of fresh) {
    const placed = stationCities(r.text)
    const f = mentionAt(placed, fromNames)
    const t = mentionAt(placed, toNames)
    const codes = (r.text.match(/(?<![A-Za-z])[A-Z]{3}(?![A-Za-z])/g) ?? []).filter((c) => !CURRENCY_CODES.test(c))
    if (f < 0 || t < 0 || t < f || (fromCodes.length && codes.length && !fromCodes.includes(codes[0]))) {
      otherPlace++
      placeSample ??= r.text.replace(/\s+/g, ' ').trim().slice(0, 140)
      continue
    }
    const date = dateInRow(r.text, ask.date) ?? headerDate
    if (date && !days.includes(date)) {
      otherDate++
      continue
    }
    const p = r.price ? parsePrice(r.price, '') : undefined
    out.push({ site, url: r.link || pageUrl, date, dep: r.times[0], arr: r.times[1], price: p?.value, currency: p?.currency || undefined, priceText: r.price || undefined, text: r.text, route: withClass(withEnd(routeWords(r.text), placed.slice(t), toNames), carClassOf(r.text, r.price)) })
  }
  return { departures: out, fresh: fresh.length, otherPlace, otherDate, placeSample }
}

/** What a form's rows left out, for the trace; when none was kept, one row left out as another place, as it reads. */
const leftOut = (rows: ReturnType<typeof formRows>, kept: number): string[] =>
  [
    rows.otherPlace ? `${rows.otherPlace} for other places${!kept && rows.placeSample ? `, e.g. «${rows.placeSample}»` : ''}` : '',
    rows.otherDate ? `${rows.otherDate} on other dates` : '',
  ].filter(Boolean)

/** Types the route and date into the site's own form, picks its suggestions, sends it, reads the departures. */
async function enterRoute(deps: BrowseDeps, w: SiteWindow, snap: Snapshot, ask: RouteAsk): Promise<NonNullable<TaskPage['route']>> {
  const site = w.site
  const f = routeFields(snap.fields)!
  const d = dateForms(ask.date)
  deps.trace.sent(site, `${ask.from} → ${ask.to}, ${d.dmy}`, snap.url)
  const out: NonNullable<TaskPage['route']> = { ask, entered: false, url: snap.url, departures: [] }
  // what the page lists before the search (a site's own "popular routes"): never results of it
  const before = await w.extract(departuresExtract).catch(() => ({ items: [] as RawRow[] }))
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
    const day = await w.extract(clickDay, { forms: d.forms, short: d.short }).catch(() => ({ clicked: '' }))
    if (!day.clicked && f.date.type !== 'date') deps.trace.add('note', `typed the date ${d.dmy} (no calendar day to click)`, site)
  }
  const btn = submitButton(snap.buttons, f.from.form)
  const sent = btn ? await w.act({ kind: 'click', id: btn.id }, 25_000) : await w.act({ kind: 'submit', id: f.to.id }, 25_000)
  if (!sent.ok) return { ...out, note: `the search form did not send: ${sent.error ?? ''}` }
  let after = await w.snapshot({ maxText: 600, maxLinks: 1 })
  let page = await w.extract(departuresExtract).catch(() => ({ items: [] as RawRow[] }))
  let rows = formRows(page.items, before.items, ask, [after.title, ...after.headings].join(' · '), site, after.url)
  // nothing on the asked day: its own day button on the results page (12-30 run 11: rasp.ru showed the route's trains
  // for 31 December under day buttons «30 дек. ср» … «02 янв. сб», and the 31 December fares were taken for 2 January)
  if (!rows.departures.length) {
    const plate = await w.extract(clickDay, { forms: d.forms, short: d.short }).catch(() => ({ clicked: '' }))
    if (plate.clicked) {
      deps.trace.add('note', `clicked the day «${plate.clicked}» on the results page`, site)
      await w.settle(15_000)
      after = await w.snapshot({ maxText: 600, maxLinks: 1 })
      page = await w.extract(departuresExtract).catch(() => ({ items: [] as RawRow[] }))
      rows = formRows(page.items, before.items, ask, [after.title, ...after.headings].join(' · '), site, after.url)
    }
  }
  out.url = after.url
  // the same rows as before typing (a page's own listings, or nothing): no result of this search is kept (said in the trace)
  if (!rows.fresh) return { ...out, note: 'the form gave no results' }
  out.departures = rows.departures
  // (12-25, it8 ru-tickets-watch) Yandex Schedules reached through its own form: its own reader names each row by
  // number, carrier and stations, instead of the row's run-together text
  if (/(^|\.)rasp\.yandex\.(ru|by|com)$/.test(site)) {
    const { raspExtract, raspTrips } = await import('./recipes/rasp')
    const rp = await w.extract(raspExtract).catch(() => undefined)
    const kind = (/\/search\/(plane|train|bus)\//.exec(after.url)?.[1] ?? 'plane') as 'plane' | 'train' | 'bus'
    const days = ask.days?.length ? ask.days : [ask.date, ...(ask.back ? [ask.back] : [])]
    const trips = rp?.rows.length ? raspTrips(rp, { kind, from: ask.from, to: ask.to, day: ask.date, url: after.url }).filter((t) => days.includes(t.date)) : []
    if (trips.length) {
      out.departures = trips.map((t) => ({
        site,
        url: t.url,
        date: t.date,
        dep: t.dep,
        arr: t.arr,
        price: t.price,
        currency: t.currency,
        priceText: t.price !== undefined ? `${t.price} ${t.currency ?? ''}`.trim() : undefined,
        text: [t.number, t.carrier, t.model, t.from, t.to].filter(Boolean).join(' '),
        route: `${[t.number, t.carrier].filter(Boolean).join(' ')}${t.number || t.carrier ? ': ' : ''}${t.from} → ${t.to}`,
      }))
    }
  }
  out.entered = true
  const left = leftOut(rows, out.departures.length)
  deps.trace.add('checked', `${out.departures.length} departures for ${ask.from} → ${ask.to}${left.length ? ` (left out: ${left.join(', ')})` : ''}`, site, after.url)
  return out
}

const LATIN: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' }
/** A place name as Latin letters only, the way Russian sites write it in addresses (Казань → kazan). */
const slugLetters = (t: string) =>
  [...t.toLowerCase()].map((c) => LATIN[c] ?? c).join('').replace(/kh/g, 'h').replace(/shch|sch/g, 'sh').replace(/[^a-z]/g, '')

/** The big cities' railway stations as tutu.ru names them in addresses, by the city's letters. */
const CITY_STATIONS: Record<string, string[]> = {
  moskva: ['kazanskiyvokzal', 'leningradskiyvokzal', 'yaroslavskiyvokzal', 'kurskiyvokzal', 'paveletskiyvokzal', 'belorusskiyvokzal', 'kievskiyvokzal', 'rizhskiyvokzal', 'savelovskiyvokzal', 'vostochnyyvokzal'],
  sanktpeterburg: ['moskovskiyvokzal', 'ladozhskiyvokzal', 'finlyandskiyvokzal', 'vitebskiyvokzal', 'baltiyskiyvokzal'],
}

/**
 * (12-30, runs 10-11: tutu.ru's form took the typed day without a calendar to click and showed /poezda/Moskva/Kazan/
 * with no day in its address, its trains for another day; Moscow → Kazan on the asked Saturday was never read) the
 * address of a site's route page for the asked day, on a site whose route pages carry the day: tutu.ru sends its own
 * station search (rasp_d.php?nnst1=…&date=02.01.2027) to /poezda/Moskva/Kazan/?date=02.01.2027. The address must
 * name the asked start first and the end second (a Kazan → Moscow page is not turned around). Undefined: not such a
 * page, another route, or it already shows that day.
 */
export function datedRouteUrl(url: string, ask: Pick<RouteAsk, 'from' | 'to' | 'date' | 'fromNames' | 'toNames'>): string | undefined {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return undefined
  }
  const path = /^\/poezda\/([^/.?]+)\/([^/.?]+)\/?$/.exec(u.pathname)
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ask.date)
  if (!/^(?:www\.)?tutu\.ru$/.test(u.hostname) || !path || !day) return undefined
  const names = (own: string, more?: string[]) => [own, ...(more ?? [])].map(slugLetters).filter((n) => n.length >= 3)
  // a city's page or one of its stations' («Kazan-2-Vosstanie-Pass», «vokzal_Kazan»; Moscow's «Kazanskiy_vokzal», as
  // tutu.ru's form sent Moscow → Kazan in run 11)
  const is = (seg: string, own: string, more?: string[]) => {
    const at = slugLetters(decodeURIComponent(seg))
    return names(own, more).some((n) => at.startsWith(n) || at.endsWith(n) || (CITY_STATIONS[n] ?? []).includes(at))
  }
  if (!is(path[1], ask.from, ask.fromNames) || !is(path[2], ask.to, ask.toNames)) return undefined
  const dmy = `${day[3]}.${day[2]}.${day[1]}`
  if (u.searchParams.get('date') === dmy) return undefined
  u.searchParams.set('date', dmy)
  return u.toString()
}

/** Reads a route page for the asked day (`datedRouteUrl`): its departures, the day in its address their date when a row names none. */
async function readDated(deps: BrowseDeps, url: string, ask: RouteAsk, maxText: number): Promise<{ snap: Snapshot; route: NonNullable<TaskPage['route']> } | undefined> {
  const dmy = ask.date.split('-').reverse().join('.')
  try {
    return await withSite(deps, url, {}, async (w) => {
      const snap = await w.snapshot({ maxText, maxLinks: 300 })
      const page = await w.extract(departuresExtract).catch(() => ({ items: [] as RawRow[] }))
      // the page is the site's own page for that day: what it lists is a result, the day in its address the header's
      const rows = formRows(page.items, [], ask, [dmy, snap.title, ...snap.headings].join(' · '), w.site, snap.url)
      const left = leftOut(rows, rows.departures.length)
      deps.trace.add('checked', `${rows.departures.length} departures for ${ask.from} → ${ask.to} on its page for ${dmy}${left.length ? ` (left out: ${left.join(', ')})` : ''}`, w.site, snap.url)
      return { snap, route: { ask, entered: true, url: snap.url, departures: rows.departures } }
    })
  } catch (e) {
    deps.trace.add('note', `its page for ${dmy} was not read (${String((e as Error)?.message ?? e).slice(0, 100)})`, hostOf(url), url)
    return undefined
  }
}

export function contactLines(p: Pick<TaskPage, 'contacts' | 'address' | 'form' | 'contactsPage'>, lang: 'en' | 'ru'): string {
  const ru = lang === 'ru'
  const lines = p.contacts.slice(0, 12).map((c) => `${c.type === 'phone' ? (ru ? 'Телефон' : 'Phone') : c.type === 'email' ? 'E-mail' : c.type}: ${c.value}`)
  if (p.address) lines.push(`${ru ? 'Адрес' : 'Address'}: ${p.address}`)
  if (p.form) lines.push(`${ru ? 'Форма для сообщения' : 'Contact form'}: ${p.form}`)
  return lines.join('\n')
}

/** The text a pipeline reads: the page, then each thing found beside it under its own heading. */
/**
 * The page's links to its own site, one per address (it6 12-24: a shop card links its page three times - the picture
 * with no text, a badge, the name - so 80 href|text pairs covered about 26 products): the words of every link to the
 * same address are merged, and 80 addresses are kept (item-like ones first when there are more, see below).
 */
export function ownLinks(links: Array<{ href: string; text: string }>, final: string, max = 80): Array<{ url: string; text: string }> {
  const by = new Map<string, string[]>()
  for (const l of links) {
    if (!/^https?:/.test(l.href) || !sameHost(l.href, final)) continue
    const words = by.get(l.href) ?? []
    const t = (l.text || '').trim()
    if (t && !words.some((w) => w === t || w.includes(t))) words.push(t)
    by.set(l.href, words)
  }
  const all = [...by].map(([url, words]) => ({ url, text: words.join(' · ').slice(0, 280) }))
  if (all.length <= max) return all
  // (it10 12-25 en-bike-week: a list page's menu - one- and two-word category links - came first in the page and took
  // all 80 places, so its ~10 ads had no link of their own and their rows kept the search page) past the cap the
  // item-like addresses go first - 3+ words or a number in the text, or a path deeper than 2 segments - each group in
  // the page's order, and the kept ones stay in the page's order
  const itemLike = (l: { url: string; text: string }) => {
    let depth = 0
    try { depth = new URL(l.url).pathname.split('/').filter(Boolean).length } catch { /* not a URL: depth 0 */ }
    return (l.text.match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu) ?? []).length >= 3 || /\p{N}/u.test(l.text) || depth > 2
  }
  const keep = new Set([...all.filter(itemLike), ...all.filter((l) => !itemLike(l))].slice(0, max).map((l) => l.url))
  return all.filter((l) => keep.has(l.url))
}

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
    // each row as the site wrote it (its own date, or none): the asked date is never written in for it
    // each row with the date the site showed for it (in the row or its results header), never the asked one
    const day = (x: Departure) => (x.date ? x.date.split('-').reverse().slice(0, 2).join('.') : ru ? 'дата не указана' : 'date not shown')
    const lines = p.route.departures.slice(0, 30).map((x) => `${day(x)} · ${x.text.slice(0, 180)}`)
    parts.push(`[${ru ? 'Рейсы, которые сайт показал после поиска в его форме' : 'Departures the site listed after a search in its form'} — ${p.route.url}]\n${lines.join('\n') || (ru ? 'сайт не показал подходящих рейсов' : 'the site listed no matching departures')}`)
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
  let { snap, route } = main
  const { rating } = main
  // the form left the asked day out (or gave nothing for it): the site's own page for that day, when it has one
  const dated = opts.route && !route?.departures.length ? datedRouteUrl(route?.url ?? snap.url, opts.route) : undefined
  if (dated && opts.route) {
    deps.trace.add('note', `opening its page for the asked day: ${dated}`, hostOf(dated), dated)
    const day = await readDated(deps, dated, opts.route, opts.maxText ?? 12_000)
    if (day) ({ snap, route } = day)
  }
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
  const links = ownLinks(snap.links, final)
  return { ...page, links, content: pageContent(page, lang) }
}
