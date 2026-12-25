import { Blocked, blockedLines, withSite, type BlockedSite, type BrowseDeps } from '../engine'
import type { FlightLeg, FlightOffer, NearbyLeg } from '../types'

/**
 * Flights on Kiwi.com (owner 12-24: "check the websites, enter dates, get back to the user concrete links"). Kiwi's
 * result pages take the trip in the address, render with JavaScript, and show every offer with times, duration,
 * stops, carriers (logo alt text), self-transfer or one ticket, seats left and the price. A round-trip page shows
 * only 3 offers before "Load more", so each leg is also searched one way, and "Load more" is pressed.
 *
 * More ways to build a trip (owner 11:31): nearby airports on either end (Tivat and Podgorica for Dubrovnik, ...)
 * and open-jaw (out of one airport, back into another), each with the ground leg named. The person's time and
 * budget limits are hard conditions: an offer over either is listed apart, never as a match.
 */

export const KIWI = 'kiwi.com'

/** A place as Kiwi names it in its addresses, with the airport code(s) people know. */
export type KiwiPlace = { slug: string; name: string; ru: string; codes: string[] }

/** The places the app knows by name (more are built from "<city>-<country>" in English). */
export const KIWI_PLACES: KiwiPlace[] = [
  { slug: 'dubrovnik-croatia', name: 'Dubrovnik', ru: 'Дубровник', codes: ['DBV'] },
  { slug: 'split-croatia', name: 'Split', ru: 'Сплит', codes: ['SPU'] },
  { slug: 'zagreb-croatia', name: 'Zagreb', ru: 'Загреб', codes: ['ZAG'] },
  { slug: 'tivat-montenegro', name: 'Tivat', ru: 'Тиват', codes: ['TIV'] },
  { slug: 'podgorica-montenegro', name: 'Podgorica', ru: 'Подгорица', codes: ['TGD'] },
  { slug: 'tirana-albania', name: 'Tirana', ru: 'Тирана', codes: ['TIA'] },
  { slug: 'belgrade-serbia', name: 'Belgrade', ru: 'Белград', codes: ['BEG'] },
  { slug: 'sarajevo-bosnia-and-herzegovina', name: 'Sarajevo', ru: 'Сараево', codes: ['SJJ'] },
  { slug: 'milan-italy', name: 'Milan', ru: 'Милан', codes: ['MXP', 'LIN', 'BGY'] },
  { slug: 'bergamo-italy', name: 'Bergamo', ru: 'Бергамо', codes: ['BGY'] },
  { slug: 'turin-italy', name: 'Turin', ru: 'Турин', codes: ['TRN'] },
  { slug: 'verona-italy', name: 'Verona', ru: 'Верона', codes: ['VRN'] },
  { slug: 'rome-italy', name: 'Rome', ru: 'Рим', codes: ['FCO', 'CIA'] },
  { slug: 'venice-italy', name: 'Venice', ru: 'Венеция', codes: ['VCE', 'TSF'] },
  { slug: 'vienna-austria', name: 'Vienna', ru: 'Вена', codes: ['VIE'] },
  { slug: 'budapest-hungary', name: 'Budapest', ru: 'Будапешт', codes: ['BUD'] },
  { slug: 'prague-czechia', name: 'Prague', ru: 'Прага', codes: ['PRG'] },
  { slug: 'warsaw-poland', name: 'Warsaw', ru: 'Варшава', codes: ['WAW'] },
  { slug: 'vilnius-lithuania', name: 'Vilnius', ru: 'Вильнюс', codes: ['VNO'] },
  { slug: 'riga-latvia', name: 'Riga', ru: 'Рига', codes: ['RIX'] },
  { slug: 'berlin-germany', name: 'Berlin', ru: 'Берлин', codes: ['BER'] },
  { slug: 'munich-germany', name: 'Munich', ru: 'Мюнхен', codes: ['MUC'] },
  { slug: 'paris-france', name: 'Paris', ru: 'Париж', codes: ['CDG', 'ORY', 'BVA'] },
  { slug: 'london-united-kingdom', name: 'London', ru: 'Лондон', codes: ['LHR', 'LGW', 'STN', 'LTN'] },
  { slug: 'barcelona-spain', name: 'Barcelona', ru: 'Барселона', codes: ['BCN'] },
  { slug: 'istanbul-turkey', name: 'Istanbul', ru: 'Стамбул', codes: ['IST', 'SAW'] },
  { slug: 'antalya-turkey', name: 'Antalya', ru: 'Анталья', codes: ['AYT'] },
  { slug: 'dubai-united-arab-emirates', name: 'Dubai', ru: 'Дубай', codes: ['DXB', 'DWC'] },
  { slug: 'moscow-russia', name: 'Moscow', ru: 'Москва', codes: ['SVO', 'DME', 'VKO'] },
  { slug: 'saint-petersburg-russia', name: 'Saint Petersburg', ru: 'Санкт-Петербург', codes: ['LED'] },
  { slug: 'kazan-russia', name: 'Kazan', ru: 'Казань', codes: ['KZN'] },
  { slug: 'minsk-belarus', name: 'Minsk', ru: 'Минск', codes: ['MSQ'] },
  { slug: 'new-york-city-new-york-united-states', name: 'New York', ru: 'Нью-Йорк', codes: ['JFK', 'LGA', 'EWR'] },
  { slug: 'miami-florida-united-states', name: 'Miami', ru: 'Майами', codes: ['MIA', 'FLL'] },
]

/**
 * Nearby airports and the ground leg between them (approximate, from the app's own table; the answer says so).
 * Kiwi's "Milan" already covers Malpensa, Linate and Bergamo (where Ryanair and Wizz Air fly).
 */
