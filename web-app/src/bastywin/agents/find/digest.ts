import type { Lead, Profile } from '../leads/types'
import { stationCities } from '../../browse/stations'
import { namesPlace } from './place'
import { isDateCond, priceOf } from './prompts'
import { GROUND_FACT, PRIVATE_COND, clockClash, depArrTimes, durationsIn, moneyTotal, namesTripEnd, namesTripPlace, routeInUrl, unechoed } from './conditions'

// «50 778 р.» is roubles (it10 12-25: shown as "currency not shown")
const money = (v: string) =>
  /€|eur/i.test(v) ? 'eur' : /£|gbp/i.test(v) ? 'gbp' : /₽|руб|rub|\d\s*р\.?(?![\p{L}])/iu.test(v) ? 'rub' : /\$|usd/i.test(v) ? 'usd' : /₹|inr|rs\.?\s*\d/i.test(v) ? 'inr' : /₺|tl\b|try\b/i.test(v) ? 'try' : /zł|pln/i.test(v) ? 'pln' : /₴|грн|uah/i.test(v) ? 'uah' : ''

/**
 * A price no one would ask for this thing: under a twentieth of what the run's other offers of it cost, in the same
 * money ("$500 Inc. dealer fees" for a 2025 RAV4 among $18,000-22,000 ones; it3 12-24). A fee, a deposit or a
 * monthly payment read as the price. A cheap fare stays (a €9.99 Ryanair seat among €60-100 ones is a sixth).
 * Needs four other prices to compare with.
 */
export function oddPrice(l: Lead, all: Lead[], cost?: (l: Lead) => number): boolean {
  const others = sameMoney(l, all, cost)
  if (!others) return false
  const median = others.list[Math.floor(others.list.length / 2)]
  return others.own * 20 < median
}

/** The least a seat costs anywhere, by money: under it a fare is a misread figure (a tax, a part of a fare, a coupon). */
const FARE_FLOOR: Record<string, number> = { rub: 600, eur: 8, usd: 8, gbp: 7, try: 150, pln: 30, uah: 250, inr: 700 }

/**
 * A fare under the least a seat costs and under a third of the cheaper quarter of the run's other fares (it13 and
 * it14 ru-tickets-watch: S7 Moscow-Kazan "от 271 ₽", 11 h 55 min with a change, among fares from 1 694 ₽). A real
 * cheap fare (Ryanair at €9.99 among €60-100) stays.
 */
export function oddFare(l: Lead, all: Lead[]): boolean {
  const p = priceOf(l.facts)
  if (!p) return false
  const floor = FARE_FLOOR[money(p.value)]
  if (floor === undefined || p.price >= floor) return false
  const others = sameMoney(l, all)
  return !!others && p.price < others.list[Math.floor(others.list.length / 4)] / 3
}

/**
 * The prices of the run's other offers in this offer's money, lowest first, and this offer's own; with `cost`, what
 * each costs for the asked quantity (it13 12-27 ru-winter-tyres: tyres at 4 125 ₽ each were "far cheaper" than sets
 * of four at 18 000 ₽, so the two cheapest matching tyres sank under 20 dearer ones). Null under four others.
 */
function sameMoney(l: Lead, all: Lead[], cost?: (l: Lead) => number): { own: number; list: number[] } | null {
  const p = priceOf(l.facts)
  if (!p) return null
  const cur = money(p.value)
  const of = (x: Lead, price: number) => {
    const c = cost?.(x)
    return c !== undefined && Number.isFinite(c) ? c : price
  }
  const list = all
    .filter((o) => o !== l && o.key !== l.key)
    .map((o) => ({ o, pr: priceOf(o.facts) }))
    .filter((x): x is { o: Lead; pr: { value: string; price: number } } => Boolean(x.pr) && money(x.pr!.value) === cur)
    .map((x) => of(x.o, x.pr.price))
    .sort((a, b) => a - b)
  if (list.length < 4) return null
  return { own: of(l, p.price), list }
}

/**
 * A price far under what the run's other offers in the same money cost: under 0.7 of their cheaper quarter, four
 * others at least (it9 12-25 en-used-rav4: "2024 Toyota RAV4 XLE — $9,000" first of the fits among 2019-2023 ones at
 * $11,000-21,000: a tile's figure read as its price, a damaged car or a bait). Shown with a word to check it, after
 * the believable ones. Not for trips: a cheap fare is real.
 */
export function farBelow(l: Lead, all: Lead[], cost?: (l: Lead) => number): boolean {
  const others = sameMoney(l, all, cost)
  if (!others) return false
  // under 0.7 of the cheaper quarter, not 0.6 of the middle: budget and premium makes side by side (it13 12-27: MIRAGE
  // winter tyres at 4 125 ₽ were "far cheaper" than a middle pulled up by Nokian and Pirelli at 7 000-10 700 ₽)
  return others.own < others.list[Math.floor(others.list.length / 4)] * 0.7
}

/**
 * What the offer says of itself, for a line whose facts are empty ("Ryanair flight — $39" said nothing of where or
 * when; its description had "departing Mon, Aug 3 from Dubrovnik to Rome, returning Mon, Aug 31"; it3): the model's
 * own verdicts and remarks cut off.
 */
export function ownWords(what: string, name: string): string {
  const head = what
    .replace(/\s+/g, ' ')
    .split(/[.;]\s+(?=(?:condition check|meets? (?:the )?criteria|recommended|found|just found|price is|it is|this (?:is|meets|offer)|соответствует|подходит|рекомендуем)\b)/i)[0]
    .replace(/\b(?:condition check|meets? (?:the )?criteria)\b.*$/i, '')
    .replace(/^select\s+/i, '')
    // a timetable's calendar of running days (12-31 phone run 18: «11 ч 20 мин в пути, 1, 2, 3, 4, 5, … 16,…»):
    // day numbers with no month say nothing
    .replace(DAY_RUN, '')
    .trim()
    .replace(/[\s.,;:·]+$/, '')
  // the name again at the start (12-31 phone run 18, rome2rio: «Отправление: суббота, 2 января 2027 г · Отправление:
  // суббота, 2 января 2027 г. 12:20 AM → …»): only what follows it
  const bare = name.trim().replace(/[.,;:]+$/, '')
  const own = bare && head.toLowerCase().startsWith(bare.toLowerCase()) ? head.slice(bare.length).replace(/^[\s.,;:·—–-]+/u, '') : head
  if (!own || own.toLowerCase() === name.trim().toLowerCase()) return ''
  return own.length > 110 ? `${own.slice(0, 110).replace(/\s+\S*$/, '')}…` : own
}

/** Four or more day numbers in a row («31 декабря, 1, 2, 3, 4,…»), the first may carry its month. */
const DAY_RUN = /(?<![\p{L}\p{N}:.])(?:(?:[12]?\d|3[01])(?:\s+\p{L}+)?,\s*)(?:(?:[12]?\d|3[01]),\s*){2,}(?:(?:[12]?\d|3[01])(?![\p{L}\p{N}:.]))?,?\s*…?/gu

/**
 * The answer to a purchase (a ticket, a car, a dishwasher), written by code: the offers that meet everything, cheapest
 * first, each with its price, its key facts and its link; then fares for other dates and what is not confirmed.
 *
 * Why (owner 12-24 "concrete results: exact prices and links, no overviews"; it1: the small model's three-line
 * summary named route pages with no price and dropped every link). A top agent answers "Ryanair DBV→KRK, Sat 26 Dec,
 * €29.79, <link>", and code writes that line without inventing anything.
 */
/** A whole number with its thousands apart, as each language writes them: "15 348", "15,348". */
const groups = (n: number, ru: boolean) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ru ? ' ' : ',')

// a link's tracking parts (an ad click's cpc, a show id), not what picks the page or the offer (it9 12-25: a
// market.yandex.ru card link of 1 400 characters for a 3 876 ₽ tyre)
const TRACKING = /^(?:utm_[a-z_]+|gclid|fbclid|yclid|ysclid|_openstat|srsltid|spm|mc_cid|mc_eid|cpc|cc|cpa|sponsored|sponsoredurl|show-uid|showuid|from-show-uid|ogv|resale_goods|frommarket|clid|_ga|_gl|cpm-adv)$/i
export function shownUrl(url: string): string {
  try {
    const u = new URL(url)
    const drop = [...u.searchParams.keys()].filter((k) => TRACKING.test(k))
    // untouched when nothing is dropped: a rebuilt link spells a Cyrillic host or path in its encoded form
    if (!drop.length) return url
    for (const k of drop) u.searchParams.delete(k)
    return u.toString().replace(/\?$/, '')
  } catch {
    return url
  }
}

