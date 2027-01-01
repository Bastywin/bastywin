/**
 * Conditions the code checks itself, not the model: a price limit, a range of dates and the ends of a trip.
 *
 * Why (owner 12-24, his own task "tickets from Dubrovnik or Tivat on December 26th through December 30th to any
 * European city under 100 euro", 2 hours, 1 result): the small model answered each condition with yes/no per page and
 * threw away real flights as "not flight" and "not under 100 euro" (Dubrovnik-Zagreb on Kayak 9 times, Air Montenegro
 * routes), split the range into two dates that every result had to meet, and kept a $700-800 forum post. A top agent
 * reads the price and the date off the offer and compares them; numbers and dates are the code's job.
 */

import { kiwiPlace } from '../../browse/recipes/kiwi'
import { parseDates } from '../../browse/dates'
import { stationCities } from '../../browse/stations'
import { isCountry } from '../leads/places'
import { namesPlace } from './place'

export type PriceLimit = { max: number; cur: string }
/** Month-day bounds, "MM-DD"; a range over the New Year has from > to. */
export type DateRange = { from: string; to: string; text: string }
/** A trip's ends as the request writes them; `to` empty = anywhere. */
export type Trip = { from: string[]; to: string[] }
/** A condition that names a particular thing ("used Toyota RAV4", "Bosch", "205/55 R16"): the words an offer must name. */
export type Named = { cond: string; tokens: string[] }
/** A size the request asks for: a tyre size ("205/55 R16" = [205, 55, 16]) or a number with its unit ("шириной 45 см"). */
export type Spec = { cond: string; unit: string; values: number[]; dim?: string }
/** Who the thing is for, when the request says it: "взрослый велосипед" is no children's bike. */
export type Audience = { cond: string; who: 'adult' | 'child'; wheels?: boolean }
/** New or used, when the request asks for one of them only ("куплю б/у iPhone", "a brand new RAV4"). */
export type State = { want: 'used' | 'new' }
export type Quantity = { cond: string; n: number }
export type Duration = { cond: string; max: number }
export type Mode = { cond: string; want: 'air' | 'rail' | 'bus' }
/** The one train or flight a request names («на поезд 130Х», "flight DP 6843"), its number as code compares it. */
export type Vehicle = { cond: string; code: string }
export type Near = { cond: string; place: string; metro?: number; states?: string[] }
/** Private people asked for («от частных лиц», "by owner"): who offers it, by the ad's own mark or words. */
export type Seller = { cond: string }
export type Checks = { price?: PriceLimit; dates?: DateRange; back?: DateRange; trip?: Trip; yearMin?: number; named?: Named[]; specs?: Spec[]; audience?: Audience; state?: State; quantity?: Quantity; duration?: Duration; mode?: Mode; vehicle?: Vehicle; near?: Near; seller?: Seller }
export type Verdict = 'yes' | 'no' | 'unknown'

const MONTHS: Array<[number, RegExp]> = [
  [1, /^(?:jan(?:uary)?|январ\p{L}*|янв)$/iu],
  [2, /^(?:feb(?:ruary)?|феврал\p{L}*|фев)$/iu],
  [3, /^(?:mar(?:ch)?|март\p{L}*|мар)$/iu],
  [4, /^(?:apr(?:il)?|апрел\p{L}*|апр)$/iu],
  [5, /^(?:may|ма[йяе])$/iu],
  [6, /^(?:jun(?:e)?|июн\p{L}*)$/iu],
  [7, /^(?:jul(?:y)?|июл\p{L}*)$/iu],
  [8, /^(?:aug(?:ust)?|август\p{L}*|авг)$/iu],
  [9, /^(?:sep(?:t(?:ember)?)?|сентябр\p{L}*|сен)$/iu],
  [10, /^(?:oct(?:ober)?|октябр\p{L}*|окт)$/iu],
  [11, /^(?:nov(?:ember)?|ноябр\p{L}*|ноя)$/iu],
  [12, /^(?:dec(?:ember)?|декабр\p{L}*|дек)$/iu],
]
const MONTH_WORD = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|январ\\p{L}*|феврал\\p{L}*|март\\p{L}*|апрел\\p{L}*|ма[йяе]|июн\\p{L}*|июл\\p{L}*|август\\p{L}*|сентябр\\p{L}*|октябр\\p{L}*|ноябр\\p{L}*|декабр\\p{L}*|янв|фев|мар|апр|авг|сен|окт|ноя|дек)\\.?'
const DAY = '(\\d{1,2})(?:st|nd|rd|th|-?(?:го|е|ое))?'
const TO = '\\s*(?:through|thru|to|until|till|and|or|-|–|—|по|до|или|и)\\s*'

function monthOf(word: string): number | undefined {
  const w = word.replace(/\.$/, '')
  return MONTHS.find(([, re]) => re.test(w))?.[0]
}

const md = (m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : undefined)

const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const RU_MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']

/** "12-26" -> "December 26" / "26 декабря". */
export function dayText(mmdd: string, ru: boolean): string {
  const [m, d] = mmdd.split('-').map(Number)
  return ru ? `${d} ${RU_MONTHS[m - 1]}` : `${EN_MONTHS[m - 1]} ${d}`
}

function rangeText(from: string, to: string, ru: boolean): string {
  if (from === to) return dayText(from, ru)
  const [fm, fd] = from.split('-').map(Number)
  const [tm, td] = to.split('-').map(Number)
  if (fm === tm) return ru ? `${fd}–${td} ${RU_MONTHS[fm - 1]}` : `${EN_MONTHS[fm - 1]} ${fd}–${td}`
  return `${dayText(from, ru)} – ${dayText(to, ru)}`
}

/**
 * The dates a request asks for, as one range: "December 26th through December 30th", "Jan 26 - 30", "с 26 по 30
 * декабря", "26-30 декабря", "between Dec 26 and Jan 3", or one day ("January 10", "10 января", "10.01").
 */
export function requestDates(text: string): DateRange | undefined {
  const t = text.replace(/ /g, ' ')
  const ru = /[А-Яа-яЁё]/.test(t)
  const done = (from?: string, to?: string) => (from && to ? { from, to, text: rangeText(from, to, ru) } : undefined)
  let m: RegExpMatchArray | null
  // Month D through Month D / Month D - D
  if ((m = t.match(new RegExp(`${MONTH_WORD}\\s+${DAY}(?:,?\\s*20\\d\\d)?${TO}(?:${MONTH_WORD}\\s+)?${DAY}`, 'iu')))) {
    const m1 = monthOf(m[1])!
    const m2 = m[3] ? monthOf(m[3])! : m1
    return done(md(m1, +m[2]), md(m2, +m[4]))
  }
  // (с) D (Month) по/- D Month
  if ((m = t.match(new RegExp(`(?:^|[^\\d])${DAY}(?:\\s+(?:of\\s+)?${MONTH_WORD})?${TO}${DAY}\\s+(?:of\\s+)?${MONTH_WORD}`, 'iu')))) {
    const m2 = monthOf(m[4])!
    const m1 = m[2] ? monthOf(m[2])! : m2
    return done(md(m1, +m[1]), md(m2, +m[3]))
  }
  // DD.MM - DD.MM
  if ((m = t.match(/(?:^|[^\d])(\d{1,2})\.(\d{1,2})(?:\.\d{2,4})?\s*(?:-|–|—|по|до|to)\s*(\d{1,2})\.(\d{1,2})(?!\d)/))) {
    return done(md(+m[2], +m[1]), md(+m[4], +m[3]))
  }
  const one = datesIn(t)
  return one.length ? done(one[0], one[0]) : undefined
}

/**
 * A trip's day the request names by a word, not a date: «на эту пятницу», "next Saturday", «завтра», «через 2 дня»
 * (browse/dates.ts parseDates, which also picks the trip's sites). 12-30 real-app phone run 8: «билеты на поезд из
 * Москвы в Казань на эту пятницу» was searched on train sites, but no date was a condition: 19 trains from a route page
 * with no date on it («Выбрать дату») were listed as meeting every condition.
 */
export function dayByWord(text: string, today: Date): DateRange | undefined {
  const out = parseDates(text, today).out
  if (!out) return undefined
  const mmdd = out.slice(5)
  return { from: mmdd, to: mmdd, text: rangeText(mmdd, mmdd, /[А-Яа-яЁё]/.test(text)) }
}

// the return of a trip as a request writes it: "coming back on December 31", "returning Jan 3", "обратно 30 или 31 декабря"
const BACK_AT = /(?:coming back|come back|fly(?:ing)? back|returning|return(?:\s+flight)?|back)\s+(?:on\s+|by\s+|from\s+\p{Lu}[\p{L}-]*\s+on\s+)?([^.;]*)|(?:обратно|назад|вернуться|возвращ\p{L}*)\s+([^.;]*)/iu

/**
 * The days of a trip's return, when the request asks for one ("going on December 27 or 28, and coming back on
 * December 31 or January 1"): the way back is searched and judged on these days (it7 12-25: only outbound fares were
 * looked for in a round trip, and fares home were dropped as the wrong way).
 */
export function requestBack(description: string): DateRange | undefined {
  const m = description.match(BACK_AT)
  const part = m ? (m[1] ?? m[2] ?? '') : ''
  return part && datesIn(part).length ? requestDates(part) : undefined
}

/** The way back of a return trip: the trip the other way, judged on the days of the return. */
export function backChecks(c: Checks | undefined): Checks | undefined {
  if (!c?.trip?.to.length || !c.back) return undefined
  return { ...c, trip: { from: c.trip.to, to: c.trip.from }, dates: c.back }
}

/** An offer whose own words make it the way back of a return trip: the trip the other way, never this way. */
export function isBack(c: Checks | undefined, texts: string[]): boolean {
  const b = backChecks(c)
  if (!b) return false
  return texts.some((t) => checkTrip(b.trip!, t) === 'yes') && !texts.some((t) => checkTrip(b.trip!, t) === 'no')
}

/** Every day a text names, as "MM-DD": "Fri Jan 22", "27 Dec", "27 декабря", "2026-12-27", "27.12.2026", "12/27". */
export function datesIn(text: string): string[] {
  const t = text.replace(/ /g, ' ')
  const out: string[] = []
  const add = (v?: string) => v && !out.includes(v) && out.push(v)
  for (const m of t.matchAll(new RegExp(`(?<![\\p{L}])${MONTH_WORD}\\s+${DAY}(?![\\d:])`, 'giu'))) add(md(monthOf(m[1])!, +m[2]))
  for (const m of t.matchAll(new RegExp(`(?<![\\d])${DAY}\\s+(?:of\\s+)?${MONTH_WORD}(?![\\p{L}])`, 'giu'))) add(md(monthOf(m[2])!, +m[1]))
  // days listed before their month ("31 декабря, 1, 2, 3, 4 января", "1 и 2 января", "1–4 января", "5, 6 and 7 Jan"):
  // each day, not only the one next to the month (phone run 9 12-30: train 130Х «Отправление 31 декабря, 1, 2, 3, 4
  // января» was listed as «не 1 января» for a Friday that was 1 January)
  for (const m of t.matchAll(new RegExp(`(?<![\\d.,:\\p{L}])(\\d{1,2}(?:\\s*(?:,|и|and|&|-|–|—)\\s*\\d{1,2})+)\\s+(?:of\\s+)?${MONTH_WORD}(?![\\p{L}])`, 'giu'))) {
    const month = monthOf(m[2])!
    const parts = m[1].split(/\s*(,|и|and|&|-|–|—)\s*/i)
    for (let i = 0; i < parts.length; i += 2) {
      const d = +parts[i]
      const dash = /^[-–—]$/.test(parts[i + 1] ?? '')
      const next = +(parts[i + 2] ?? 0)
      // a short span ("1–4 января") is every day in it; a longer one is a season, left to seasonCovers
      if (dash && next > d && next - d <= 14) for (let k = d; k < next; k++) add(md(month, k))
      else add(md(month, d))
    }
  }
  for (const m of t.matchAll(/(?<!\d)(20\d\d)-(\d{1,2})-(\d{1,2})(?!\d)/g)) add(md(+m[2], +m[3]))
  // "27.12" but not a price ("€12.05", "12.05 EUR") or a time ("at 10.30" has no month 30); a sentence's full stop may
  // follow (12-31 phone run 32: aviakassa «Прямой рейс на 20.01.2027.» had no date, so it stayed a close fare for 2 January)
  for (const m of t.matchAll(/(?<![\d.,$€£])(\d{1,2})\.(\d{1,2})(?:\.(?:20)?\d\d)?(?!\d|[.,]\d)(?!\s?(?:€|\$|£|eur|usd|gbp|руб|₽|р\.))/gi)) add(md(+m[2], +m[1]))
  for (const m of t.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(?:20)?\d\d)?(?![\d/])/g)) {
    // 12/27 (US) or 27/12: the number above 12 is the day
    const a = +m[1]
    const b = +m[2]
    add(a > 12 ? md(b, a) : md(a, b))
  }
  return out
}

// «… 31 декабря, 1, 2, 3, 4 января и в др. дни», "… and other days": the days a schedule runs
const RUNS_TAIL = /\s*,?\s*(?:и|and)\s+(?:в\s+|on\s+)?(?:др\.?|други[ех]|other)\s+(?:дн\p{L}*|days?)/iu
/**
 * The asked days are only among the days a train runs ("… и в др. дни"), and the text's own day, the one its price is
 * for, is another (rasp.ru: «31 дек, чт … 31 декабря, 1, 2, 3, 4 января и в др. дни») or none at all (12-31 phone run 31:
 * rasp.ru's undated route page, «Поезд 130Х — от 1 810 ₽ (Купе) · Отправление 31 декабря, 1, 2, 3, 4 января и в др. дни»,
 * was listed as the Friday fare).
 */
export function runsOnlyOn(text: string, r: DateRange): boolean {
  const tail = RUNS_TAIL.exec(text)
  if (!tail) return false
  const before = text.slice(0, tail.index)
  const list = new RegExp(`(?:\\d{1,2}\\s+${MONTH_WORD}\\s*,\\s*)?\\d{1,2}(?:\\s*(?:,|и|and|–|-)\\s*\\d{1,2})*\\s+${MONTH_WORD}\\.?$`, 'iu').exec(before.slice(-160))
  if (!list) return false
  const runs = datesIn(list[0])
  const own = datesIn(before.slice(0, before.length - list[0].length) + text.slice(tail.index + tail[0].length))
  return runs.some((d) => inRange(d, r)) && !own.some((d) => inRange(d, r))
}

export function inRange(mmdd: string, r: DateRange): boolean {
  return r.from <= r.to ? mmdd >= r.from && mmdd <= r.to : mmdd >= r.from || mmdd <= r.to
}

/**
 * A date condition against what an offer says: a day in the range, only other days, or no day at all. Days the text
 * excepts are no days it runs (12-31 phone run 21: «СК ФПК 232М — от 1 891 ₽ · ежедневно с 26.12 по 11.01, кроме 27.12,
 * 29.12, 01.01» was listed as fitting 1 January).
 */
export function checkDates(r: DateRange, ...texts: string[]): Verdict {
  for (const t of texts) {
    const { kept: rest, excepted } = exceptedDays(t)
    if (excepted.length && askedDaysOf(r).every((d) => excepted.includes(d))) return 'no'
    // a trip's arrival is not its day (12-31 phone run 21: onetwotrip «1 янв 20:40 11 ч 20 мин 2 янв 08:00» left on
    // Friday and was listed as a Saturday train)
    const kept = withoutArrival(rest)
    const days = datesIn(kept)
    const parity = parityVerdict(kept, r)
    if (!days.length) {
      if (parity) return parity
      continue
    }
    if (days.some((d) => inRange(d, r) && !excepted.includes(d))) return 'yes'
    // «по чётным с 26.12» (12-31 phone run 21: 286М runs on even days, judged not on 2 January)
    if (parity) return parity
    // a season that covers the days asked ("Nonstop on 3/30 to 12/31"): no date of its own, so not another date
    return seasonCovers(kept, r) ? 'unknown' : 'no'
  }
  return 'unknown'
}

const ROW_DAY = `(?:\\d{1,2}\\s+${MONTH_WORD}|${MONTH_WORD}\\s+\\d{1,2}(?!\\d)|\\d{1,2}[./]\\d{1,2}(?:[./]\\d{2,4})?)`
const ROW_TIME = '\\d{1,2}:\\d{2}'
// the time on the way («11 ч 20 мин», "11h 20m", «45 мин»): with it, or an arrow, the second day is the arrival
const ROW_SPAN = '(?:\\d{1,2}\\s*(?:ч|h)\\p{L}*\\.?(?:\\s*\\d{1,2}\\s*(?:мин|м|m)\\p{L}*\\.?)?|\\d{1,2}\\s*(?:мин|m)\\p{L}*\\.?)'
/** «1 янв 20:40 11 ч 20 мин 2 янв 08:00»: departure day and time, the time on the way, arrival day and time. */
const DEP_ARR = new RegExp(`(?<dep>${ROW_DAY}\\s*,?\\s*${ROW_TIME})(?<span>\\s*(?:→|—|–|-)?\\s*${ROW_SPAN}\\s*(?:→|—|–|-)?\\s*|\\s*(?:→|—|–)\\s*)${ROW_DAY}(?<arr>\\s*,?\\s*${ROW_TIME})`, 'giu')