export const NEARBY: Record<string, Array<{ slug: string; ground: string; groundRu: string }>> = {
  'dubrovnik-croatia': [
    { slug: 'tivat-montenegro', ground: 'about 1 h 30 min by car or bus to Dubrovnik (85 km, Montenegro–Croatia border)', groundRu: 'около 1,5 ч на машине или автобусе до Дубровника (85 км, граница Черногория–Хорватия)' },
    { slug: 'podgorica-montenegro', ground: 'about 3 h by car or bus to Dubrovnik (165 km, border)', groundRu: 'около 3 ч на машине или автобусе до Дубровника (165 км, граница)' },
  ],
  'tivat-montenegro': [
    { slug: 'dubrovnik-croatia', ground: 'about 1 h 30 min by car or bus to Tivat (85 km, Croatia–Montenegro border)', groundRu: 'около 1,5 ч на машине или автобусе до Тивата (85 км, граница Хорватия–Черногория)' },
    { slug: 'podgorica-montenegro', ground: 'about 1 h 30 min by car or bus to Tivat (80 km)', groundRu: 'около 1,5 ч на машине или автобусе до Тивата (80 км)' },
    { slug: 'tirana-albania', ground: 'about 4 h by car or bus to Tivat (200 km, Albania–Montenegro border)', groundRu: 'около 4 ч на машине или автобусе до Тивата (200 км, граница Албания–Черногория)' },
  ],
  'podgorica-montenegro': [
    { slug: 'tivat-montenegro', ground: 'about 1 h 30 min by car or bus to Podgorica (80 km)', groundRu: 'около 1,5 ч до Подгорицы (80 км)' },
    { slug: 'tirana-albania', ground: 'about 2 h 30 min by car or bus to Podgorica (160 km, border)', groundRu: 'около 2,5 ч до Подгорицы (160 км, граница)' },
  ],
  'split-croatia': [{ slug: 'zagreb-croatia', ground: 'about 4 h by car or bus to Split (410 km)', groundRu: 'около 4 ч до Сплита (410 км)' }],
  'milan-italy': [
    { slug: 'turin-italy', ground: 'about 1 h by fast train to Milan', groundRu: 'около 1 ч скоростным поездом до Милана' },
    { slug: 'verona-italy', ground: 'about 1 h 15 min by train to Milan', groundRu: 'около 1 ч 15 мин поездом до Милана' },
  ],
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** A place by name (English or Russian, any case) or airport code, else built as "<city>-<country>". */
export function kiwiPlace(city: string, country?: string): KiwiPlace {
  const c = norm(city)
  const hit = KIWI_PLACES.find((p) => norm(p.name) === c || norm(p.ru) === c || p.slug === city || p.codes.some((x) => x.toLowerCase() === c) || (c.length >= 5 && norm(p.ru).startsWith(c.slice(0, 5))))
  if (hit) return hit
  const slug = [city, country ?? ''].map((x) => norm(x).replace(/\s+/g, '-')).filter(Boolean).join('-')
  return { slug, name: city, ru: city, codes: [] }
}

export type Sort = 'price' | 'duration'

/** "eur" / "EUR" -> "€" (prices as people write them). */
export const curSign = (c?: string): string => ({ eur: '€', usd: '$', gbp: '£', rub: '₽', byn: 'Br' } as Record<string, string>)[(c ?? 'eur').toLowerCase()] ?? (c ?? '').toUpperCase()

/** A Kiwi result page: round trip with `back`, one way without (Kiwi's "no-return"). Prices in EUR. */
export function kiwiUrl(from: string, to: string, out: string, back: string | undefined, sort: Sort, currency = 'eur'): string {
  return `https://www.kiwi.com/en/search/results/${from}/${to}/${out}/${back ?? 'no-return'}?currency=${currency}&sortBy=${sort}`
}

/**
 * Kiwi's destination grid for a start and a region, a country or "anywhere" ("europe", "italy", "anywhere"). Its
 * result pages take one place only: for "anywhere" they say "A departure and a destination must be filled in"
 * (rendered 2026-12-24); the grid shows up to 30 destination cards, each with its lowest price.
 */
export function kiwiTilesUrl(from: string, to: string, out: string, back: string | undefined, currency = 'eur'): string {
  return `https://www.kiwi.com/en/search/tiles/${from}/${to}/${out}/${back ?? 'no-return'}?currency=${currency}`
}

type RawLeg = { dep: string; arr: string; depAt: string; arrAt: string; plus: number; duration: string; stops: number; via: string[]; stations: string[]; carriers: string[] }
type RawOffer = { price: number; currency: string; legs: RawLeg[]; selfTransfer: boolean; seats: number | null }

/**
 * Reads the offers of a Kiwi result page. Runs inside the page (self-contained: nothing from outside).
 */
export function kiwiExtract(doc: Document): { offers: RawOffer[]; more: boolean; empty: boolean } {
  const clean = (s: unknown) =>
    String(s == null ? '' : s)
      .replace(/[​-‏⁠﻿]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  const txt = (el: Element | null | undefined) => clean(el ? el.textContent : '')
  const cards = Array.from(doc.querySelectorAll('[data-test="ResultCardWrapper"]'))
  const offers: RawOffer[] = []
  for (const card of cards) {
    const legs: RawLeg[] = []
    for (const sec of Array.from(card.querySelectorAll('[data-test="ResultCardSectorWrapper"]'))) {
      const stamps = Array.from(sec.querySelectorAll('[data-test="TripTimestamp"]'))
      if (stamps.length < 2) continue
      const depT = stamps[0].querySelector('time')
      const arrT = stamps[stamps.length - 1].querySelector('time')
      const durEl = Array.from(sec.querySelectorAll('time')).find((t) => !t.closest('[data-test="TripTimestamp"]') && /\d+\s*[hm]/.test(t.textContent || ''))
      const arrBox = stamps[stamps.length - 1].parentElement
      const plusM = /\+(\d)/.exec(txt(arrBox).replace(txt(arrT), ''))
      const badge = sec.querySelector('[data-test^="StopCountBadge"]')
      const b = txt(badge)
      const sm = /(\d+)\s*stop/i.exec(b)
      const via = b.includes('·') ? b.split('·').slice(1).join('·').split(',').map((x) => clean(x)).filter(Boolean) : []
      legs.push({
        dep: txt(depT),
        arr: txt(arrT),
        depAt: (depT && depT.getAttribute('datetime')) || '',
        arrAt: (arrT && arrT.getAttribute('datetime')) || '',
        plus: plusM ? Number(plusM[1]) : 0,
        duration: txt(durEl),
        stops: sm ? Number(sm[1]) : 0,
        via,
        stations: Array.from(sec.querySelectorAll('[data-test="stationName"]')).map((e) => txt(e)),
        carriers: Array.from(new Set(Array.from(sec.querySelectorAll('[data-test="ResultCardCarrierLogo"] img')).map((i) => clean(i.getAttribute('alt'))).filter(Boolean))),
      })
    }
    if (!legs.length) continue
    const priceText = txt(card.querySelector('[data-test="ResultCardPrice"]'))
    const digits = priceText.replace(/[^\d]/g, '')
    if (!digits) continue
    const cur = /€/.test(priceText) ? 'EUR' : /\$/.test(priceText) ? 'USD' : /£/.test(priceText) ? 'GBP' : /₽|руб/.test(priceText) ? 'RUB' : priceText.replace(/[\d\s,.]/g, '') || 'EUR'
    // "1 seat left" sits next to the price, sometimes just outside the card's own element
    const box = card.parentElement && card.parentElement.querySelectorAll('[data-test="ResultCardWrapper"]').length === 1 ? card.parentElement : card
    const seatM = /(\d+)\s+seats?\s+left/i.exec(txt(box))
    offers.push({ price: Number(digits), currency: cur, legs, selfTransfer: /self-transfer/i.test(txt(card)), seats: seatM ? Number(seatM[1]) : null })
  }
  const more = Array.from(doc.querySelectorAll('button, [role="button"]')).some((b) => /^load more$/i.test(clean(b.textContent)))
  const bodyText = txt(doc.body)
  return { offers, more, empty: !offers.length && /no results found|we couldn.t find|no flights/i.test(bodyText.slice(0, 20000)) }
}

export const minutesOf = (d: string): number => {
  const h = /(\d+)\s*h/.exec(d)
  const m = /(\d+)\s*m/.exec(d)
  return (h ? Number(h[1]) : 0) * 60 + (m ? Number(m[1]) : 0)
}

/** Raw page offers as the app's flight offers. */
export function toOffers(raw: RawOffer[], url: string, search: string): FlightOffer[] {
  return raw.map((o) => ({
    site: KIWI,
    url,
    price: o.price,
    currency: o.currency,
    selfTransfer: o.selfTransfer,
    seatsLeft: o.seats ?? undefined,
    search,
    legs: o.legs.map(
      (l): FlightLeg => ({
        dep: l.dep,
        arr: l.arr,
        depAt: l.depAt || undefined,
        arrAt: l.arrAt || undefined,
        plusDays: l.plus || undefined,
        duration: l.duration,
        minutes: minutesOf(l.duration),
        stops: l.stops,
        via: l.via,
        from: l.stations[0] ?? '',
        to: l.stations[l.stations.length - 1] ?? '',
        carriers: l.carriers,
      })
    ),
  }))
}

// ---- the trip and its searches

export type Trip = {
  /** Where from and where to: one or more places each ("Dubrovnik or Tivat"). */
  from: KiwiPlace[]
  to: KiwiPlace[]
  out: string
  back?: string
  /** No return was named: also one way on each day from `out` to `back` (at most 5 days in all). */
  flexOut?: boolean
  /** Other days allowed ("27 или 28 декабря"): one way on each, paired like the rest. */
  outAlso?: string[]
  backAlso?: string[]
  /** Longest flight time each way, in minutes (a hard condition). */
  maxMinutes?: number
  /** Highest total price (a hard condition), in `currency`. */
  maxPrice?: number
  currency?: string
  /** Also try nearby airports and open-jaw trips (default yes). */
  nearby?: boolean
}

export type PlannedSearch = { url: string; kind: 'round' | 'out' | 'back'; from: string; to: string; label: string; ground?: { at: 'from' | 'to'; text: string; textRu: string; place: string; placeRu: string } }

const nameOf = (slug: string) => KIWI_PLACES.find((p) => p.slug === slug)?.name ?? slug.split('-')[0].replace(/^\w/, (c) => c.toUpperCase())
/** "Podgorica (TGD)" / "Подгорица (TGD)": a nearby airport as the answer names it. */
const placeOf = (slug: string, ru = false) => {
  const p = KIWI_PLACES.find((x) => x.slug === slug)
  return `${(ru ? p?.ru : p?.name) ?? nameOf(slug)}${p?.codes?.length ? ` (${p.codes.join('/')})` : ''}`
}

/**
 * The searches for a trip: every origin round trip (cheapest and fastest), each leg one way (more offers per page),
 * and the nearby airports' legs one way (an open-jaw trip is one of those with a leg of the main search).
 */
/** Every day from a to b (ISO dates), both included. */
function daysBetween(a: string, b: string): string[] {
  const out: string[] = []
  for (let d = new Date(`${a}T12:00:00Z`); d <= new Date(`${b}T12:00:00Z`) && out.length < 31; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10))
  return out
}

export function planSearches(t: Trip): PlannedSearch[] {
  const out: PlannedSearch[] = []
  const add = (s: PlannedSearch) => {
    if (!out.some((x) => x.url === s.url)) out.push(s)
  }
  for (const f of t.from) {
    for (const to of t.to) {
      if (t.back) {
        add({ url: kiwiUrl(f.slug, to.slug, t.out, t.back, 'price', t.currency), kind: 'round', from: f.slug, to: to.slug, label: `${f.name} ⇄ ${to.name}, ${t.out} – ${t.back}, cheapest first` })
        add({ url: kiwiUrl(f.slug, to.slug, t.out, t.back, 'duration', t.currency), kind: 'round', from: f.slug, to: to.slug, label: `${f.name} ⇄ ${to.name}, ${t.out} – ${t.back}, fastest first` })
      }
      add({ url: kiwiUrl(f.slug, to.slug, t.out, undefined, 'price', t.currency), kind: 'out', from: f.slug, to: to.slug, label: `${f.name} → ${to.name}, ${t.out}, one way` })
      // (it7 12-25 en-flight-watch NYC -> Miami: cheapest first showed only 1-stop Frontier fares of 7-27 h, no 3 h
      // nonstop) the same day fastest first too, so the quickest flights are read beside the cheapest
      add({ url: kiwiUrl(f.slug, to.slug, t.out, undefined, 'duration', t.currency), kind: 'out', from: f.slug, to: to.slug, label: `${f.name} → ${to.name}, ${t.out}, one way, fastest first` })
      for (const day of (t.outAlso ?? []).slice(0, 3)) {
        add({ url: kiwiUrl(f.slug, to.slug, day, undefined, 'price', t.currency), kind: 'out', from: f.slug, to: to.slug, label: `${f.name} → ${to.name}, ${day}, one way (another day allowed)` })
      }
      for (const day of t.back ? (t.backAlso ?? []).slice(0, 3) : []) {
        add({ url: kiwiUrl(to.slug, f.slug, day, undefined, 'price', t.currency), kind: 'back', from: to.slug, to: f.slug, label: `${to.name} → ${f.name}, ${day}, one way (another day allowed)` })
      }
      for (const day of t.flexOut && t.back ? daysBetween(t.out, t.back).slice(1, 5) : []) {
        add({ url: kiwiUrl(f.slug, to.slug, day, undefined, 'price', t.currency), kind: 'out', from: f.slug, to: to.slug, label: `${f.name} → ${to.name}, ${day}, one way (any of the days asked)` })
      }
      if (t.back) {
        add({ url: kiwiUrl(to.slug, f.slug, t.back, undefined, 'price', t.currency), kind: 'back', from: to.slug, to: f.slug, label: `${to.name} → ${f.name}, ${t.back}, one way` })
        add({ url: kiwiUrl(to.slug, f.slug, t.back, undefined, 'duration', t.currency), kind: 'back', from: to.slug, to: f.slug, label: `${to.name} → ${f.name}, ${t.back}, one way, fastest first` })
      }
    }
  }
  if (t.nearby !== false) {
    const named = new Set([...t.from, ...t.to].map((p) => p.slug))
    // each nearby airport once, with the ground leg to the closest airport the person named (Podgorica: Tivat 1.5 h,
    // not Dubrovnik 3 h)
    const hours = (g: string) => Number(/(\d+(?:[.,]\d+)?)\s*h/.exec(g)?.[1].replace(',', '.') ?? 99)
    const best = new Map<string, { slug: string; ground: string; groundRu: string }>()
    for (const f of t.from) {
      for (const n of NEARBY[f.slug] ?? []) {
        if (named.has(n.slug)) continue
        const was = best.get(n.slug)
        if (!was || hours(n.ground) < hours(was.ground)) best.set(n.slug, n)
      }
    }
    for (const n of best.values()) {
      for (const to of t.to) {
        add({ url: kiwiUrl(n.slug, to.slug, t.out, undefined, 'price', t.currency), kind: 'out', from: n.slug, to: to.slug, label: `${nameOf(n.slug)} → ${to.name}, ${t.out}, one way (nearby airport)`, ground: { at: 'from', text: n.ground, textRu: n.groundRu, place: placeOf(n.slug), placeRu: placeOf(n.slug, true) } })
        if (t.back) add({ url: kiwiUrl(to.slug, n.slug, t.back, undefined, 'price', t.currency), kind: 'back', from: to.slug, to: n.slug, label: `${to.name} → ${nameOf(n.slug)}, ${t.back}, one way (nearby airport)`, ground: { at: 'to', text: n.ground, textRu: n.groundRu, place: placeOf(n.slug), placeRu: placeOf(n.slug, true) } })
      }
    }
  }
  return out
}

/** One trip the person can book: a round-trip ticket, or two one-way tickets (maybe from/to different airports). */
export type TripOption = {
  price: number
  currency: string
  out: FlightOffer
  back?: FlightOffer
  /** Two separate tickets. */
  separate: boolean
  /** Out of one airport, back into another (the ground legs say how far apart). */
  openJaw: boolean
  ground: string[]
  groundRu: string[]
  meets: boolean
  /** Why it misses the person's limits, in plain words. */
  misses: string[]
  /** Starts and ends at airports the person named (no ground leg to a nearby airport). */
  named: boolean
  /** (12-25) The nearby airports standing in for named ones, each once, with the ground leg. */
  nearby?: NearbyLeg[]
}

export function legMinutes(o: FlightOffer): number {
  return Math.max(...o.legs.map((l) => l.minutes))
}

/** Hard conditions: every flight within the time limit, the whole trip within the budget. */
export function judge(minutes: number[], price: number, t: Trip, lang: 'en' | 'ru'): string[] {
  const misses: string[] = []
  const worst = Math.max(...minutes)
  if (t.maxMinutes && worst > t.maxMinutes) {
    const h = (m: number) => `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`
    misses.push(lang === 'ru' ? `в пути ${h(worst)} (лимит ${h(t.maxMinutes)})` : `${h(worst)} in the air (limit ${h(t.maxMinutes)})`)
  }
  if (t.maxPrice && price > t.maxPrice) misses.push(lang === 'ru' ? `${price} (бюджет ${t.maxPrice})` : `${price} (budget ${t.maxPrice})`)
  return misses
}

/** Every bookable trip from what the pages showed, cheapest first; those within the limits first. */
export function buildOptions(found: Array<{ s: PlannedSearch; offers: FlightOffer[] }>, t: Trip, lang: 'en' | 'ru'): TripOption[] {
  const opts: TripOption[] = []
  const key = (o: FlightOffer) => o.legs.map((l) => `${l.from}${l.dep}${l.to}${l.arr}`).join('|') + o.price
  const seen = new Set<string>()
  for (const { s, offers } of found) {
    if (s.kind !== 'round') continue
    for (const o of offers) {
      if (o.legs.length < 2 || seen.has(key(o))) continue
      seen.add(key(o))
      const misses = judge(o.legs.map((l) => l.minutes), o.price, t, lang)
      opts.push({ price: o.price, currency: o.currency, out: o, separate: false, openJaw: false, ground: [], groundRu: [], meets: !misses.length, misses, named: true })
    }
  }
  if (t.back) {
    // two one-way tickets: the best few each way, every pairing (an open-jaw trip when the airports differ)
    const outs = found.filter((f) => f.s.kind === 'out').flatMap((f) => f.offers.map((o) => ({ o, s: f.s })))
    const backs = found.filter((f) => f.s.kind === 'back').flatMap((f) => f.offers.map((o) => ({ o, s: f.s })))
    const best = (xs: typeof outs) =>
      [...xs]
        .filter((x) => !t.maxMinutes || legMinutes(x.o) <= t.maxMinutes)
        .sort((a, b) => a.o.price - b.o.price)
        .slice(0, 6)
        .concat([...xs].sort((a, b) => a.o.price - b.o.price).slice(0, 3))
        // the quickest too (it7: the cheapest were all 1-stop, 7-27 h)
        .concat([...xs].sort((a, b) => legMinutes(a.o) - legMinutes(b.o) || a.o.price - b.o.price).slice(0, 2))
    for (const a of best(outs)) {
      for (const b of best(backs)) {
        if (a.o.currency !== b.o.currency) continue
        const k = `${key(a.o)}+${key(b.o)}`
        if (seen.has(k)) continue
        seen.add(k)
        const price = a.o.price + b.o.price
        const misses = judge([legMinutes(a.o), legMinutes(b.o)], price, t, lang)
        const ground = [...new Set([a.s.ground?.text, b.s.ground?.text].filter((x): x is string => !!x))]
        const groundRu = [...new Set([a.s.ground?.textRu, b.s.ground?.textRu].filter((x): x is string => !!x))]
        const openJaw = a.s.from !== b.s.to
        // out of Dubrovnik, back into Tivat (both named): the ground leg between them is said too
        if (openJaw && !a.s.ground && !b.s.ground) {
          const between = (NEARBY[a.s.from] ?? []).find((n) => n.slug === b.s.to)
          if (between) {
            ground.push(between.ground)
            groundRu.push(between.groundRu)
          }
        }
        const near = [a.s.ground, b.s.ground].filter((g): g is NonNullable<typeof g> => !!g)
        const nearby = near.filter((g, i) => near.findIndex((x) => x.place === g.place) === i).map((g) => ({ place: g.place, placeRu: g.placeRu, text: g.text, textRu: g.textRu }))
        opts.push({ price, currency: a.o.currency, out: a.o, back: b.o, separate: true, openJaw, ground, groundRu, meets: !misses.length, misses, named: !a.s.ground && !b.s.ground, ...(nearby.length ? { nearby } : {}) })
      }
    }
  }
  opts.sort((x, y) => Number(y.meets) - Number(x.meets) || x.price - y.price)
  // one line per outbound flight and price: "the same out, another return at the same price" is noise
  const shown = new Set<string>()
  return opts.filter((o) => {
    const k = `${key(o.out)}|${o.price}|${o.meets}`
    if (shown.has(k)) return false
    shown.add(k)
    return true
  })
}

export type FlightResult = {
  trip: Trip
  options: TripOption[]
  /** One-way offers (a trip without a return date). */
  oneWay: FlightOffer[]
  searched: PlannedSearch[]
  blocked: BlockedSite[]
  checkedAt: number
}

/** Opens one Kiwi page, presses "Load more" up to `more` times, and reads every offer. */
export async function readKiwi(deps: BrowseDeps, s: PlannedSearch, more = 2): Promise<FlightOffer[]> {
  return withSite(deps, s.url, { waitFor: '[data-test="ResultCardWrapper"], [data-test="NoResultsWrapper"]', waitMs: 35_000 }, async (w) => {
    let page = await w.extract(kiwiExtract)
    for (let i = 0; i < more && page.more && !deps.signal?.aborted; i++) {
      const before = page.offers.length
      const r = await w.act({ kind: 'clickText', text: 'Load more' }, 12_000)
      if (!r.ok) break
      page = await w.extract(kiwiExtract)
      if (page.offers.length <= before) break
    }
    return toOffers(page.offers, s.url, s.label)
  })
}

/** Runs every planned search (two windows at a time) and builds the trips. */
export async function searchFlights(deps: BrowseDeps, t: Trip, lang: 'en' | 'ru', parallel = 2): Promise<FlightResult> {
  const plan = planSearches(t)
  const found: Array<{ s: PlannedSearch; offers: FlightOffer[] }> = []
  const queue = [...plan]
  const blockedSites = new Map<string, { why: string; url: string }>()
  await Promise.all(
    Array.from({ length: Math.min(parallel, queue.length) }, async () => {
      for (let s = queue.shift(); s && !deps.signal?.aborted; s = queue.shift()) {
        if (blockedSites.has(KIWI)) return
        deps.trace.sent(KIWI, s.label, s.url)
        try {
          const offers = await readKiwi(deps, s)
          found.push({ s, offers })
          deps.trace.add('checked', `${offers.length} offers: ${s.label}`, KIWI, s.url)
        } catch (e) {
          if (e instanceof Blocked) {
            blockedSites.set(KIWI, { why: e.why, url: e.url ?? s.url })
            deps.trace.add('blocked', e.why, KIWI, s.url)
          } else deps.trace.add('note', `could not read: ${String((e as Error)?.message ?? e).slice(0, 120)}`, KIWI, s.url)
        }
      }
    })
  )
  const options = buildOptions(found, t, lang)
  for (const o of options.slice(0, 40)) {
    if (!o.meets) deps.trace.add('rejected', `${o.price} ${o.currency}: ${o.misses.join('; ')} — ${legsText(o.out, lang)}${o.back ? ` + ${legsText(o.back, lang)}` : ''}`, KIWI)
  }
  // the same flight read on the cheapest-first and the fastest-first page is one fare
  const owSeen = new Set<string>()
  const oneWay = t.back
    ? []
    : found
        .flatMap((f) => (f.s.ground ? f.offers.map((o) => ({ ...o, nearby: { place: f.s.ground!.place, placeRu: f.s.ground!.placeRu, text: f.s.ground!.text, textRu: f.s.ground!.textRu } })) : f.offers))
        .sort((a, b) => a.price - b.price)
        .filter((o) => {
          const k = o.legs.map((l) => `${l.from}${l.dep}${l.to}${l.arr}`).join('|') + o.price
          if (owSeen.has(k)) return false
          owSeen.add(k)
          return true
        })
  return { trip: t, options, oneWay, searched: plan, blocked: [...blockedSites].map(([site, b]) => ({ site, why: b.why, url: b.url })), checkedAt: deps.now() }
}

// ---- a region, a country or "anywhere" as the destination

/** Countries of Europe as Kiwi's addresses write them (the last part of "barcelona-spain"). */
export const EUROPE = [
  'albania', 'andorra', 'austria', 'belarus', 'belgium', 'bosnia-and-herzegovina', 'bulgaria', 'croatia', 'cyprus', 'czechia',
  'czech-republic', 'denmark', 'estonia', 'finland', 'france', 'germany', 'greece', 'hungary', 'iceland', 'ireland', 'italy',
  'kosovo', 'latvia', 'liechtenstein', 'lithuania', 'luxembourg', 'malta', 'moldova', 'monaco', 'montenegro', 'netherlands',
  'north-macedonia', 'norway', 'poland', 'portugal', 'romania', 'russia', 'san-marino', 'serbia', 'slovakia', 'slovenia',
  'spain', 'sweden', 'switzerland', 'turkey', 'ukraine', 'united-kingdom',
]

/** A country as the last part of Kiwi's place addresses ("Bosnia and Herzegovina" -> "bosnia-and-herzegovina"). */
export const countrySlug = (country: string): string => norm(country).replace(/\s+/g, '-')

/** The country part of a Kiwi place address, when it is one of `countries` ("barcelona-spain" -> "spain"). */
export function countryOfSlug(slug: string, countries: string[] = EUROPE): string | undefined {
  return countries.filter((c) => slug === c || slug.endsWith(`-${c}`)).sort((a, b) => b.length - a.length)[0]
}

/**
 * The destinations a Kiwi "anywhere" (or country) page links to, each with its price (runs in the page). Kiwi's
 * destination cards link to the search for that place; no other markup of theirs is assumed.
 */
export function kiwiDestinationsExtract(doc: Document): { items: Array<{ slug: string; date: string; text: string; price: string; name: string; href: string }> } {
  const clean = (s: unknown) =>
    String(s == null ? '' : s)
      .replace(/[​-‏⁠﻿]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  const PRICE = /(?:€|\$|£|₽)\s?\d[\d\s.,]*|\d[\d\s.,]*\s?(?:€|\$|£|₽|EUR|USD|GBP|RUB)/
  // the card's words with a space between its parts ("Barcelona" "Spain" "from 45 €" are separate blocks)
  const words = (el: Element): string => {
    const out: string[] = []
    const walk = (n: Node) => {
      if (n.nodeType === 3) out.push(n.nodeValue || '')
      else if (n.nodeType === 1 && !/^(SCRIPT|STYLE|SVG)$/i.test((n as Element).tagName)) n.childNodes.forEach(walk)
    }
    walk(el)
    return clean(out.join(' '))
  }
  const items: Array<{ slug: string; date: string; text: string; price: string; name: string; href: string }> = []
  for (const a of Array.from(doc.querySelectorAll('a[href*="/search/results/"]'))) {
    const m = /\/search\/results\/([^/?#]+)\/([^/?#]+)(?:\/(\d{4}-\d{2}-\d{2}))?/.exec(a.getAttribute('href') || '')
    if (!m || m[2] === 'anywhere' || m[2] === 'europe') continue
    let card: Element | null = a
    for (let i = 0; i < 4 && card && !PRICE.test(words(card)); i++) card = card.parentElement
    if (!card) continue
    const t = words(card)
    const pm = PRICE.exec(t)
    if (!pm || t.length > 300) continue
    // the grid's card names its place ("Barcelona, Spain"); other cards: their words, read by the caller
    const named = card.querySelector('[data-test="PictureCard-Destination"]')
    items.push({ slug: m[2], date: m[3] || '', text: t.slice(0, 160), price: clean(pm[0]), name: named ? words(named).replace(/\s+,/g, ',') : '', href: (a.getAttribute('href') || '').split(/[?#]/)[0].replace(/\/$/, '') })
  }
  return { items }
}

/** One destination with its lowest price found on Kiwi for one day (a region or "anywhere" search). */
export type Destination = { slug?: string; name: string; country?: string; price: number; currency: string; date?: string; url: string; from: string; carriers: string[]; /** Departure and arrival time, when a result card shows them. */ dep?: string; arr?: string }

export type AnywhereSearch = {
  from: KiwiPlace[]
  /** 'anywhere', or a country's address part ("italy"). */
  to: string
  days: string[]
  back?: string
  currency?: string
  /** Keep only destinations in these countries (a region: Europe), when the page says the country. */
  countries?: string[]
  maxPrice?: number
}

const titleOf = (slug: string) => slug.split('-')[0].replace(/^\p{L}/u, (c) => c.toUpperCase())

/** Reads one "anywhere" page: result cards (destination = where the first leg lands) and destination cards. */
export async function readAnywhere(deps: BrowseDeps, url: string, from: KiwiPlace, day: string): Promise<Destination[]> {
  return withSite(deps, url, { waitFor: '[data-test="PictureCard"], [data-test="NoMoreResults"], [data-test="ResultCardWrapper"], [data-test="NoResultsWrapper"]', waitMs: 35_000 }, async (w) => {
    const cards = await w.extract(kiwiExtract)
    const links = await w.extract(kiwiDestinationsExtract)
    const out: Destination[] = []
    for (const o of toOffers(cards.offers, url, 'anywhere')) {
      const leg = o.legs[0]
      if (!leg?.to) continue
      out.push({ name: leg.to, price: o.price, currency: o.currency, date: leg.depAt?.slice(0, 10) || day, url, from: leg.from || from.name, carriers: leg.carriers, ...(leg.dep ? { dep: leg.dep } : {}), ...(o.legs[o.legs.length - 1]?.arr ? { arr: o.legs[o.legs.length - 1].arr } : {}) })
    }
    for (const x of links.items) {
      const digits = x.price.replace(/[^\d]/g, '')
      if (!digits) continue
      const cur = /€|EUR/.test(x.price) ? 'EUR' : /\$|USD/.test(x.price) ? 'USD' : /£|GBP/.test(x.price) ? 'GBP' : /₽|RUB/.test(x.price) ? 'RUB' : 'EUR'
      const words = x.name || x.text.replace(x.price, '').replace(/\b(tickets|from|od|от|ab|dès|desde)\b/gi, '').trim()
      // the card's own search (its dates: one way or the round trip asked), else the one-way search for the day
      const own = /^\/[a-z]{2}\/search\/results\//.test(x.href) ? `https://www.kiwi.com${x.href}` : ''
      out.push({ slug: x.slug, name: words.slice(0, 60) || titleOf(x.slug), price: Number(digits), currency: cur, date: x.date || day, url: own || `https://www.kiwi.com/en/search/results/${from.slug}/${x.slug}/${x.date || day}/no-return`, from: from.name, carriers: [] })
    }
    return out
  })
}

/**
 * A region, a country or "anywhere" as the destination (owner's "any European city"): Kiwi's anywhere page for each
 * starting place and day; each destination with its lowest price is one result, the region's countries only.
 */
export async function searchAnywhere(deps: BrowseDeps, a: AnywhereSearch, parallel = 2): Promise<{ destinations: Destination[]; searched: string[]; blocked: string[]; dropped: { region: number; price: number } }> {
  const plan: Array<{ url: string; from: KiwiPlace; day: string }> = []
  // every start's first day before anyone's second (12-25 it8: "from Dubrovnik or Tivat" read Dubrovnik's days first)
  for (const day of a.days.slice(0, 5)) {
    for (const f of a.from) plan.push({ url: kiwiTilesUrl(f.slug, a.to, day, a.back, a.currency), from: f, day })
  }
  const found: Destination[] = []
  const blocked: string[] = []
  const queue = [...plan]
  await Promise.all(
    Array.from({ length: Math.min(parallel, queue.length) }, async () => {
      for (let s = queue.shift(); s && !deps.signal?.aborted; s = queue.shift()) {
        if (blocked.length) return
        deps.trace.sent(KIWI, `${s.from.name} → ${a.to === 'anywhere' ? 'anywhere' : a.to}, ${s.day}${a.back ? ` – ${a.back}` : ', one way'}`, s.url)
        try {
          const got = await readAnywhere(deps, s.url, s.from, s.day)
          found.push(...got)
          deps.trace.add('checked', `${got.length} destinations: ${s.from.name}, ${s.day}`, KIWI, s.url)
        } catch (e) {
          if (e instanceof Blocked) {
            blocked.push(e.why)
            deps.trace.add('blocked', e.why, KIWI, s.url)
          } else deps.trace.add('note', `could not read: ${String((e as Error)?.message ?? e).slice(0, 120)}`, KIWI, s.url)
        }
      }
    })
  )
  const dropped = { region: 0, price: 0 }
  const best = new Map<string, Destination>()
  for (const d of found) {
    const country = d.slug ? countryOfSlug(d.slug, a.countries ?? EUROPE) : undefined
    if (a.countries && d.slug && !country) {
      dropped.region++
      continue
    }
    if (a.maxPrice && d.price > a.maxPrice) {
      dropped.price++
      continue
    }
    const k = `${d.from}|${(d.slug ?? d.name).toLowerCase()}|${d.date ?? ''}`
    const was = best.get(k)
    if (!was || d.price < was.price) best.set(k, { ...d, country })
  }
  return { destinations: [...best.values()].sort((x, y) => x.price - y.price), searched: plan.map((p) => p.url), blocked, dropped }
}

// ---- the answer

const dmy = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  return m ? `${m[3]}.${m[2]}` : iso
}

export function legText(l: FlightLeg, lang: 'en' | 'ru'): string {
  const stops = l.stops === 0 ? (lang === 'ru' ? 'прямой' : 'direct') : `${l.stops} ${lang === 'ru' ? (l.stops === 1 ? 'пересадка' : 'пересадки') : l.stops === 1 ? 'stop' : 'stops'}${l.via.length ? ` (${l.via.join(', ')})` : ''}`
  const plus = l.plusDays ? ` +${l.plusDays}` : ''
  const date = l.depAt ? `${dmy(l.depAt)} ` : ''
  return `${l.from}→${l.to} ${date}${l.dep}–${l.arr}${plus}, ${l.duration}, ${stops}${l.carriers.length ? `, ${l.carriers.join(' + ')}` : ''}`
}

const legsText = (o: FlightOffer, lang: 'en' | 'ru') => o.legs.map((l) => legText(l, lang)).join(' / ')

function optionLine(o: TripOption, i: number, lang: 'en' | 'ru'): string {
  const ru = lang === 'ru'
  const parts: string[] = []
  const cur = curSign(o.currency)
  if (!o.separate) {
    parts.push(`${i}. **${o.price} ${cur}** ${ru ? 'туда-обратно, один заказ' : 'round trip, one booking'}`)
    parts.push(`   - ${ru ? 'Туда' : 'Out'}: ${legText(o.out.legs[0], lang)}`)
    parts.push(`   - ${ru ? 'Обратно' : 'Back'}: ${legText(o.out.legs[1], lang)}`)
  } else {
    parts.push(`${i}. **${o.price} ${cur}** ${ru ? `два билета в одну сторону (${o.out.price} + ${o.back!.price})` : `two one-way tickets (${o.out.price} + ${o.back!.price})`}${o.openJaw ? (ru ? ', туда и обратно через разные аэропорты' : ', out and back via different airports') : ''}`)
    parts.push(`   - ${ru ? 'Туда' : 'Out'}: ${legText(o.out.legs[0], lang)} — [kiwi.com](${o.out.url})`)
    parts.push(`   - ${ru ? 'Обратно' : 'Back'}: ${legText(o.back!.legs[0], lang)} — [kiwi.com](${o.back!.url})`)
  }
  const notes: string[] = []
  const self = o.out.selfTransfer || o.back?.selfTransfer
  if (self) notes.push(ru ? 'самостоятельная пересадка (багаж и стыковку обеспечиваете сами)' : 'self-transfer (you re-check bags and make the connection yourself)')
  const seats = [o.out.seatsLeft, o.back?.seatsLeft].filter((x): x is number => typeof x === 'number')
  if (seats.length) notes.push(ru ? `осталось мест: ${Math.min(...seats)}` : `${Math.min(...seats)} seat(s) left at this price`)
  for (const g of ru ? o.groundRu : o.ground) notes.push(ru ? `наземный участок: ${g}` : `ground leg: ${g}`)
  if (!o.meets) notes.push((ru ? 'не подходит: ' : 'misses your limits: ') + o.misses.join('; '))
  if (notes.length) parts.push(`   - ${notes.join(' · ')}`)
  if (!o.separate) parts.push(`   - [${ru ? 'Открыть на kiwi.com' : 'Open on kiwi.com'}](${o.out.url})`)
  return parts.join('\n')
}

/** The concrete answer: the trips within the limits with prices and links, then the cheapest others, blocked sites. */
export function flightAnswer(r: FlightResult, lang: 'en' | 'ru'): string {
  const ru = lang === 'ru'
  const t = r.trip
  const time = new Date(r.checkedAt).toTimeString().slice(0, 5)
  const route = `${t.from.map((p) => (ru ? p.ru : p.name)).join(ru ? ' или ' : ' or ')} → ${t.to.map((p) => (ru ? p.ru : p.name)).join(ru ? ' или ' : ' or ')}`
  const dates = t.back ? `${dmy(t.out)} – ${dmy(t.back)}` : dmy(t.out)
  const limits = [
    t.maxMinutes ? (ru ? `до ${t.maxMinutes / 60} ч в одну сторону` : `max ${t.maxMinutes / 60} h each way`) : '',
    t.maxPrice ? (ru ? `до ${t.maxPrice} ${curSign(t.currency)}` : `max ${t.maxPrice} ${curSign(t.currency)}`) : '',
  ].filter(Boolean)
  const lines: string[] = [
    `**${route}, ${dates}**${limits.length ? ` (${limits.join(', ')})` : ''} — ${ru ? `проверено на kiwi.com в ${time}, цены могут меняться` : `checked on kiwi.com at ${time}; prices change`}`,
    '',
  ]
  if (!t.back) {
    const ok = r.oneWay.filter((o) => !judge([legMinutes(o)], o.price, t, lang).length)
    const list = (ok.length ? ok : r.oneWay).slice(0, 5)
    if (!ok.length && r.oneWay.length) lines.push(ru ? 'В ваши условия ничего не попало; самые дешёвые варианты:' : 'Nothing meets your limits; the cheapest offers:')
    list.forEach((o, i) => lines.push(`${i + 1}. **${o.price} ${curSign(o.currency)}** ${legsText(o, lang)}${o.selfTransfer ? (ru ? ' · самостоятельная пересадка' : ' · self-transfer') : ''} — [kiwi.com](${o.url})`))
  } else {
    const meets = r.options.filter((o) => o.meets)
    const named = meets.filter((o) => o.named)
    const nearby = meets.filter((o) => !o.named)
    const others = r.options.filter((o) => !o.meets)
    const flyMinutes = (o: TripOption) => Math.max(...[o.out, o.back].filter(Boolean).flatMap((x) => x!.legs.map((l) => l.minutes)))
    if (named.length) {
      lines.push(ru ? `**Из названных аэропортов, в ваших условиях (${named.length}), самые дешёвые:**` : `**From the airports you named, within your limits (${named.length}), cheapest first:**`)
      named.slice(0, 3).forEach((o, i) => lines.push(optionLine(o, i + 1, lang)))
      const fastest = [...named].sort((a, b) => flyMinutes(a) - flyMinutes(b) || a.price - b.price)[0]
      if (fastest && !named.slice(0, 3).includes(fastest)) lines.push(ru ? '\n**Самый быстрый из них:**' : '\n**Fastest of them:**', optionLine(fastest, 1, lang))
    } else if (meets.length) {
      lines.push(ru ? '**Из названных аэропортов в ваши условия ничего не попало.**' : '**Nothing from the airports you named meets your limits.**')
      // the closest from the named airports: the shortest flying time, then the price
      const closest = others.filter((o) => o.named).sort((a, b) => flyMinutes(a) - flyMinutes(b) || a.price - b.price)[0]
      if (closest) lines.push(ru ? 'Ближе всего к условиям оттуда:' : 'The closest from there:', optionLine(closest, 1, lang))
    }
    const cheaperNearby = nearby.filter((o) => !named.length || o.price < named[0].price)
    if (cheaperNearby.length) {
      lines.push('', ru ? `**${named.length ? 'Дешевле' : 'Варианты'} через соседние аэропорты (с наземным участком):**` : `**${named.length ? 'Cheaper' : 'Options'} via nearby airports (with a ground leg):**`)
      cheaperNearby.slice(0, named.length ? 2 : 4).forEach((o, i) => lines.push(optionLine(o, i + 1, lang)))
    }
    if (!meets.length && r.options.length) lines.push(ru ? '**В ваши условия ничего не попало.** Ближайшие варианты:' : '**Nothing meets your limits.** The closest options:')
    const best = meets[0]?.price
    const cheaperOthers = others.filter((o) => best === undefined || o.price < best)
    if (cheaperOthers.length) {
      if (meets.length) lines.push('', ru ? '**Дешевле, но вне ваших условий:**' : '**Cheaper, but outside your limits:**')
      cheaperOthers.slice(0, meets.length ? 1 : 4).forEach((o, i) => lines.push(optionLine(o, i + 1, lang)))
    }
  }
  if (!r.options.length && !r.oneWay.length) {
    lines.push(ru ? 'На kiwi.com для этих дат предложений не нашлось.' : 'kiwi.com showed no offers for these dates.')
  }
  if (r.blocked.length) lines.push('', ...blockedLines(r.blocked, lang))
  lines.push('', ru ? '_Kiwi показывает по 3 предложения на странице до «Load more»; я нажимал его и искал каждую сторону отдельно. Бронирование — на kiwi.com или у авиакомпании._' : '_Kiwi shows 3 offers per page before "Load more"; I pressed it and also searched each leg one way. Book on kiwi.com or with the airline._')
  return lines.join('\n')
}