const SET_WORDS = /комплект|набор|(?<!\d)[2-9]\s*(?:шт|штук|pcs|pieces|tyres|tires)|set of|(?<![\p{L}])пар[аы]?(?![\p{L}])|\bpair\b|\b[2-9]\s*x\b/iu
// and a value of digits and dashes only that says nothing (it15 12-30 ru-used-phone: «контакт: 6-1» shown as «6-1»)
const BARE = /^(?:yes|no|true|false|unknown|n\/a|none|found|да|нет|неизвестно|не указано|не указан[аоы]?|найден[оа]?|-|—|\d{1,2}\s*[-–/]\s*\d{1,2})$/i

/**
 * A note of several sentences keeps the ones that tell the reader something: "Состояние неизвестно. Доступность
 * неизвестна", the price said again, a rating or a count of buyers go (it12 12-27: «3 900 ₽ · Цена 3 900 ₽. Состояние
 * неизвестно. Доступность неизвестна. Место продажи неизвестно»; «Цена с картой Яндекс Пэй 37363 ₽ вместо 37 363 ₽,
 * Рейтинг товара: 5.0 из 5 Оценок: (1) · 22 купили»).
 */
// (and a page's button: «Открыть Ostrovok.ru в новой вкладке», it12 12-27)
const EMPTY_PART = /неизвест|не указан|нет данных|не сообща|unknown|not\s+(?:stated|given|shown|specified|known|listed)|n\/a|в новой вкладке|in a new (?:tab|window)|^(?:found|найден[оа]?)$/i
const RATING_PART = /рейтинг|оцен(?:ок|ки|ка)|отзыв|купили|покупк|ratings?|reviews?|stars?|bought|sold(?![\p{L}])/iu
/** The first number of a price, digits only ("75 Br1 ак.час" and "75 Br" are both 75). */
const firstNumber = (s: string) => (s.match(/\d[\d\s.,]*\d|\d/)?.[0] ?? '').replace(/\D/g, '')
/** A price as the page glued it, spaced: "30 Br90 мин" is "30 Br 90 мин". */
const spaced = (s: string) => s.replace(/\s{2,}/g, ' ').replace(/(Br|BYN|руб\.?|р\.|₽|\$|€|£)(?=\d)/g, '$1 ').trim()

/**
 * A fact that is the offer's name again: every word of it (but a last one cut short) is in the name (phone run 9
 * 12-30: «130Х Москва — Казань · РЖД/ФПК … 00:20–13:27 — 1 683 ₽ · 130Х Москва — Казань РЖД/ФПК Дешевле всех
 * Казанский вокзал К»).
 */
export function inName(fact: string, name: string): boolean {
  const words = (t: string) => t.toLowerCase().match(/[\p{L}\d]+/gu) ?? []
  const named = new Set(words(name))
  const own = words(fact)
  if (own.length < 2) return false
  const cut = own[own.length - 1]
  const rest = [...named].some((w) => w !== cut && w.startsWith(cut)) ? own.slice(0, -1) : own
  return rest.every((w) => named.has(w))
}

/**
 * The part of an offer's own words its name does not already say, when they mostly repeat it (12-30 phone run 14:
 * «130Х Москва — Казань · РЖД/ФПК … 00:20–13:27 — 1 683 ₽ · 130Х Москва — Казань РЖД/ФПК Дешевле всех 00:20 Казанский
 * вокзал 13 ч 07 мин 13:27 Казань-Пасс. Плацкарт 1», read out twice on the phone). The new runs, joined with « · »;
 * '' when nothing is new; the words as they are when most of them are new. A number is said when the name has it
 * whole («13:27»), not as a part of a time («13 ч» is new).
 */
export function unnamedPart(fact: string, name: string): string {
  const named = new Set(name.toLowerCase().match(/[\p{L}]+/gu) ?? [])
  const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const said = (tok: string) => {
    const core = tok.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, '')
    if (!core) return true
    if (/\d/.test(core)) return new RegExp(`(?<![\\d:.,])${esc(core)}(?![\\d:.,])`, 'u').test(name)
    return (core.toLowerCase().match(/[\p{L}]+/gu) ?? []).every((w) => named.has(w))
  }
  const toks = fact.split(/\s+/).filter(Boolean)
  // a field cut at its length mid-word («… Казанский вокзал К»): the piece of a word the name has is said too
  const cutOf = (tok: string) => /^\p{L}+$/u.test(tok) && [...named].some((w) => w.startsWith(tok.toLowerCase()))
  const marks = toks.map((t, i) => said(t) || (i === toks.length - 1 && cutOf(t)))
  const words = toks.filter((t) => /[\p{L}\d]/u.test(t))
  const repeats = toks.filter((t, i) => marks[i] && /[\p{L}\d]/u.test(t)).length
  if (!words.length || repeats * 2 < words.length) return fact
  const runs: string[][] = []
  toks.forEach((t, i) => {
    if (marks[i]) return runs.push([])
    if (!runs.length) runs.push([])
    runs[runs.length - 1].push(t)
  })
  return runs
    .map((r) => r.join(' ').replace(/^[\s,;:·—-]+|[\s,;:·—-]+$/gu, ''))
    .filter((r) => /[\p{L}\d]/u.test(r))
    .join(' · ')
}

export function tidyFact(value: string, price = ''): string {
  const digits = (t: string) => t.replace(/\D/g, '')
  const p = digits(price)
  // the price again: "Цена 3 900 ₽.", "Price: £75 OR OFFERS ABOVE", "priced at $39", a bare "£35."
  const again = (t: string) =>
    Boolean(p) && (t.match(/\d[\d\s.,]*\d|\d/g) ?? []).some((n) => digits(n) === p) && (/цен|price|стоим|cost/i.test(t) || !/\p{L}{4,}/u.test(t))
  const empty = (t: string) => !t || EMPTY_PART.test(t) || RATING_PART.test(t) || again(t)
  return value
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+|\s+·\s+/u)
    .map((sentence) => {
      const t = sentence.trim().replace(/\s*·?\s*…$/, '')
      // clause by clause: "… 37363 ₽ вместо 37 363 ₽, Рейтинг товара: 5.0" keeps none, a route keeps all but its price
      const clauses = t.split(/,\s+/)
      const kept = clauses.filter((c) => !empty(c.trim()))
      return kept.length === clauses.length ? t : kept.join(', ').replace(/[,;:]$/, '')
    })
    .filter(Boolean)
    .join(' ')
    .trim()
}

const offerWords = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(/ё/g, 'е')
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 1)
  )

const DATE_WORDS =
  /(?<![\p{L}])(?:январ\p{L}*|феврал\p{L}*|март\p{L}*|апрел\p{L}*|ма[йяе]|июн\p{L}*|июл\p{L}*|август\p{L}*|сентябр\p{L}*|октябр\p{L}*|ноябр\p{L}*|декабр\p{L}*|янв|фев|мар|апр|авг|сен|окт|ноя|дек|пн|вт|ср|чт|пт|сб|вс|понедельник\p{L}*|вторник\p{L}*|сред\p{L}*|четверг\p{L}*|пятниц\p{L}*|суббот\p{L}*|воскресень\p{L}*|отправлени\p{L}*|прибыти\p{L}*|вылет\p{L}*|рейсы|даты|дни|и|в|с|по|ежедневно|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|mon|tue|wed|thu|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday|departures?|arrivals?|dates?|days?|daily|and|on|from|to)(?![\p{L}])/giu
// words that name a kind of ticket, not one (rome2rio's «Поезда — 28 € · курсируют 5 раз(а) в день», «Ж/д билеты онлайн»);
// a page's teaser or the railway alone names none either (01-01 phone run 34: «Самый быстрый поезд — 494 ₽», «Russian
// Railways (РЖД) — 50 €» among the close ones)
const KIND_WORDS =
  /(?<![\p{L}])(?:поезд\p{L}*|электричк\p{L}*|автобус\p{L}*|рейс\p{L}*|билет\p{L}*|авиабилет\p{L}*|ж\/д|жд|онлайн|дешёв\p{L}*|дешев\p{L}*|самы[йеяхм]\p{L}*|быстр\p{L}*|лучш\p{L}*|выгодн\p{L}*|прям\p{L}*|ржд|фпк|rzd|fpk|russian|railways?|trains?|flights?|buses|bus|tickets?|online|cheap\p{L}*|fast\p{L}*|quick\p{L}*|best|direct)(?![\p{L}])/giu