/** The text without the arrival days of departure-arrival rows. */
export function withoutArrival(text: string): string {
  return text.replace(DEP_ARR, (...a: unknown[]) => {
    const g = a[a.length - 1] as { dep: string; span: string; arr: string }
    return `${g.dep}${g.span}${g.arr}`
  })
}

/** A departure-arrival row's two times («1 янв 20:40 11 ч 20 мин 2 янв 08:00» -> 20:40, 08:00). */
export function depArrTimes(text: string): { dep: string; arr: string } | undefined {
  const g = new RegExp(DEP_ARR.source, 'iu').exec(text)?.groups
  const time = (t?: string) => t?.match(/\d{1,2}:\d{2}/g)?.pop()
  const dep = time(g?.dep)
  const arr = time(g?.arr)
  return dep && arr ? { dep, arr } : undefined
}

const PARITY = /(?<![\p{L}])по\s+(не)?ч[её]тным(?:\s+(?:числам|дням|датам))?/iu

/**
 * Runs on even or odd days («по чётным с 26.12 по 10.01»), against one asked day: the other parity is a no; the same
 * one is a yes within the start and end it says (a start more than half a year back is taken as last year's).
 */
function parityVerdict(text: string, r: DateRange): Verdict | undefined {
  const m = PARITY.exec(text)
  if (!m || r.from !== r.to) return undefined
  const day = Number(r.from.slice(3))
  if ((day % 2 === 0) === Boolean(m[1])) return 'no'
  const tail = text.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 40)
  const start = /(?<![\p{L}])с\s+(\S+(?:\s+\p{L}+)?)/iu.exec(tail)
  const end = /(?<![\p{L}])(?:по|до)\s+(\S+(?:\s+\p{L}+)?)/iu.exec(tail)
  const ordinal = (mmdd: string) => (Number(mmdd.slice(0, 2)) - 1) * 31 + Number(mmdd.slice(3))
  const after = (a: string, b: string) => (ordinal(b) - ordinal(a) + 372) % 372 <= 186
  const from = start ? datesIn(start[1])[0] : undefined
  const to = end ? datesIn(end[1])[0] : undefined
  if (from && !after(from, r.from)) return 'no'
  if (to && !after(r.from, to)) return 'no'
  return 'yes'
}

// «кроме 27.12, 29.12, 01.01», «за исключением 1 января», «не курсирует 1 января», "except Jan 1", "no service on 1/1"
const EXCEPT = /(?<![\p{L}])(?:кроме|за\s+исключением|не\s+(?:курсирует|ходит|летает|отправляется)|except(?:\s+on)?|excluding|no\s+(?:service|trains?|flights?|departures?)\s+on)\s*:?\s*/giu

/** The days a text excepts, and the text without those parts. */
export function exceptedDays(text: string): { kept: string; excepted: string[] } {
  const excepted: string[] = []
  let kept = ''
  let at = 0
  for (const m of text.matchAll(EXCEPT)) {
    const start = (m.index ?? 0) + m[0].length
    // the excepted days run to the clause's end: «кроме 27.12, 29.12, 01.01 · Плацкарт» or «…; в другие дни»
    const end = text.slice(start).search(/[;()·]|\.(?!\d)|\s—\s/)
    const part = text.slice(start, end < 0 ? text.length : start + end)
    for (const d of datesIn(part)) if (!excepted.includes(d)) excepted.push(d)
    kept += text.slice(at, m.index ?? 0)
    at = start + part.length
  }
  return { kept: kept + text.slice(at), excepted }
}

/** Every day of a range (at most 62), as MM-DD. */
function askedDaysOf(r: DateRange): string[] {
  const out: string[] = []
  const [fm, fd] = r.from.split('-').map(Number)
  const day = new Date(Date.UTC(2001, fm - 1, fd))
  for (let i = 0; i < 62; i++) {
    const mmdd = `${String(day.getUTCMonth() + 1).padStart(2, '0')}-${String(day.getUTCDate()).padStart(2, '0')}`
    out.push(mmdd)
    if (mmdd === r.to) break
    day.setUTCDate(day.getUTCDate() + 1)
  }
  return out
}

const DAY_TOKEN = '(?:\\d{1,2}[./]\\d{1,2}(?:[./]\\d{2,4})?|[A-Za-z]{3,9}\\.?\\s\\d{1,2}|\\d{1,2}\\s[A-Za-zА-Яа-яЁё]{3,9})'
const SEASON = new RegExp(`(${DAY_TOKEN})\\s*(?:to|through|thru|until|till|–|—|-|по|до)\\s*(${DAY_TOKEN})`, 'giu')
/** Two days written as a period of two weeks or more that holds the first day asked. */
function seasonCovers(text: string, r: DateRange): boolean {
  const day = (mmdd: string) => {
    const [m, d] = mmdd.split('-').map(Number)
    return (m - 1) * 31 + d
  }
  for (const m of text.matchAll(SEASON)) {
    const a = datesIn(m[1])[0]
    const b = datesIn(m[2])[0]
    if (!a || !b) continue
    const span = (day(b) - day(a) + 372) % 372
    if (span < 14) continue
    if (inRange(r.from, { from: a, to: b, text: '' })) return true
  }
  return false
}

const CURRENCIES: Array<[string, RegExp]> = [
  ['EUR', /€|\beur\b|\beuros?\b|евро/i],
  ['USD', /\$|\busd\b|\bdollars?\b|доллар/i],
  ['GBP', /£|\bgbp\b|\bpounds?\b|фунт/i],
  ['RUB', /₽|\brub\b|руб|(?<![\p{L}])р\.|(?<![\p{L}])т\.?р\.?(?![\p{L}])/iu],
  ['KZT', /₸|тенге|\bkzt\b/i],
  ['BYN', /\bbyn\b|бел\.?\s?руб/i],
]
/** Rough euros per unit, only to tell "under 100 euro" from "$700" (a limit is a filter, not an invoice). */
const IN_EUR: Record<string, number> = { EUR: 1, USD: 0.92, GBP: 1.17, RUB: 0.0105, KZT: 0.0018, BYN: 0.28 }

export function currencyOf(text: string): string {
  // BYN before RUB: "бел. руб" names both
  const byn = CURRENCIES.find(([c]) => c === 'BYN')![1]
  if (byn.test(text)) return 'BYN'
  return CURRENCIES.find(([, re]) => re.test(text))?.[0] ?? ''
}

const LIMIT_WORD =
  '(?:under|below|less than|up to|at most|max(?:imum)?|cheaper than|no more than|not more than|within|до|дешевле|не дороже|не более|не больше|меньше|максимум|в пределах)'
const AMOUNT = '([$€£]?\\s?\\d[\\d\\s.,]*\\d|[$€£]?\\s?\\d)\\s*(k|тыс\\.?|тысяч\\p{L}*|т\\.?р\\.?)?'
const NOT_MONEY = /^\s*(?:hours?|hrs?|h\b|minutes?|mins?|km|miles?|kg|years?|yrs?|days?|nights?|stops?|час\p{L}*|ч\b|мин\p{L}*|км|кг|лет|год\p{L}*|дн\p{L}*|ноч\p{L}*|пересад\p{L}*|см|cm|mm|мм|"|inch)/iu

/**
 * A price limit a text states: "under 100 euro", "below $22,000", "до 7000₽", "дешевле 30 тысяч рублей", "не дороже
 * 200 евро". A number without money ("under 5 hours", "до 10 км") is no price; neither is a bare number unless the
 * text speaks of price or budget.
 */
export function priceLimit(text: string): PriceLimit | undefined {
  const t = text.replace(/ /g, ' ')
  const re = new RegExp(`(?<![\\p{L}])${LIMIT_WORD}\\s*${AMOUNT}`, 'giu')
  for (const m of t.matchAll(re)) {
    const after = t.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 24)
    if (NOT_MONEY.test(after)) continue
    const window = `${m[1]} ${after.slice(0, 12)}`
    const cur = currencyOf(window) || currencyOf(m[0])
    if (!cur && !/price|cost|budget|fare|цен|стоим|бюджет|руб|евро|доллар/i.test(t)) continue
    let n = priceAmount(m[1])
    if (!Number.isFinite(n) || n <= 0) continue
    if (m[2]) n *= 1000
    else if (/^\s*(?:k\b|тыс|тысяч)/i.test(after)) n *= 1000
    return { max: n, cur }
  }
  return undefined
}

/** "22,000" -> 22000, "1 500" -> 1500, "99.90" -> 99.9. */
function priceAmount(s: string): number {
  let n = s.replace(/[$€£\s]/g, '')
  if (/,\d{3}(?!\d)/.test(n) && !/,\d{1,2}$/.test(n)) n = n.replace(/,/g, '')
  else n = n.replace(',', '.')
  if ((n.match(/\./g) ?? []).length > 1) n = n.replace(/\./g, '')
  return Number.parseFloat(n)
}

/** The first price in a text and its money, for comparing with a limit. */
export function priceIn(text: string): { amount: number; cur: string } | undefined {
  const t = text.replace(/[  ]/g, ' ')
  const m =
    t.match(/([$€£])\s?(\d[\d\s.,]*\d|\d)/) ??
    t.match(/(\d[\d\s.,]*\d|\d)\s?(₽|руб\p{L}*\.?|р\.|rub\b|usd\b|eur\b|euros?\b|евро|€|\$|£|тенге|₸|byn\b|долл\p{L}*)/iu)
  if (!m) return undefined
  const num = /\d/.test(m[1]) ? m[1] : m[2]
  const sym = /\d/.test(m[1]) ? m[2] : m[1]
  const amount = priceAmount(num)
  return Number.isFinite(amount) && amount > 0 ? { amount, cur: currencyOf(sym) } : undefined
}

/** A price against a limit; money the limit does not name is the limit's money. */
/**
 * Prices added up in one money: the first price's, or `cur` (a fare out in US$ and one home in € make one trip).
 * Rough, as the limits are: undefined when a price is not one code reads, or its money is unknown.
 */
export function moneyTotal(values: string[], cur?: string): { amount: number; cur: string } | undefined {
  const ps = values.map(priceIn)
  if (!ps.length || ps.some((x) => !x || !IN_EUR[x.cur])) return undefined
  const to = cur && IN_EUR[cur] ? cur : ps[0]!.cur
  const eur = ps.reduce((n, x) => n + x!.amount * IN_EUR[x!.cur], 0)
  return { amount: eur / IN_EUR[to], cur: to }
}

export function checkPrice(limit: PriceLimit, ...texts: string[]): Verdict {
  // a range is a page of many ("Used 2019 Toyota RAV4 for Sale Near Denver — $8,999 - $40,000", it8 12-25: first of
  // the fits under $22,000): within the limit only if its top is
  const range = texts[0]?.match(/(\d[\d\s.,]*\d|\d)\s*(?:[$€£₽]|руб\.?|eur|usd)?\s*(?:-|–|—|to|до)\s*(?:[$€£₽]|от)?\s*(\d[\d\s.,]*\d|\d)/iu)
  if (range) {
    const [lo, hi] = [priceAmount(range[1]), priceAmount(range[2])]
    if (Number.isFinite(lo) && Number.isFinite(hi) && hi > lo && lo <= limit.max && hi > limit.max) return 'unknown'
  }
  for (const [i, t] of texts.entries()) {
    // the first text is the price fact itself: a bare number there ("25,893") is in the limit's money
    const bare = i === 0 && t && /^\s*(?:от|from)?\s*\d[\d\s.,]*\s*$/i.test(t) ? priceAmount(t.replace(/^\D+/, '')) : NaN
    const p = t ? (priceIn(t) ?? (Number.isFinite(bare) && bare > 0 ? { amount: bare, cur: '' } : undefined)) : undefined
    if (!p) continue
    const from = p.cur || limit.cur
    const to = limit.cur || p.cur
    const eur = (v: number, c: string) => (c && IN_EUR[c] ? v * IN_EUR[c] : v)
    const price = from && to && from !== to ? eur(p.amount, from) : p.amount
    const max = from && to && from !== to ? eur(limit.max, to) : limit.max
    return price <= max ? 'yes' : 'no'
  }
  return 'unknown'
}

/**
 * A price that is the asked limit itself and is written nowhere on the page the model read: the request said back, not
 * the offer's price (it15 12-30 en-used-rav4: three listings whose note said "Price: Not specified" or "Price: N/A" had
 * "$22,000" for "under $22,000", one of them a buyer's review). A price at the limit the page shows stays.
 */
export function limitEchoed(value: string, limit: PriceLimit | undefined, page: string): boolean {
  if (!limit || !Number.isInteger(limit.max) || !value.trim()) return false
  const bare = /^\s*(?:от|from)?\s*\d[\d\s.,]*\s*$/i.test(value) ? priceAmount(value.replace(/^\D+/, '')) : NaN
  const p = priceIn(value) ?? (Number.isFinite(bare) ? { amount: bare, cur: '' } : undefined)
  if (!p || p.amount !== limit.max) return false
  // written any way: "22,000", "22 000", "22000", "22.000"
  const digits = String(limit.max).split('').join('[\\s.,\\u00a0\\u202f]?')
  return !new RegExp(`(?<!\\d)${digits}(?!\\d)`).test(page)
}

/** A condition that is the price limit itself ("under 100 euro", "до 7000 ₽"). */
export function isPriceCond(cond: string): boolean {
  return Boolean(priceLimit(cond))
}

/**
 * The request's price limit as a plan writes it without the money ("до 30 000" for "до 30 000 рублей"). Not seen as
 * the price, it was checked as a name with "30" and "000" in it (it5 12-24: 28 iPhones skipped as "not до 30 000").
 */
export function samePrice(cond: string, price?: PriceLimit): boolean {
  if (isPriceCond(cond)) return true
  if (!price) return false
  const m = cond.replace(/\u00a0/g, ' ').match(new RegExp(`(?<![\\p{L}])${LIMIT_WORD}\\s*${AMOUNT}`, 'iu'))
  if (!m) return false
  const n = priceAmount(m[1]) * (m[2] ? 1000 : 1)
  return n === price.max
}

const TRAVEL = /(?:авиа|билет|рейс|перел[её]т|пере[её]зд|поезд|самол[её]т|автобус|электрич|добрат|доехат|долетет|улетет|лететь|ехать|поездк|путешеств|трансфер|такси|маршрут|отправл|вылет)|\b(?:fly|flights?|flying|tickets?|trains?|bus(?:es)?|travel\w*|trips?|routes?|transfer|fares?|drive|driving|ride|get|getting|go|going|ferry|journey)\b/i
const ANY = /^(?:any(?:\s|$)|anywhere|everywhere|somewhere|wherever|all\s|европ|любо|куда угодно|куда-нибудь|везде)/i
const SPLIT = /\s+(?:or|и|или|and)\s+|\s*[/,]\s*/i

/**
 * The ends of a trip as the request writes them: "from Dubrovnik or Tivat to any European city" = from Dubrovnik,
 * Tivat; to anywhere. "из Москвы в Казань" = из Москвы; в Казань. A place written with its preposition's case stays as
 * written ("Дубровника"): searches read "из Дубровника", and places are compared by word stems.
 */
export function requestTrip(text: string): Trip | undefined {
  const t = text.replace(/\s+/g, ' ')
  const stop = '(?=\\s+(?:on|in|for|between|during|under|below|that|which|with|at|by|departing|leaving|around|before|after|next|this|within|cheaper|no more|до\\s+\\d|на|с|по|за|дешевле|подешевле|не|чтобы|в\\s+период|в\\s+пределах)(?:\\s|$)|[.,;:?!(]|\\s[—–]\\s|$)'
  const en = t.match(new RegExp(`\\bfrom\\s+(.+?)\\s+to\\s+(.+?)${stop}`, 'i'))
  const ru = t.match(new RegExp(`(?:^|\\s)из\\s+(.+?)\\s+(?:в|во|до|на)\\s+(.+?)${stop}`, 'i'))
  const m = en ?? ru ?? dashTrip(t)
  if (!m) return undefined
  // "комплект из 4 штук, можно б/у, в Новосибирске", "диван из натуральной кожи в Казани": "из" is "of", no trip
  // (it5 12-24: a tyre search read as a trip from "4 штук" and "можно б" to Новосибирск). A trip starts at a place
  // written with a capital, or the request says it travels.
  if (/^\s*\d/.test(m[1])) return undefined
  if (!TRAVEL.test(t) && !/^\s*(?:the\s+)?[A-ZА-ЯЁ]/.test(m[1])) return undefined
  const ends = (s: string) =>
    s
      .split(SPLIT)
      .map((x) => x.replace(/^(?:the|a|an)\s+/i, '').replace(/(?:^|\s+)\d.*$/, '').trim())
      .filter((x) => x && /\p{L}{2,}/u.test(x) && !/^(?:можно|нужн|хочу|please)/i.test(x))
  // "from Dubrovnik or Tivat on days December 26th through December 30th to ...": the start ends at its first other word
  const start = m[1].split(/\s+(?:on|in|for|between|during|at|by|departing|leaving|around|before|after|next|this|within|under|below|на|с|по|за|до)(?:\s|$)/i)[0]
  const from = ends(start).filter((x) => !ANY.test(x))
  const to = ANY.test(m[2].trim()) ? [] : ends(m[2]).filter((x) => !ANY.test(x))
  return from.length ? { from: from.slice(0, 4), to: to.slice(0, 4) } : undefined
}