const SOLD_OUT = /мест\s+нет|нет\s+мест|билетов\s+нет|нет\s+билетов|распродан\p{L}*|sold\s*out|no\s+(?:seats|tickets)/iu
const SEATS_LEFT = /\d+\s*(?:мест\p{L}*|seats?|tickets?)|(?:есть|available)\s+(?:мест\p{L}*|seats)/iu

/** A text without its clock times and the words that name them («Отправление 13:00, прибытие 13:27.», "departs 9:40"). */
export function withoutClocks(text: string): string {
  return text
    .replace(/(?:(?:отправлени\p{L}*|прибыти\p{L}*|вылет\p{L}*|отправ\p{L}*|прибыва\p{L}*|departs?|departure|arrives?|arrival)\s*:?\s*(?:в\s+|at\s+)?)?\d{1,2}:\d{2}(?:\s*[–—-]\s*\d{1,2}:\d{2})?\s*[,.;]?/giu, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,.;·]+|[\s,;·]+$/g, '')
}

/** A train's or a flight's number in a name («130Х», «SU 1282» as «SU1282»). */
export function transportCode(name: string): string | undefined {
  return name.match(/(?<![\p{L}\p{N}])(?:\d{2,4}\p{Lu}|[A-Z]{2}\s?\d{2,4})(?![\p{L}\p{N}])/u)?.[0].replace(/\s+/g, '')
}

/**
 * The same offer: the same price, and the shorter name's words (three at least) nearly all in the other, or the same
 * train's or flight's number (12-31 phone run 18: «raspisanija.ru: 130Х Москва — Казань …» and «130Х», the route
 * page's summary line, both 1 683 ₽, both listed as fitting).
 */
export function sameOffer(a: Lead, b: Lead): boolean {
  const pa = priceOf(a.facts)?.price
  if (pa === undefined || pa !== priceOf(b.facts)?.price) return false
  const code = transportCode(a.name)
  if (code && code === transportCode(b.name)) return true
  const [x, y] = [offerWords(a.name), offerWords(b.name)]
  const [s, l] = x.size <= y.size ? [x, y] : [y, x]
  return s.size >= 3 && [...s].filter((w) => l.has(w)).length >= s.size * 0.8
}

// sites of many ads whose ad pages carry a number; a path there without one is a list (a town's or a model's)
// barahla's «/122.html» is its bikes list for a town (it15 12-30 ru-bike-week: a Moscow e-bike ad read off the Nizhny
// list, linked to the list); its ads, vkupiprodai's and farpost's carry an id of 7 digits or more
const AD_SITES = /(?:^|\.)(?:autolist\.com|cars\.com|cargurus\.com|autotrader\.(?:com|co\.uk)|edmunds\.com|carfax\.com|truecar\.com|carmax\.com|gumtree\.com|ebay\.[a-z.]+|craigslist\.org|avito\.ru|drom\.ru|auto\.ru|youla\.ru|kufar\.by|av\.by|olx\.[a-z.]+|vivastreet\.co\.uk|preloved\.co\.uk|barahla\.net|vkupiprodai\.ru|farpost\.ru)$/i
/**
 * The link opens a site's list, not this item (it12 12-27 en-used-rav4: two RAV4s "meeting every condition" both linked
 * autolist's Denver RAV4 page, a third cars.com's Denver search): a query or "search" in it, the same link for two
 * different items, or an ad site's path with no ad number.
 */
export function listLink(l: Lead, all: Lead[]): boolean {
  let u: URL
  try {
    u = new URL(l.url)
  } catch {
    return false
  }
  if (/[?&](?:q|query|cat|search|text|k|keywords?|_nkw)=/i.test(u.search) || /\/(?:search|sch|shopping)(?:\/|$)/i.test(u.pathname)) return true
  // a car site's search pages by their own path: cargurus' "/Cars/s-Used-Toyota-RAV4-Under-20000-Denver-d306_…" (it13
  // 12-27 en-used-rav4: "meets every condition" with that link), autotrader's "/cars-for-sale/…" without a car's id
  if (/\/Cars\/[sl]-/i.test(u.pathname) || (/\/cars-for-sale\//i.test(u.pathname) && !/vehicle|\d{8,}/i.test(u.pathname))) return true
  // carsforsale.com's town list "/cars-for-sale-in-denver-co-L106905" (it14 12-30 en-used-rav4: "meets every condition")
  if (/\/(?:used-)?cars-for-sale-in-[a-z-]+(?:-[lL]\d+)?\/?$/i.test(u.pathname)) return true
  const key = (x: string) => x.replace(/[#?].*$/, '').replace(/\/+$/, '').toLowerCase()
  if (all.some((m) => m !== l && key(m.url) === key(l.url) && m.name.trim().toLowerCase() !== l.name.trim().toLowerCase())) return true
  const host = u.hostname.replace(/^www\./, '')
  return AD_SITES.test(host) && !/\d{5,}|[A-Za-z0-9]{16,}/.test(u.pathname)
}

export { PRIVATE_COND }

/**
 * Ads a board marks as a company's or a sole trader's where private people were asked for (real-app run 01-01: every
 * Kufar rental of a minivan in Minsk is one, and the answer said «Условия (выходные, от частных лиц) выполнены»): they
 * never count as meeting that condition; they are listed apart, and the answer says no private ad was found when none was.
 */
export function companyAds(p: Pick<Profile, 'must'>, results: Lead[]): { cond?: string; companies: Lead[] } {
  const cond = (p.must ?? []).find((m) => PRIVATE_COND.test(m))
  return cond ? { cond, companies: results.filter((l) => l.seller === 'business' && l.leg !== 'back') } : { companies: [] }
}

/**
 * A result that meets «от частных лиц» says so on its line (real-app run 11c, 01-02: cars.com's "Private seller: D."
 * was shown as «· D ·», and neither the reader nor the check could see why it met the condition).
 */
function privateMark(l: Lead, p: Pick<Profile, 'must' | 'checks'>, ru: boolean, shown: string): string {
  const cond = p.checks?.seller?.cond ?? (p.must ?? []).find((m) => PRIVATE_COND.test(m))
  if (!cond || !(l.seller === 'private' || (l.meets ?? []).includes(cond))) return ''
  if (/частн\p{L}*\s+лиц|private\s+(?:seller|person)|by\s+owner/iu.test(shown)) return ''
  return ru ? ' · частное лицо' : ' · private seller'
}

/** The ad boards looked at that had no such ad (real-app run 9: Craigslist's silence was never said). */
function emptyLine(empty: string[] | undefined, ru: boolean): string[] {
  const hosts = [...new Set(empty ?? [])].slice(0, 6)
  if (!hosts.length) return []
  return [ru ? `Подходящих объявлений нет на: ${hosts.join(', ')}.` : `No fitting ads on: ${hosts.join(', ')}.`]
}

/**
 * The companies' ads, after the other results. Private people count only where the ad itself says so (its board's
 * mark or its own words): a page left to check is none (real-app run 7, 01-01: belcar.by «уточнить: от частных лиц»
 * made the answer skip «Объявлений частных лиц не нашлось»).
 */
function companySection(co: { cond?: string; companies: Lead[] }, shown: Lead[], ru: boolean, line: (l: Lead, i: number) => string): string[] {
  if (!co.cond || !co.companies.length) return []
  const cond = co.cond
  const privates = shown.filter((l) => l.seller === 'private' || (l.meets ?? []).includes(cond)).length
  const price = (l: Lead) => {
    const v = priceOf(l.facts)?.value
    return v && /^\D{0,6}\d/.test(v.trim()) ? Number(firstNumber(v)) : Infinity
  }
  const list = [...co.companies].sort((a, b) => b.fit - a.fit).slice(0, 8).sort((a, b) => price(a) - price(b)).slice(0, 5)
  const head = privates
    ? ru
      ? `Ещё объявления компаний и ИП, не частных лиц (${co.companies.length}):`
      : `Also ads by companies or sole traders, not private people (${co.companies.length}):`
    : shown.length
      ? ru
        ? `Объявлений частных лиц не нашлось. Объявления компаний и ИП (${co.companies.length}), сначала дешёвые:`
        : `No ads by private people were found. Ads by companies or sole traders (${co.companies.length}), cheapest first:`
      : ru
        ? `Объявлений частных лиц не нашлось: здесь это предлагают только компании и ИП. Их объявления (${co.companies.length}), сначала дешёвые:`
        : `No ads by private people were found: only companies or sole traders offer it here. Their ads (${co.companies.length}), cheapest first:`
  return [head, ...list.map(line)]
}

export function offerDigest(
  p: Profile,
  all: Lead[],
  o: { ru: boolean; good: number; since?: number; queries: number; pages: number; blocked?: string[]; empty?: string[] }
): string {
  const ru = o.ru
  // a return trip's fares home are answered apart, after the way there
  const co = companyAds(p, all)
  const results = all.filter((l) => l.leg !== 'back' && !co.companies.includes(l))
  const backs = all.filter((l) => l.leg === 'back')
  const must = (p.must ?? []).join(', ')
  // a price of one when the request wants a set ("комплект из 4 штук") and the offer does not say it is a set: the set
  // costs the count times it (it7 12-25: a 25 051 ₽ set of used tyres was "cheapest" beside new ones at 3 837 ₽ each)
  const q = p.checks?.quantity
  // a shop's row that does not say it is a set is one piece too (it9 12-25: tyres at 3 876 ₽ each "met" a set of 4)
  const single = (l: Lead) =>
    Boolean(q && priceOf(l.facts) && !(l.meets ?? []).includes(q.cond) && ((l.unknown ?? []).includes(q.cond) || !SET_WORDS.test(`${l.name} ${l.what ?? ''}`)))
  const cost = (l: Lead) => (priceOf(l.facts)?.price ?? Infinity) * (single(l) ? q!.n : 1)
  const odd = new Set(results.filter((l) => oddPrice(l, results, cost) || (p.checks?.trip && oddFare(l, results))))
  // the money most offers are in; a price in other money, or in none named, is not compared with them and comes after
  // (it8 12-25 en-flight-watch: "20452" and "₹20452" from an Indian site among euro fares)
  const tally = new Map<string, number>()
  for (const l of results) {
    const m = money(priceOf(l.facts)?.value ?? '')
    if (m) tally.set(m, (tally.get(m) ?? 0) + 1)
  }
  const main = [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  const apart0 = (l: Lead) => (main && priceOf(l.facts) && money(priceOf(l.facts)!.value) !== main ? 1 : 0)
  // a trip's fares in dollars, euros or pounds are compared by their rough worth in euros (never shown): a fare site
  // shows euros to a Tor exit in Europe (it12 12-27 en-flight-watch: a $815 fare listed "cheapest first" above
  // 116 € ones because most rows were in dollars); a price in other money still comes after
  const eur = (l: Lead) => (p.checks?.trip && priceOf(l.facts) ? moneyTotal([priceOf(l.facts)!.value], 'EUR')?.amount : undefined)
  const apart = (l: Lead) => (eur(l) !== undefined ? 0 : apart0(l))
  const worth = (l: Lead) => {
    const e = eur(l)
    return e !== undefined ? e * (single(l) ? q!.n : 1) : cost(l)
  }
  // (a fare is left alone: a row with a departure or a time on the way)
  const timedRow = (l: Lead) => (l.facts ?? []).some((f) => /depart|arriv|flight|duration|вылет|прил[её]т|отправ|в пути/i.test(f.label))
  const low = new Set(p.checks?.trip ? [] : results.filter((l) => !odd.has(l) && !timedRow(l) && farBelow(l, results, cost)))
  // a model year far newer than others' at the same money (it12 12-27 en-used-rav4: a 2025 RAV4 Hybrid at $16,950 among
  // 2019s at $16,895-21,723, third "meeting everything"): a misread price or a bait, checked on the page
  const yearOf = (l: Lead) => Number(`${l.name}`.match(/(?<!\d)(19[89]\d|20[0-4]\d)(?!\d)/)?.[1] ?? 0)
  const newer = new Set(
    p.checks?.trip
      ? []
      : results.filter((l) => {
          const y = yearOf(l)
          const c = cost(l)
          return y > 0 && c < Infinity && results.filter((m) => m !== l && yearOf(m) > 0 && yearOf(m) <= y - 4 && cost(m) < Infinity && cost(m) >= c * 0.95).length >= 2
        })
  )
  const doubt = (l: Lead) => (low.has(l) || newer.has(l) ? 1 : 0)
  // (a fare's link is a search page as a rule: left alone)
  const listed = new Set(p.checks?.trip ? [] : results.filter((l) => listLink(l, results)))
  // a departures board's flight that already left is no way to make the trip (it12/it13 12-27: "OU 661 · Landed,
  // departed 06:37" on the 26th, asked on the 27th): in no list
  const gone = (l: Lead) => Boolean(p.checks?.trip) && /\b(?:landed|departed|arrived|cancell?ed)\b|вылетел|прибыл|приземлил|отмен[её]н/iu.test(`${l.name} ${l.what ?? ''}`)
  // a fare of a class with no seats left (12-31 phone run 31: «130Х — 1 763 ₽ · Сидячий Мест нет», read off tutu.ru's
  // station page, listed as fitting): that price cannot be bought; a count of seats («осталось 6 мест») is no such fare
  // a trip's "offer" whose name is only dates, schedule words and kinds of ticket names no train, flight or route
  // (12-31 phone run 33: rome2rio's «Поезда — 28 € · курсируют 5 раз(а) в день» among the close ones) (12-31 phone run 31:
  // «Отправление 31 декабря, 1 января, 2 января — от 1 574 ₽», a line of tutu.ru's route page, among the fits)
  const nameless = (l: Lead) => Boolean(p.checks?.trip) && !transportCode(l.name) && !transportCode(l.what ?? '') && !/(?<!\d[\s\u00a0]?)\d{3}(?![\s\u00a0]?\d)/u.test(l.name) && (l.name.search(DATE_WORDS) >= 0 || l.name.search(KIND_WORDS) >= 0) && !l.name.replace(DATE_WORDS, ' ').replace(KIND_WORDS, ' ').replace(/[\d\s.,:;·()–—\-/]+/g, '')
  const soldOut = (l: Lead) => (l.facts ?? []).some((f) => !/цен|стоим|тариф|price|fare|cost/i.test(f.label) && SOLD_OUT.test(f.value) && !SEATS_LEFT.test(f.value))
  // a trip's ways on the asked days with no fare on the page (a schedule's itineraries): how the trip can be made,
  // shortest first, apart from the offers (it6 12-24)
  const dates = p.checks?.dates?.text
  // the time on the way by its own facts: a nearby airport's road ("about 4 h by car") is not the flight
  const longest = (l: Lead) =>
    Math.max(0, ...durationsIn(`${l.name} ${l.what} ${(l.facts ?? []).filter((f) => !GROUND_FACT.test(f.label)).map((f) => f.value).join(' ')}`)) || Infinity
  const ways = p.checks?.trip && dates
    ? results.filter((l) => !priceOf(l.facts) && !l.differs?.length && (l.meets ?? []).includes(dates) && !gone(l)).sort((a, b) => longest(a) - longest(b))
    : []
  const good = results
    // a way with no fare is listed once, among the ways (12-30 phone run 11: three schedule trains «цена не указана»
    // under «Подходят по всем условиям» and again under «Как можно добраться»)
    .filter((l) => l.fit >= o.good && !l.differs?.length && !odd.has(l) && !gone(l) && !soldOut(l) && !nameless(l) && !ways.includes(l))
    .sort((a, b) => apart(a) - apart(b) || doubt(a) - doubt(b) || Number(listed.has(a)) - Number(listed.has(b)) || worth(a) - worth(b) || b.fit - a.fit)
  // "meets every condition" is said only of what the page confirms (it7 12-25: listings "not confirmed: adult bike" were
  // listed under it); the rest that look good follow apart
  const fits = good.filter((l) => !l.unknown?.length).filter((l, i, all) => !all.slice(0, i).some((m) => sameOffer(m, l)))
  // one offer read twice, from its card and from a category page, is listed once, where it meets everything (it11 12-25:
  // MIRAGE MR-W662 at 4 125 ₽ in both lists)
  const probable = good.filter((l) => l.unknown?.length && !fits.some((f) => sameOffer(f, l)))
  // fares of the trip on other days; an offer that differs otherwise (another place, a train) is no answer at all
  // a fare for another date meets every other condition (12-31 phone run 30: «2-х комнатная квартира … 16 671 ₽», an ad on
  // tutu.ru's station page, its train unknown, was a price of the route for another date)
  const other = results.filter((l) => l.differs?.length && l.differs.every(isDateCond) && !l.unknown?.length && priceOf(l.facts) && !odd.has(l) && !soldOut(l) && !nameless(l)).sort((a, b) => apart(a) - apart(b) || worth(a) - worth(b))
  // the closest ones are offers: a price when a price is asked, a thing's name, not a site's (it8 12-25: "Trip.com — до
  // 200 евро", "edreams.it — цена не указана" were the closest tickets)
  const siteOnly = (l: Lead) => /^[\p{L}\p{N}-]+\.[a-z]{2,6}(?:\.[a-z]{2})?$/iu.test(l.name.trim())
  // a whole trip through a nearby airport, its road named (owner 11:31 "different ways to build this trip"; it8 12-25:
  // Podgorica - Milan and back for 135 € sat among "also close")
  const ground = (l: Lead) => (l.facts ?? []).find((f) => GROUND_FACT.test(f.label))?.value
  const nearby = results.filter((l) => ground(l) && priceOf(l.facts) && !l.differs?.length && l.fit < o.good).sort((a, b) => cost(a) - cost(b))
  const unsure = results
    .filter((l) => (l.fit < o.good || odd.has(l)) && !l.differs?.length && !ways.includes(l) && !nearby.includes(l) && !gone(l))
    .filter((l) => !siteOnly(l) && !nameless(l) && !soldOut(l) && (!p.checks?.price || priceOf(l.facts)))
    // a trip's closest fare goes where the trip goes
    .filter((l) => !p.checks?.trip || namesTripEnd(p.checks.trip, `${l.name} ${l.what ?? ''} ${(l.facts ?? []).map((f) => f.value).join(' ')} ${l.url} ${routeInUrl(l.url)}`))
    .sort((a, b) => apart(a) - apart(b) || b.fit - a.fit || cost(a) - cost(b))
  const line = (l: Lead, i: number) => {
    // a page's markup around the money ("15 000*₽*") is no part of the price (it6 12-24, drom.ru)
    const shown = priceOf(l.facts)?.value?.replace(/[*_]+/g, '').replace(/\s{2,}/g, ' ').trim()
    const each = shown && single(l) ? shown.replace(/\d[\d\s.,]*\d|\d/, groups(cost(l), ru)) : ''
    const price = shown
      ? each
        ? ru
          ? `${shown} за шт. · ${q!.n} шт. ≈ ${each}`
          : `${shown} each · ${q!.n} ≈ ${each}`
        : shown
      : ru
        ? 'цена не указана'
        : 'no price shown'
    // a departure time that is the row's arrival (12-31 phone run 21: onetwotrip «1 янв 23:23 11 ч 26 мин 2 янв 10:49»
    // shown as «· 10:49»): both times, as the row has them
    const row = depArrTimes(l.what ?? '')
    // times that are not this flight's (a1 12-25: "9:40 Внуково - 18:00 Казань" for a 3 h 25 m flight): not shown at
    // all (12-31 phone run 32: rasp.ru's 130Х read as «Отправление 13:00, прибытие 13:27. Время в пути 11 ч 10 мин», and
    // the phone's answer gave 13:00 as its departure; it leaves at 00:20)
    const clashes = clockClash(`${l.name} ${l.what ?? ''} ${(l.facts ?? []).filter((f) => !GROUND_FACT.test(f.label)).map((f) => f.value).join(' ')}`)
    const untimed = (t: string) => (clashes ? withoutClocks(t) : t)
    const facts = (l.facts ?? [])
      .map((f) => (row && /отправ|depart/i.test(f.label) && f.value.trim() === row.arr ? { ...f, value: `${row.dep}–${row.arr}` } : f))
      // a field the model answered with a bare "yes" or "unknown" says nothing to the reader (it6: "· yes")
      .filter((f) => f.value && !BARE.test(f.value.trim()) && f.value !== priceOf(l.facts)?.value && !/price|cost|fare|цен|стоим|тариф/i.test(f.label) && !GROUND_FACT.test(f.label))
      // a field that mostly says the name again keeps only what is new (12-31 phone run 16: «130Х Казанский вокзал
      // Казань Пасс 00:20–13:27 — 1 716 ₽ · 130Х Казанский вокзал Казань Пасс 01.01 00:20–13:27»)
      .map((f) => unnamedPart(tidyFact(untimed(f.value), shown), l.name).slice(0, 60))
      .filter((f) => f && !inName(f, l.name))
      .slice(0, 2)
    if (!facts.length && l.what) {
      // the conditions read back by the model are not shown as the offer's words
      const own = unnamedPart(tidyFact(untimed(ownWords(unechoed(l.what, p.must ?? [], p.checks), l.name)), shown), l.name)
      if (own && !inName(own, l.name)) facts.push(own)
    }
    const was0 = l.history?.length ? priceOf(l.history[l.history.length - 1].facts)?.value : undefined
    // a price seen before that is the same number is no change ("4 500₽ (было 4500)", it12 12-27)
    const was = was0 && shown && firstNumber(was0) === firstNumber(shown) ? undefined : was0
    const fresh =
      o.since === undefined
        ? ''
        : l.foundAt >= o.since
          ? ru
            ? ' · НОВОЕ'
            : ' · NEW'
          : (l.seenAt ?? l.foundAt) < o.since
            ? ru
              ? ' · найдено раньше, сегодня не перепроверено'
              : ' · found on an earlier day, not rechecked today'
            : ''
    const nameless = shown && main && !money(shown) ? (ru ? ' (валюта не указана)' : ' (currency not shown)') : ''
    const clash = clashes
      ? ru
        ? ' · часы отправления и прибытия не сходятся со временем в пути — проверьте их на странице'
        : ' · the departure and arrival times do not match the time on the way, check the page for them'
      : ''
    const cheap = low.has(l)
      ? ru
        ? ' · намного дешевле остальных — проверьте на странице: ошибка в цене, повреждение или обман'
        : ' · far cheaper than the others, check the page: a misread price, damage or a bait'
      : newer.has(l)
        ? ru
          ? ' · намного новее других за те же деньги — проверьте на странице: ошибка в цене или приманка'
          : ' · far newer than others at the same price, check the page: a misread price or a bait'
        : ''
    const note = odd.has(l)
      ? ru
        ? ' · цена не похожа на настоящую — проверьте на странице'
        : ' · the price looks wrong, check the page'
      : l.differs?.length
      ? ru
        ? ` · не ${l.differs.join(', ')}`
        : ` · not ${l.differs.join(', ')}`
      : l.unknown?.length
        ? ru
          ? ` · не подтверждено: ${l.unknown.join(', ')}`
          : ` · not confirmed: ${l.unknown.join(', ')}`
        : ''
    const list = listed.has(l) ? (ru ? ' · ссылка ведёт на список объявлений сайта: найдите там по названию' : " · the link opens the site's list: find it there by its name") : ''
    const who = privateMark(l, p, ru, facts.join(' '))
    return `${i + 1}. ${l.name.trim()} — ${price}${nameless}${clash}${was && was !== price ? (ru ? ` (было ${was})` : ` (was ${was})`) : ''}${facts.length ? ` · ${facts.join(' · ')}` : ''}${who}${cheap}${note}${list}${fresh} — ${shownUrl(l.url)}`
  }
  // a way of the trip that costs no less than another in the same money and takes far longer (a quarter and two hours
  // more): no one would pick it, so it is counted, not listed (it8 12-25 en-flight-watch: 150-161 € fares of 13-19 h
  // listed under a 106 € one of 7 h 35 m). A dearer airline at about the same time stays: baggage, the carrier
  const cur = (l: Lead) => money(priceOf(l.facts)?.value ?? '')
  const timed = (l: Lead) => Boolean(p.checks?.trip) && longest(l) < Infinity && cost(l) < Infinity
  const beaten = (l: Lead, pool: Lead[]) =>
    timed(l) && pool.some((m) => m !== l && timed(m) && cur(m) === cur(l) && cost(m) <= cost(l) && longest(l) >= longest(m) * 1.25 && longest(l) - longest(m) >= 120)
  const hours = (min: number) => (ru ? `${Math.floor(min / 60)} ч${min % 60 ? ` ${min % 60} мин` : ''}` : `${Math.floor(min / 60)}h${min % 60 ? ` ${min % 60}m` : ''}`)
  const worseLine = (worse: Lead[]) => {
    const prices = worse.map(cost)
    const times = worse.map(longest)
    // «от 3 653 ₽»: «от» before the amounts, the sign after (12-30 phone run 8: «3 653 от ₽»)
    const from = /^\s*(от|from|ab|desde|dès|da)\s+/iu.exec(priceOf(worse[0].facts)?.value ?? '')
    const shown = (priceOf(worse[0].facts)?.value ?? '').slice(from?.[0].length ?? 0)
    const unit = shown.replace(/[\d\s.,]+/g, ' ').trim()
    const range = (a: number, b: number, f: (x: number) => string) => (a === b ? f(a) : `${f(a)}–${f(b)}`)
    const amounts = range(Math.min(...prices), Math.max(...prices), (x) => groups(x, ru))
    // the sign where the price has it: "$815", "157 €"
    const spend = (from ? `${from[1]} ` : '') + (unit && shown.trim().startsWith(unit) ? `${unit}${amounts}` : amounts + (unit ? ` ${unit}` : ''))
    const time = range(Math.min(...times), Math.max(...times), hours)
    return ru
      ? `Ещё ${worse.length}: каждый не дешевле одного из вариантов выше и намного дольше в пути (${spend}, ${time}).`
      : `${worse.length} more, each costing no less than one above and taking far longer (${spend}, ${time} on the way).`
  }
  // a way with no fare: where it goes too (it9 12-25: "OU 661 · Scheduled" from a departures board, Zagreb unsaid)
  const wayLine = (l: Lead, i: number) => {
    // a place of the trip's start is where it leaves from, not where it goes (it13 12-27: "AA 1196 → New York (JFK)"
    // for a flight to Miami)
    const loc = l.location?.trim() ?? ''
    // (12-30 phone run 11: «024М скорый → Москва Казанский вокзал», the trip from «Москвы») a start in any case form
    // (12-31 phone run 18: «Москва — Казань фирменный «Премиум» → Казанский вокзал») a Moscow station by its city
    const start = Boolean(loc && p.checks?.trip?.from.some((f) => namesPlace(f, loc) || namesTripPlace(f, loc) || namesTripPlace(f, stationCities(loc))))
    const where = loc && !start && !l.name.toLowerCase().includes(loc.toLowerCase()) ? ` → ${loc}` : ''
    // (12-31 phone run 16: «128М · N/A») a model's "not known" is no words of the page
    const words = l.what ? ownWords(l.what, l.name) || l.what.slice(0, 120) : ''
    return `${i + 1}. ${l.name.trim()}${where}${words && !BARE.test(words.trim()) ? ` · ${words}` : ''} — ${shownUrl(l.url)}`
  }
  // a way already listed with its fare above (12-31 phone run 16: 128М at 1 962 ₽ from tutu's dated page, then again
  // «128М · N/A» from its page without a date under «цены на странице нет»), by its train's or flight's number
  const priced = [...fits, ...probable].map((l) => ` ${l.name.replace(/\s+/g, ' ')} `)
  const listedAbove = (l: Lead) => {
    const c = transportCode(l.name)
    return Boolean(c) && priced.some((n) => new RegExp(`(?<![\\p{L}\\p{N}])${c}(?![\\p{L}\\p{N}])`, 'u').test(n.replace(/([A-Z]{2})\s(\d)/g, '$1$2')))
  }
  const waysLeft = ways.filter((l) => !listedAbove(l))
  const out: string[] = []
  if (fits.length) {
    const worse = fits.filter((l) => beaten(l, fits))
    const best = fits.filter((l) => !worse.includes(l))
    const ownFirst = fits.length > 0 && !listed.has(fits[0]) && fits.some((l) => listed.has(l))
    out.push(
      ru
        ? `Подходят по всем условиям${must ? ` (${must})` : ''}: ${fits.length}. Сначала самые дешёвые${ownFirst ? ', со ссылкой на само объявление — первыми' : ''}:`
        : `Meet every condition${must ? ` (${must})` : ''}: ${fits.length}. Cheapest first${ownFirst ? ', those with a link to the ad itself first' : ''}:`
    )
    out.push(...best.slice(0, 5).map(line))
    if (worse.length) out.push(worseLine(worse))
    // a trip: the quickest fitting one too, when the cheapest five all take longer (it6 12-24 en-flight-watch: 18-27 h
    // connections ranked by price only)
    if (p.checks?.trip) {
      const shown = best.slice(0, 5)
      const quick = best.filter((l) => longest(l) < Infinity).sort((a, b) => longest(a) - longest(b) || cost(a) - cost(b))[0]
      if (quick && !shown.includes(quick) && longest(quick) < Math.min(...shown.map(longest)))
        out.push(`${ru ? 'Быстрее всего' : 'Quickest'}: ${line(quick, 0).replace(/^1\. /, '')}`)
    }
  } else {
    out.push(ru ? `Ничего не выполняет все условия${must ? ` (${must})` : ''}.` : `Nothing meets every condition${must ? ` (${must})` : ''}.`)
  }
  if (probable.length) {
    out.push(ru ? 'Возможно, подходят (страница подтверждает не всё), сначала дешёвые:' : 'May fit (the page does not confirm everything), cheapest first:')
    const worse = probable.filter((l) => beaten(l, [...fits, ...probable]))
    out.push(...probable.filter((l) => !worse.includes(l)).slice(0, Math.max(3, 5 - fits.length)).map(line))
    if (worse.length) out.push(worseLine(worse))
  }
  if (other.length) {
    out.push(ru ? 'Цены этого маршрута на другие даты:' : 'Prices for other dates:')
    out.push(...other.slice(0, 3).map(line))
  }
  if (waysLeft.length) {
    out.push(ru ? 'Как можно добраться в эти дни (цены на странице нет — проверьте у перевозчика):' : 'Ways to make the trip on your dates (the page shows no fare; check with the airline):')
    out.push(...waysLeft.slice(0, 5).map(wayLine))
  }
  if (nearby.length) {
    out.push(ru ? 'Через ближний аэропорт (дорогу до него считайте сами):' : 'Through a nearby airport (add the road to it):')
    // the road and the flight against the longest trip asked (it9 12-25: Tirana's 4 h road + a 2 h flight under a
    // 5 h limit, left for the reader to add)
    const withRoad = (l: Lead) => {
      const max = p.checks?.duration?.max
      const road = Math.max(0, ...durationsIn(ground(l) ?? ''))
      const flight = longest(l)
      if (!max || !road || flight === Infinity) return ''
      const total = road + flight
      return ru
        ? ` · туда с дорогой ≈ ${hours(total)}${total > max ? ` — больше ${hours(max)}` : ` — в пределах ${hours(max)}`}`
        : ` · there with the road ≈ ${hours(total)}${total > max ? `, over ${hours(max)}` : `, within ${hours(max)}`}`
    }
    out.push(...nearby.slice(0, 3).map((l, i) => line(l, i).replace(/ — (\S+)$/, ` · ${ground(l)}${withRoad(l)} — $1`)))
  }
  // few fit: the closest ones too, with what their page does not say (it6 12-24: RAV4s in Longmont and Loveland, CO,
  // a town code does not place, are near Denver)
  if (fits.length + probable.length < 3 && unsure.length) {
    out.push(
      fits.length + probable.length
        ? ru
          ? 'Ещё близкие, но страница подтверждает не всё:'
          : 'Also close, but the page does not confirm everything:'
        : ru
          ? 'Ближайшие, но страница не подтверждает всё:'
          : 'Closest, but the page does not confirm everything:'
    )
    out.push(...unsure.slice(0, 3).map(line))
  }
  // a return trip: the fares home on the days of the return, and the cheapest whole trip (it7 12-25: a round trip was
  // answered with fares out only)
  const home = p.checks?.back
  if (home && p.checks?.trip) {
    const bOdd = new Set(backs.filter((l) => oddPrice(l, backs)))
    const bGood = backs.filter((l) => l.fit >= o.good && !l.differs?.length && !bOdd.has(l) && priceOf(l.facts)).sort((a, b) => cost(a) - cost(b))
    const bWays = dates ? backs.filter((l) => !priceOf(l.facts) && !l.differs?.length && (l.meets ?? []).includes(dates)).sort((a, b) => longest(a) - longest(b)) : []
    out.push(ru ? `Обратно (${home.text}):` : `Back (${home.text}):`)
    // whole round trips (both ways in one price) are among the offers above
    // (it9 12-25: "no fare home was found" under three round trips through Tirana with their flight home)
    const wholes = [...good, ...nearby.slice(0, 3)].filter((l) => (l.facts ?? []).some((f) => /^(?:back|return|inbound|обратно|назад)$/i.test(f.label.trim()) && Boolean(f.value)))
    if (bGood.length) out.push(...bGood.slice(0, 5).map(line))
    else if (wholes.length) out.push(ru ? 'Туда и обратно одним билетом — в списке выше, цена за всю поездку.' : 'Round trips (both ways, one price) are in the list above.')
    else if (bWays.length) out.push(...bWays.slice(0, 3).map(wayLine))
    else out.push(ru ? 'Обратных билетов на эти дни не нашлось — проверьте у перевозчиков.' : 'No fare home was found for these days; check with the airlines.')
    const there = good.find((l) => priceOf(l.facts) && !wholes.includes(l))
    if (there && bGood[0]) {
      const total = moneyTotal([priceOf(there.facts)!.value, priceOf(bGood[0].facts)!.value], p.checks.price?.cur)
      if (total) {
        const sym: Record<string, string> = { EUR: '€', USD: '$', GBP: '£', RUB: '₽' }
        const sum = `${groups(total.amount, ru)} ${sym[total.cur] ?? total.cur}`
        const limit = p.checks.price ? (total.amount <= p.checks.price.max ? (ru ? ' — в пределах лимита' : ' — within the limit') : ru ? ' — дороже лимита' : ' — over the limit') : ''
        out.push(
          ru
            ? `Дешевле всего туда и обратно: ${there.name.trim()} + ${bGood[0].name.trim()} ≈ ${sum}${limit}.`
            : `Cheapest there and back: ${there.name.trim()} + ${bGood[0].name.trim()} ≈ ${sum}${limit}.`
        )
      }
    }
  }
  out.push(...companySection(co, results, ru, line))
  // the sites that showed a block page are not covered: the answer says so (it5 12-24: Avito refused the visit and the
  // answer read as if the whole market had been searched)
  // a board its step read with nothing fitting is not also "not read" because a later page of it was refused (run 13
  // 01-02: avito.ru was both)
  const blocked = [...new Set(o.blocked ?? [])].filter((h) => !(o.empty ?? []).includes(h)).slice(0, 6)
  if (blocked.length) out.push(ru ? `Не прочитаны (сайт не пустил): ${blocked.join(', ')}.` : `Not read (the site refused the visit): ${blocked.join(', ')}.`)
  out.push(...emptyLine(o.empty, ru))
  out.push(ru ? `Запросов: ${o.queries}, прочитано страниц: ${o.pages}.` : `Searches: ${o.queries}, pages read: ${o.pages}.`)
  return out.join('\n')
}

/**
 * The answer to a search for firms (suppliers, makers, wholesalers), written by code: the ones that meet everything,
 * then the likely ones with what is still to confirm, each with its place, what the page says, a contact and the link.
 * Why (it6 12-24, en-olive-oil-suppliers): the model's summary said no result met every condition while PONS met all
 * three, put an Amazon bottle second, and gave "lacks confirmation of being a supplier", a reason no page said.
 */
// a place in Belarus, whose school exams are ЦЭ/ЦТ, not Russia's ОГЭ/ЕГЭ
const BELARUS = /минск|беларус|белорус|гомел|брест|витебск|гродн|могил[её]в|бобруйск|барановичи|борисов|пинск|орша|мозыр|солигорск|новополоцк|полоцк|лида|молодечно|minsk|belarus|gomel|homel|brest|vitebsk|grodno|hrodna|mogilev|mahilyow/i
/**
 * A tutor for a Belarus request who names only Russia's exams (it12 12-27 ru-math-parent-minsk: «Еще: ОГЭ, ЕГЭ» on
 * repetit.ru among Minsk maths tutors): a note, and it is shown after the others.
 */
export function otherExams(l: Lead, where: string): boolean {
  if (!BELARUS.test(where)) return false
  const t = `${l.name} ${l.what} ${(l.facts ?? []).map((f) => f.value).join(' ')}`
  return /(?<![\p{L}])(?:ОГЭ|ЕГЭ)(?![\p{L}])/u.test(t) && !/(?<![\p{L}])(?:ЦТ|ЦЭ)(?![\p{L}])|централизованн/iu.test(t)
}

// school subjects, by the stems their names start with
const SUBJECTS = ['математ', 'алгебр', 'геометр', 'физик', 'хими', 'биолог', 'английск', 'немецк', 'французск', 'испанск', 'итальянск', 'китайск', 'русск', 'белорусск', 'литератур', 'истори', 'географ', 'информатик', 'программир', 'обществозн', 'math', 'physics', 'chemistry', 'biology', 'english', 'german', 'french', 'spanish', 'history', 'geography']
const SAME_SUBJECT: Record<string, string[]> = { математ: ['алгебр', 'геометр'], math: ['algebra', 'geometry'] }
/**
 * A tutor of another subject: the request names one (the plan's item, «репетитор по математике») and the row's own
 * words name only others (it12 12-27 ru-math-parent-minsk: «Преподаватель немецкого языка» among maths tutors).
 */
export function otherSubject(l: Lead, item: string): boolean {
  const low = (x: string) => x.toLowerCase().replace(/ё/g, 'е')
  const has = (t: string, stem: string) => new RegExp(`(?<![\\p{L}])${stem}`, 'u').test(t)
  const asked = SUBJECTS.filter((x) => has(low(item), x))
  if (!asked.length) return false
  const t = low(`${l.name} ${l.what} ${l.why ?? ''} ${(l.facts ?? []).map((f) => f.value).join(' ')}`)
  const ok = asked.flatMap((x) => [x, ...(SAME_SUBJECT[x] ?? [])])
  return !ok.some((x) => has(t, x)) && SUBJECTS.some((x) => !ok.includes(x) && has(t, x))
}

/** A firm's phones (last nine digits) and e-mails: the same in two entries means one firm. */
function reachKeys(l: Lead): string[] {
  return l.contacts
    .filter((c) => c.type === 'phone' || c.type === 'email')
    .map((c) => (c.type === 'phone' ? c.value.replace(/\D/g, '').slice(-9) : c.value.trim().toLowerCase()))
    .filter((k) => k.includes('@') || k.length >= 7)
}

/**
 * One firm under several names: entries with the same phone or e-mail are one, shown once under the best of them,
 * the others named after it (it14 12-30 en-olive-oil-suppliers: ibericaol.com's brands Maestro de Oliva, Señorita,
 * Olive Line and Olive Fan, one phone in Alcoy, were four of the five "suppliers").
 */
export function oneFirm(leads: Lead[]): { kept: Lead[]; also: Map<Lead, string[]> } {
  const seen = new Map<string, Lead>()
  const also = new Map<Lead, string[]>()
  const dropped = new Set<Lead>()
  for (const l of [...leads].sort((a, b) => b.fit - a.fit)) {
    const keys = reachKeys(l)
    const first = keys.map((k) => seen.get(k)).find(Boolean)
    if (first) {
      const names = also.get(first) ?? []
      if (l.name.trim().toLowerCase() !== first.name.trim().toLowerCase() && !names.includes(l.name.trim())) names.push(l.name.trim())
      also.set(first, names)
      dropped.add(l)
      continue
    }
    for (const k of keys) seen.set(k, l)
  }
  return { kept: leads.filter((l) => !dropped.has(l)), also }
}

export function firmsDigest(p: Profile, results: Lead[], o: { ru: boolean; good: number; since?: number; queries: number; pages: number; blocked?: string[]; empty?: string[] }): string {
  const ru = o.ru
  const where = (p.areas ?? []).join(' ')
  const exams = (l: Lead) => otherExams(l, where)
  const must = (p.must ?? []).join(', ')
  const co = companyAds(p, results)
  const firms = oneFirm(results.filter((l) => !l.differs?.length && !otherSubject(l, p.item ?? '') && !co.companies.includes(l)))
  const ok = firms.kept
  // a whole platform's home page, no place of its own, among people (preply.com among Minsk tutors, it12 12-27) is no
  // answer itself; a firm's own site is its home page
  const siteHome = (l: Lead) => {
    if (p.resultKind === 'business' || p.resultKind === 'offer') return false
    if (l.location?.trim() || l.contacts.some((c) => c.type === 'email' || c.type === 'phone')) return false
    try {
      return new URL(l.url).pathname.replace(/\/+$/, '') === ''
    } catch {
      return false
    }
  }
  const fits0 = ok.filter((l) => l.fit >= o.good && !l.unknown?.length && !siteHome(l))
  // one that meets everything but scored low (no contact on its page) before one with a condition still open (it9
  // 12-25: "ACEITES DEL SUR COOSUR: shipments to the United States" at 54 was not shown, a fruit farm at 72 was)
  // otherwise a firm's own page with a contact before a directory row with none (it11 12-25: three ensun.io rows at 53
  // with no contact listed, Spain Oil at 84 and Acesur, Dcoop with e-mails left out, one condition fewer to confirm)
  const worth = (l: Lead) =>
    l.fit + (l.contacts.some((c) => c.type === 'email' || c.type === 'phone') ? 10 : 0) - 8 * (l.unknown?.length ?? 0) - (l.key.startsWith('list:') ? 10 : 0) - (siteHome(l) ? 30 : 0)
  const likely0 = ok
    .filter((l) => !fits0.includes(l))
    .sort((a, b) => Number(Boolean(a.unknown?.length)) - Number(Boolean(b.unknown?.length)) || worth(b) - worth(a))
  // a firm only a list or an article names, with no contact, is not shown when three firms with their own pages are
  // (it12 12-27: «Branche» from a mashed.com review of brands among olive-oil suppliers)
  const reach = (l: Lead) => l.contacts.some((c) => c.type === 'email' || c.type === 'phone')
  const owned = likely0.filter((l) => !l.key.startsWith('list:') || reach(l))
  const likely1 = p.resultKind === 'business' && owned.length >= 3 ? owned : likely0
  const likely = [...likely1.filter((l) => !exams(l)), ...likely1.filter(exams)]
  // a service's price when the plan asks one ("75 Br", "30 Br за 90 мин": it12 12-27, a parent's maths tutor in Minsk
  // got three names with no price, phone or link)
  const priced = (p.fields ?? []).some((f) => /price|cost|fee|rate|цен|стоим|тариф/i.test(f))
  const shownPrice = (l: Lead) => {
    const v = priceOf(l.facts)?.value
    return v && /^\D{0,6}\d/.test(v.trim()) ? Number(firstNumber(v)) : undefined
  }
  // the five best by fit, shown cheapest first when the plan asks a price (a parent compares them by it; it12 12-27
  // Minsk tutors at 18-90 Br came in the search's order); one with Russia's exams for a Belarus request last
  const top = fits0.filter((l) => !exams(l)).slice(0, 5)
  const byPrice = priced
    ? [...top].sort((a, b) => (shownPrice(a) ?? Infinity) - (shownPrice(b) ?? Infinity))
    : top
  const fits = [...byPrice, ...fits0.filter((l) => !top.includes(l) && !exams(l)), ...fits0.filter(exams)]
  const line = (l: Lead, i: number) => {
    // a price starts with its number ("от 57 руб/час"; not «актуальна при покупке абонемента на 8 занятий»); "30 Br90
    // мин" glued by the page is "30 Br 90 мин"
    const value = priced ? priceOf(l.facts)?.value : undefined
    const shown = value && /^\D{0,6}\d/.test(value.trim()) ? spaced(value) : undefined
    const contact = l.contacts.find((c) => c.type === 'email') ?? l.contacts.find((c) => c.type === 'phone')
    // the contact is shown once, not also as a fact ("+34 96 552 35 11 · 34965523511")
    const isContact = (v: string) => {
      const d = v.replace(/\D/g, '')
      return l.contacts.some((c) => (c.type === 'phone' && d.length >= 7 && c.value.replace(/\D/g, '').endsWith(d.slice(-9))) || (c.type === 'email' && v.toLowerCase().includes(c.value.toLowerCase())))
    }
    const facts = (l.facts ?? [])
      .filter((f) => f.value && !BARE.test(f.value.trim()) && !/price|cost|цен|стоим/i.test(f.label) && !isContact(f.value))
      .map((f) => tidyFact(f.value, shown).slice(0, 70))
      .filter(Boolean)
      .slice(0, 2)
    if (!facts.length && l.what) {
      // the conditions read back by the model are not shown as the offer's words
      const own = tidyFact(ownWords(unechoed(l.what, p.must ?? [], p.checks), l.name), shown)
      if (own) facts.push(own)
    }
    // a price changed since the last day (a daily search)
    const was = shown && l.history?.length ? priceOf(l.history[l.history.length - 1].facts)?.value : undefined
    const changed = was && firstNumber(was) !== firstNumber(shown!) ? (ru ? ` (было ${spaced(was)})` : ` (was ${spaced(was)})`) : ''
    if (shown) facts.unshift(`${shown.slice(0, 50)}${changed}`)
    const others = firms.also.get(l)
    const named = others?.length ? (ru ? ` (те же контакты: ${others.slice(0, 4).join(', ')})` : ` (same contacts: ${others.slice(0, 4).join(', ')})`) : ''
    const fresh = o.since !== undefined && l.foundAt >= o.since ? (ru ? ' · НОВОЕ' : ' · NEW') : ''
    const open0 = l.unknown?.length ? (ru ? ` · уточнить: ${l.unknown.join(', ')}` : ` · to confirm: ${l.unknown.join(', ')}`) : ''
    const open = exams(l) ? `${open0}${ru ? ' · готовит к ОГЭ/ЕГЭ — это экзамены России, про ЦЭ/ЦТ не сказано' : " · prepares for ОГЭ/ЕГЭ (Russia's exams), says nothing of ЦЭ/ЦТ"}` : open0
    // several names on one page's link (it15 12-30 ru-math-parent-minsk: three tutors linked to zoon.by's tutors list)
    const list = listLink(l, results) ? (ru ? ' · ссылка ведёт на список: найдите там по имени' : ' · the link opens a list: find them there by name') : ''
    const who = privateMark(l, p, ru, facts.join(' '))
    return `${i + 1}. ${l.name.trim()}${named}${l.location ? ` (${l.location.trim().slice(0, 50)})` : ''}${facts.length ? ` · ${facts.join(' · ')}` : ''}${who}${contact ? ` · ${contact.value}` : ''}${open}${list}${fresh} — ${shownUrl(l.url)}`
  }
  const out: string[] = []
  if (fits.length) {
    // no conditions to meet: the best matches, not "every condition" of none
    out.push(
      !must
        ? ru
          ? `Лучше всего подходят: ${fits.length}.`
          : `Best matches: ${fits.length}.`
        : ru
          ? `Подходят по всем условиям (${must}): ${fits.length}.`
          : `Meet every condition (${must}): ${fits.length}.`
    )
    out.push(...fits.slice(0, 5).map(line))
  }
  // every condition confirmed, a low score all the same (the place not seen on the page, a list's entry without a page
  // of its own): said as it is, not «none confirms every condition» (12-28 phone demo: Istanbul hotels at 53-97 euros,
  // each "✓ до 100 евро за ночь" in the app, were reported as «Ни один не подтверждает все условия»)
  const sure = !fits.length && must ? likely.filter((l) => !l.unknown?.length).slice(0, 5) : []
  if (sure.length) {
    out.push(
      ru
        ? `Условия (${must}) выполнены у ${sure.length}, но место или детали не подтверждены на их страницах — проверьте:`
        : `${sure.length} meet the conditions (${must}), but the place or details are not confirmed on their pages; check:`
    )
    out.push(...sure.map(line))
  } else if (!fits.length && must) {
    // (no conditions asked: nothing to confirm, the likely ones follow; it15 12-30 ru-math-parent-minsk)
    out.push(ru ? `Ни один не подтверждает все условия (${must}).` : `None confirms every condition (${must}).`)
  }
  const rest = likely.filter((l) => !sure.includes(l))
  if (rest.length && fits.length + sure.length < 5) {
    out.push(ru ? 'Похоже, подходят — уточните у них:' : 'Likely fits; confirm with them:')
    out.push(...rest.slice(0, Math.max(3, 5 - fits.length - sure.length)).map(line))
  }
  out.push(...companySection(co, results.filter((l) => !co.companies.includes(l)), ru, line))
  // a board its step read with nothing fitting is not also "not read" because a later page of it was refused (run 13
  // 01-02: avito.ru was both)
  const blocked = [...new Set(o.blocked ?? [])].filter((h) => !(o.empty ?? []).includes(h)).slice(0, 6)
  if (blocked.length) out.push(ru ? `Не прочитаны (сайт не пустил): ${blocked.join(', ')}.` : `Not read (the site refused the visit): ${blocked.join(', ')}.`)
  out.push(...emptyLine(o.empty, ru))
  out.push(ru ? `Запросов: ${o.queries}, прочитано страниц: ${o.pages}.` : `Searches: ${o.queries}, pages read: ${o.pages}.`)
  return out.join('\n')
}