/**
 * "билет на самолёт Москва — Казань", "flight New York - Miami": a route written as two places with a dash right after
 * a travel word (ru-tickets-watch, it1 12-24: the trip was not read, so other routes' fares were kept).
 */
function dashTrip(t: string): [string, string, string] | undefined {
  const place = '([A-ZА-ЯЁ][\\p{L}.]+(?:[ -][A-ZА-ЯЁ][\\p{L}.]+)?)'
  const re = new RegExp(
    `(?:авиабилет|билет|самол[её]т|поезд|рейс|перел[её]т|автобус|flights?|tickets?|trains?|bus(?:es)?|fares?)\\p{L}*(?:\\s+[\\p{Ll}]+){0,3}?\\s+${place}\\s*(?:-|–|—|→|->)\\s*${place}`,
    'u'
  )
  const m = t.match(re)
  if (!m || NOT_PLACE.test(m[1]) || NOT_PLACE.test(m[2])) return undefined
  return [m[0], m[1], m[2]]
}

const stems = (place: string) =>
  place
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2)
    .map((w) => w.slice(0, 5))

/** Where in a text a place is named (by its words' stems), or -1. */
function placeAt(low: string, place: string): number {
  const ws = stems(place)
  if (!ws.length) return -1
  const at = ws.map((w) => low.search(new RegExp(`(?<![\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u')))
  return at.every((i) => i >= 0) ? Math.min(...at) : -1
}

/** Whether a text names a trip's place by its word stems, in any case form («из Москвы» names «Москва Казанский вокзал»). */
export const namesTripPlace = (place: string, text: string): boolean => placeAt(text.toLowerCase(), place) >= 0

/**
 * Whether an offer's own words fit the trip: 'yes' when it names a start (and an end, if the trip has ends) with the
 * start first; 'no' when it names a place of the trip only the wrong way round ("London - Dubrovnik", "to Dubrovnik")
 * or a start and another end; 'unknown' when it names none of them.
 */
export function checkTrip(trip: Trip, text: string): Verdict {
  // a route written in codes is exact: the wrong way, or to another end, whatever names come with it ("SVO→LED")
  const coded = codeTrip(trip, text)
  if (coded === 'no') return 'no'
  const named = checkTripNames(trip, text)
  return named === 'unknown' ? coded : named
}

function checkTripNames(trip: Trip, text: string): Verdict {
  // «Казанский вокзал» is in Moscow, not Kazan (browse/stations.ts); codes are found in the same text, at the same places
  const placed = stationCities(text)
  const low = placed.toLowerCase()
  // a place by its words, or by its airports' codes ("Ferno [VA] (MXP)", "Orio al Serio (BGY)" for Milan on a schedule
  // page that never writes "Milan": it6 12-24 dropped 10 of exa.ai's 11 Dubrovnik-Milan itineraries as other routes)
  // a link's route in transliterated names («Kazan→Moskva», routeInUrl): a place by its first Latin letters, only there
  // (in a page's words «perm» would be in "permit")
  const linkRoute = /^[A-Za-z-]{3,}→[A-Za-z-]{3,}$/.test(text)
  const at = (p: string) => {
    const i = placeAt(low, p)
    const c = codeAt(placed, codesOf(p))
    const l = latin(p).slice(0, 4)
    const t = linkRoute && l.length === 4 ? low.split('→').findIndex((w) => w.startsWith(l)) : -1
    const found = [i, c, t < 0 ? -1 : t === 0 ? 0 : low.indexOf('→') + 1].filter((x) => x >= 0)
    return found.length ? Math.min(...found) : -1
  }
  const starts = trip.from.map(at).filter((i) => i >= 0)
  const ends = trip.to.map(at).filter((i) => i >= 0)
  // none of the trip's places, but a route of its own ("Flight Hartford - Florida", "Boston to Fort Lauderdale")
  if (!starts.length && !ends.length) return otherRoute(text) ? 'no' : 'unknown'
  // only the end ("Авиабилеты в Казань", a location "Казань"): from somewhere else only if it names another start
  if (!starts.length) return otherRoute(text) || /(?:\bfrom|(?:^|\s)из)\s+[A-ZА-ЯЁ]/u.test(text) ? 'no' : 'unknown'
  const s = Math.min(...starts)
  // "to Dubrovnik", "в Дубровник", "→ Dubrovnik": the start is where the offer goes, not where it leaves
  const before = low.slice(Math.max(0, s - 6), s)
  if (/(?:\bto|→|->|\bв|\bво|\bдо)\s*$/.test(before) && !/(?:from|из)\s*$/.test(before)) return 'no'
  if (ends.length && Math.min(...ends) < s && !/(?:from|из)\s*$/.test(before)) return 'no'
  // the start and some other end ("Москва — Санкт-Петербург" for Москва → Казань): another route
  if (!ends.length && trip.to.length && otherRoute(text)) return 'no'
  return 'yes'
}

/** A known place's name in the other alphabet («Москвы» → Moscow, Москва; Dubrovnik → Дубровник); none for others. */
function otherNames(place: string): string[] {
  const k = kiwiPlace(place.split(',')[0].trim())
  return k.codes.length ? [k.name, k.ru].filter((n) => n && n.toLowerCase() !== place.toLowerCase()) : []
}

/** City codes that cover all of a city's airports (aviasales' "MOW", Kayak's "LON"). */
const METRO: Record<string, string> = {
  'moscow-russia': 'MOW',
  'london-united-kingdom': 'LON',
  'milan-italy': 'MIL',
  'rome-italy': 'ROM',
  'paris-france': 'PAR',
  'new-york-city-new-york-united-states': 'NYC',
  'berlin-germany': 'BER',
  'istanbul-turkey': 'IST',
  'venice-italy': 'VCE',
  'dubai-united-arab-emirates': 'DXB',
  'miami-florida-united-states': 'MIA',
  'saint-petersburg-russia': 'LED',
}
/** The airport and city codes of a place the app knows ("Москвы", "Dubrovnik", "Tivat"); none for others. */
function codesOf(place: string): string[] {
  const k = kiwiPlace(place.split(',')[0].trim())
  return k.codes.length ? [...k.codes, ...(METRO[k.slug] ? [METRO[k.slug]] : [])] : []
}
/** Where a text first writes one of these airport codes as a code of its own ("(MXP)", "MXP 19:50"), or -1. */
function codeAt(text: string, codes: string[]): number {
  if (!codes.length) return -1
  const m = text.match(new RegExp(`(?<![A-Za-z])(?:${codes.join('|')})(?![A-Za-z])`))
  return m?.index ?? -1
}
/**
 * The text names where the trip goes: an end's name in any alphabet or one of its airport codes; a trip "anywhere"
 * always. Why (it13 12-27 dbv-milan): "closest" fares were a Tivat tour agency's 45 € excursion, a 119 € Air Serbia
 * page and a Croatian news story on Ryanair's January sales, none of them to Milan.
 */
export function namesTripEnd(trip: Trip, text: string): boolean {
  if (!trip.to.length) return true
  if (trip.to.some((t) => namesPlace(t, text))) return true
  return codeAt(text, trip.to.flatMap(codesOf)) >= 0
}
const NOT_CODE = /^(?:EUR|USD|GBP|RUB|BYN|CHF|PLN|CZK|HUF|TRY|AED|UAH|KZT|VAT|TAX|USA|RUS|CEO|FAQ|API|PDF|NEW|AND|THE|FOR|ONE|WAY|AM|PM)$/

/**
 * A route written in airport or city codes ("DBV→STN", "KZN - MOW", aviasales' "MOW1001KZN1"): 'yes' from a start
 * (to an end, if the trip has ends), 'no' the wrong way round or from a start to another end, else 'unknown'.
 * Why (it3 12-24): aviasales' Kazan → Moscow page (/routes/kzn/mow) was kept for "Москва — Казань", and a Kiwi row
 * "DBV→STN" counted as naming no place of the trip. A code of a place the app does not know proves nothing.
 */
export function codeTrip(trip: Trip, text: string): Verdict {
  const from = new Set(trip.from.flatMap(codesOf))
  const to = new Set(trip.to.flatMap(codesOf))
  if (!from.size && !to.size) return 'unknown'
  // "DBV→STN", "KZN - MOW", "MOW1001KZN1", and Ryanair's "Helsinki HEL Dubrovnik DBV" (a city between the codes)
  const re = /(?<![A-Za-z])([A-Z]{3})(?:\s*(?:→|->|–|—|-|\/|\bto\b)\s*|\d{4}|\s+(?:[A-Z][\p{L}.'-]+\s+){1,3})([A-Z]{3})(?![A-Za-z])/gu
  for (const m of text.matchAll(re)) {
    const [a, b] = [m[1], m[2]]
    if (NOT_CODE.test(a) || NOT_CODE.test(b) || a === b) continue
    if (to.has(a) && from.has(b)) return 'no'
    // arriving at the start is the wrong way, whatever the end (it6 12-24: "Helsinki HEL Dubrovnik DBV" kept as a
    // flight from Dubrovnik to any European city)
    if (from.has(b) && !from.has(a)) return 'no'
    if (!from.has(a)) continue
    if (!trip.to.length || to.has(b)) return 'yes'
    if (to.size && !from.has(b)) return 'no'
  }
  return 'unknown'
}

/** The route a link names in codes ("/routes/kzn/mow", "/flights/DBV-FCO", "/search/MOW1001KZN1"), as "KZN→MOW". */
export function routeInUrl(url: string): string {
  let path = ''
  try {
    path = decodeURIComponent(new URL(url).pathname)
  } catch {
    return ''
  }
  const segs = path.split('/').filter(Boolean)
  // a train or bus board's route page in transliterated names: tutu.ru's «/poezda/Kazan/Moskva/» is Kazan → Moscow
  // (12-31 phone run 30: a 128М row of that page was kept for the trip from Moscow)
  const board = segs.findIndex((x) => /^(?:poezda|elektrichki|avtobusy?)$/i.test(x))
  if (board >= 0 && /^[A-Za-z-]{3,}$/.test(segs[board + 1] ?? '') && /^[A-Za-z-]{3,}$/.test(segs[board + 2] ?? '')) return `${segs[board + 1]}→${segs[board + 2]}`
  for (let i = 0; i < segs.length; i++) {
    const one = segs[i].match(/^([a-z]{3})(?:[-_]|\d{4})([a-z]{3})\d*$/i)
    if (one) return `${one[1].toUpperCase()}→${one[2].toUpperCase()}`
    if (/^[a-z]{3}$/i.test(segs[i]) && /^[a-z]{3}$/i.test(segs[i + 1] ?? '')) return `${segs[i].toUpperCase()}→${segs[i + 1].toUpperCase()}`
  }
  // or in words: booking.com's "/me-tivat-to-gb-london.html", "/new-york-to-miami-flights" (it11 12-25: a "Tivat to
  // Milan €103" row linked the Tivat–London page); "city-to-city" is the site's own section, no route
  const name = (x: string) => x.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
  for (const seg of [...segs].reverse()) {
    const m = seg.replace(/\.html?$/i, '').match(/^(?:[a-z]{2}-)?([a-z]+(?:-[a-z]+){0,2}?)-to-(?:[a-z]{2}-)?([a-z]+(?:-[a-z]+){0,2})$/i)
    if (!m || m[1].toLowerCase() === m[2].toLowerCase() || /^(?:city|country|airport|region|anywhere|everywhere)$/i.test(m[1]) || /^(?:city|country|airport|region|anywhere|everywhere)$/i.test(m[2])) continue
    return `${name(m[1])}→${name(m[2])}`
  }
  return ''
}

const NOT_PLACE = /^(?:Airlines?|Airways|Air|Book|Booking|Flights?|Cheap|Deals?|Tickets?|Travel|Fares?|One|Way|Round|Trip|Return|Nonstop|Direct|Economy|Business|First|Class|From|Price|Prices|Sale|Search|Compare|Best|Top|Last|Minute|Авиабилеты|Билеты|Дешевые|Рейс|Рейсы|Цены|Купить)$/i
/** A text that names a route between two places ("Hartford - Florida", "Boston (BOS) to Fort Lauderdale", "Сочи — Казань"). */
export function otherRoute(text: string): boolean {
  const re = /([A-ZА-ЯЁ][\p{L}.]+(?:\s[A-ZА-ЯЁ][\p{L}.]+)?)\s*(?:\([A-Z]{3}\))?\s*(?:-|–|—|→|->|\bto\b)\s*([A-ZА-ЯЁ][\p{L}.]+(?:\s[A-ZА-ЯЁ][\p{L}.]+)?)/gu
  for (const m of text.matchAll(re)) {
    // a code ("JFK–MIA") may be the trip's own airport: only names written as words count
    const place = (w: string) => !NOT_PLACE.test(w) && !/^[A-Z]{2,4}$/.test(w)
    const a = m[1].split(/\s/).filter(place)
    const b = m[2].split(/\s/).filter(place)
    if (a.length && b.length) return true
  }
  return false
}

/** A condition that only names a trip's ends ("from Dubrovnik or Tivat", "to any European city"). */
export function isTripCond(cond: string, trip?: Trip): boolean {
  if (!trip) return false
  const low = cond.toLowerCase()
  // a place in either alphabet, for the places the app knows (12-30 phone run 13: the plan's «from Moscow to Kazan» for
  // «из Москвы в Казань» was not taken for the trip and was left to the model, in English, in a Russian report)
  const named = (p: string) => placeAt(low, p) >= 0 || otherNames(p).some((n) => placeAt(low, n) >= 0)
  // "маршрут: Москва — Казань", "route New York - Miami": a start and an end named together is the trip itself
  if (trip.to.length && trip.from.some(named) && trip.to.some(named)) return true
  // "arrival in Milan", "прилёт в Милан", "вылет из Тивата" name an end too (it6 12-24: "arrival in Milan" left to the model)
  if (/(?:^|\s)(?:from|to|in|at|из|в|во|до)\s/.test(` ${low}`) && [...trip.from, ...trip.to].some(named)) return true
  return ANY.test(low.replace(/^(?:to|в|до)\s+/, '')) && /city|cities|город|europe|европ|country|стран/i.test(low)
}

/** "2019 or newer", "от 2019 года", "не старше 2019": the earliest year a thing may be from. */
export function yearMin(text: string): number | undefined {
  const m =
    text.match(/(?<!\d)((?:19|20)\d\d)\s*(?:г\.?|года?)?\s*(?:or newer|or later|and newer|and up|or above|\+|и новее|и моложе|и позже)/i) ??
    text.match(/(?:newer than|later than|from|не старше|не ранее|от|с|после)\s*((?:19|20)\d\d)(?!\d)\s*(?:г\.?|года?|year|or newer)?/i)
  return m ? Number(m[1]) : undefined
}

export function isYearCond(cond: string, min?: number): boolean {
  return Boolean(min && cond.includes(String(min)) && yearMin(cond) === min)
}

/** The year a thing is from, by its own words ("2019 Toyota RAV4 LE", "Toyota RAV4 2021 г."). */
export function checkYear(min: number, ...texts: string[]): Verdict {
  for (const t of texts) {
    const y = t.match(/(?<![\d.,$€£])((?:19[5-9]|20[0-3])\d)(?![\d.,])/)
    if (y) return Number(y[1]) >= min ? 'yes' : 'no'
  }
  return 'unknown'
}

/**
 * The words of a condition that name a particular thing: a model or size with digits ("RAV4", "205/55", "R16", "45"),
 * a name the request writes with a capital (not its first word, not a place), Latin words in a Russian request.
 */
export function namedTokens(cond: string, description: string, places: string[] = []): string[] {
  const placeWords = new Set(places.flatMap((p) => p.toLowerCase().split(/[^\p{L}\p{N}]+/u)).filter(Boolean))
  const desc = description.replace(/^\s*\S+/, ' ')
  const ru = /[А-Яа-яЁё]/.test(description)
  const out: string[] = []
  const words = cond.split(/[\s,;()]+/).map((raw) => raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
  // a country or a market is a place ("export to US", "ship to the UK"): it7 12-25, every Spanish olive-oil producer on
  // a list failed "export to US" for not writing "US"
  const country = new Set<number>()
  for (let i = 0; i < words.length; i++)
    for (let n = 4; n >= 1; n--)
      if (i + n <= words.length && isCountry(words.slice(i, i + n).join(' '))) {
        for (let k = i; k < i + n; k++) country.add(k)
        break
      }
  for (const [i, w] of words.entries()) {
    if (!w || country.has(i) || placeWords.has(w.toLowerCase())) continue
    const digits = /\d/.test(w) && (/\p{L}/u.test(w) || /\d[/x×]\d/.test(w) || /^\d{2,3}$/.test(w))
    const asWritten = desc.match(new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu'))?.[0]
    const capital = asWritten && (/^[A-ZА-ЯЁ]/.test(asWritten) || (ru && /^[A-Za-z]/.test(asWritten)))
    if ((digits && asWritten) || (capital && w.length >= 2)) out.push(w)
  }
  return [...new Set(out)].slice(0, 4)
}

/** "205/55" -> a pattern for any 3/2-digit size, "RAV4" -> three letters and a digit. */
const shape = (tok: string) =>
  [...tok]
    .map((c) => (/\d/.test(c) ? '\\d' : /[A-Za-z]/.test(c) ? '[A-Za-z]' : /[А-Яа-яЁё]/.test(c) ? '[А-Яа-яЁё]' : c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')))
    .join('')
const has = (low: string, tok: string) => new RegExp(`(?<![\\p{L}\\p{N}])${tok.toLowerCase().replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(low)

/**
 * An offer against the thing the request names: all its words named = yes; another number in the place of one of them
 * (215/65 for 205/55, iPhone 12 for 13) or none of them and another make named instead (a Volkswagen Tiguan for a
 * Toyota RAV4, Kuppersberg for Bosch) = no; else unknown (a model code alone, "SMV4HVX33E 45 cm", may be the Bosch).
 */
export function checkNamed(tokens: string[], text: string): Verdict {
  if (!tokens.length || !text.trim()) return 'unknown'
  const low = text.toLowerCase()
  const present = tokens.filter((t) => has(low, t))
  if (present.length === tokens.length) return 'yes'
  for (const t of tokens) {
    if (present.includes(t) || !/\d/.test(t)) continue
    const other = text.match(new RegExp(`(?<![\\p{L}\\p{N}])${shape(t)}(?![\\p{L}\\p{N}])`, 'u'))
    if (other && other[0].toLowerCase() !== t.toLowerCase()) return 'no'
  }
  // the make named with another model after it ("2019 Toyota Sienna", "Toyota Corolla" for a Toyota RAV4; it3)
  const [make, model] = tokens
  if (model && /\p{L}/u.test(model) && present.includes(make) && !present.includes(model)) {
    const after = text.match(new RegExp(`(?<![\\p{L}\\p{N}])${make.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\s+([\\p{L}\\p{N}][\\p{L}\\p{N}-]*)`, 'iu'))?.[1]
    const next = (after ?? '').replace(/-/g, '').toLowerCase()
    const m = model.replace(/-/g, '').toLowerCase()
    if (next.length >= 3 && !m.startsWith(next) && !next.startsWith(m) && !MAKE_WORDS.test(next)) return 'no'
  }
  if (present.length) return 'unknown'
  // none of them: "no" when the offer names some other make (a Latin word with a capital, or a model with digits)
  const other = text.replace(/\b(?:19|20)\d\d\b/g, ' ').match(/(?<![\p{L}])[A-Z][A-Za-z]{2,}|(?<![\p{L}\p{N}])[A-Za-z]+\d+[A-Za-z\d]*/gu) ?? []
  const generic = /^(?:Used|New|For|Sale|The|And|With|Price|Buy|Best|Cheap|Car|Cars|Flight|Flights|Ticket|Tickets|Shop|Store|Online|Free|Auto|Motors?|Sales|Dealer|Inc|LLC|Ltd|Co)$/
  return other.some((w) => !generic.test(w)) ? 'no' : 'unknown'
}

/** Words that may follow a make without naming a model ("Toyota Certified", "Toyota of Denver"). */
const MAKE_WORDS = /^(?:certified|preowned|owned|used|new|dealer|dealership|motors?|sales|center|centre|financial|parts|service|hybrid|select|approved|vehicles?|cars?|suvs?|trucks?|inventory|for|and|the|with|from|near|in|of|price|market)$/i

/**
 * A part or an accessory named after the thing (it3: "2019-2024 Toyota Rav4 OEM floor mat $100", "Rack and Pinion"
 * kept as RAV4 cars): the offer's own name has a part word the request does not.
 */
// it6 12-24 en-bike-week: two helmets and a unicycle kept as adult bikes; it14 12-30 en-used-rav4: "Toyota RAV4 2020
// front (left and right) brake calipers — $100" among the cars
const PART =
  /(?<![\p{L}])(oem|floor\s*mats?|rack\s+and\s+pinion|bumpers?|headlights?|head\s*lamps?|tail\s*lights?|taillights?|side\s+mirrors?|grilles?|fenders?|hub\s*caps?|seat\s+covers?|roof\s+(?:rack|rails?|box)|cargo\s+(?:liner|mat|tray|cover|net)|(?:tow|trailer)\s+hitch|key\s*fob|for\s+parts|parts\s+only|parting\s+out|part\s+out|die-?cast|toy|чехл\p{L}*|чехол|коврик\p{L}*|запчаст\p{L}*|бампер\p{L}*|колпак\p{L}*|рейлинг\p{L}*|фаркоп\p{L}*|на\s+разбор|в\s+разбор\p{L}*|игрушк\p{L}*|миниатюр\p{L}*|сувенир\p{L}*|брелок\p{L}*|miniature|figurine|keychain|helmets?|bike\s+locks?|d-?locks?|(?:bike\s+|floor\s+)?pumps?|inner\s+tubes?|unicycles?|exercise\s+bikes?|stationary\s+bikes?|шлем\p{L}*|велозам\p{L}*|насос\p{L}*|камер[аы]\s+для|моноцикл\p{L}*|велотренаж\p{L}*|вело(?:компьютер|фонар|сумк|звон|корзин|перчат|кресл|багажник|чех|очк|форм|штан|камер|покрыш|руль|седл|подножк|крыл|фляг|держател|замок|стойк)\p{L}*|(?:фонар\p{L}*|звонок|сумк\p{L}*|корзин\p{L}*|кресл\p{L}*|багажник|крыль\p{L}*|подножк\p{L}*|держател\p{L}*|чех\p{L}*|камер\p{L}*|покрышк\p{L}*)\s+(?:на|для)\s+велосипед\p{L}*|(?:bike|cycle|cycling)\s+(?:computers?|lights?|bags?|baskets?|bells?|racks?|saddles?|pedals?|gloves?|mirrors?|stands?|covers?|shorts|jerseys?)|panniers?|kickstands?|(?:bike|bicycle|cycle|car|auto)\s+parts|spare\s+parts|spares|(?:brake\s+)?calipers?|brake\s+(?:pads?|rotors?|discs?|lines?|kits?)|rotors?|alternators?|radiators?|starters?\s+motors?|struts?|shock\s+absorbers?|control\s+arms?|wheel\s+bearings?|catalytic\s+converters?|wiper\s+blades?|windshields?|mud\s*flaps?|tonneau\s+covers?|running\s+boards?|суппорт\p{L}*|тормозн\p{L}*\s+(?:колодк|диск|суппорт)\p{L}*|амортизатор\p{L}*|радиатор\p{L}*|генератор\p{L}*|стартер\p{L}*|рычаг\p{L}*|ступиц\p{L}*|подшипник\p{L}*|глушител\p{L}*|катализатор\p{L}*|дворник\p{L}*|брызговик\p{L}*)(?![\p{L}])|(?<![\d:])1\s?:\s?(?:[5-9]|1[0-2]|16|18|20|24|32|35|36|43|48|64|72|87)(?!\d)/iu
// a component named first: "Цепь KMC X9 9ск 106 зв", "8 Pcs Disc Brake Pads for Mountain Bike" (it8 12-25: both the
// cheapest "bikes"); "Велосипед с дисковыми тормозами" names the bike first
const COMPONENT =
  /^(?:цеп[ьи]|кассет\p{L}*|звезд\p{L}*|втулк\p{L}*|тормоз\p{L}*|колодк\p{L}*|переключател\p{L}*|манетк\p{L}*|шатун\p{L}*|педал\p{L}*|руль|рул[яи]|вилк\p{L}*|обод\p{L}*|спиц\p{L}*|покрышк\p{L}*|седл\p{L}*|рам[аыу]|грипс\p{L}*|трос\p{L}*|шин[аыу]?|покрышк\p{L}*|камер[аыу]?|колес[аоу]?|колёс[аоу]?|багажник\p{L}*|крыл[оья]\p{L}*|фонар\p{L}*|насос\p{L}*|замок|замк[иа]|шлем\p{L}*|подножк\p{L}*|звонок|корзин\p{L}*|перчатк\p{L}*|chains?|cassettes?|sprockets?|hubs?|brakes?|brake|pads?|derailleurs?|shifters?|cranks?(?:sets?)?|pedals?|handlebars?|forks?|rims?|spokes?|tyres?|tires?|inner|tubes?|saddles?|frames?|grips?|cables?|disc|rotors?|bottom|wheelsets?)$/iu
function componentHead(name: string): string | undefined {
  const words = name
    .replace(/^\s*(?:\d+\s*(?:pcs|pc|шт\.?|x)?|(?:a\s+)?(?:pair|set)\s+of|комплект|набор|пара)\s+/i, '')
    .split(/[\s,/]+/)
    .slice(0, 2)
  return words.find((w) => COMPONENT.test(w.replace(/[^\p{L}]/gu, '')))
}

// a part or accessory named last, after the thing ("Carrera Hellcat 29 Large Mountain bike frame", "Bike Buddy Adult
// Rated Passenger Seat - For 14mm Axles": it8 12-25, both among adult bikes): the last word of the name's first part
const TAIL_PART =
  /^(?:frames?|seats?|saddles?|gloves?|helmets?|locks?|pumps?|lights?|racks?|bags?|stands?|mudguards?|bells?|baskets?|carriers?|trailers?|covers?|cases?|chargers?|cables?|tyres?|tires?|tubes?|pedals?|chains?|wheels?|grips?|brakes?|pads?|forks?|parts?|kits?|mounts?|holders?|bottles?|cages?)$/i
function tailPart(name: string): string | undefined {
  const words = name.split(/\s[-–—|]\s|,|\(/)[0].match(/\p{L}+/gu) ?? []
  const last = words.at(-1)
  // "bike with helmet" is a bike with something more
  if (words.length < 2 || !last || !TAIL_PART.test(last) || /^(?:with|and|plus|incl|including|inc)$/i.test(words.at(-2)!)) return undefined
  return last
}

// "Аккумулятор для велосипеда", "Lock for bike": a thing made for the asked one (it9 12-25: a battery among adult bikes)
function forPart(name: string, request: string): string | undefined {
  const m = name.match(/^([\p{L}-]+(?:\s+[\p{L}-]+)?)\s+(?:для|for(?:\s+(?:a|an|the|your))?)\s+([\p{L}-]+)/iu)
  if (!m) return undefined
  const low = request.toLowerCase().replace(/ё/g, 'е')
  const stem = (w: string) => w.toLowerCase().replace(/ё/g, 'е').slice(0, Math.max(4, Math.min(5, w.length - 1)))
  const first = m[1].split(/\s+/)[0]
  // the thing inside a longer word counts too: «Акб для электровелосипеда» for «велосипед» (it12 12-27: an e-bike
  // battery "met every condition" of a cheap bike)
  const thing = m[2].toLowerCase().replace(/ё/g, 'е')
  const named = low.includes(stem(m[2])) || (low.match(/\p{L}{5,}/gu) ?? []).some((w) => thing.includes(stem(w)))
  return named && !low.includes(stem(first)) ? m[1] : undefined
}

export function partName(name: string, request: string): string | undefined {
  const forThing = forPart(name, request)
  if (forThing) return forThing
  const head = componentHead(name) ?? tailPart(name)
  const same = (t: string) => t.toLowerCase().replace(/tire/g, 'tyre')
  if (head && !same(request).includes(same(head).replace(/[^\p{L}]/gu, '').slice(0, 4))) return head
  const m = name.match(PART)
  if (!m) return undefined
  const word = m[0].toLowerCase()
  const stem = word.replace(/\s+/g, ' ').slice(0, Math.max(4, Math.min(6, word.length)))
  return request.toLowerCase().includes(stem) ? undefined : m[0]
}

/**
 * A service around the thing, priced as the service: «Шиномонтаж AT шин: 300 ₽», "Offers 'Шиномонтаж 500 ₽'" among
 * winter tyres (it8 12-25: three tyre-fitting places "close" to a set of tyres at 300-750 ₽ "each"). The name starts
 * with the service, or the words just before the price name it; a request that asks for that service keeps it.
 */
const SERVICE = /(?<![\p{L}])(шиномонтаж\p{L}*|монтаж\p{L}*|балансировк\p{L}*|ремонт\p{L}*|установк\p{L}*|обслуживани\p{L}*|хранени\p{L}*|прокат\p{L}*|аренд\p{L}*|(?:tyre|tire)\s+fitting|fitting|repairs?|installation|servicing|storage|rental|hire)(?![\p{L}])/iu
export function serviceOffer(name: string, what: string, price: string, request: string): string | undefined {
  const head = name.trim().split(/\s+/).slice(0, 2).join(' ')
  const num = price.match(/\d[\d\s.,]*\d|\d/)?.[0] ?? ''
  const at = num ? what.indexOf(num) : -1
  const m = head.match(SERVICE) ?? (at > 0 ? what.slice(Math.max(0, at - 40), at).match(SERVICE) : null)
  if (!m) return undefined
  const stem = m[1].toLowerCase().slice(0, 5)
  return request.toLowerCase().includes(stem) ? undefined : m[1]
}

/**
 * A kind of place that sells a service, not the thing: "б/у шиномонтаж", "avto-сервис", "tyre fitting" among the kinds
 * of a plan for winter tyres (it8 12-25: two of its first four searches went to tyre-fitting places). A request that
 * asks for the service keeps it.
 */
export function serviceKind(kind: string, request: string): boolean {
  const m = kind.match(SERVICE) ?? kind.match(/(сервис\p{L}*|servic\p{L}*|мастерск\p{L}*|workshop)/iu)
  return !!m && !request.toLowerCase().includes(m[1].toLowerCase().slice(0, 5))
}

const UNITS: Array<[string, string]> = [
  ['cm', 'см|cm|сантиметр\\p{L}*'],
  ['mm', 'мм|mm|миллиметр\\p{L}*'],
  ['in', 'дюйм\\p{L}*|inch(?:es)?|″|"'],
  ['gb', 'гб|gb|гигабайт\\p{L}*'],
  ['tb', 'тб|tb|терабайт\\p{L}*'],
  ['l', 'л(?!\\.\\s?с)|литр\\p{L}*|liters?|litres?'],
]
const DIMS: Array<[string, RegExp]> = [
  ['w', /ширин\p{L}*|width|wide/iu],
  ['h', /высот\p{L}*|height|tall/iu],
  ['d', /глубин\p{L}*|depth|deep/iu],
  ['diag', /диагонал\p{L}*|diagonal|экран\p{L}*|screen/iu],
  ['len', /длин\p{L}*|length/iu],
]
// "205/55 R16", "205/55R16", and as ads write it: "205 55 16", "235/65/17" (it7 12-25: such sizes read as no size)
const TYRE = /(?<![\p{N}])(\d{3})\s*[/ ]\s*(\d{2})(?:\s*(?:Z?R|R\s?F?)\s?|\s*[/ ]\s*(?:Z?R\s?F?\s?)?)(\d{2})(?![\p{N}])/giu
const sizeRe = (alt: string) => new RegExp(`(?<![\\p{L}\\p{N}.,/])(\\d+(?:[.,]\\d+)?)\\s*-?\\s*(?:${alt})(?![\\p{L}])`, 'giu')
const num = (x: string) => Number(x.replace(',', '.'))

/** The dimension a size is of, by the word just before it ("шириной 45 см", "ширина: 44.8 см") or after ("45 cm wide"). */
function dimAt(text: string, start: number, end: number): { dim?: string; from: number } {
  const before = text.slice(Math.max(0, start - 22), start)
  let best: { dim?: string; from: number } = { from: start }
  for (const [d, re] of DIMS) {
    const all = [...before.matchAll(new RegExp(re.source, 'giu'))]
    const last = all[all.length - 1]
    if (last && last.index !== undefined) {
      const from = start - before.length + last.index
      if (best.dim === undefined || from > best.from) best = { dim: d, from }
    }
  }
  if (best.dim) return best
  const after = text.slice(end, end + 14)
  for (const [d, re] of DIMS) if (new RegExp(`^\\s*(?:в\\s+)?(?:${re.source})`, 'iu').test(after)) return { dim: d, from: start }
  return best
}

/**
 * The sizes a request asks for, each as the request writes it (it5 12-24: "шириной 45 см" was lost from a dishwasher
 * search and 60 cm models came back as fits; "205/55 R16" became "R16" and a 125/70R16 spare was recommended).
 */
export function requestSpecs(description: string): Spec[] {
  const t = description.replace(/\s+/g, ' ')
  const out: Spec[] = []
  for (const m of t.matchAll(TYRE)) out.push({ cond: m[0].trim(), unit: 'tyre', values: [num(m[1]), num(m[2]), num(m[3])] })
  // a price is no size, nor a count of things
  for (const [unit, alt] of UNITS) {
    for (const m of t.matchAll(sizeRe(alt))) {
      if (m.index === undefined) continue
      const { dim, from } = dimAt(t, m.index, m.index + m[0].length)
      out.push({ cond: t.slice(from, m.index + m[0].length).trim(), unit, values: [num(m[1])], ...(dim ? { dim } : {}) })
    }
  }
  return out.slice(0, 3)
}

/** Each size of a unit in a text with its dimension; "44.8x81.5x55 см" gives each number with no dimension, as a set. */
function sizesIn(text: string, unit: string): Array<{ v: number; dim?: string; set?: boolean }> {
  const t = text.replace(/\s+/g, ' ')
  if (unit === 'tyre') return []
  const alt = UNITS.find((u) => u[0] === unit)?.[1]
  if (!alt) return []
  const out: Array<{ v: number; dim?: string; set?: boolean }> = []
  for (const m of t.matchAll(new RegExp(`((?:\\d+(?:[.,]\\d+)?\\s*[xх×*]\\s*){1,2})(\\d+(?:[.,]\\d+)?)\\s*-?\\s*(?:${alt})(?![\\p{L}])`, 'giu'))) {
    for (const n of `${m[1]}${m[2]}`.split(/[xх×*]/)) out.push({ v: num(n.trim()), set: true })
  }
  const bare = t.replace(new RegExp(`(?:\\d+(?:[.,]\\d+)?\\s*[xх×*]\\s*){1,2}\\d+(?:[.,]\\d+)?\\s*-?\\s*(?:${alt})(?![\\p{L}])`, 'giu'), (x) => ' '.repeat(x.length))
  for (const m of bare.matchAll(sizeRe(alt))) {
    if (m.index === undefined) continue
    out.push({ v: num(m[1]), dim: dimAt(bare, m.index, m.index + m[0].length).dim })
  }
  return out
}

/**
 * An offer against a size the request asks for: the same size = yes (44.8 cm is 45 cm); only other sizes of that unit,
 * of the same dimension or of none named = no; a size of another dimension ("высота 85 см") or none at all = unknown.
 */
export function checkSpec(spec: Spec, text: string): Verdict {
  if (!text.trim()) return 'unknown'
  if (spec.unit === 'tyre') {
    const sizes = [...text.matchAll(TYRE)].map((m) => [num(m[1]), num(m[2]), num(m[3])])
    if (!sizes.length) return 'unknown'
    return sizes.some((s) => s.every((v, i) => v === spec.values[i])) ? 'yes' : 'no'
  }
  const want = spec.values[0]
  const near = (v: number) => Math.abs(v - want) <= Math.max(0.5, want * 0.03)
  const sizes = sizesIn(text, spec.unit).filter((s) => s.set || !spec.dim || !s.dim || s.dim === spec.dim)
  if (sizes.some((s) => near(s.v))) return 'yes'
  // a set of sizes ("60x85x55 см") does not say which is the width
  const plain = sizes.filter((s) => !s.set)
  return plain.length && (!spec.dim || plain.some((s) => s.dim === spec.dim) || plain.length === sizes.length) ? 'no' : 'unknown'
}

const CHILD = /(?<![\p{L}])(?:детск\p{L}*|для\s+дет\p{L}*|реб[её]н\p{L}*|подростк\p{L}*|малыш\p{L}*|kids?|child(?:ren)?(?:'s)?|junior|youth|teens?|teenagers?(?:'s?)?|toddlers?|boys?(?:'s?)?|girls?(?:'s?)?)(?![\p{L}])/iu
const ADULT = /(?<![\p{L}])(?:взросл\p{L}*|мужск\p{L}*|женск\p{L}*|adults?|men'?s|women'?s|unisex)(?![\p{L}])/iu
const ADULT_ASK = /(?<![\p{L}])(?:взросл\p{L}*|для\s+взросл\p{L}*|adults?|grown-?ups?)(?![\p{L}])/iu

/** "взрослый", "for adults", "детский", "for my son's ... kids": who the thing is for, when the request says so. */
export function requestAudience(description: string): Audience | undefined {
  const a = description.match(ADULT_ASK)
  const c = description.match(CHILD)
  const wheels = BIKE.test(description) ? { wheels: true } : {}
  if (a && !c) return { cond: a[0], who: 'adult', ...wheels }
  if (c && !a) return { cond: c[0], who: 'child', ...wheels }
  return undefined
}

const BIKE = /(?<![\p{L}])(?:велосипед\p{L}*|велик\p{L}*|bikes?|bicycles?|cycles?)(?![\p{L}])/iu
// a bike's wheels of 12-18 inches are a child's ("Шины новые 28 дюймов" is not one; a frame of 16" is an adult's size)
const KID_WHEEL = /(?<![\p{N}.,])(?:12|14|16|18)\s*(?:"|″|''|-?дюйм\p{L}*|-?inch(?:es)?|in(?![\p{L}]))/giu
function kidWheels(text: string): boolean {
  return [...text.matchAll(KID_WHEEL)].some((m) => !/(?:рам\p{L}*|frame|размер|size)\s*:?\s*$/iu.test(text.slice(Math.max(0, (m.index ?? 0) - 12), m.index)))
}

/**
 * An offer against who it is for (it5 12-24: an adult bike search kept children's bikes): its own words naming the other
 * audience only = no; naming this one = yes; neither = unknown (most adult bikes never say "adult").
 */
export function checkAudience(a: Audience, text: string): Verdict {
  const adult = ADULT.test(text)
  // NovaTrack Prime 16" listed as an adult bike (it8 12-25)
  const child = CHILD.test(text) || Boolean(a.wheels && !adult && kidWheels(text))
  if (a.who === 'adult') return adult ? 'yes' : child ? 'no' : 'unknown'
  return child ? 'yes' : adult ? 'no' : 'unknown'
}

const USED = /(?<![\p{L}])(?:б\s?\/\s?у|б\.у\.|бу|подержан\p{L}*|с пробегом|бывш\p{L}*\s+в\s+употреблении|used|pre-?owned|second-?hand|refurbished|восстановлен\p{L}*|как нов\p{L}*|like new|в (?:отличном|хорошем|идеальном) состоянии)(?![\p{L}])/iu
const NEW = /(?<![\p{L}])(?:нов(?:ый|ая|ое|ые|ую|ого)(?!\s+год)|brand[- ]new|new in box|sealed|запечатан\p{L}*|в упаковке)(?![\p{L}])|[(:]\s*new(?![\p{L}])/iu
/** A fact that is the road to a nearby airport (a1's Kiwi rows: "Podgorica (TGD): about 3 h by car or bus"). */
export const GROUND_FACT = /^(?:ground|ground leg|nearby(?: airport)?|наземн\p{L}*(?:\s+пут\p{L}*)?|ближн\p{L}* аэропорт)$/iu

/** A used thing by its own words ("ebay.co.uk · used", "б/у комплект"). */
export const isUsed = (text: string) => USED.test(text)
const USED_ASK = /(?<![\p{L}])(?:б\s?\/\s?у|подержан\p{L}*|с пробегом|used|pre-?owned|second-?hand)(?![\p{L}])/iu
const NEW_ASK = /(?<![\p{L}])(?:нов(?:ый|ая|ое|ые|ую)(?!\s+год)|brand[- ]new)(?![\p{L}])/iu

/**
 * New or used, when the request asks for one only: "можно б/у", "new or used" allow both and ask for neither.
 * `allowed` says whether the request only allows a word (prompts.allowedOnly).
 */
export function requestState(description: string, allowed: (word: string) => boolean = () => false): State | undefined {
  const u = description.match(USED_ASK)
  const n = description.match(NEW_ASK)
  if (u && n) return undefined
  if (u && !allowed(u[0])) return { want: 'used' }
  if (n && !allowed(n[0])) return { want: 'new' }
  return undefined
}

/** The condition that only says new or used ("б/у", "used", "новый"), not "used Toyota RAV4". */
export function isStateCond(cond: string): boolean {
  if (!USED.test(cond) && !NEW.test(cond) && !NEW_ASK.test(cond)) return false
  return !/\p{L}{2,}/u.test(cond.replace(new RegExp(USED.source, 'giu'), ' ').replace(new RegExp(NEW_ASK.source, 'giu'), ' ').replace(/(?<![\p{L}])(?:condition|состояни\p{L}*|only|только)(?![\p{L}])/giu, ' '))
}

/**
 * An offer against new or used, by its own words and facts (it5 12-24: new WB bikes "met" «б/у» on the model's
 * word). Refurbished and "like new" are used; a yes or a no only.
 */
export function checkState(s: State, text: string): Verdict {
  const used = USED.test(text)
  const neu = NEW.test(text)
  if (s.want === 'used') return used ? 'yes' : neu ? 'no' : 'unknown'
  return used ? 'no' : neu ? 'yes' : 'unknown'
}

// "комплект из 4 штук", "набор из 6", "4 шт", "set of 4", "4 pcs", "4-pack"
const QTY = /(?:комплект\p{L}*|набор\p{L}*)\s+(?:из\s+)?(\d{1,3})(?:\s*(?:штук\p{L}*|шт(?![\p{L}])\.?))?|(?<![\p{N}/.,])(\d{1,3})\s*(?:шт(?![\p{L}])\.?|штук\p{L}*)|set\s+of\s+(\d{1,3})|(?<![\p{N}/.,])(\d{1,3})\s*(?:pcs|pieces|-?pack)(?![\p{L}])/iu
const qtyOf = (m: RegExpMatchArray) => Number(m[1] ?? m[2] ?? m[3] ?? m[4])

/** How many the request wants in one go ("комплект из 4 штук", "set of 4"), when two or more. */
export function requestQuantity(description: string): Quantity | undefined {
  const m = description.match(QTY)
  if (!m || qtyOf(m) < 2) return undefined
  return { cond: m[0].trim(), n: qtyOf(m) }
}

/** The condition that says this count ("комплект из 4 штук", "4 шт"). */
export function isQtyCond(cond: string, q: Quantity): boolean {
  const m = cond.match(QTY)
  return Boolean(m && qtyOf(m) === q.n)
}

/**
 * An offer against the count asked for, by its own words (it6 12-24: every drom tyre was skipped as "not a set of 4"
 * on the model's word, the list filtered to sets of 4 included). The same count is a yes, another a no, none said is
 * unknown. A shop's stock ("в наличии 12 шт") and a price per piece ("за 1 шт") say nothing of the set.
 */
export function checkQuantity(q: Quantity, text: string): Verdict {
  // one piece is the price of a piece or a cart's count, never a set (it8 12-25: five 205/55 R16 tyres of a Novosibirsk
  // shop skipped as "not комплект из 4 штук"); a count followed by its stock ("2 шт в наличии") is the stock
  const counts = [...text.matchAll(new RegExp(QTY.source, 'giu'))]
    .filter((m) => !/(?:наличи\p{L}*|остал\p{L}*|склад\p{L}*|stock|available|за|per|price for)\s*:?\s*$/iu.test(text.slice(Math.max(0, (m.index ?? 0) - 16), m.index)))
    .filter((m) => !/^[.,:]?\s*(?:в наличии|на складе|in stock|available|left|осталось)(?!\s*:?\s*\d)/iu.test(text.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 18)))
    .map(qtyOf)
    .filter((n) => n !== 1)
  if (!counts.length) return 'unknown'
  return counts.includes(q.n) ? 'yes' : 'no'
}

const NUM_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  одного: 1, один: 1, двух: 2, два: 2, трёх: 3, трех: 3, три: 3, четырёх: 4, четырех: 4, четыре: 4, пяти: 5, пять: 5,
  шести: 6, шесть: 6, семи: 7, семь: 7, восьми: 8, восемь: 8, девяти: 9, девять: 9, десяти: 10, десять: 10,
}
const HOURS = String.raw`(?:h|hrs?|hours?|ч|час\p{L}*)`
const LIMIT_WORDS = String.raw`(?:no more than|not more than|at most|max(?:imum)?|under|less than|within|up to|не (?:больше|более|дольше)|не больше чем|до|максимум|меньше)`
const DUR_ASK = new RegExp(String.raw`${LIMIT_WORDS}\s+(\d{1,2}(?:[.,]5)?|${Object.keys(NUM_WORDS).join('|')})\s*${HOURS}(?![\p{L}])`, 'iu')
// "12h 25m", "4 hours and 30 minutes", "4 ч 30 мин", "5 часов", "3h"
// "1,5 ч" is an hour and a half, not five hours (it9 12-25: a road "около 1,5 ч" read as 5 h)
const DUR = new RegExp(String.raw`(?<![\p{L}\p{N}])(\d{1,2}(?:[.,]\d{1,2})?)\s*${HOURS}\.?(?:\s*(?:and\s+|и\s+)?(\d{1,2})\s*(?:m|min|mins|minutes?|мин\p{L}*|м)(?![\p{L}]))?`, 'giu')

/** The longest a trip may take, as the request writes it ("total trip time no more than five hours", "не больше 5 часов"). */
export function requestDuration(description: string): Duration | undefined {
  const m = description.match(DUR_ASK)
  if (!m) return undefined
  const n = NUM_WORDS[m[1].toLowerCase()] ?? Number(m[1].replace(',', '.'))
  if (!(n > 0 && n <= 48)) return undefined
  const ru = /[А-Яа-яЁё]/.test(description)
  return { cond: ru ? `в пути не больше ${n} ч` : `trip time at most ${n} h`, max: n * 60 }
}

/** The condition that says this limit ("в пути не больше 5 ч", "общее время в пути не более 5 часов"). */
export function isDurationCond(cond: string, d: Duration): boolean {
  if (cond === d.cond) return true
  const m = cond.match(DUR_ASK)
  return Boolean(m && (NUM_WORDS[m[1].toLowerCase()] ?? Number(m[1].replace(',', '.'))) * 60 === d.max)
}

/** The durations a text gives, in minutes ("12h 25m" -> 745). */
export function durationsIn(text: string): number[] {
  return [...text.matchAll(DUR)].map((m) => Math.round(Number(m[1].replace(',', '.')) * 60) + Number(m[2] ?? 0)).filter((v) => v > 0)
}

/**
 * An offer against the longest trip the request allows, by the times it gives (it6 12-24: a 12h 25m Vueling fare
 * "met every condition" of a trip of at most five hours, the limit left to the model). The longest time given is the
 * whole way (a leg or a layover is shorter): over the limit is a no, within it a yes, none given unknown.
 */
export function checkDuration(d: Duration, text: string): Verdict {
  const all = durationsIn(text)
  if (!all.length) {
    // no time on the way given, only the clock: "from Tivat 08:10 to Milano Malpensa 19:50" is 11 h 40 m (it8 12-25,
    // "may fit" a trip of at most 5 h). Clocks are local: three hours of time zones are allowed, and only a no is said.
    const spans = [...text.matchAll(CLOCKS)].map((m) => {
      const a = Number(m[1]) * 60 + Number(m[2])
      const b = Number(m[3]) * 60 + Number(m[4])
      return b >= a ? b - a : b + 1440 - a
    })
    return spans.length && Math.max(...spans) > d.max + 180 ? 'no' : 'unknown'
  }
  return Math.max(...all) <= d.max ? 'yes' : 'no'
}
// a departure and an arrival clock with a "to" between them, no other clock in between
const NO_CLOCK = String.raw`(?:(?!\d{1,2}[:.]\d{2})[^\n]){0,80}?`
const CLOCKS = new RegExp(
  String.raw`(?<![\d:.])([01]?\d|2[0-3])[:.]([0-5]\d)(?![\d:])${NO_CLOCK}(?:→|–|—|\s-\s|(?<![\p{L}])(?:to|до|arr\p{L}*|прил\p{L}*|прибыт\p{L}*)(?![\p{L}]))${NO_CLOCK}(?<![\d:.])([01]?\d|2[0-3])[:.]([0-5]\d)(?![\d:])`,
  'giu'
)

// how the trip is made: asked for in the request ("билет на самолёт", "a train from"), and said by an offer
const AIR_ASK = /(?<![\p{L}])(?:самол[её]т\p{L}*|авиа\p{L}*|перел[её]т\p{L}*|(?:по|до|у|вы|при)?лет(?:еть|ать)\p{L}*|flights?|fly|flying|planes?|airfares?|airlines?)(?![\p{L}])/iu
const RAIL_ASK = /(?<![\p{L}])(?:поезд(?!к)\p{L}*|ж\/д|жд|электричк\p{L}*|сапсан\p{L}*|ласточк\p{L}*|trains?|rail\p{L}*)(?![\p{L}])/iu
const BUS_ASK = /(?<![\p{L}])(?:автобус\p{L}*|bus(?:es)?)(?![\p{L}])/iu
// (12-31 phone run 17: aviasales' rows through chipfly.ru, «с багажом 23 кг Ручная кладь 10 кг Москва SVO 1 ч 40 м прямой
// KZN Казань 10:40–12:20», no word above, were "by train"): hand luggage, the flight sites by name
const AIR_SAYS =
  /(?<![\p{L}])(?:ручн\p{L}*\s+клад\p{L}*|carry-?on|hand\s+luggage|aviasales\p{L}*|skyscanner|kayak|momondo|chipfly|чипфлай|самол[её]т\p{L}*|авиа\p{L}*|аэропорт\p{L}*|аэрофлот\p{L}*|aeroflot|aviakassa|авиакасс\p{L}*|boeing|airbus|суперджет\p{L}*|superjet|sukhoi|сухой|embraer|bombardier|flights?|airlines?|airways|airports?|planes?|шереметьев\p{L}*|домодедов\p{L}*|внуков\p{L}*|пулков\p{L}*)(?![\p{L}])/iu
// an airline by its name (it12 12-27 ru-tickets-watch: airports.ru's «Победа», «Nordwind», «Smartavia» rows were "not
// by plane", the small model's word); names that are also places or words («Россия», «Сибирь», «Ямал») are left out
const AIR_CARRIER =
  /(?<![\p{L}])(?:победа|pobeda|nordwind|нордвинд|nordstar|нордстар|smartavia|смартавиа|utair|ютэйр|ютейр|азимут|azimuth|s7(?:\s+airlines)?|red\s?wings|ред\s?вингс|икар|pegas\s?fly|пегас\s?флай|ryanair|wizz\s?air|easyjet|lufthansa|aegean|vueling|transavia|pegasus|air\s+serbia|air\s+montenegro|croatia\s+airlines|ita\s+airways|turkish\s+airlines|frontier\s+airlines|jetblue|spirit\s+airlines|delta\s+air\s?lines|united\s+airlines|american\s+airlines)(?![\p{L}])/iu
// a flight number ("DP 6843", "SU-1282", "U6 263"); a train's is digits and a letter ("130Х")
const FLIGHT_NO = /(?<![\p{L}\p{N}])(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])\s?-?\d{3,4}(?![\p{N}])/u
// a Russian train's number: three digits and a capital Cyrillic letter («130Х», «024МДвухэтажный», «146Э «Ингушетия»»);
// 12-30 phone run 14, tutu.ru's list «202Й … 06:45» with no other train word was "not by train", the model's word
// (not «Р»: «1 500Р» is a price)
const TRAIN_NO = /(?<![\p{L}\p{N}]|\d\s)\d{3}[А-ОС-ЯЁ](?![а-яё\p{N}])/u
// a schedule's rows run words together ("минплацкарт", "КазаньАэрофлот"): the words no other one contains are found inside
const RAIL_SAYS =
  /(?:плацкарт|купейн|(?<![\p{L}])(?:поезд(?!к)\p{L}*|вокзал\p{L}*|купе|ж\/д|ржд|эрдц|фпк|электричк\p{L}*|ласточк\p{L}*|сапсан\p{L}*|trains?|rail\p{L}*|amtrak|trenitalia|frecciarossa|sncf|eurostar)(?![\p{L}]))/iu
const BUS_SAYS = /(?:автовокзал|автостанци|(?<![\p{L}])(?:автобус\p{L}*|bus(?:es)?|coach(?:es)?|flixbus|greyhound|blablacar|блаблакар)(?![\p{L}]))/iu
const SEA_SAYS = /(?<![\p{L}])(?:паром\p{L}*|ferry|ferries|катамаран\p{L}*)(?![\p{L}])/iu
const MODE_TEXT: Record<Mode['want'], [string, string]> = { air: ['самолётом', 'by plane'], rail: ['поездом', 'by train'], bus: ['автобусом', 'by bus'] }

// a train's letter in a Latin lookalike («130X»): the same train
const LOOKALIKE: Record<string, string> = { A: 'А', B: 'В', E: 'Е', K: 'К', M: 'М', H: 'Н', O: 'О', C: 'С', T: 'Т', X: 'Х', Y: 'У' }
const TRAIN_NOS = new RegExp(TRAIN_NO.source, 'gu')
const LATIN_TRAIN_NOS = /(?<![\p{L}\p{N}]|\d\s)\d{3}[ABEKMHOCTXY](?![a-z\p{N}])/gu
const FLIGHT_NOS = new RegExp(FLIGHT_NO.source, 'gu')
const codeOf = (c: string) => c.toUpperCase().replace(/[\s-]+/g, '').replace(/[ABEKMHOCTXY]$/, (x) => LOOKALIKE[x] ?? x)

function vehicleCodes(text: string): { trains: string[]; flights: string[] } {
  return {
    trains: [...(text.match(TRAIN_NOS) ?? []), ...(text.match(LATIN_TRAIN_NOS) ?? [])].map(codeOf),
    flights: (text.match(FLIGHT_NOS) ?? []).map(codeOf),
  }
}

/**
 * The one train or flight a trip's request names (12-31 phone run 27: «Найди билеты на поезд 130Х из Москвы в Казань на
 * субботу» listed 274Х, 056М and 128М as meeting every condition: the plan had left the train out).
 */
export function requestVehicle(description: string): Vehicle | undefined {
  const { trains, flights } = vehicleCodes(description)
  const [t, f] = [[...new Set(trains)], [...new Set(flights)]]
  const ru = /[А-Яа-яЁё]/.test(description)
  // with the way's word (a «300К» budget is no train)
  if (t.length === 1 && !f.length && RAIL_ASK.test(description)) return { cond: ru ? `поезд ${t[0]}` : `train ${t[0]}`, code: t[0] }
  if (f.length === 1 && !t.length && (AIR_ASK.test(description) || /(?<![\p{L}])рейс\p{L}*/iu.test(description))) return { cond: ru ? `рейс ${f[0]}` : `flight ${f[0]}`, code: f[0] }
  return undefined
}

/** A condition that names that train or flight ("поезд 130Х", "130Х"). */
export function isVehicleCond(cond: string, v: Vehicle): boolean {
  const c = vehicleCodes(cond)
  return cond === v.cond || (/^\d/.test(v.code) ? c.trains : c.flights).includes(v.code)
}

/** An offer's own words name that train or flight (yes), only others (no), or none (unknown: a fare without a number). */
export function checkVehicle(v: Vehicle, text: string): Verdict {
  const c = vehicleCodes(text)
  const named = /^\d/.test(v.code) ? c.trains : c.flights
  if (named.includes(v.code)) return 'yes'
  return named.length ? 'no' : 'unknown'
}

/** How the trip is to be made, when the request names one way only ("билет на самолёт Москва — Казань"). */
export function requestMode(description: string): Mode | undefined {
  const asked = (['air', 'rail', 'bus'] as const).filter((w) => ({ air: AIR_ASK, rail: RAIL_ASK, bus: BUS_ASK })[w].test(description))
  if (asked.length !== 1) return undefined
  const [ru, en] = MODE_TEXT[asked[0]]
  return { cond: /[А-Яа-яЁё]/.test(description) ? ru : en, want: asked[0] }
}

/** A condition that only says how to travel ("самолётом", "авиабилет", "by plane", "flight"). */
export function isModeCond(cond: string, m: Mode): boolean {
  if (cond === m.cond) return true
  const rest = cond.replace(/(?:^|\s)(?:на|by|a|an|the|only|только|тип транспорта|transport|способ)\s*:?/giu, ' ').trim()
  const ask = { air: AIR_ASK, rail: RAIL_ASK, bus: BUS_ASK }[m.want]
  return Boolean(rest) && rest.split(/\s+/).length <= 2 && ask.test(rest)
}

/**
 * An offer against the way the request travels, by its own words (it6 12-24: a train with a "плацкарт" fare was kept
 * among the fits of "билет на самолёт Москва — Казань", off a schedule that lists trains and buses too). The asked way
 * named is a yes; only another way named (a station, a berth, a bus terminal) a no; none named unknown.
 */
export function checkMode(m: Mode, text: string): Verdict {
  const { air, rail, bus, sea } = modesIn(text)
  if ({ air, rail, bus }[m.want]) return 'yes'
  return air || rail || bus || sea ? 'no' : 'unknown'
}

function modesIn(text: string): { air: boolean; rail: boolean; bus: boolean; sea: boolean } {
  const bus = BUS_SAYS.test(text)
  const sea = SEA_SAYS.test(text)
  const rail = RAIL_SAYS.test(text) || (!AIR_SAYS.test(text) && !bus && TRAIN_NO.test(text))
  const air = AIR_SAYS.test(text) || (!rail && !bus && !sea && (AIR_CARRIER.test(text) || FLIGHT_NO.test(text) || airportCodes(text)))
  return { air, rail, bus, sea }
}

/** Two airports by their codes in a Russian row («Москва SVO … KZN Казань»): Latin capitals there are no train's. */
function airportCodes(text: string): boolean {
  if (!/[а-яё]/i.test(text)) return false
  const codes = new Set(text.match(/(?<![A-Za-z\d])(?!USD|EUR|RUB|GBP|CHF|CNY|JPY|KZT|BYN|UAH|TRY|AED|VIP|WIF)[A-Z]{3}(?![A-Za-z\d])/g) ?? [])
  return codes.size >= 2
}

/** A list's heading that names the asked way and no other («Расписание поездов Москва — Казань», not «поезд, автобус, самолёт»). */
export function headingMode(m: Mode, heading: string): boolean {
  const found = modesIn(heading)
  return found[m.want] && (Object.keys(found) as Array<keyof typeof found>).every((k) => k === m.want || !found[k])
}

// the metro areas code can tell apart: their core cities, as written in English and Russian, and their US states
// (an area across states has them all). A city whose name is also a word, a brand or a person's (Lincoln, Phoenix,
// Austin, Columbus, Washington) is left out: a dealer's name proves nothing.
const METROS: Array<{ names: string[]; states?: string[] }> = [
  { names: ['New York', 'Brooklyn', 'Bronx', 'Newark', 'Jersey City'], states: ['NY', 'NJ', 'CT'] },
  { names: ['Los Angeles', 'Long Beach', 'Anaheim', 'Santa Ana', 'San Bernardino'], states: ['CA'] },
  { names: ['Chicago', 'Naperville', 'Joliet'], states: ['IL', 'IN', 'WI'] },
  { names: ['Dallas', 'Fort Worth', 'Arlington, TX', 'Plano'], states: ['TX'] },
  { names: ['Houston'], states: ['TX'] },
  { names: ['San Antonio'], states: ['TX'] },
  { names: ['El Paso'], states: ['TX', 'NM'] },
  { names: ['Philadelphia'], states: ['PA', 'NJ', 'DE'] },
  { names: ['Pittsburgh'], states: ['PA'] },
  { names: ['Miami', 'Fort Lauderdale', 'Hialeah'], states: ['FL'] },
  { names: ['Tampa', 'St. Petersburg, FL', 'Clearwater'], states: ['FL'] },
  { names: ['Orlando'], states: ['FL'] },
  { names: ['Jacksonville'], states: ['FL'] },
  { names: ['Tallahassee'], states: ['FL'] },
  { names: ['Atlanta'], states: ['GA'] },
  { names: ['Boston', 'Cambridge, MA'], states: ['MA', 'NH', 'RI'] },
  { names: ['Detroit'], states: ['MI'] },
  { names: ['Seattle', 'Tacoma', 'Bellevue, WA'], states: ['WA'] },
  { names: ['Spokane'], states: ['WA', 'ID'] },
  { names: ['Minneapolis', 'St. Paul', 'Saint Paul'], states: ['MN', 'WI'] },
  { names: ['San Diego'], states: ['CA'] },
  { names: ['San Francisco', 'Oakland', 'San Jose', 'Fremont'], states: ['CA'] },
  { names: ['Sacramento'], states: ['CA'] },
  { names: ['Fresno'], states: ['CA'] },
  { names: ['Denver', 'Aurora, CO', 'Lakewood, CO', 'Boulder'], states: ['CO'] },
  { names: ['Colorado Springs'], states: ['CO'] },
  { names: ['Baltimore'], states: ['MD'] },
  { names: ['St. Louis', 'Saint Louis'], states: ['MO', 'IL'] },
  { names: ['Kansas City'], states: ['MO', 'KS'] },
  { names: ['Wichita'], states: ['KS'] },
  { names: ['Charlotte, NC'], states: ['NC', 'SC'] },
  { names: ['Raleigh'], states: ['NC'] },
  { names: ['Nashville'], states: ['TN'] },
  { names: ['Memphis'], states: ['TN', 'MS', 'AR'] },
  { names: ['Las Vegas'], states: ['NV'] },
  { names: ['Salt Lake City'], states: ['UT'] },
  { names: ['Albuquerque'], states: ['NM'] },
  { names: ['Tucson'], states: ['AZ'] },
  { names: ['Cleveland'], states: ['OH'] },
  { names: ['Cincinnati'], states: ['OH', 'KY', 'IN'] },
  { names: ['Indianapolis'], states: ['IN'] },
  { names: ['Milwaukee'], states: ['WI'] },
  { names: ['Louisville'], states: ['KY', 'IN'] },
  { names: ['New Orleans'], states: ['LA'] },
  { names: ['Oklahoma City'], states: ['OK'] },
  { names: ['Tulsa'], states: ['OK'] },
  { names: ['Omaha'], states: ['NE', 'IA'] },
  { names: ['Des Moines'], states: ['IA'] },
  { names: ['Buffalo, NY'], states: ['NY'] },
  { names: ['Honolulu'], states: ['HI'] },
  { names: ['Anchorage'], states: ['AK'] },
  { names: ['Boise'], states: ['ID'] },
  { names: ['London'] },
  { names: ['Manchester', 'Salford', 'Stockport'] },
  { names: ['Birmingham, UK', 'Wolverhampton', 'Coventry'] },
  { names: ['Liverpool'] },
  { names: ['Leeds', 'Bradford'] },
  { names: ['Glasgow'] },
  { names: ['Edinburgh'] },
  { names: ['Bristol'] },
  { names: ['Sheffield'] },
  { names: ['Москва', 'Moscow', 'Химки', 'Мытищи', 'Балашиха', 'Люберцы', 'Красногорск', 'Одинцово', 'Подольск', 'Зеленоград', 'Королёв'] },
  { names: ['Санкт-Петербург', 'Saint Petersburg', 'St. Petersburg, Russia', 'Петербург', 'СПб', 'Питер'] },
  { names: ['Новосибирск', 'Novosibirsk'] },
  { names: ['Екатеринбург', 'Yekaterinburg'] },
  { names: ['Казань', 'Kazan'] },
  { names: ['Нижний Новгород', 'Nizhny Novgorod'] },
  { names: ['Челябинск'] },
  { names: ['Самара', 'Тольятти'] },
  { names: ['Омск'] },
  { names: ['Ростов-на-Дону'] },
  { names: ['Уфа'] },
  { names: ['Красноярск'] },
  { names: ['Воронеж'] },
  { names: ['Пермь'] },
  { names: ['Волгоград'] },
  { names: ['Краснодар'] },
  { names: ['Саратов'] },
  { names: ['Тюмень'] },
  { names: ['Минск', 'Minsk'] },
]
const US_STATES = 'AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY'
// "Selma, CA", "DENVER CO 80219": a US state written as an address writes it
const STATE_AT = new RegExp(`(?:,\\s*(${US_STATES})(?![\\p{L}])|(?<![\\p{L}])(${US_STATES})\\s+\\d{5}(?![\\p{N}]))`, 'gu')
const NEAR_COND =
  /^(?:near|around|close to|in|in the|located in|within\s+\d+\s*(?:miles?|mi|km)\s+of|рядом с|около|возле|недалеко от|в|во|по)\s+([A-ZА-ЯЁ][\p{L}.'-]*(?:[ -][A-ZА-ЯЁ][\p{L}.'-]*){0,2})(?:,\s*([A-Z]{2}))?(?:\s+(?:area|metro|и области|и пригород\p{L}*))?$/u
const NOT_NEAR = new RegExp(`^(?:${MONTH_WORD})$`, 'iu')

const nameRes = new Map<string, RegExp>()
/**
 * A city's name as a pattern for its written forms: the whole name, a Russian word's endings free ("Москве", "Нижнем
 * Новгороде", "Перми" for Москва, Нижний Новгород, Пермь; not "Казанский", which is another place's word).
 */
function nameRe(name: string): RegExp {
  let re = nameRes.get(name)
  if (!re) {
    const words = name
      .toLowerCase()
      .split(/[\s-]+/)
      .filter(Boolean)
      .map((w) => {
        const stem = /[а-яё]/.test(w) && w.length > 2 ? w.replace(/[аяоеиыуюьйё]{1,2}$/u, '') : w
        return `${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\p{L}{0,3}`
      })
    re = new RegExp(`(?<![\\p{L}])${words.join('[\\s.-]+')}(?![\\p{L}])`, 'u')
    nameRes.set(name, re)
  }
  return re
}

/**
 * A used thing is collected in person: the town asked is a near check unless delivery is asked (it8 12-25: a Bristol
 * bike among Manchester bikes "under £80, used is fine"). Only another town named says no.
 */
export function pickupNear(description: string, areas: string[]): Near | undefined {
  if (!USED_ASK.test(description) || /доставк|доставят|почт|delivery|deliver|shipping|shipped|posted/i.test(description) || !areas[0]) return undefined
  const town = areas[0].split(',')[0].trim()
  const n = requestNear(`in ${town}`)
  // said in the request's language (it15 12-30 ru-used-phone: «не подтверждено: in Москва»)
  return n && placed(n) ? (/[А-Яа-яЁё]/.test(description) ? { ...n, cond: `${town}, самовывоз` } : n) : undefined
}

/** A metro area's city named in a text; a ", XX" part of the name is its state, to be written too ("Aurora, CO"). */
function metroAt(low: string, name: string): boolean {
  const [city, state] = name.split(/,\s*/)
  if (!nameRe(city).test(low)) return false
  return !state || !/^[A-Z]{2}$/.test(state) || new RegExp(`(?<![\\p{L}])${state.toLowerCase()}(?![\\p{L}])`, 'u').test(low)
}

/** A place code can tell near from far: a metro area it knows, or a US state given. */
const placed = (n: Near) => n.metro !== undefined || Boolean(n.states?.length)

/** A plan's condition that the offer is in or near a place ("near Denver", "в Москве"). */
export function requestNear(cond: string): Near | undefined {
  const m = cond.trim().match(NEAR_COND)
  if (!m || NOT_NEAR.test(m[1]) || NOT_PLACE.test(m[1])) return undefined
  const low = m[1].toLowerCase()
  const metro = METROS.find((g) => g.names.some((n) => metroAt(low, n)))
  const states = m[2] && new RegExp(`^(?:${US_STATES})$`).test(m[2]) ? [m[2]] : metro?.states
  return { cond, place: m[1], ...(metro ? { metro: METROS.indexOf(metro) } : {}), ...(states ? { states } : {}) }
}

/**
 * An offer against the place the plan asks it to be in, by its location and own words (it6 12-24: eight RAV4s in CA,
 * TX, FL, VT, PA and OH were listed under "Meet every condition" of a car near Denver, the place left to the model).
 * The place named is a yes. A US state outside the place's, or another metro area's city, is a no. Else unknown:
 * a town code does not know (Longmont, Montrose) may be near or far.
 */
export function checkNear(n: Near, text: string): Verdict {
  const states = [...text.matchAll(STATE_AT)].map((m) => m[1] ?? m[2])
  if (n.states && states.length && !states.some((s) => n.states!.includes(s))) return 'no'
  const low = text.toLowerCase()
  if (placeAt(low, n.place) >= 0) return 'yes'
  if (n.metro === undefined) return 'unknown'
  const own = METROS[n.metro]
  if (own.names.some((name) => metroAt(low, name))) return 'yes'
  const other = METROS.find((g, i) => i !== n.metro && g.names.some((name) => metroAt(low, name)))
  // another area's city, unless the text writes a state of the place's that is not that city's (a town of the same
  // name in the place's state)
  if (other && !states.some((s) => n.states?.includes(s) && !other.states?.includes(s))) return 'no'
  return 'unknown'
}

const TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
}
const latin = (s: string) => [...s.toLowerCase()].map((ch) => TRANSLIT[ch] ?? ch).join('').replace(/[^a-z]/g, '')
// path words of these boards that are no town ("avito.ru/rossiya/…" is all of Russia)
const NOT_TOWN = /^(?:rossiya|russia|all|catalog|items?|search|user|profile|brands?|help|wheel|tire|auto|moto|spec|region\d+)$/

/**
 * The town a Russian classifieds address names: baza.drom.ru/irkutsk/…, avito.ru/novosibirsk/…, novosibirsk.drom.ru.
 * it15 12-30 ru-winter-tyres: «в Новосибирске» listed tyres at baza.drom.ru/irkutsk/ and /khabarovsk/ as meeting
 * every condition; the listing's own text named no town.
 */
export function townInUrl(url: string): string | undefined {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return undefined
  }
  const host = u.hostname.replace(/^www\./, '')
  const first = u.pathname.split('/').filter(Boolean)[0]?.toLowerCase() ?? ''
  if (/^(?:baza\.drom\.ru|avito\.ru|m\.avito\.ru|youla\.ru|farpost\.ru)$/.test(host)) return /^[a-z_-]{3,}$/.test(first) && !NOT_TOWN.test(first) ? first : undefined
  const sub = host.match(/^([a-z-]{3,})\.drom\.ru$/)?.[1]
  return sub && !/^(?:auto|baza|moto|www|m|my|news|spec|forums?|ratings?|catalog)$/.test(sub) ? sub : undefined
}

/** The address names another town than `place` (the first letters of the names written in Latin differ). */
export function otherTownInUrl(url: string, place: string): boolean {
  const town = townInUrl(url)
  const want = latin(place.split(',')[0])
  if (!town || want.length < 4) return false
  // the asked town's own region counts as it (avito.ru/novosibirskaya_oblast, moskovskaya_oblast for Москва)
  return latin(town).slice(0, 4) !== want.slice(0, 4)
}

/** A list's heading that names this size and no other of its unit ("шины 205/55 R16", "Bosch 45 см", not "45 и 60 см"). */
export function headingSays(spec: Spec, heading: string): boolean {
  if (spec.unit === 'tyre') {
    const sizes = [...heading.matchAll(TYRE)].map((m) => [num(m[1]), num(m[2]), num(m[3])])
    return sizes.length > 0 && sizes.every((sz) => sz.every((v, i) => v === spec.values[i]))
  }
  const want = spec.values[0]
  const sizes = sizesIn(heading, spec.unit)
  return sizes.length > 0 && sizes.every((sz) => Math.abs(sz.v - want) <= Math.max(0.5, want * 0.03))
}

/** What code can check in a request: its price limit, dates, trip, earliest year and the things it names. */
export function requestChecks(description: string, must: string[], item = '', places: string[] = [], allowed?: (word: string) => boolean, today = new Date()): Checks {
  const price = priceLimit(description) ?? must.map(priceLimit).find(Boolean)
  const trip = requestTrip(description)
  const dates = requestDates(description) ?? requestDates(must.filter((m) => datesIn(m).length).join(' - ')) ?? (trip ? dayByWord(description, today) : undefined)
  // a return asked for: the outbound days are those before it ("going on 27 or 28, coming back on 31")
  const back = trip?.to.length ? requestBack(description) : undefined
  const year = yearMin(description)
  const specs = requestSpecs(description)
  const audience = requestAudience(description)
  const state = requestState(description, allowed)
  const quantity = requestQuantity(description)
  const duration = requestDuration(description)
  const mode = trip ? requestMode(description) : undefined
  const vehicle = trip ? requestVehicle(description) : undefined
  // the place the plan asks the offer to be in ("near Denver"); a trip's places are its ends, checked apart
  const near = trip ? undefined : must.map(requestNear).find(Boolean)
  const seller = must.find((m) => PRIVATE_COND.test(m))
  const named = [item, ...must]
    .filter(
      (m) =>
        m &&
        !samePrice(m, price) &&
        !datesIn(m).length &&
        !isYearCond(m, year) &&
        !(quantity && isQtyCond(m, quantity)) &&
        !(duration && isDurationCond(m, duration)) &&
        !(mode && isModeCond(m, mode)) &&
        !(vehicle && isVehicleCond(m, vehicle)) &&
        m !== near?.cond &&
        m !== seller
    )
    // a size and a make in one condition ("посудомоечная машина Bosch 45 см"): the make is still checked, the size
    // by its own check (it8 12-25: Korting, Haier and Candy machines "met" it on the model's word)
    .map((cond) => {
      const sized = specs.filter((sp) => specCovers(sp, cond))
      const tokens = namedTokens(cond, description, places).filter((t) => !sized.some((sp) => flat(sp.cond).includes(flat(t))))
      return { cond, tokens: sized.length && tokens.some((t) => /\d/.test(t)) ? [] : tokens }
    })
    .filter((n) => n.tokens.length)
  return {
    ...(price ? { price } : {}),
    ...(dates ? { dates } : {}),
    ...(back && dates && back.from !== dates.from ? { back } : {}),
    ...(trip ? { trip } : {}),
    ...(year ? { yearMin: year } : {}),
    ...(named.length ? { named } : {}),
    ...(specs.length ? { specs } : {}),
    ...(audience ? { audience } : {}),
    ...(state ? { state } : {}),
    ...(quantity ? { quantity } : {}),
    ...(duration ? { duration } : {}),
    ...(mode ? { mode } : {}),
    ...(vehicle ? { vehicle } : {}),
    ...(near ? { near } : {}),
    ...(seller ? { seller: { cond: seller } } : {}),
  }
}

const flat = (s: string) => s.toLowerCase().replace(/[\s-]+/g, '')
/** A plan's condition that says (part of) a size the request asks for: "R16" of "205/55 R16", "45 см" of "шириной 45 см". */
function specCovers(spec: Spec, cond: string): boolean {
  if (!/\d/.test(cond)) return false
  if (flat(spec.cond).includes(flat(cond)) || flat(cond).includes(flat(spec.cond))) return true
  return spec.unit !== 'tyre' && checkSpec({ ...spec, dim: undefined }, cond) === 'yes'
}

/**
 * A plan's conditions with the ones code checks written once: the dates as one range ("December 26–30", not two
 * dates each result had to meet), the trip's ends dropped (they are the trip, checked apart), the rest as they were.
 */
export function withChecks(must: string[], checks: Checks, isDate: (c: string) => boolean): string[] {
  const specs = checks.specs ?? []
  // a size the request asks for, as it writes it, in place of the plan's part of it ("R16" for "205/55 R16")
  const rest = must.filter(
    (m) =>
      !(checks.dates && isDate(m)) &&
      !isTripCond(m, checks.trip) &&
      !specs.some((sp) => specCovers(sp, m)) &&
      !(checks.quantity && isQtyCond(m, checks.quantity)) &&
      !(checks.duration && isDurationCond(m, checks.duration)) &&
      !(checks.mode && isModeCond(m, checks.mode)) &&
      !(checks.vehicle && isVehicleCond(m, checks.vehicle)) &&
      (isPriceCond(m) || !samePrice(m, checks.price))
  )
  const price = checks.price && !rest.some(isPriceCond) ? [priceText(checks.price, /[А-Яа-яЁё]/.test(must.join(' ')))] : []
  // who it is for, unless a condition already says it ("взрослый велосипед")
  const aud = checks.audience
  const audience = aud && !rest.some((m) => new RegExp(aud.cond.slice(0, 5), 'iu').test(m)) ? [aud.cond] : []
  // new or used, unless a condition already says it
  const ru = /[А-Яа-яЁё]/.test(must.join(' '))
  const state = checks.state && !rest.some(isStateCond) ? [checks.state.want === 'used' ? (ru ? 'б/у' : 'used') : ru ? 'новый' : 'new'] : []
  const quantity = checks.quantity ? [checks.quantity.cond] : []
  const duration = checks.duration ? [checks.duration.cond] : []
  // the one train or flight says the way too: «поезд 130Х», not «поезд 130Х, поездом»
  const mode = checks.vehicle ? [checks.vehicle.cond] : checks.mode ? [checks.mode.cond] : []
  return [...specs.map((sp) => sp.cond), ...quantity, ...mode, ...audience, ...state, ...rest, ...price, ...duration, ...(checks.dates ? [checks.dates.text] : [])].slice(0, 6)
}

function priceText(p: PriceLimit, ru: boolean): string {
  const sym: Record<string, string> = { EUR: '€', USD: '$', GBP: '£', RUB: '₽' }
  const v = `${p.max}${p.cur ? ` ${sym[p.cur] ?? p.cur}` : ''}`
  return ru ? `до ${v}` : `under ${v}`
}

// a model's hedge in a fact it wrote: what it guessed, not what the page says
const HEDGE = /(?<![\p{L}])(?:implied|assumed|presumably|not specified|not stated|not shown|not given|unspecified|probably|likely|по контексту|предположительн\p{L}*|вероятно|не указан\p{L}*|не уточн\p{L}*|неизвестн\p{L}*)(?![\p{L}])/iu

/**
 * What in a text is evidence of a day: its facts, less those the model hedged ("December 26–30 (implied by context)")
 * and those that only write the asked range back (it7 12-25: a Dubrovnik-Krakow route page "from €33" and a Volotea
 * return "€77" met "December 26–30" on such facts). A day of its own ("Sat 26 Dec 06:00") stays.
 */
export function dateEvidence(text: string, r: DateRange): string {
  // by sentence too: "…listed for €29.98 for Feb 5 – 8 (3 nights). This is … for the requested dates December 26–30"
  // lost its own Feb 5 – 8 with the request written back, and passed as December 26–30 (it9 12-25)
  return text
    .split(/;\s+|(?<=[.!?])\s+(?=[A-ZА-ЯЁ])/u)
    .filter((seg) => {
      if (HEDGE.test(seg)) return false
      const asked = r.from !== r.to ? requestDates(seg) : undefined
      return !(asked && asked.from === r.from && asked.to === r.to)
    })
    .join('; ')
}

/**
 * The code's own answer for a condition, or undefined when the model's answer stands. `own` is the offer's own words
 * (its name and note): the model, the year and the make are read off them, never off the rest of a list page.
 */
/**
 * A condition the offer's or the firm's own words state ("export" in «Import and Export of olive and avocado oil in
 * bulk»): a yes the small model left unknown (it12 12-27 en-olive-oil-suppliers: Aperoliva and Spain Oil "to confirm:
 * export"). Only an unknown becomes a yes; a word denied just before it ("no export", «не экспортируем») is none. A
 * country's short name matches whole, as written ("US", "USA", "United States").
 */
const COUNTRY_SAME: Record<string, RegExp> = {
  us: /(?<![\p{L}])(?:US|USA|U\.S\.(?:A\.)?|United States|America)(?![\p{L}])/u,
  usa: /(?<![\p{L}])(?:US|USA|U\.S\.(?:A\.)?|United States|America)(?![\p{L}])/u,
  uk: /(?<![\p{L}])(?:UK|U\.K\.|United Kingdom|Britain)(?![\p{L}])/u,
}
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export function ownSays(cond: string, text: string): boolean {
  const words = cond.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  if (!words.length || words.length > 3 || !text) return false
  return words.every((w) => {
    const low = w.toLowerCase()
    if (COUNTRY_SAME[low]) return COUNTRY_SAME[low].test(text)
    if (w.length < 4) return new RegExp(`(?<![\\p{L}\\p{N}])${reEscape(w)}(?![\\p{L}\\p{N}])`, 'u').test(text)
    const stem = low.slice(0, Math.max(4, Math.min(6, low.length - 1)))
    const m = new RegExp(`(?<![\\p{L}])${reEscape(stem)}\\p{L}*`, 'iu').exec(text)
    if (!m) return false
    return !/(?<![\p{L}])(?:no|not|non|without|don'?t|doesn'?t|не|без|нет)\s+(?:\S+\s+)?$/iu.test(text.slice(Math.max(0, m.index - 24), m.index))
  })
}

/**
 * A season asked ("зимние" of winter tyres) by the offer's own words: another season named is a no, the asked one a yes
 * (it12 12-27 ru-winter-tyres: «Шины всесезонные … 4SEASONS» came first among winter tyres). Not a season: undefined.
 */
const SEASONS: Array<{ ask: RegExp; yes: RegExp; no: RegExp }> = [
  { ask: /^(?:зимн\p{L}*|winter)$/iu, yes: /зимн|winter|шипован|липучк|studded|snow/iu, no: /всесезон|летн|all[\s-]?season|summer|4\s?seasons/iu },
  { ask: /^(?:летн\p{L}*|summer)$/iu, yes: /летн|summer/iu, no: /зимн|всесезон|winter|all[\s-]?season|шипован|studded/iu },
  { ask: /^(?:всесезон\p{L}*|all[\s-]?season)$/iu, yes: /всесезон|all[\s-]?season|4\s?seasons/iu, no: /(?<![\p{L}])(?:зимн|летн)|(?<![\p{L}])(?:winter|summer)/iu },
]
export function checkSeason(cond: string, own: string): Verdict | undefined {
  const s = SEASONS.find((x) => x.ask.test(cond.trim()))
  if (!s || !own) return undefined
  if (s.no.test(own)) return 'no'
  return s.yes.test(own) ? 'yes' : undefined
}

/** A condition asking for private people («от частных лиц», «из рук в руки», "from private people"). */
export const PRIVATE_COND = /частн|из\s+рук\s+в\s+руки|без\s+посредник|собственник|хозя|владельц|private|by\s+(?:the\s+)?owner|peer|p2p|individual/iu
/** An ad's own words that its seller is a private person (boards write «Частное лицо»; "private seller", "by owner"). */
const PRIVATE_SAYS =
  /частн(?:ое|ого|ым)\s+лиц|частник|от\s+собственник|(?<![\p{L}])собственник(?![\p{L}])|без\s+посредник|из\s+рук\s+в\s+руки|private\s+(?:seller|person|individual|party|owner|sale)|by\s+(?:the\s+)?owner|privately\s+(?:owned|sold)|privatverkauf|privatanbieter|privater\s+(?:nutzer|anbieter|verkäufer)|von\s+privat|osoba\s+prywatna|od\s+osoby\s+prywatnej/iu
/** A business's own words: its legal form, "our fleet", a rental company or a dealer. */
const COMPANY_SAYS =
  /(?<![\p{L}])(?:ИП|ООО|ОДО|ЗАО|ОАО|ЧУП|ЧТУП|УП|LLC|Ltd|Inc|GmbH|sp\.\s*z\s*o\.\s*o\.)(?![\p{L}])|компани[яи]|организаци[яи]|автопрокат|прокат\s+(?:авто|автомобил|машин|микроавтобус)|наш\p{L}*\s+(?:автопарк|парк|компани|сервис|клиент)|автопарк|агентств|автосалон|дилер|rental\s+(?:company|agency|fleet)|car\s+rental\s+(?:company|service)|our\s+fleet|dealer(?:ship)?|gewerblich|händler|autovermietung|wypożyczalnia/iu
/**
 * Who offers it, when private people are asked for: the board's own mark, else the ad's own words; the model's word
 * never (real-app run 6, 01-01: autorenta.by's fleet pages were «от частных лиц — да (судя по наличию в списке)» and
 * the answer listed six of them as meeting every condition). The condition with the model's yes after it is no evidence.
 */
export function checkSeller(cond: string, text: string, seller?: 'private' | 'business'): Verdict {
  if (seller) return seller === 'private' ? 'yes' : 'no'
  // (the model's verdict on it: the condition with a yes after it; the ad's own "by owner" stays)
  const own = text.replace(new RegExp(`${reEscape(cond)}\\s*(?:\\((?:yes|no|unknown|да|нет)\\)|[-–—:]\\s*(?:yes|no|unknown|да|нет)(?![\\p{L}])(?:\\s*\\([^)]*\\))?)`, 'giu'), ' ')
  if (COMPANY_SAYS.test(own)) return 'no'
  return PRIVATE_SAYS.test(own) ? 'yes' : 'unknown'
}

export function codeVerdict(
  cond: string,
  checks: Checks | undefined,
  isDate: (c: string) => boolean,
  dateTexts: string[],
  priceTexts: string[],
  own = '',
  page = '',
  heading = ''
): Verdict | undefined {
  // a season (winter tyres): the offer's own words, a yes or a no only
  const season = checkSeason(cond, own)
  if (season) return season
  if (!checks) return undefined
  if (checks.seller && cond === checks.seller.cond) return checkSeller(cond, `${own} ${page}`)
  if (checks.price && isPriceCond(cond)) return checkPrice(checks.price, ...priceTexts)
  if (checks.dates && isDate(cond)) {
    // the facts and notes the model wrote (the first two texts) lose its guesses and the request written back; the page
    // itself (a third) is read as it is
    const texts = dateTexts.map((t, i) => (i < 2 ? dateEvidence(t, checks.dates!) : t))
    const v = checkDates(checks.dates, ...texts)
    // a fare whose own day is another, the asked day only among the days the train runs (12-30 phone run 11, rasp.ru:
    // «130Х 00:20 … 31 дек, чт … 31 декабря, 1, 2, 3, 4 января и в др. дни · от 1 810 ₽» was given as the 2 January
    // fare): the page does not say that day's price
    if (v === 'yes' && /\d/.test(priceTexts[0] ?? '') && texts.some((t) => runsOnlyOn(t, checks.dates!))) return 'unknown'
    // a list headed with the asked days ("TIV Departures | Sat, Dec 26, 2026") lists flights on them; an entry's own
    // other date still decides, and a heading's other date ("Seen 23 Dec") says nothing
    return v === 'unknown' && heading && checkDates(checks.dates, heading) === 'yes' ? 'yes' : v
  }
  if (checks.yearMin && isYearCond(cond, checks.yearMin)) return checkYear(checks.yearMin, own)
  // new or used: the offer's own words and its facts ("состояние: новое"), a yes or a no only
  if (checks.state && isStateCond(cond)) {
    const v = checkState(checks.state, `${own} ${dateTexts[0] ?? ''}`)
    return v === 'unknown' ? undefined : v
  }
  // who it is for: only the offer's own words, and only a yes or a no (an adult bike rarely says "adult")
  if (checks.audience && own && cond.slice(0, 5).toLowerCase() === checks.audience.cond.slice(0, 5).toLowerCase()) {
    const v = checkAudience(checks.audience, own)
    return v === 'unknown' ? undefined : v
  }
  // how long the trip takes: the times the offer and its facts give, never the model's word
  if (checks.duration && isDurationCond(cond, checks.duration)) return checkDuration(checks.duration, `${own} ${dateTexts[0] ?? ''}`)
  // the one train or flight asked for: the offer's own words; a fare that names no number is open, never the model's yes
  // (12-31 phone run 29: with «поезд 130Х» in place of «поездом», aviasales' Победа and Nordwind fares were listed as
  // close for the train: another way of travel named is no, whatever number it carries)
  if (checks.vehicle && isVehicleCond(cond, checks.vehicle)) {
    const text = `${own} ${dateTexts[0] ?? ''}`
    if (checks.mode && checkMode(checks.mode, text) === 'no') return 'no'
    return checkVehicle(checks.vehicle, text)
  }
  // how the trip is made: a station, a berth or a bus terminal named is no flight; nothing named leaves the model's word
  if (checks.mode && isModeCond(cond, checks.mode)) {
    const v = checkMode(checks.mode, `${own} ${dateTexts[0] ?? ''}`)
    // a list headed with that way only lists it (tutu.ru «Расписание поездов …»: its rows name no train)
    if (v === 'unknown' && heading && headingMode(checks.mode, heading)) return 'yes'
    return v === 'unknown' ? undefined : v
  }
  // where it is: its location and own words, never the model's word ("near Denver" for a car in Selma, CA)
  if (checks.near && cond === checks.near.cond) {
    const v = checkNear(checks.near, `${own} ${dateTexts[0] ?? ''} ${dateTexts[1] ?? ''}`)
    // a place code cannot locate (a country, a town it does not know): only its name settles it, else the model's word
    return v === 'unknown' && !placed(checks.near) ? undefined : v
  }
  // how many in one go: the offer's own words and facts, else a list headed with the count; never the model's word
  if (checks.quantity && isQtyCond(cond, checks.quantity)) {
    const v = checkQuantity(checks.quantity, `${own} ${dateTexts[0] ?? ''}`)
    return v === 'unknown' && heading && checkQuantity(checks.quantity, heading) === 'yes' ? 'yes' : v
  }
  const spec = checks.specs?.find((sp) => sp.cond === cond)
  if (spec) {
    // the offer's own words; its page saying the size only makes a "no" unsure (menus list "узкие 45 см")
    const v = checkSpec(spec, own)
    // a list headed with the size ("Посудомоечные машины Bosch 45 см") lists that size: an entry silent on it has it
    if (v === 'unknown' && heading && headingSays(spec, heading)) return 'yes'
    return v === 'no' && page && checkSpec(spec, page) === 'yes' ? 'unknown' : v
  }
  const named = checks.named?.find((n) => n.cond === cond)
  if (named && own) {
    const v = checkNamed(named.tokens, own)
    // a page of its own whose name is the shop's: the page itself naming the thing is no "no"
    return v === 'no' && page && checkNamed(named.tokens, page) === 'yes' ? 'unknown' : v
  }
  return undefined
}

const echoStems = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(/ё/g, 'е')
      .split(/[^\p{L}]+/u)
      .filter((w) => w.length >= 3)
      .map((w) => w.slice(0, 5))
  )
/**
 * A model's words that only say the request back ("Поиск билетов на самолёт Москва — Казань на 10 января" for
 * "билет на самолёт Москва — Казань на 10 января"): no evidence of a date or a price (it1 12-24: a route page with a
 * "from" price passed as a fare for January 10 on such words).
 */
export function echoes(text: string, request: string): boolean {
  // a number, a date or a price the request does not have is news ("Jan 9", "$89"), whatever words come with it
  if (/[$€£₽]|руб|\b(?:usd|eur|rub)\b/i.test(text)) return false
  const asked = new Set(request.match(/\d+/g) ?? [])
  if ((text.match(/\d+/g) ?? []).some((n) => !asked.has(n))) return false
  const t = echoStems(text)
  if (t.size < 3) return false
  const r = echoStems(request)
  let shared = 0
  for (const w of t) if (r.has(w)) shared++
  return shared / t.size >= 0.6
}

/**
 * A condition code checks on each offer (its price, dates, earliest year, the make or size it names): an offer that
 * does not show it is not known to fit, and is no good result (it1 12-24: fares with no date and a flight-tracking
 * API outranked the one fare for January 10, and the API's "$0.05/result" raised the price alert).
 */
export function codeChecked(cond: string, checks: Checks | undefined, isDate: (c: string) => boolean): boolean {
  if (!checks) return false
  return Boolean(
    (checks.price && isPriceCond(cond)) ||
      (checks.dates && isDate(cond)) ||
      (checks.yearMin && isYearCond(cond, checks.yearMin)) ||
      checks.specs?.some((sp) => sp.cond === cond) ||
      checks.named?.some((n) => n.cond === cond) ||
      (checks.near?.cond === cond && placed(checks.near)) ||
      (checks.vehicle && isVehicleCond(cond, checks.vehicle)) ||
      checks.seller?.cond === cond
  )
}

/**
 * A model's note with its own verdicts taken out: the request's conditions written back ("used Toyota RAV4 (No),
 * 2019 or newer (No)") and any "meets criteria: ..." part (it2 12-24: a Nissan Versa passed as a RAV4 because its
 * note said "Meets criteria: used Toyota RAV4 (No)"). What is left is what the model read off the page.
 */
export function unechoed(note: string, conds: string[], checks?: Checks): string {
  let t = note.replace(/(?:meets?|matches|fits|соответств\p{L}*|подходит)\s*(?:all\s+|the\s+)?(?:criteria|conditions|requirements|услови\p{L}*|критери\p{L}*)?\s*:.*$/isu, ' ')
  // the conditions read back as a list ("Доступно: iPhone 13 128 ГБ, 128 ГБ, б/у, до 30000 рублей"; it13 12-27: seven
  // catalogue iPhones "met" б/у by it): two or more of them with only commas between are no words of the offer
  const alts = conds
    .map((c) => c.trim())
    .filter((c) => c.length >= 2)
    .sort((a, b) => b.length - a.length)
    .map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  // (three in a row at least: «iPhone 13 128 ГБ, б/у (да)» is the offer's name and a verdict)
  const run = Math.min(3, alts.length)
  if (alts.length >= 2) {
    const one = `(?:${alts.join('|')})`
    t = t.replace(new RegExp(`${one}(?:\\s*[,;]\\s*(?:и\\s+|and\\s+)?${one}){${run - 1},}`, 'giu'), ' ')
  }
  const own = new Set(ownFactConds(conds, checks).map((c) => c.trim().toLowerCase()))
  for (const c of conds) {
    if (c.trim().length < 3) continue
    const esc = c.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // the thing's own state or size is what a listing says of itself ("Б/у, цена 14 000 ₽"; it8 12-25: three used
    // iPhones left "not confirmed: б/у"): taken out only with the model's verdict after it
    t = own.has(c.trim().toLowerCase())
      ? t.replace(new RegExp(`${esc}\\s*(?:\\((?:yes|no|unknown|да|нет)\\)|:\\s*(?:yes|no|unknown|да|нет)(?![\\p{L}]))`, 'giu'), ' ')
      : // its verdict after it too, with the model's reason («от частных лиц - да (судя по наличию в списке)», run 6 01-01)
        t.replace(new RegExp(`${esc}\\s*(?:\\((?:yes|no|unknown|да|нет)\\)|[-–—:]\\s*(?:yes|no|unknown|да|нет)(?![\\p{L}])(?:\\s*\\([^)]*\\))?)?`, 'giu'), ' ')
  }
  return t.replace(/\s+/g, ' ').trim()
}

/**
 * A fare in a dearer cabin than the request asks: business or first class when it names none (it8 12-25: priceline's
 * "business class flights from JFK to Miami" at $815 as a "may fit" one-way ticket). Its cabin when the request asks.
 */
const CABIN = /(?<![\p{L}])(?:business|first|premium)[\s-]+(?:class|cabin|economy)(?![\p{L}])|(?<![\p{L}])(?:бизнес|комфорт|первый)[\s-]*класс\p{L}*|(?<![\p{L}])бизнес(?:-|\s)?класс\p{L}*/iu
export function otherCabin(text: string, request: string): boolean {
  return CABIN.test(text) && !CABIN.test(request) && !/(?<![\p{L}])(?:business|first class|бизнес)(?![\p{L}])/iu.test(request)
}

/**
 * Another kind of thing a list page sells beside the asked one, by its heading ("Велосипеды и самокаты"): an entry
 * named after that kind and not the asked one is not the thing (it9 12-25: a Segway e-scooter among adult bikes).
 */
export function siblingKind(name: string, item: string, heading: string): string | undefined {
  const stem = (w: string) => w.toLowerCase().replace(/ё/g, 'е').slice(0, 5)
  const own = stem(item.split(/\s+/)[0] ?? '')
  if (own.length < 4) return undefined
  const low = name.toLowerCase().replace(/ё/g, 'е')
  if (low.includes(own)) return undefined
  const kinds = new Set<string>()
  for (const m of heading.toLowerCase().replace(/ё/g, 'е').matchAll(/(\p{L}{4,})\s*(?:,|и|and|&|\/)\s*(\p{L}{4,})/gu)) {
    if (stem(m[1]) !== own && stem(m[2]) !== own) continue
    for (const w of [m[1], m[2]]) if (stem(w) !== own) kinds.add(stem(w))
  }
  return [...kinds].find((k) => low.includes(k))
}

/**
 * The date a fare's link was searched for ("…&dt=2027-02-05", "/2026-12-27/no-return"), as "05.02.2027": a fare on a
 * page searched for another day is a fare for that day (it9 12-25: an Air Serbia fare of 5 February was "date not
 * confirmed" for December 27–28).
 */
export function dateInUrl(url: string): string | undefined {
  const m = url.match(/(?:[?&](?:dt|date|depart\w*|outbound\w*|d1|from_?date|departure_?date|when)=|\/)(20\d{2})-(\d{2})-(\d{2})(?=[&/#]|$)/i)
  if (m) return `${m[3]}.${m[2]}.${m[1]}`
  // aviasales' search code and its sites' ("flightSearch=DBV1202MIL1", "/search/MOW1501LED1"): city, ddmm, city, an
  // optional ddmm back, the travellers; no year, so "12.02" (it15 12-30 en-tickets-dbv-milan: kibrisyolcu's fares of
  // 12 February and 14 March were "not confirmed" for 1-2 January, the link wrapped in a "u=" parameter)
  let plain = url
  for (let i = 0; i < 2 && /%[0-9a-f]{2}/i.test(plain); i++) {
    try {
      plain = decodeURIComponent(plain)
    } catch {
      break
    }
  }
  const a = plain.match(/(?:[?&]flightSearch=|\/search\/)[A-Z]{3}(\d{2})(\d{2})[A-Z]{3}(?:\d{4})?\d(?![\dA-Za-z])/)
  return a && Number(a[1]) >= 1 && Number(a[1]) <= 31 && Number(a[2]) >= 1 && Number(a[2]) <= 12 ? `${a[1]}.${a[2]}` : undefined
}

/**
 * A link's whole day (from dateInUrl, "26.12.2027") outside the days asked as days of the calendar: the year the request
 * writes, else the coming days (a window still running is this year's; one over the new year spans both). it15 12-30
 * en-owner-tickets: "December 26th through December 30th", asked on the 30th, listed exa's departure boards for
 * 2027-12-26 as "ways to make the trip on your dates": the day and month matched, the year was never asked.
 */
export function linkYearOff(r: DateRange, linkDay: string, description: string, now: Date): boolean {
  const m = linkDay.match(/^(\d{2})\.(\d{2})\.(\d{4})$/)
  const [fm, fd] = r.from.split('-').map(Number)
  const [tm, td] = r.to.split('-').map(Number)
  if (!m || !fm || !tm) return false
  const day = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]))
  const wrap = r.from > r.to
  const written = description.match(/(?<!\d)(20\d{2})(?!\d)/)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  let endYear = written ? Number(written[1]) + (wrap ? 1 : 0) : now.getFullYear()
  if (!written && new Date(endYear, tm - 1, td) < today) endYear++
  const start = new Date(wrap ? endYear - 1 : endYear, fm - 1, fd)
  const end = new Date(endYear, tm - 1, td)
  return day < start || day > end
}

/** A price the page itself calls an average or an estimate, not a fare one can buy ("based on average prices"). */
export function averagePrice(text: string): boolean {
  return /(?<![\p{L}])(?:average|typical|estimated|indicative)\s+(?:prices?|fares?|costs?)|based on average|средн\p{L}*\s+(?:цен\p{L}*|стоимост\p{L}*)|ориентировочн\p{L}*\s+цен\p{L}*/iu.test(text)
}

/**
 * A row whose clock times and its own time on the way disagree by more than half an hour, not by whole hours (a time
 * zone): the times belong to another flight ("9:40 Внуково - 18:00 Казань, 3 ч 25 мин"; a1 12-25 on it9).
 */
export function clockClash(text: string): boolean {
  // each span against the time on the way written with it, up to the next clock: a round trip's two legs, a nearby
  // airport's "about 4 h by car" are not this span's (it10 12-25: every Tirana - Milan round trip was flagged)
  for (const m of text.matchAll(CLOCKS)) {
    const start = m.index ?? 0
    const after = text.slice(start + m[0].length, start + m[0].length + 60)
    const next = after.search(/\d{1,2}[:.]\d{2}/)
    const own = durationsIn(`${m[0]} ${next >= 0 ? after.slice(0, next) : after}`)
    if (!own.length) continue
    const dep = Number(m[1]) * 60 + Number(m[2])
    const arr = Number(m[3]) * 60 + Number(m[4])
    const span = arr >= dep ? arr - dep : arr + 1440 - dep
    const diff = Math.abs(span - own[0])
    const rest = diff % 60
    if (diff > 30 && rest > 3 && rest < 57) return true
  }
  return false
}

const STATE_COND = /^(?:б\/у|бу|б\.у\.|used|new|brand new|pre-?owned|second-?hand|refurbished|нов\p{L}*|подержанн\p{L}*|восстановленн\p{L}*)$/iu

/** The conditions that are the thing's own state or size, as a listing would write them of itself ("б/у", "128 ГБ"). */
export function ownFactConds(conds: string[], checks?: Checks): string[] {
  const specs = new Set((checks?.specs ?? []).map((s) => s.cond.trim().toLowerCase()))
  return conds.filter((c) => STATE_COND.test(c.trim()) || specs.has(c.trim().toLowerCase()))
}

