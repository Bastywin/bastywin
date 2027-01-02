import { contactsIn, domainOf, mergeContacts, rankEmails } from '../leads/contacts'
import {
  DIRECTORY,
  errText,
  firmName,
  id,
  isPost,
  looksLikeList,
  normQuery,
  placeOf,
  plainUrl,
  plausibleName,
  SNIPPET_ONLY,
  urlKey,
  withPersonStatus,
  type Deps,
  type Page,
} from '../leads/pipeline'
import { searchPlaces } from '../leads/places'
import { redditAge } from '../leads/clients'
import type { Candidate, Contact, Hit, Lead, Profile, Run, RunEvent } from '../leads/types'
import { runsOn } from '../../browse/dates'
import { aboutPlan, anglesPrompt, asPlan, coded, doubtfulNo, focusText, isRoute, isDateCond, isRu, otherMarket, offerMust, planWords, wantsToBuy, listPrompt, moneyIn, ownPrice, readFacts, placeQueries, planPrompt, priceOf, resultPrompt, seedQueries, triagePrompt, withPrice, withSort } from './prompts'
import { nextDaily } from './schedule'
import { GROUND_FACT, datesIn, inRange, type DateRange, averagePrice, backChecks, dateInUrl, otherCabin, serviceOffer, siblingKind, pickupNear, checkNear, limitEchoed, linkYearOff, otherTownInUrl, townInUrl as townInUrlOf, isUsed, checkAudience, checkDates, checkMode, checkPrice, checkTrip, codeChecked, isModeCond, isVehicleCond, codeVerdict, echoes, isBack, isPriceCond, partName, routeInUrl, unechoed, ownSays, type Checks, type Verdict } from './conditions'
import { blockPage, botPageQuery, queryKey, uselessQuery } from './queries'
import { firmsDigest, oddPrice, offerDigest, PRIVATE_COND } from './digest'
import { entryLink } from './links'
import { money, shopDigest } from '../../browse/recipes/shops'
import { boardAsk } from '../../browse/recipes/boards'
import { namesPlace } from './place'

/**
 * Long search: a task started from a chat answer ("Create a task", owner 12-22) that searches the web for a
 * chosen time and collects single results (tutors, suppliers, flats, tickets) with their facts, contacts and the
 * conditions they meet. It shares the lead search's storage, card and controls (a run with brief.mode = 'find'),
 * and its engine handling; what it looks for and how it judges a page are its own. Starts at once, no review:
 * the card shows the plan and the first results within minutes; the person stops, pauses or changes the time.
 */

export const FIND_LIMITS = {
  searchGapMs: 3000,
  retryGapMs: 4000,
  engineFailsToRest: 3,
  engineRestSearches: 10,
  triageBatch: 10,
  readParallel: 4,
  queriesPerRound: 8,
  placesPerRound: 3,
  pageChars: 2600,
  listChars: 6000,
  /** Entries kept from one list page without a page of their own (the rest are looked up by name). */
  perList: 8,
  minFit: 50,
  emptyRounds: 3,
  /** Not one search answered (Tor still connecting, no network): wait this long and try the searches again. */
  offlineRetryMs: 60_000,
  contactPaths: ['/contact', '/contacts', '/kontakty', '/contact-us', '/about'],
  contactReads: 1,
  /** Results the summary looks at. */
  summaryOf: 8,
}

/** A result this good counts toward "stop at N good results". */
export const GOOD_FIT = 60

/** A link whose address names another route than the trip's (booking.com's Tivat–London page for a Tivat–Milan entry). */
export function otherRouteLink(link: string, checks: Checks | undefined, planChecks: Checks | undefined): boolean {
  const route = checks?.trip ? routeInUrl(link) : ''
  return Boolean(route) && checkTrip(checks!.trip!, route) === 'no' && !isBack(planChecks, [route])
}

/** Never a single result: encyclopedias, video and search sites (forum threads are lists here, not skipped). */
/** A search engine's own results page ("online.yandex.com/search?text=…", it8 12-25: kept as a fare): never a result. */
/**
 * Private people asked for and the page does not say it is one: never a good result, whatever the kind of result
 * (real-app run 8, 01-01: four avtoportal.by rental pages «уточнить: от частных лиц» counted as 4 good results on the
 * card while the answer said none confirmed every condition).
 */
/**
 * Private people's ads asked for («из рук в руки», "from private owners"): the condition among the plan's, whatever
 * the model wrote (real-app run 4), and checked by code (real-app run 9, 01-01: added after the plan's checks were
 * made, it was left to the model, and a van fleet's pages counted as 2 good results).
 */
export function privateAsked(plan: { must?: string[]; checks?: Checks }, description: string, ru: boolean): { must?: string[]; checks?: Checks } {
  const must0 = plan.must ?? []
  const must = boardAsk(description)?.privateOnly && !must0.some((m) => PRIVATE_COND.test(m)) ? [...must0.slice(0, 4), ru ? 'от частных лиц' : 'from private people'] : must0
  const cond = must.find((m) => PRIVATE_COND.test(m))
  if (!cond || plan.checks?.seller?.cond === cond) return must === must0 ? {} : { must }
  const checks: Checks = { ...(plan.checks ?? {}), seller: { cond } }
  if (checks.named) checks.named = checks.named.filter((n) => n.cond !== cond)
  return { must, checks }
}

export function sellerOpen(unknown: string[], checks: Checks | undefined): boolean {
  return Boolean(checks?.seller && unknown.includes(checks.seller.cond))
}

export function searchPage(url: string): boolean {
  try {
    const u = new URL(url)
    const host = u.hostname.toLowerCase().replace(/^www\./, '')
    if (/^(?:[a-z]+\.)?(?:yandex\.[a-z.]+|ya\.ru)$/.test(host)) return /^\/(?:search|yandsearch)/.test(u.pathname)
    return /^(?:go\.mail\.ru|search\.yahoo\.com|search\.brave\.com|startpage\.com|ecosia\.org|yahoo\.com)$/.test(host) && /search|^\/do\//.test(u.pathname)
  } catch {
    return false
  }
}
/** A site's own search or category page: a query in the link or "search" in its path. */
export function searchLike(url: string): boolean {
  try {
    const u = new URL(url)
    return /[?&](?:q|query|cat|search|text|k|keywords?)=/i.test(u.search) || /\/search(?:\/|$|\?)/i.test(u.pathname)
  } catch {
    return false
  }
}
const NEVER = /(?:^|\.)(?:wikipedia\.org|wikimedia\.org|youtube\.com|google\.[a-z.]+|bing\.com|duckduckgo\.com|pinterest\.[a-z.]+|tiktok\.com)$/

/** The facts in one line, for reading dates off them. */
const factLine = (facts: Array<{ label: string; value: string }>) => facts.map((f) => f.value).filter(Boolean).join('; ')

/** A town as a key: its first word, so "Москва — Казань", "Москва – Казань" and "Москва, Казань" are one place. */
export function townKey(location: string): string {
  return (location.toLowerCase().match(/[\p{L}\p{N}]{2,}/u) ?? [''])[0]
}

/**
 * Two places written two ways are one when either names the other's town: a street address starts with its number
 * (it11 12-25: one craigslist RAV4 at "4301 MORRISON RD DENVER CO 80219" and at "Denver, CO", listed twice).
 */
export function samePlace(a: string, b: string): boolean {
  const words = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []).filter((w) => !/^\d+$/.test(w))
  const wa = words(a)
  const wb = words(b)
  if (!wa.length || !wb.length || wa[0] === wb[0]) return true
  return wa.includes(wb[0]) || wb.includes(wa[0])
}

/** The search for a business a list names without a site: its name, the thing looked for (unless the name says it), the town. */
export function lookupQuery(name: string, thing: string | undefined, location: string): string {
  const low = name.toLowerCase()
  const words = (thing ?? '').split(/\s+/).filter(Boolean).slice(0, 3)
  const said = words.some((w) => w.length >= 4 && low.includes(w.toLowerCase().slice(0, 5)))
  return [name, said ? '' : words.join(' '), placeOf(location)].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
}

/**
 * An offer listed under its poster's name ("mfreeze", "Иван П.": no number, one or two words) is named by the first
 * sentence of its note, when that names the thing. A train or a model ("Ласточка 752") keeps its name.
 */
/**
 * The asked days as ISO dates (the request's year, else the next time the day comes), at most a month of them: what a
 * row's weekdays are read against.
 */
export function askedDays(r: { from: string; to: string }, request: string, now: number): string[] {
  const today = new Date(now)
  const named = request.match(/(?<!\d)(20\d\d)(?!\d)/)?.[1]
  const [fm, fd] = r.from.split('-').map(Number)
  const [tm, td] = r.to.split('-').map(Number)
  const passed = fm * 100 + fd < (today.getUTCMonth() + 1) * 100 + today.getUTCDate()
  const year = named ? Number(named) : today.getUTCFullYear() + (passed ? 1 : 0)
  const start = Date.UTC(year, fm - 1, fd)
  const end = Date.UTC(fm * 100 + fd <= tm * 100 + td ? year : year + 1, tm - 1, td)
  const out: string[] = []
  for (let t = start; t <= end && out.length < 31; t += 86400000) out.push(new Date(t).toISOString().slice(0, 10))
  return out
}

/** A row that lists the weekdays it runs on, none of them an asked day ("Икар EO 63 … сб" for Sunday, January 10). */
export function weekdaysRuleOut(text: string, days: string[]): boolean {
  return days.length > 0 && days.every((d) => runsOn(text, d) === false)
}

/** A fare calendar's cell: a weekday and a day number only ("Sun 25", "Сб, 26"); its day. */
export function dayCell(name: string): number | undefined {
  const m = name.trim().match(/^(?:mon|tue|wed|thu|fri|sat|sun|пн|вт|ср|чт|пт|сб|вс)[a-zа-я]*\.?,?\s+(\d{1,2})$/iu)
  return m ? Number(m[1]) : undefined
}

/** A calendar cell's day against days asked within one month; across two months it is not judged. */
export function cellInRange(day: number, r: { from: string; to: string }): boolean {
  const [fm, fd] = r.from.split('-').map(Number)
  const [tm, td] = r.to.split('-').map(Number)
  return fm !== tm || (day >= fd && day <= td)
}

export function offerName(name: string, note: string, p: Profile): string {
  if (p.resultKind !== 'offer' || aboutPlan(name, p) || /\d/.test(name) || name.trim().split(/\s+/).length > 2) return name
  const first = note
    .split(/(?<=[.!?])\s+|\n/)[0]
    .replace(/^(?:продаю|продам|продаётся|продается|sell(?:ing)?|for sale:?)\s+/i, '')
    .replace(/[.!]+$/, '')
    .trim()
  return first.length >= 6 && first.length <= 90 && aboutPlan(first, p) ? first : name
}

/**
 * The sites the shop step could not read, from its log line ("shops of RU: 7 offers kept; not read: avito.ru: the shop
 * limited access (…); ozon.ru: asks to confirm …"): the answer names them (it6 12-24: Avito, Ozon and DNS were not
 * read and the answer did not say).
 */
/** The boards read that had no such ad: «boards of US: 0 ads kept («rent minivan»); nothing fitting on: craigslist.org». */
export function boardsEmpty(line: string): string[] {
  const m = line.match(/^(?:boards|shops) of [^:]+: [^;]*; nothing fitting on: ([^;]+)/)
  return m ? m[1].split(/,\s*/).map((h) => h.trim().toLowerCase()).filter(Boolean) : []
}

export function shopsNotRead(line: string): string[] {
  // a site the trip step could not read (phone run 9 12-30: Yandex Schedules shows a human check; the Saturday train
  // answer said «Ничего не выполняет все условия» and never named it): «blocked: host (why), skipped for this run»,
  // «rasp.yandex.ru: 0 trips kept (blocked: …)», «kiwi.com: 0 fares kept (blocked: …)»
  const one = line.match(/^blocked: ([a-z0-9-]+(?:\.[a-z0-9-]+)+) \(/i) ?? line.match(/^([a-z0-9-]+(?:\.[a-z0-9-]+)+): \d+ (?:trips|fares) kept\b.*\(blocked: /i)
  if (one) return [one[1].toLowerCase()]
  // the ad boards' line too: «boards of BY: 12 ads kept («аренда минивэна»); not read: kufar.by: …»
  const m = line.match(/^(?:shops|boards) of [^:]+: [^;]*(?:; (?!not read: )[^;]*)*; not read: ([\s\S]+)$/)
  if (!m) return []
  return [...m[1].matchAll(/(?:^|;\s*)([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?=:)/gi)].map((x) => x[1].toLowerCase())
}

/**
 * One itinerary at two near prices: a name with its departure and arrival times ("Frontier Airlines: EWR→MIA
 * 06:03–16:18") and prices within 3% are one flight sold twice (it6 12-24: Kiwi listed it at 113 € and 114 €, and the
 * answer gave it two lines). Fares without times, or further apart, are two offers (two Delta fares, two classes).
 */
/** A whole round trip in one row: its facts give the way back beside the way there, its price is for both. */
export function wholeTrip(l: Pick<Lead, 'facts'>): boolean {
  return (l.facts ?? []).some((f) => /^(?:back|return|inbound|обратно|назад)$/i.test(f.label.trim()) && Boolean(f.value))
}

/** A marketplace or retail chain: what it lists are products, never the firms a business search looks for. */
export function retailHost(url: string): boolean {
  return /(?:^|\/\/|\.)(?:amazon|ebay|walmart|etsy|aliexpress|target|bestbuy|costco|ozon|wildberries)\.[a-z.]+(?:\/|$)|market\.yandex\./i.test(url)
}

/** A product's name, not a firm's: it gives a pack size ("Olive Oil Merula 500ml", "Coupage 2,5 L", "2.5L Tin"). */
export function productName(name: string): boolean {
  return /(?<![\p{L}\p{N}])\d+(?:[.,]\d+)?\s*(?:ml|cl|l|lt|ltr|liters?|litres?|oz|fl\.?\s?oz|g|gr|kg|lbs?|pcs|pack|мл|л|кг|г|гр|шт)(?![\p{L}])|(?<![\p{L}])(?:tin|bottle|jar|can)s?(?![\p{L}])\s*$/iu.test(name)
}

/**
 * One unit seen twice: a used car's mileage, a VIN, a serial number, written the same on two rows (it9 12-25
 * en-used-rav4: "2019 Toyota RAV4 Limited, 40,387 mi" at $11,499 on one town's page of a site and $13,450 on
 * another's, two "fits"). Three digits at least, so "1 owner" is no identity.
 */
const UNIT_FACT = /mileage|odometer|miles|kilometers|пробег|vin|serial|imei|серийн/i
export function sameUnit(a?: Lead['facts'], b?: Lead['facts']): boolean {
  const ids = (f?: Lead['facts']) =>
    (f ?? [])
      .filter((x) => UNIT_FACT.test(x.label) && (x.value.match(/\d/g)?.length ?? 0) >= 3)
      .map((x) => `${x.label.toLowerCase().trim()}=${x.value.replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase()}`)
  const theirs = ids(b)
  return ids(a).some((x) => theirs.includes(x))
}

/**
 * A geographical indication (a PDO, a PGI, a DOP) names a region's product, never a firm that sells it (it9 12-25
 * en-olive-oil-suppliers: "Aceite Campo de Calatrava PDO" and seven more denominations "met" export to the US).
 */
/**
 * The description shown on a result, without the model's own verdicts on the conditions («Условие 'от частных лиц'
 * соблюдается по контексту», run 13 01-02): the conditions are checked by code, and its guess read as a fact.
 */
export function noVerdicts(what: string): string {
  return what
    .replace(/(?:^|(?<=[.;!]\s*))(?:услови[ея]|condition|criterion|requirement)\s*[«"'„“][^»"'“”]{1,80}[»"'“”][^.;!]*[.;!]?/giu, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export function originLabel(name: string, what: string): boolean {
  return (
    /(?<![\p{L}])(?:PDO|PGI|DOP|IGP|AOP|AOC|DOCG)(?![\p{L}])/u.test(name) ||
    /^\s*(?:protected (?:designation|denomination|geographical indication)|denominaci[oó]n de origen|indicaci[oó]n geogr[aá]fica protegida|appellation d'origine)/iu.test(what)
  )
}

// a firm's role, not its trade: what a supplier, a maker or a shop of anything is called
const ROLE_WORD = /^(?:suppl|expor|impor|produ|manuf|maker|whole|distr|vendo|compa|firm|facto|brand|trade|selle|shop|store|deale|bulk|поста|произ|оптов|дистр|завод|фабри|компа|магаз|прода|экспо|импор)/i
// a sentence about what a page did not say is no description of the firm
const NOT_SAID = /no (?:specific )?information|not (?:provided|specified|mentioned|stated|given)|(?<![\p{L}])n\/a(?![\p{L}])|full ranking|no se menciona|не (?:указан|упомина)|нет (?:данных|информации)/iu

/**
 * A firm that describes another trade: its own words (four at least, in the item's alphabet) name none of the
 * item's (it9 12-25 en-olive-oil-suppliers: a truffle grower, a sunflower-oil packer, a fruit-and-vegetable farm and a
 * cosmetics wholesaler among olive-oil suppliers, the farm second of all). Lowered, not dropped: a page may say less.
 */
export function otherTrade(item: string, name: string, about: string): boolean {
  const stems = (item.match(/\p{L}{4,}/gu) ?? []).filter((w) => !ROLE_WORD.test(w)).map((w) => w.toLowerCase().replace(/ё/g, 'е').slice(0, 4))
  if (!stems.length) return false
  const said = about
    .split(/(?<=[.!?])\s+/)
    .filter((s) => !NOT_SAID.test(s))
    .join(' ')
  if ((said.match(/\p{L}{3,}/gu) ?? []).length < 4) return false
  const cyr = (s: string) => /[а-яё]/i.test(s)
  if (cyr(item) !== cyr(said)) return false
  const own = `${name} ${said}`.toLowerCase().replace(/ё/g, 'е')
  return !stems.some((s) => own.includes(s))
}

/**
 * The price a sentence gives for an asked day, in a row about another day: «Рейс 28 декабря … цена 1 194 ₽. На 10
 * января цена 1 694 ₽.» (it10 12-25 ru-tickets-watch: the January 10 fare stayed "not confirmed" and the case found
 * no fare for the day). Only a sentence whose every day is asked, with money in it.
 */
/** The shorter name's words (three at least, one with letters) are all in the longer one. */
export function wordsWithin(a: string, b: string): boolean {
  const ws = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1))
  const [x, y] = [ws(a), ws(b)]
  const [s, l] = x.size <= y.size ? [x, y] : [y, x]
  return s.size >= 3 && [...s].some((w) => /\p{L}{3,}/u.test(w)) && [...s].every((w) => l.has(w))
}

// a carrier, a flight number, a clock time, an airport code pair or a ticket word: what a fare's row names
const FARE_WORD =
  /(?<![\p{L}])(?:рейс\p{L}*|flights?|airlines?|airways|авиа\p{L}*|билет\p{L}*|tickets?|fares?|поезд\p{L}*|trains?|автобус\p{L}*|bus|coach|ferry|паром\p{L}*|ryanair|wizz|easyjet|vueling|lufthansa|победа|аэрофлот|nordwind|smartavia|utair)(?![\p{L}])|\d{1,2}:\d{2}|→/iu
// "DP 6843", "DP-6843", "FR6000", "TIA - MXP": capitals only ("200ml 11%" is no flight)
const FARE_CODE = /(?<![\p{L}\d])(?:[A-Z][A-Z\d][\s-]?\d{2,4}|[A-Z]{3}\s*(?:-|–)\s*[A-Z]{3})(?![\p{L}\d])/u
export function fareLike(text: string): boolean {
  return FARE_WORD.test(text) || FARE_CODE.test(text)
}

/**
 * A day the text denies: «не для 10 января», «кроме 10 января», "not for January 10" (it11 12-25 ru-tickets-watch:
 * «Указано расписание рейсов в декабре 2026 года, но не для 10 января» passed as flying on January 10).
 */
export function deniedDate(text: string, r: DateRange): boolean {
  for (const m of text.matchAll(/(?<![\p{L}])(?:не|кроме|except|not)\s+(?:(?:для|на|в|for|on)\s+)?/giu)) {
    const after = text.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 30)
    if (datesIn(after).some((d) => inRange(d, r))) return true
  }
  return false
}

/** A name of codes and numbers only ("ГТ703 ГТ705 КТ602Б", "X-200 4/16"): it says nothing of what it is. */
export function wordless(name: string): boolean {
  return !/\p{L}{3,}/u.test(name.replace(/[\p{L}]*\d[\p{L}\d]*/gu, ' '))
}

export function askedDayPrice(text: string, r: DateRange): { price: string; said: string } | undefined {
  for (const seg of text.split(/;\s+|(?<=[.!?])\s+/u)) {
    const days = datesIn(seg)
    if (!days.length || !days.every((d) => inRange(d, r))) continue
    const price = moneyIn(seg)
    if (price) return { price, said: seg.trim() }
  }
  return undefined
}

export function sameFare(name: string, a: number, b: number): boolean {
  if (!/\d{1,2}:\d{2}\s*(?:[–—-]|→)\s*\d{1,2}:\d{2}/.test(name)) return false
  return Math.abs(a - b) <= Math.max(1, Math.min(a, b) * 0.03)
}

export class FindRunner {
  private lastSearch = 0
  /** Sites whose pages came back as a block page in this run: not asked again. */
  private blockedHosts = new Set<string>()
  /** Sites the browse layer's shop step could not read (named in the answer, never skipped by the page reader). */
  private notRead = new Set<string>()
  private emptyBoards = new Set<string>()
  private engineFails: Record<string, number> = {}
  private engineRestUntil: Record<string, number> = {}
  private searchCount = 0
  /** Searches in this session that brought anything back: none at all means the web is out of reach, not that nothing is left. */
  private answered = 0
  /** The searches typed into sites the task reads itself (ad boards, shops, fare sites) in this run: no web search. */
  private siteQueries = 0
  constructor(
    private deps: Deps,
    readonly runId: string
  ) {}

  private async log(kind: RunEvent['kind'], text: string) {
    await this.deps.store.addEvent({ runId: this.runId, at: this.deps.now(), kind, text })
  }

  private async run(): Promise<Run> {
    const run = await this.deps.store.getRun(this.runId)
    if (!run) throw new Error(`no run ${this.runId}`)
    return run
  }

  private async save(run: Run) {
    await this.deps.store.putRun(withPersonStatus(run, await this.deps.store.getRun(run.id)))
  }

  private ru(run: Run) {
    return isRu(`${run.brief.description} ${run.profile?.item ?? ''}`)
  }

  /** Works out what to look for, then starts at once (the card shows the plan; no review step). */
  async plan(signal?: AbortSignal): Promise<Run> {
    const run = await this.run()
    if (run.brief.shops) {
      // buying from the shop list: nothing to work out, the shops are visited directly (no model, no web search)
      const s = run.brief.shops
      run.profile = { offer: '', sellerWords: [], summary: s.product, buyerKind: 'both', segments: [], roles: [], triggers: [], areas: s.city ? [s.city] : [], languages: [], keywords: [], exclude: [], item: s.product, must: [], fields: ['price'], resultKind: 'offer' }
      await this.save(run)
      await this.log('info', `${s.keep ? 'keep looking' : 'price watch'}: ${s.product} · shops of ${s.country}${s.maxPrice ? ` · up to ${s.maxPrice}` : ''}`)
      return this.start()
    }
    const plan = asPlan(await this.deps.llm(planPrompt(run.brief)), run.brief, new Date(this.deps.now()))
    if (signal?.aborted) return run
    if (!plan.areas.length && run.brief.area?.trim()) plan.areas = [run.brief.area.trim()]
    if (run.brief.watch || wantsToBuy(run.brief.description)) {
      // a price watch or a purchase looks for offers, and every offer's price is noted; the thing itself is the first
      // condition (a list of cars passed other models as "a used Toyota RAV4")
      if (plan.resultKind !== 'offer') plan.must = offerMust(plan.item ?? '', plan.must ?? [], run.brief.description, plan.areas, plan.checks ? coded(plan.checks) : [])
      plan.resultKind = 'offer'
      if (!(plan.fields ?? []).some((f) => /price|cost|fare|rate|цен|стоимост|тариф/i.test(f))) {
        plan.fields = [this.ru(run) ? 'цена' : 'price', ...(plan.fields ?? [])].slice(0, 4)
      }
    }
    // private people's ads asked for («из рук в руки», "peer-to-peer"): a condition of every result, whatever the plan
    // wrote (real-app run 4 01-01: the model left «от частных лиц» out, and companies' ads were listed as the closest)
    Object.assign(plan, privateAsked(plan, run.brief.description, this.ru(run)))
    // a sort the request names and the searches drop is a condition of an offer ("зимние" of winter tyres)
    if (plan.resultKind === 'offer') plan.must = withSort(plan.item ?? '', plan.must ?? [], [...plan.segments, ...(plan.keywords ?? [])], run.brief.description)
    run.profile = plan
    await this.save(run)
    // stopped while the plan was written: the plan stays, the search does not start
    if (run.status === 'stopped') return run
    await this.log('info', `looking for: ${plan.item} · ${plan.segments.join('; ')}${plan.areas.length ? ` · in ${plan.areas.join('; ')}` : ''}${plan.must?.length ? ` · must: ${plan.must.join('; ')}` : ''}`)
    return this.start()
  }

  async start(): Promise<Run> {
    const run = await this.run()
    if (!run.profile) throw new Error('no plan yet')
    const now = this.deps.now()
    run.startedAt = run.startedAt ?? now
    if (run.schedule) {
      // a daily task: today's run searches for its own time, then waits for tomorrow
      run.schedule.sessionStart = now
      run.schedule.nextAt = 0
      run.deadline = now + run.schedule.sessionHours * 3600_000
    } else run.deadline = run.deadline ?? now + run.brief.hours * 3600_000
    run.status = 'running'
    await this.save(run)
    if (!run.brief.shops && (await this.deps.store.queries(this.runId)).length === 0) await this.addQueries(seedQueries(run.profile, run.brief), 0)
    return run
  }

  /**
   * A daily task's next day: the same searches again and every page read again (offers and prices change), plus
   * new searches if time is left. What was found before stays; a result seen again updates its facts.
   */
  async startDay(): Promise<Run> {
    const run = await this.run()
    if (!run.schedule || !run.profile) return this.start()
    this.answered = 0
    this.siteQueries = 0
    await this.deps.store.clearSeen(this.runId)
    for (const q of await this.deps.store.queries(this.runId)) {
      if (q.status !== 'pending') await this.deps.store.putQuery({ ...q, status: 'pending' })
    }
    while (await this.deps.store.takeCandidate(this.runId)) {
      // yesterday's queue is stale: today's searches fill it again
    }
    const late = run.schedule.nextAt > 0 && this.deps.now() - run.schedule.nextAt > 30 * 60_000
    await this.log('info', `day ${run.schedule.done + 1} of ${run.schedule.days}${late ? ' (late: the app was not running at the set time)' : ''}`)
    return this.start()
  }

  async loop(signal: AbortSignal): Promise<Run> {
    let emptyRounds = 0
    let began = false
    for (;;) {
      if (signal.aborted) return this.run()
      const run = await this.run()
      if (run.status !== 'running') return run
      if (run.brief.shops && this.deps.shops) return this.shopRun(run, signal)
      if (!began && this.deps.browse) {
        began = true
        const did = await this.deps.browse.begin(run, this.gated(run), signal, (t) => {
          for (const h of shopsNotRead(t)) this.notRead.add(h)
          for (const h of boardsEmpty(t)) this.emptyBoards.add(h)
          void this.log('read', t)
        })
        if (did) {
          run.stats.queries += did.queries
          this.siteQueries += did.queries
          run.stats.pages += did.pages
        }
        await this.recount(run)
        // stopped while the sites were read (a task changed in its chat): what they gave is kept, nothing more is done
        if (signal.aborted) return this.run()
      }
      if (run.deadline && this.deps.now() >= run.deadline) return run.schedule ? this.endDay(run) : this.finish(run, 'time')
      if (!run.schedule && run.brief.maxLeads > 0 && (run.stats.good ?? 0) >= run.brief.maxLeads) return this.finish(run, 'leads')
      while (this.deps.busy?.() && !signal.aborted) await this.deps.sleep(5000, signal)
      try {
        if (await this.readNext(run)) continue
        if (await this.runNextQuery(run, signal)) continue
        const added = await this.planRound(run)
        emptyRounds = added > 0 ? 0 : emptyRounds + 1
        if (emptyRounds >= FIND_LIMITS.emptyRounds) {
          if (this.noSearchAnswered(run)) {
            // owner 12-23: a ticket task said "completed" at once; when no search answers, nothing was searched yet:
            // try the searches again until the time is up, and say so instead of "nothing left to search"
            await this.log('error', 'no search answered (no connection?): trying again in a minute')
            for (const q of await this.deps.store.queries(this.runId)) {
              if (q.status === 'failed') await this.deps.store.putQuery({ ...q, status: 'pending' })
            }
            run.note = 'no_search'
            await this.save(run)
            emptyRounds = 0
            await this.deps.sleep(FIND_LIMITS.offlineRetryMs, signal)
            continue
          }
          return run.schedule ? this.endDay(run) : this.finish(run, 'exhausted')
        }
      } catch (e) {
        if (signal.aborted) return this.run()
        await this.log('error', errText(e).slice(0, 200))
        await this.deps.sleep(10_000, signal)
      }
    }
  }

  /** Web searches were made and none answered (the sites the task reads itself do not count). */
  private noSearchAnswered(run: Run): boolean {
    return this.answered === 0 && run.stats.queries - this.siteQueries > 0
  }

  private async finish(run: Run, why: 'time' | 'leads' | 'exhausted'): Promise<Run> {
    run.status = 'done'
    // a buying task with every shop unreadable says so as well
    // (real-app run 01-01) a task that had its results before any web search answered (27 Kufar ads for a limit of 25)
    // is no "search did not answer: check your connection"
    run.note = (why !== 'leads' && this.noSearchAnswered(run)) || (run.brief.shops && run.note === 'no_search') ? 'no_search' : why
    await this.save(run)
    await this.log('info', `finished: ${run.note}`)
    await this.checkAlert().catch(() => undefined)
    await this.deps.browse?.end(run, this.gated(run), undefined, (t) => void this.log('info', t)).catch((e) => this.log('error', `messages: ${errText(e).slice(0, 160)}`))
    await this.summarize().catch((e) => this.log('error', `summary: ${errText(e).slice(0, 160)}`))
    return this.run()
  }

  /**
   * A price watch: the cheapest offer seen in this run below the person's price becomes the run's alert (the app
   * tells the person). Only offers seen in this run count: an old price is no news.
   */
  async checkAlert(): Promise<Run['alert']> {
    const run = await this.run()
    const limit = run.brief.alertBelow
    if (!limit) return undefined
    const since = run.schedule?.sessionStart ?? run.startedAt ?? 0
    let best: Run['alert']
    const all = await this.deps.store.leads(this.runId)
    for (const l of all) {
      // only a good result: one shown to fit (its route, date, price), never a page that merely shows a number, nor a
      // price no one would ask for it (a fee read as the price)
      if ((l.seenAt ?? l.foundAt) < since || l.differs?.length || l.fit < GOOD_FIT || oddPrice(l, all)) continue
      const p = priceOf(l.facts)
      if (p && p.price < limit && (!best || p.price < best.price)) best = { at: this.deps.now(), name: l.name, value: p.value, price: p.price, url: l.url }
    }
    if (!best) return undefined
    const fresh = await this.run()
    fresh.alert = best
    await this.save(fresh)
    await this.log('info', `below ${limit}: ${best.name} ${best.value}`)
    return best
  }

  /** A daily task's run is over: today's summary, then wait for tomorrow (or end after the last day). */
  private async endDay(run: Run): Promise<Run> {
    const s = run.schedule!
    await this.checkAlert().catch(() => undefined)
    await this.deps.browse?.end(run, this.gated(run), undefined, (t) => void this.log('info', t)).catch((e) => this.log('error', `messages: ${errText(e).slice(0, 160)}`))
    await this.summarize().catch((e) => this.log('error', `summary: ${errText(e).slice(0, 160)}`))
    const fresh = await this.run()
    const sch = fresh.schedule!
    sch.done = s.done + 1
    fresh.deadline = undefined
    const offline = run.brief.shops ? fresh.note === 'no_search' : this.noSearchAnswered(run)
    if (sch.done >= sch.days) {
      fresh.status = 'done'
      fresh.note = offline ? 'no_search' : 'schedule'
      sch.nextAt = 0
    } else {
      fresh.status = 'scheduled'
      fresh.note = offline ? 'no_search' : undefined
      sch.nextAt = nextDaily(sch.at, sch.sessionStart ?? this.deps.now())
    }
    await this.save(fresh)
    await this.log('info', fresh.status === 'done' ? `finished: day ${sch.done} of ${sch.days}` : `day ${sch.done} of ${sch.days} done; next run ${new Date(sch.nextAt).toISOString()}`)
    return fresh
  }

  /**
   * A buying task's run: every shop on the list visited in site windows, each offer kept (its price history grows
   * day by day), then the report written by code: the lowest price and its change, or only the new listings.
   */
  private async shopRun(run: Run, signal: AbortSignal): Promise<Run> {
    const s = run.brief.shops!
    const lang = this.ru(run) ? 'ru' : 'en'
    const r = await this.deps.shops!({ product: s.product, country: s.country, city: s.city, maxPrice: s.maxPrice, text: run.brief.description }, signal, (line) => void this.log('read', line))
    if (signal.aborted) return this.run()
    const before = new Set((await this.deps.store.leads(this.runId)).map((l) => l.key))
    for (const o of r.offers.slice(0, 60)) {
      const key = `shop:${o.url}`
      const existing = await this.deps.store.getLead(this.runId, key)
      const facts = [{ label: lang === 'ru' ? 'цена' : 'price', value: money(o.price!, o.currency) }]
      const changed = existing?.facts?.[0] && existing.facts[0].value !== facts[0].value
      await this.deps.store.putLead({
        key,
        runId: this.runId,
        kind: 'business',
        name: o.title,
        what: [o.site, o.condition === 'used' ? (lang === 'ru' ? 'б/у' : 'used') : o.condition === 'new' ? (lang === 'ru' ? 'новое' : 'new') : ''].filter(Boolean).join(' · '),
        location: o.location ?? '',
        fit: 80,
        why: '',
        url: o.url,
        contacts: [],
        people: [],
        sources: [o.url],
        query: s.product,
        engine: o.site,
        foundAt: existing?.foundAt ?? this.deps.now(),
        facts,
        seenAt: this.deps.now(),
        history: changed ? [...(existing!.history ?? []), { at: existing!.seenAt ?? existing!.foundAt, facts: existing!.facts! }].slice(-14) : existing?.history,
      })
      if (!existing) await this.log('lead', `${o.title} — ${facts[0].value} (${o.site})`)
    }
    await this.recount(run)
    const fresh = await this.run()
    const prev = fresh.lows?.[fresh.lows.length - 1]
    const low = r.offers[0]
    if (low) fresh.lows = [...(fresh.lows ?? []), { at: this.deps.now(), price: low.price!, currency: low.currency ?? '', title: low.title, site: low.site, url: low.url }].slice(-30)
    const text = shopDigest(r, { lang, keep: s.keep, prev, isNew: (o) => !before.has(`shop:${o.url}`), day: fresh.schedule ? fresh.schedule.done + 1 : undefined, days: fresh.schedule?.days })
    fresh.summary = text
    if (fresh.schedule) fresh.summaries = [...(fresh.summaries ?? []), { at: this.deps.now(), text }]
    if (r.reads.length && r.reads.every((x) => x.status === 'blocked')) fresh.note = 'no_search'
    await this.save(fresh)
    return fresh.schedule ? this.endDay(fresh) : this.finish(fresh, 'exhausted')
  }

  /** The short answer at the end: the best three, why, and what is still to ask (a daily run: what changed). */
  async summarize(): Promise<string | undefined> {
    const run = await this.run()
    // a buying task's report is written by code in shopRun
    if (run.brief.shops) return run.summary
    const all = await this.deps.store.leads(this.runId)
    const since = run.schedule?.sessionStart ?? 0
    // a daily run sums up what it saw today
    const today = run.schedule ? all.filter((l) => (l.seenAt ?? l.foundAt) >= since) : all
    // a purchase's good offers from earlier days stay in the day's answer, marked so, when today did not see them again
    // (it6 12-24: rasp.yandex showed a CAPTCHA on day 2 and the report said nothing fits, although day 1 had found a
    // Pobeda fare at 1 694 ₽)
    const before =
      run.schedule && today.length && run.profile?.resultKind === 'offer'
        ? all.filter((l) => (l.seenAt ?? l.foundAt) < since && l.fit >= GOOD_FIT && !l.differs?.length)
        : []
    // a day that saw nothing again still reports (the best found so far, and that nothing new came up)
    const pool = (today.length ? [...today, ...before] : all).sort((a, b) => b.fit - a.fit)
    // the model reads the best few; code reads them all (it7 12-25: 34 good bikes, the answer chose the cheapest of 8)
    const results = pool.slice(0, FIND_LIMITS.summaryOf)
    if (!run.profile) return undefined
    if (!results.length) {
      // nothing kept: say so plainly, with what was asked and how much was searched (a top agent never goes silent)
      const ru = this.ru(run)
      const must = (run.profile.must ?? []).join(', ')
      const blocked = [...new Set([...this.blockedHosts, ...this.notRead])].slice(0, 6).join(', ')
      const empty = [...this.emptyBoards].slice(0, 6).join(', ')
      const text = ru
        ? `Ничего подходящего не нашлось${must ? ` (${must})` : ''}.${empty ? ` Подходящих объявлений нет на: ${empty}.` : ''}${blocked ? ` Не прочитаны (сайт не пустил): ${blocked}.` : ''} Запросов: ${run.stats.queries}, прочитано страниц: ${run.stats.pages}.`
        : `Nothing found that fits${must ? ` (${must})` : ''}.${empty ? ` No fitting ads on: ${empty}.` : ''}${blocked ? ` Not read (the site refused the visit): ${blocked}.` : ''} Searches: ${run.stats.queries}, pages read: ${run.stats.pages}.`
      const fresh = await this.run()
      fresh.summary = text
      if (fresh.schedule) fresh.summaries = [...(fresh.summaries ?? []), { at: this.deps.now(), text }]
      await this.save(fresh)
      return text
    }
    // a purchase: the offers with their prices and links; firms and people: each with its place, price, contact and
    // link. Written by code (nothing to invent). The model's "3 best" named a parent three maths tutors with no price,
    // phone or link and closed with "choose what fits your needs" (it12 12-27 Minsk, resultKind 'any')
    const o = { ru: this.ru(run), good: GOOD_FIT, since: run.schedule ? since : undefined, queries: run.stats.queries, pages: run.stats.pages, blocked: [...this.blockedHosts, ...this.notRead], empty: [...this.emptyBoards] }
    const text = run.profile.resultKind === 'offer' ? offerDigest(run.profile, pool, o) : firmsDigest(run.profile, pool, o)
    const fresh = await this.run()
    fresh.summary = text
    if (fresh.schedule) fresh.summaries = [...(fresh.summaries ?? []), { at: this.deps.now(), text }]
    await this.save(fresh)
    return text
  }

  private async addQueries(list: Array<{ text: string; angle: string }>, round: number): Promise<number> {
    const made = await this.deps.store.queries(this.runId)
    const existing = new Set(made.map((q) => normQuery(q.text)))
    // the same search in other words ("... deals", "... cheap", "... comparison") is made once
    const keys = new Set(made.map((q) => queryKey(q.text)))
    const profile = (await this.run()).profile
    let added = 0
    const dropped: string[] = []
    for (const q of list) {
      const text = q.text.replace(/\s+/g, ' ').trim().slice(0, 160)
      const key = normQuery(text)
      if (!text || text.split(' ').length < 2 || existing.has(key)) continue
      const why = botPageQuery(text) ? 'a block page' : q.angle === 'list' ? undefined : keys.has(queryKey(text)) ? 'same as one made' : profile ? uselessQuery(text, profile) : undefined
      if (why) {
        dropped.push(`${text} (${why})`)
        continue
      }
      existing.add(key)
      keys.add(queryKey(text))
      await this.deps.store.putQuery({ id: id(), runId: this.runId, text, angle: q.angle, round, status: 'pending', results: 0, leads: 0, createdAt: this.deps.now() })
      added++
    }
    if (dropped.length) await this.log('info', `searches not made: ${dropped.slice(0, 6).join(' · ')}`)
    return added
  }

  private async planRound(run: Run): Promise<number> {
    const queries = await this.deps.store.queries(this.runId)
    const found = (await this.deps.store.leads(this.runId)).sort((a, b) => b.fit - a.fit)
    const answer = (await this.deps.llm(
      anglesPrompt({
        plan: run.profile!,
        recent: queries.map((q) => q.text),
        good: queries.filter((q) => q.leads > 0).sort((a, b) => b.leads - a.leads).map((q) => q.text),
        found: found.slice(0, 8).map((l) => `${l.name} (${l.what})`),
        count: FIND_LIMITS.queriesPerRound,
      })
    )) as { queries?: Array<{ text?: string }> }
    run.rounds++
    const places = searchPlaces(run.profile!, run.brief)
    const from = run.placeCursor ?? 3
    const next = places.slice(from, from + FIND_LIMITS.placesPerRound)
    run.placeCursor = from + next.length
    await this.save(run)
    const list = [
      ...(answer?.queries ?? []).filter((q) => q.text).map((q) => ({ text: String(q.text), angle: 'model' })),
      ...placeQueries(run.profile!, next, this.ru(run)),
    ]
    const added = await this.addQueries(list, run.rounds)
    await this.log('info', `planned ${added} new searches (round ${run.rounds}${next.length ? `; places: ${next.join(' · ')}` : ''})`)
    return added
  }

  private async paceSearch(signal?: AbortSignal) {
    const wait = this.lastSearch + FIND_LIMITS.searchGapMs - this.deps.now()
    if (wait > 0) await this.deps.sleep(wait, signal)
    this.lastSearch = this.deps.now()
  }

  /** One search on every engine that is not resting, merged (same engine handling as the lead search). */
  private async searchAll(text: string, signal: AbortSignal): Promise<{ merged: Map<string, Hit & { engines: string[] }>; failed: string[]; asked: string[] }> {
    this.searchCount++
    const resting = (e: string) => (this.engineRestUntil[e] ?? 0) > this.searchCount
    const asked = this.deps.engines.some((e) => !resting(e)) ? this.deps.engines.filter((e) => !resting(e)) : this.deps.engines
    const answers: Array<{ engine: string; hits: Hit[] | null }> = await Promise.all(
      asked.map(async (engine) => ({ engine, hits: await this.deps.search(text, engine).catch(() => null) }))
    )
    const missed = answers.filter((a) => !a.hits && !(this.engineFails[a.engine] > 0))
    if (missed.length && !signal.aborted) {
      await this.deps.sleep(FIND_LIMITS.retryGapMs, signal)
      for (const a of missed) {
        if (signal.aborted) break
        a.hits = await this.deps.search(text, a.engine).catch(() => null)
      }
    }
    const merged = new Map<string, Hit & { engines: string[] }>()
    const failed: string[] = []
    for (const a of answers) {
      if (a.hits) this.engineFails[a.engine] = 0
      else if ((this.engineFails[a.engine] = (this.engineFails[a.engine] ?? 0) + 1) >= FIND_LIMITS.engineFailsToRest) {
        this.engineRestUntil[a.engine] = this.searchCount + FIND_LIMITS.engineRestSearches
      }
      if (!a.hits) {
        failed.push(a.engine)
        continue
      }
      for (const h of a.hits) {
        const k = urlKey(h.url)
        const m = merged.get(k)
        if (m) m.engines.push(a.engine)
        else merged.set(k, { ...h, engines: [a.engine] })
      }
    }
    return { merged, failed, asked }
  }

  private async runNextQuery(run: Run, signal: AbortSignal): Promise<boolean> {
    const queries = await this.deps.store.queries(this.runId)
    const q = queries.find((x) => x.status === 'pending')
    if (!q) return false
    await this.paceSearch(signal)
    if (signal.aborted) return true
    const { merged, failed, asked } = await this.searchAll(q.text, signal)
    await this.log('search', `${q.text}${failed.length ? `  (no answer: ${failed.join(', ')})` : ''}`)
    q.results = merged.size
    q.status = merged.size === 0 && failed.length === asked.length ? 'failed' : 'done'
    if (merged.size > 0) {
      this.answered++
      if (run.note === 'no_search') run.note = undefined
    }
    await this.deps.store.putQuery(q)
    run.stats.queries++
    run.stats.results += merged.size
    await this.save(run)
    const fresh: Array<Hit & { engines: string[] }> = []
    for (const h of merged.values()) {
      const k = urlKey(h.url)
      if (await this.deps.store.hasSeen(this.runId, k)) continue
      if (NEVER.test(domainOf(h.url)) || searchPage(h.url)) continue
      fresh.push(h)
    }
    await this.deps.store.markSeen(this.runId, fresh.map((h) => urlKey(h.url)))
    // ratings, directories and forum threads name many: mined for single results without asking the model first
    const lists = fresh.filter((h) => looksLikeList(h) || DIRECTORY.test(domainOf(h.url)) || isPost(h.url))
    await this.deps.store.pushCandidates(lists.map((h) => ({ ...h, runId: this.runId, kind: 'list' as const, guess: 60, query: q.text })))
    const single = fresh.filter((h) => !lists.includes(h))
    const personKind = run.profile!.resultKind === 'person'
    for (let i = 0; i < single.length; i += FIND_LIMITS.triageBatch) {
      const batch = single.slice(i, i + FIND_LIMITS.triageBatch)
      const answer = (await this.deps.llm(triagePrompt(run.profile!, batch))) as { kinds?: string[]; types?: number[] }
      const keep: Candidate[] = []
      batch.forEach((h, j) => {
        const kind = answer?.kinds?.[j]
        const type = Number(answer?.types?.[j] ?? 0)
        if (kind === 'list') keep.push({ ...h, runId: this.runId, kind: 'list', guess: 55, query: q.text })
        else if (kind === 'one' && type > 0) {
          keep.push({ ...h, runId: this.runId, kind: personKind ? 'person' : 'business', guess: 80 - Math.min(30, (type - 1) * 5), query: q.text })
        }
      })
      await this.deps.store.pushCandidates(keep)
    }
    return true
  }

  private async readNext(run: Run): Promise<boolean> {
    const batch: Candidate[] = []
    while (batch.length < FIND_LIMITS.readParallel) {
      const c = await this.deps.store.takeCandidate(this.runId)
      if (!c) break
      batch.push(c)
    }
    if (!batch.length) return false
    const pages = await Promise.all(batch.map((c) => (SNIPPET_ONLY.test(domainOf(c.url)) ? Promise.resolve(undefined) : this.readPage(c.url))))
    for (let i = 0; i < batch.length; i++) {
      if (batch[i].kind === 'list') await this.mineList(run, batch[i], pages[i])
      else await this.readResult(run, batch[i], pages[i])
    }
    return true
  }

  private async readPage(url: string, quiet = false): Promise<Page | undefined> {
    url = plainUrl(url)
    const host = domainOf(url)
    if (this.blockedHosts.has(host)) return undefined
    try {
      const page = await (this.deps.browse ? this.deps.browse.open(url) : this.deps.fetch(url))
      const block = blockPage(page)
      if (block) {
        // a block page is no page: never read, the site not asked again (it4: 2gis "DDoS-Guard" read as lists)
        this.blockedHosts.add(host)
        await this.log('read', `blocked: ${host} (the page is a block page: «${block}»), skipped for this run`)
        return undefined
      }
      await this.log('read', url)
      return page
    } catch (e) {
      // a host that refused once is skipped for the run: the browsing step said so once already
      if (!quiet && !/skipped for this run/.test(errText(e))) await this.log('error', `could not read ${url}: ${errText(e).slice(0, 120)}`)
      return undefined
    }
  }

  /** The key of one result: a company's domain; a person, an offer or a listing by its own page. */
  private keyOf(run: Run, c: Candidate): string {
    const domain = domainOf(c.url)
    return run.profile!.resultKind === 'business' && !SNIPPET_ONLY.test(domain) && !c.fromList ? domain : urlKey(c.url)
  }

  private async readResult(run: Run, c: Candidate, page: Page | undefined) {
    const p = run.profile!
    const domain = domainOf(c.url)
    const key = this.keyOf(run, c)
    if (!key) return
    if (key === domain) {
      if (await this.deps.store.hasSeen(this.runId, `domain:${domain}`)) return
      await this.deps.store.markSeen(this.runId, [`domain:${domain}`])
    }
    if (!page && c.fromList) {
      // a site copied from a list that does not open: look it up by name instead of guessing
      await this.addQueries([{ text: `${c.title} ${c.snippet}`.trim(), angle: 'list' }], run.rounds)
      return
    }
    let text = `${c.title}\n${c.snippet}`
    let contacts: Contact[] = contactsIn(`${c.url} ${text}`, c.url, 'snippet')
    const sources = [c.url]
    if (page) {
      run.stats.pages++
      text = `${page.title}\n${page.content}`
      contacts = mergeContacts(contacts, contactsIn(page.content, c.url, 'page'))
      if (p.resultKind !== 'offer' && !contacts.some((x) => x.type === 'email' || x.type === 'phone')) {
        const more = await this.contactPage(c.url)
        if (more) {
          run.stats.pages++
          contacts = mergeContacts(contacts, more.contacts)
          sources.push(more.url)
        }
      }
      await this.save(run)
    }
    // the page's title, then the part of it about what we look for (not its menus)
    const read = page ? `${page.title}\n${focusText(page.content, planWords(p), FIND_LIMITS.pageChars - page.title.length)}` : text
    const answer = (await this.deps.llm(resultPrompt(p, c.url, read.slice(0, FIND_LIMITS.pageChars), page ? 'page' : 'search snippet only'))) as {
      single?: boolean
      type?: number
      name?: string
      what?: string
      location?: string
      facts?: unknown
      must?: string[]
      why?: string
    }
    const type = Number(answer?.type ?? 0)
    if (!answer || answer.single === false || type < 1 || type > p.segments.length || !answer.name?.trim()) {
      await this.log('info', `skipped ${c.url}: ${!answer || type < 1 ? 'not what we look for' : 'not a single one'}`)
      return
    }
    if (!plausibleName(answer.name, `${c.title} ${c.url} ${text}`, p.resultKind === 'offer')) {
      await this.log('info', `skipped ${c.url}: "${answer.name.trim().slice(0, 80)}" is not a name on the page`)
      return
    }
    if (this.genericName(p, answer.name)) {
      await this.log('info', `skipped ${c.url}: names only what we look for ("${answer.name.trim()}")`)
      return
    }
    const part = p.resultKind === 'offer' ? partName(answer.name, run.brief.description) : undefined
    if (part) {
      await this.log('info', `skipped ${answer.name.trim()}: a part or an accessory ("${part}"), not the thing`)
      return
    }
    const must = p.must ?? []
    // a price that is the asked limit and nowhere on the page is the request said back (it15 12-30: "$22,000")
    const PRICE_LABEL = /price|cost|fare|цен|стоим|тариф/i
    const noEcho = (fs: Array<{ label: string; value: string }>) =>
      fs.map((f) => (PRICE_LABEL.test(f.label) && limitEchoed(f.value, p.checks?.price, read) ? { ...f, value: '' } : f))
    const facts0 = noEcho(readFacts(p.fields ?? [], answer.facts))
    const own = `${answer.name} ${answer.what ?? ''} ${answer.why ?? ''}`
    // a return trip's fare home: judged as the trip the other way on the days of the return (it7 12-25)
    const routeTexts = [`${own} ${answer.location ?? ''}`, routeInUrl(c.url)]
    const back = p.resultKind === 'offer' && isBack(p.checks, routeTexts)
    const checks = back ? backChecks(p.checks) : p.checks
    // its own words, or its link's route in codes (aviasales' /routes/kzn/mow is Kazan → Moscow)
    if (checks?.trip && p.resultKind === 'offer' && routeTexts.some((t) => checkTrip(checks.trip!, t) === 'no')) {
      await this.log('info', `skipped ${answer.name.trim()}: another route`)
      return
    }
    if (checks?.trip && p.resultKind === 'offer' && otherCabin(`${answer.name} ${answer.what ?? ''} ${c.url} ${page?.title ?? ''}`, run.brief.description)) {
      await this.log('info', `skipped ${answer.name.trim()}: a dearer cabin than asked (business or first class)`)
      return
    }
    // the offer's own words as evidence: its name and what it is, never the model's reasons or words that only say
    // the request back ("Поиск билетов ... на 10 января" is no fare for January 10)
    const what0 = unechoed(answer.what ?? '', must, checks)
    const said0 = [answer.name, what0].filter((x) => x && !echoes(x, run.brief.description)).join(' ')
    const said = must.map((m, i) => {
      // a price and a date are read off the offer and compared by code (owner 12-24: the model said "no" to real fares)
      const code = codeVerdict(m, checks, isDateCond, [factLine(facts0), said0, read], [priceOf(facts0)?.value ?? '', said0], `${answer.name} ${what0}`, read)
      if (code) return code
      const a = answer.must?.[i] ?? 'unknown'
      const v = a === 'no' && doubtfulNo(m, read, p.resultKind === 'business') ? 'unknown' : a
      // what its own words state word for word is met (it12 12-27: «Import and Export of olive and avocado oil in bulk»
      // left "export" to confirm)
      return v === 'unknown' && !codeChecked(m, checks, isDateCond) && ownSays(m, `${answer.name} ${what0} ${factLine(facts0)}`) ? 'yes' : v
    })
    // the page's own link was searched for another day: its fare is that day's (dt=2027-02-05)
    const linkDay = checks?.dates ? dateInUrl(c.url) : undefined
    // a schedule row's weekdays, none of them an asked day (a1's runsOn; it9 12-25: Икар «сб» for Sunday the 10th)
    const asked = checks?.dates ? askedDays(checks.dates, run.brief.description, this.deps.now()) : []
    // the row's own words first: a fact the reader filled with the asked day («расписание: 10 января») hid «вт, чт»
    const offDay = checks?.dates && (weekdaysRuleOut(`${answer.name} ${answer.what ?? ''}`, asked) || weekdaysRuleOut(`${answer.name} ${answer.what ?? ''} ${factLine(facts0)}`, asked))
    const linkOther = Boolean(linkDay && checkDates(checks!.dates!, linkDay) === 'no')
    // the link's whole day in another year: the page's "December 26" is that year's (it15 12-30: exa's 2027-12-26 board)
    const yearOff = Boolean(linkDay && linkYearOff(checks!.dates!, linkDay, run.brief.description, new Date(this.deps.now())))
    // the link's day decides only where the page said nothing; the row's own weekdays and the link's year always do
    for (let i = 0; i < must.length; i++) if (isDateCond(must[i]) && (offDay || yearOff || (linkOther && said[i] === 'unknown'))) said[i] = 'no'
    // a sentence of the row that prices the asked day: that day's fare
    const dayPrice = checks?.dates && !offDay && !linkOther && !yearOff ? askedDayPrice(answer.what ?? '', checks.dates) : undefined
    if (dayPrice) {
      for (let i = 0; i < must.length; i++) {
        if (isDateCond(must[i])) said[i] = 'yes'
        else if (checks?.price && isPriceCond(must[i])) said[i] = checkPrice(checks.price, dayPrice.price)
      }
    }
    const fails = must.filter((_, i) => said[i] === 'no')
    // a fare home on another day is no fare of the trip at all
    const otherDate = !back && this.otherDate(run, fails, `${own} ${read}`)
    if (fails.length && !otherDate) {
      await this.log('info', `skipped ${answer.name.trim()}: not ${fails.join(', ')}`)
      return
    }
    const meets = must.filter((_, i) => said[i] === 'yes')
    const unknown = must.filter((_, i) => said[i] === 'unknown')
    // an average over months is no fare (it9 12-25: trip.com's "based on average prices across airlines" at US$130)
    const averaged = p.resultKind === 'offer' && averagePrice(`${answer.name} ${answer.what ?? ''}`)
    // (the note's "Under $22,000: unknown" is no price either)
    const facts1 = noEcho(withPrice(facts0, averaged ? '' : answer.what ?? '', averaged ? '' : answer.why ?? '')).filter((f) => !averaged || !/price|cost|fare|цен|стоим|тариф/i.test(f.label))
    const priceLabel = (l: string) => /price|cost|fare|цен|стоим|тариф/i.test(l)
    const facts = dayPrice
      ? [
          { label: facts1.find((f) => priceLabel(f.label))?.label ?? 'price', value: dayPrice.price },
          { label: isRu(run.brief.description) ? 'на дату' : 'on the day', value: dayPrice.said },
          ...facts1.filter((f) => !priceLabel(f.label)),
        ]
      : facts1
    const inPlace = this.inPlace(run, `${answer.location ?? ''} ${text.slice(0, 1500)} ${read}`)
    const reach = contacts.some((x) => x.type === 'email' || x.type === 'phone')
    // a purchase looks for prices: an offer page that shows none (an airline's route page, "цена не указана") is no
    // good result, whatever else it says (it1 12-24: eight priceless route pages topped a ticket search)
    const priceless = this.wantsPrice(run) && !priceOf(facts)
    const unsure = this.unsure(run, unknown, checks, own, read, routeInUrl(c.url))
    const fit = Math.min(
      // below a fare of the route for another date: that one at least shows a real price of the trip
      priceless || unsure ? FIND_LIMITS.minFit : 100,
      60 - Math.min(16, (type - 1) * 4) + meets.length * 8 + (inPlace ? 10 : 0) + (reach ? 8 : 0) + facts.filter((f) => f.value).length * 2 -
        (otherDate ? 12 : 0)
    )
    if (fit < FIND_LIMITS.minFit) {
      await this.log('info', `skipped ${answer.name.trim().slice(0, 60)}: a weak match (${fit})`)
      return
    }
    await this.keep(run, c, {
      key,
      name: answer.name.trim(),
      what: noVerdicts((answer.what ?? '').trim()),
      location: placeOf(answer.location),
      fit,
      why: (answer.why ?? '').trim() || p.segments[type - 1],
      contacts: rankEmails(contacts, SNIPPET_ONLY.test(domain) ? '' : domain),
      sources,
      facts,
      meets,
      unknown,
      differs: otherDate ? fails : undefined,
      ...(back ? { leg: 'back' as const } : {}),
      excerpt: text.replace(/\s+/g, ' ').trim().slice(0, 1200),
    })
  }

  /** One likely contact page of the same site (a missing page costs a Tor round trip, not model time). */
  private async contactPage(url: string): Promise<{ url: string; contacts: Contact[] } | undefined> {
    let origin = ''
    try {
      origin = new URL(url).origin
    } catch {
      return undefined
    }
    const paths = FIND_LIMITS.contactPaths.filter((path) => urlKey(origin + path) !== urlKey(url))
    const pages = await Promise.all(paths.map((path) => this.readPage(origin + path, true)))
    for (let i = 0; i < paths.length; i++) {
      const found = pages[i] ? contactsIn(pages[i]!.content, origin + paths[i], 'page') : []
      if (found.length) return { url: origin + paths[i], contacts: found }
    }
    return undefined
  }

  /**
   * An offer not shown to fit what code checks: a price, a date, a year or a make it leaves unsaid, or a trip none
   * of whose places its words or page name. Kept, but never a good result, and never a price alert.
   */
  private unsure(run: Run, unknown: string[], checks: Checks | undefined, ...texts: string[]): boolean {
    const p = run.profile!
    if (sellerOpen(unknown, checks)) return true
    if (p.resultKind !== 'offer') return false
    if (unknown.some((m) => codeChecked(m, checks, isDateCond))) return true
    // its own words or its page, each read apart (a location "Казань" put before the page's "Москва — Казань" is no
    // route the wrong way round)
    const trip = checks?.trip
    return Boolean(trip && !texts.some((t) => checkTrip(trip, t) === 'yes'))
  }

  /**
   * The store as the browsing step sees it: a fare or offer it keeps meets the same code checks as any result (it2
   * 12-24: a ticket site's own page of US–Dubrovnik round trips at $660 was kept for "under 100 euro, December 26–30"
   * with the asked date stamped on it). Over the price limit or another route: dropped. Its own words name no place
   * of the trip, or show another date: kept low, never good.
   */
  private gated(run: Run): Deps['store'] {
    const store = this.deps.store
    const check = (l: Lead): Lead | string => {
      const p = run.profile
      const c = p?.checks
      if (!c || p?.resultKind !== 'offer') return l
      const own = l.what ?? ''
      // the road to a nearby airport is said apart in the answer, not read as a flight's time or route (it8 12-25)
      const facts = factLine((l.facts ?? []).filter((f) => !GROUND_FACT.test(f.label)))
      // a results page's address names the search it shows (kiwi.com/.../new-york-city-.../miami-.../2027-01-10)
      let where = ''
      try {
        where = decodeURIComponent(new URL(l.url).pathname).replace(/[-_/+]+/g, ' ')
      } catch {
        // no address
      }
      const price = priceOf(l.facts)?.value ?? moneyIn(own) ?? ''
      if (c.price && price && checkPrice(c.price, price) === 'no') return `over the price limit (${price})`
      // the checks a page's own result meets (it7 12-25: a site window's US eBay bikes in dollars and two helmets were
      // kept for "an adult bike in Manchester, under £80": the market, the part and the code conditions were never asked)
      const abroad = otherMarket(run.brief.description, p.areas, l.url, price, l.location ?? '')
      if (abroad) return `a shop in another country (${abroad})`
      if (partName(l.name, run.brief.description)) return 'a part or an accessory, not the thing'
      const pickup = c.trip || c.near ? undefined : pickupNear(run.brief.description, p.areas)
      const near = pickup ? checkNear(pickup, `${l.name} ${l.location ?? ''}`) : undefined
      if (near === 'no' || (pickup && near !== 'yes' && otherTownInUrl(l.url, pickup.place))) return 'in another town, collected in person'
      // who it is for, asked or not among the conditions ("an adult bike" may be the plan's item, not a condition)
      if (c.audience && checkAudience(c.audience, `${l.name} ${own}`) === 'no') return `not ${c.audience.cond}`
      const said: Record<string, Verdict | undefined> = {}
      for (const m of p.must ?? []) {
        if (isPriceCond(m) || (c.dates && isDateCond(m))) continue
        // a board's own mark of the seller: a company's ad stays, listed apart as one, never meeting «от частных лиц»
        if (c.seller?.cond === m && l.seller) {
          said[m] = l.seller === 'private' ? 'yes' : 'unknown'
          continue
        }
        said[m] = codeVerdict(m, c, isDateCond, [facts, own], [price, own], `${l.name} ${own}`)
        // how the trip is made, when the row does not say: the results page's address (aviasales.ru/search/…), else
        // open. No model reads a site window's rows, so "not said" was neither met nor open, and the answer listed
        // them as meeting every condition (12-31 phone run 17: ten aviasales flights «Подходят … (поездом)»)
        if (c.mode && isModeCond(m, c.mode) && said[m] === undefined) said[m] = checkMode(c.mode, `${l.name} ${own} ${facts} ${l.url}`)
        // the one train asked for: a flight site's row is no train, by the results page's address too
        if (c.mode && c.vehicle && isVehicleCond(m, c.vehicle) && said[m] === 'unknown' && checkMode(c.mode, `${l.name} ${own} ${facts} ${l.url}`) === 'no') said[m] = 'no'
        if (said[m] === 'no') return `not ${m}`
      }
      // what the row confirms and what it leaves open: an open code-checked condition (a size, a make, who it is for)
      // keeps it below the fits (it8 12-25: WB's "велосипед горный" at 3 000 ₽ listed as meeting «взрослый»)
      const who = c.audience ? checkAudience(c.audience, `${l.name} ${own}`) : undefined
      const open = Object.keys(said).filter((m) => said[m] === 'unknown' && (codeChecked(m, c, isDateCond) || m === c.audience?.cond || (c.mode && isModeCond(m, c.mode))))
      if (c.audience && who === 'unknown' && !open.includes(c.audience.cond)) open.push(c.audience.cond)
      // a used thing collected in person that names no town: below the ones in the place (it8 12-25: eBay's UK-wide
      // auctions at fit 70-85 over the Marple, Bolton and Swinton bikes at 64)
      if (pickup && near === 'unknown' && isUsed(`${l.name} ${l.what}`)) open.push(pickup.cond)
      const met = Object.keys(said).filter((m) => said[m] === 'yes')
      const marks = { meets: met, unknown: open.length ? open : undefined, ...(open.length ? { fit: Math.min(l.fit, FIND_LIMITS.minFit) } : {}) }
      const coded = routeInUrl(l.url)
      // a return trip's fare home: the trip the other way, on the days of the return
      // (a row that names no place: the results page's address names the search, kiwi.com/.../milan-italy/dubrovnik-...)
      const rowTexts = [own, l.name, facts, coded]
      // a whole round trip (a 'back' fact beside the 'flight' one, the price for both) is no way back: a1's Kiwi rows
      const back = !wholeTrip(l) && (isBack(c, rowTexts) || (Boolean(c.trip) && rowTexts.every((t) => checkTrip(c.trip!, t) !== 'yes') && isBack(c, [where])))
      const cx = back ? backChecks(c)! : c
      const leg = back ? { leg: 'back' as const } : {}
      if (cx.trip && [own, l.name, facts, coded].some((t) => checkTrip(cx.trip!, t) === 'no')) return 'another route'
      if (cx.trip && otherCabin(`${l.name} ${own} ${l.url}`, run.brief.description)) return 'a dearer cabin than asked'
      // the row's name may be the ask written back ("kayak.com: Dubrovnik → any European city"): no evidence of a route
      const route = cx.trip ? ([own, facts, where, coded].some((t) => checkTrip(cx.trip!, t) === 'yes') ? 'yes' : 'unknown') : 'yes'
      const date = cx.dates ? checkDates(cx.dates, own, facts) : 'yes'
      if (date === 'no') return back ? 'a fare home on another day' : { ...l, fit: Math.min(l.fit, GOOD_FIT - 8), differs: [c.dates!.text] }
      // its route, date or price not shown by the row itself: the page's claim, kept low; a day it does not show is
      // said open (12-30 phone run 14: raspisanija.ru's ten trains with no day on them were listed as meeting
      // «1 января»: its form had taken the day, its results page showed none)
      const undated = date === 'unknown' && cx.dates ? { unknown: [...(marks.unknown ?? []), cx.dates.text] } : {}
      if (route !== 'yes' || date === 'unknown' || (c.price && !price)) return { ...l, ...leg, ...marks, ...undated, fit: Math.min(l.fit, FIND_LIMITS.minFit) }
      return { ...l, ...leg, ...marks }
    }
    return new Proxy(store, {
      get: (t, k, r) => {
        if (k === 'putLead')
          return async (l: Lead) => {
            const ok = check(l)
            if (typeof ok === 'string') {
              await this.log('info', `skipped ${l.name} (from a site window): ${ok}`)
              return
            }
            // the same offer at the same price under another address is one offer (it2: two market cards each)
            // "Unnamed Unisex Muddyfox Impel" is "Unisex Muddyfox Impel" at £65 too (it9 12-25)
            const same = (x: Lead) =>
              x.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^(?:unnamed|untitled|no name|без названия|безымянн\p{L}*)\s+/u, '')
            const price = priceOf(ok.facts)?.price
            const all = await t.leads(ok.runId)
            if (price !== undefined && all.some((x) => x.key !== ok.key && same(x) === same(ok) && priceOf(x.facts)?.price === price)) return
            // one flight by its times at a near price under another address is that flight seen again: the row
            // found before takes today's price (it9 12-25 en-flight-watch: Frontier EWR→MIA 06:03–13:38 at 109 €
            // "found on an earlier day" and at 110 € "NEW", two lines)
            const twin = price === undefined ? undefined : all.find((x) => x.key !== ok.key && same(x) === same(ok) && priceOf(x.facts) !== undefined && sameFare(ok.name, price, priceOf(x.facts)!.price))
            if (twin) {
              const moved = priceOf(twin.facts)!.price !== price
              return t.putLead({ ...ok, key: twin.key, foundAt: twin.foundAt, history: moved ? [...(twin.history ?? []), { at: twin.seenAt ?? twin.foundAt, facts: twin.facts! }].slice(-14) : twin.history })
            }
            return t.putLead(ok)
          }
        const v = Reflect.get(t, k, r)
        return typeof v === 'function' ? v.bind(t) : v
      },
    })
  }

  /** A purchase whose results are compared by price: a price limit, a price alert, or a price among the facts. */
  private wantsPrice(run: Run): boolean {
    const p = run.profile!
    return p.resultKind === 'offer' && Boolean(p.checks?.price || run.brief.alertBelow || (p.fields ?? []).some((f) => /price|cost|fare|цен|стоим|тариф/i.test(f)))
  }

  /**
   * An offer whose only failed conditions are dates, and whose own text names every place of the task (New York and
   * Miami: a Dallas to Miami fare on the same page is no fare of the route): kept as a price for another date.
   */
  private otherDate(run: Run, fails: string[], text: string): boolean {
    if (run.profile!.resultKind !== 'offer' || !fails.length || !fails.every(isDateCond)) return false
    // a trip with alternatives ("from Dubrovnik or Tivat to any European city"): one of its starts, the right way round
    if (run.profile!.checks?.trip) return checkTrip(run.profile!.checks.trip, text) === 'yes'
    const low = text.toLowerCase()
    // word stems: "из Москвы в Казань" names Москва
    return run.profile!.areas.every((a) =>
      a
        .toLowerCase()
        .split(',')[0]
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length > 2)
        .every((w) => low.includes(w.slice(0, 5)))
    )
  }

  private inPlace(run: Run, text: string): boolean {
    return [...run.profile!.areas, run.brief.area ?? ''].some((a) => namesPlace(a, text))
  }

  /** A list, rating or forum thread: the single results it names, with what it says about them. */
  private async mineList(run: Run, c: Candidate, page: Page | undefined) {
    const text = page ? page.content : `${c.title}\n${c.snippet}`
    if (page) {
      run.stats.pages++
      await this.save(run)
    }
    if (text.length < 200) {
      if (page) await this.log('info', `list ${domainOf(c.url)}: the page came back nearly empty (${text.length} characters)`)
      return
    }
    const coded = routeInUrl(c.url)
    // a list of another route's fares ("/routes/kzn/mow" for Moscow → Kazan): none of its entries is the trip
    const trip0 = run.profile!.resultKind === 'offer' ? run.profile!.checks?.trip : undefined
    if (trip0 && checkTrip(trip0, coded) === 'no' && !isBack(run.profile!.checks, [coded])) {
      await this.log('info', `list ${domainOf(c.url)}: another route (${coded})`)
      return
    }
    const answer = (await this.deps.llm(listPrompt(run.profile!, c.url, focusText(text, planWords(run.profile!), FIND_LIMITS.listChars)))) as {
      entries?: Array<{ name?: string; website?: string; location?: string; note?: string; facts?: unknown; must?: string[] }>
    }
    const p = run.profile!
    const must = p.must ?? []
    let kept = 0
    const host = domainOf(c.url).split('.')[0]
    const places = new Set([...run.profile!.areas, run.brief.area ?? ''].map((a) => a.toLowerCase().split(',')[0].trim()))
    const toRead: Candidate[] = []
    const searches: Array<{ text: string; angle: string }> = []
    let path = c.url
    try {
      path = decodeURIComponent(new URL(c.url).pathname)
    } catch {
      // the url as it is
    }
    const pageAbout = `${c.title} ${page?.title ?? ''} ${path.replace(/[-_/.]+/g, ' ')} ${coded}`
    // a list about what we look for may name its entries only ("Анна С."); any other list's entries must say it
    // themselves (the task test set: 8 "cosmetics suppliers" were a franchise catalogue's delivery and CRM firms)
    const onTopic = aboutPlan(pageAbout, p)
    // a trip: an entry that names one end of it and not the other is another route (Москва — Сочи for Moscow-Kazan)
    const ends = p.areas.map((a) =>
      a
        .toLowerCase()
        .split(',')[0]
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length > 2)
        .map((w) => w.slice(0, 5))
    )
    const trip = p.checks?.trip
    const route = !trip && ends.length >= 2 && isRoute(run.brief.description)
    let offTopic = 0
    let otherRoute = 0
    const entries = answer?.entries ?? []
    for (const e of entries) {
      const name0 = e.name?.trim() ?? ''
      if (!name0 || places.has(name0.toLowerCase()) || (host.length > 3 && name0.toLowerCase() === host)) continue
      if (!plausibleName(name0, text, p.resultKind === 'offer')) continue
      // "math tutor" is what we look for, not one of them (a directory's own search page)
      if (this.genericName(p, name0)) continue
      // a forum's list names the poster ("mfreeze": "Велосипед Scott Voltage YZ1 Disc 2005. Цена 7000"): an offer is
      // named by what it sells (it6 12-24)
      // a fare calendar's cell ("Sun 25" at €103 on booking.com's Tivat - Milan page; it9 12-25): named by the page's
      // route, its day read against the days asked
      const cellDay = p.resultKind === 'offer' ? dayCell(name0) : undefined
      const name = cellDay !== undefined ? `${(page?.title || c.title).split(/\s[|–—-]\s/)[0].trim()} — ${name0}` : offerName(name0, e.note ?? '', p)
      // a part or an accessory named after the thing ("Toyota RAV4 floor mat")
      if (p.resultKind === 'offer' && partName(name, run.brief.description)) {
        offTopic++
        continue
      }
      // another kind the page sells beside the asked one ("Велосипеды и самокаты": an e-scooter is no bike)
      const sibling = p.resultKind === 'offer' && p.item ? siblingKind(name, p.item, `${c.title} ${page?.title ?? ''}`) : undefined
      if (sibling) {
        await this.log('info', `skipped ${name} (listed on ${domainOf(c.url)}): another kind of thing (${sibling}…), not ${p.item}`)
        continue
      }
      // a list of a dearer cabin's fares (it15 12-30 en-flight-watch: priceline's "business-class-flights-from-new-york"
      // page gave "American Airlines — $815" as one that may fit a one-way flight)
      if (p.checks?.trip && p.resultKind === 'offer' && otherCabin(`${name} ${e.note ?? ''} ${c.url} ${page?.title ?? ''} ${c.title}`, run.brief.description)) {
        await this.log('info', `skipped ${name} (listed on ${domainOf(c.url)}): a dearer cabin than asked`)
        continue
      }
      // checked like a page of its own: a condition it fails drops it (and the search for it)
      // the entry's own words only: the rest of the list names other entries (Kuppersberg is no Bosch)
      const about = `${name} ${e.note ?? ''} ${e.location ?? ''}`
      // an offer with a price on a fare or shop page is what a purchase looks for, in whatever words it is listed
      // ("Победа DP 6843, 1 692 ₽" on an English page about air tickets)
      // a thing bought in a shop or off a board is said by its own words: on a board's "all goods" page a price says
      // nothing of what is sold (it10 12-25 ru-bike-week: «ГТ703 ГТ705 КТ602Б ГТ402 1Т910АД» at 100 ₽, transistors,
      // was a bike that "may fit"; puppies on the same page were dropped only for their price)
      const fares = Boolean(trip) || route || Boolean(p.checks?.dates)
      // and a fare names a carrier, a time, a flight or a ticket, or a place of the trip (it11 12-25 ru-tickets-dbv-milan:
      // Prosecco di Treviso at €2.55 from a wine shop, found by looking up "Treviso", was "closest" to the tickets)
      const fareRow = fareLike(about) || ends.some((e) => e.some((w) => about.toLowerCase().includes(w)))
      const priced = p.resultKind === 'offer' && fares && fareRow && Boolean(moneyIn(about) ?? priceOf(readFacts(p.fields ?? [], e.facts)))
      if ((!onTopic && !priced && !aboutPlan(about, p)) || (p.resultKind === 'offer' && !fares && wordless(name) && !aboutPlan(about, p))) {
        offTopic++
        continue
      }
      // a return trip's fare home: the entry names the trip the other way, or names no place on a list of the way back
      const back =
        p.resultKind === 'offer' && (isBack(p.checks, [about]) || (Boolean(trip) && checkTrip(trip!, about) === 'unknown' && isBack(p.checks, [coded || pageAbout])))
      const checks = back ? backChecks(p.checks) : p.checks
      // the entry's own name decides too: the location the model gave may be the page's route (it12 12-27: «Спецпредложение
      // Москва — Саранск» at 685 ₽ with the location «Москва — Казань» listed among Moscow-Kazan fares)
      if (trip && (checkTrip(checks!.trip!, about) === 'no' || checkTrip(checks!.trip!, name) === 'no')) {
        otherRoute++
        continue
      }
      if (route) {
        const low = about.toLowerCase()
        const named = ends.filter((ws) => ws.length > 0 && ws.every((w) => low.includes(w))).length
        if (named > 0 && named < ends.length) {
          otherRoute++
          continue
        }
      }
      // its price as its own words have it, not the page's headline price (ownPrice)
      const entryFacts = ownPrice(readFacts(p.fields ?? [], e.facts), e.note ?? '')
      // the list entry's note as the page has it: the model's own verdicts and the request written back taken out
      const note0 = unechoed(e.note ?? '', must, checks)
      const own = [name, note0 && !echoes(note0, run.brief.description) ? note0 : '', e.location ?? ''].join(' ')
      const said = must.map((m, i) => {
        const code = codeVerdict(m, checks, isDateCond, [factLine(entryFacts), own], [priceOf(entryFacts)?.value ?? '', note0, name], `${name} ${note0}`, '', pageAbout)
        if (code) return code
        const a = e.must?.[i] ?? 'unknown'
        // a size or a year the page itself is about counts for its entries ("посудомоечные машины 45 см")
        const v = a === 'no' && doubtfulNo(m, /\d/.test(m) ? `${about} ${pageAbout}` : about, p.resultKind === 'business') ? 'unknown' : a
        return v === 'unknown' && !codeChecked(m, checks, isDateCond) && ownSays(m, `${name} ${note0}`) ? 'yes' : v
      })
      // the entry's own words first (it15 12-30 ru-tickets-watch: «DP 6843 … вт, чт» with a fact «расписание: в трат 10
      // января» echoing the asked day was listed as flying on Sunday the 10th)
      const days = checks?.dates ? askedDays(checks.dates, run.brief.description, this.deps.now()) : []
      const offDay = checks?.dates && (weekdaysRuleOut(own, days) || weekdaysRuleOut(`${own} ${factLine(entryFacts)}`, days))
      // «расписание в декабре, но не для 10 января»: a day the entry's own words deny (it11 12-25 ru-tickets-watch: shown
      // as a way to travel on January 10)
      const denied = checks?.dates && deniedDate(`${name} ${note0}`, checks.dates)
      if ((cellDay !== undefined && checks?.dates && !cellInRange(cellDay, checks.dates)) || offDay || denied) {
        for (let i = 0; i < must.length; i++) if (isDateCond(must[i])) said[i] = 'no'
      }
      const fails = must.filter((_, i) => said[i] === 'no')
      const otherDate = !back && this.otherDate(run, fails, about)
      if (fails.length && !otherDate) {
        await this.log('info', `skipped ${name} (listed on ${domainOf(c.url)}): not ${fails.join(', ')}`)
        continue
      }
      const site = plainUrl(e.website ?? '')
      if (!otherDate && /^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+/i.test(site) && !NEVER.test(domainOf(site))) {
        const url = /^https?:\/\//.test(site) ? site : `https://${site}`
        if (await this.deps.store.hasSeen(this.runId, urlKey(url))) continue
        await this.deps.store.markSeen(this.runId, [urlKey(url)])
        toRead.push({ title: name, url, snippet: placeOf(e.location), runId: this.runId, kind: run.profile!.resultKind === 'person' ? 'person' : 'business', guess: 65, query: c.query, engines: c.engines, fromList: true })
        continue
      }
      // no site of its own: kept with what the list says about it (often the price or why people recommend it),
      // and looked up by name; when its own page turns up it is merged into this one
      const note = (e.note ?? '').trim()
      const location = placeOf(e.location)
      const facts = withPrice(entryFacts, note)
      // a way to make the trip on the asked days, from a schedule that shows no fares (exa.ai's itineraries, an
      // airport's departures board): kept to show how the trip can be made, below the priced offers (it6 12-24: ten
      // Dubrovnik-Milan itineraries on December 26-28, four under five hours, were dropped for want of a price)
      const onDays = Boolean(p.checks?.dates) && must.some((m, i) => isDateCond(m) && said[i] === 'yes')
      const way = Boolean(trip) && p.resultKind === 'offer' && onDays && (checkTrip(checks!.trip!, about) === 'yes' || checkTrip(checks!.trip!, pageAbout) === 'yes')
      // an offer needs its price: a directory of firms with ratings lists no offers
      const isOffer = p.resultKind !== 'offer' || Boolean(priceOf(facts) ?? moneyIn(note)) || way
      if (note && isOffer && kept < FIND_LIMITS.perList) {
        kept++
        const meets = must.filter((_, i) => said[i] === 'yes')
        const inPlace = this.inPlace(run, `${location} ${note}`)
        // its own page among the list's links (a listing, a product card), else the list
        const own0 = entryLink(page?.links, name, priceOf(facts)?.value, c.url, location)
        // a link to another route's page is not this entry's (it12 12-27: «Flights from Tivat to Milan € 103.87» on the
        // Tivat–Milan page linked booking.com's Tivat–London page): the list page itself is shown
        const own = own0 && otherRouteLink(own0, checks, p.checks) ? undefined : own0
        await this.keep(run, own ? { ...c, url: own } : c, {
          // one name, town and price is one entry however a page writes the place ("Москва — Казань", "Москва, Казань")
          key: `list:${firmName(name)}|${route || trip ? (back ? 'back' : 'route') : townKey(location)}|${priceOf(facts)?.price ?? ''}`,
          name,
          what: note.slice(0, 120),
          location,
          fit: Math.min(this.unsure(run, must.filter((_, i) => said[i] === 'unknown'), checks, `${name} ${note}`, pageAbout) ? FIND_LIMITS.minFit : 64, 50 + (inPlace ? 6 : 0) + meets.length * 4) - (otherDate ? 8 : 0),
          why: note,
          contacts: contactsIn(note, c.url, 'page'),
          sources: own ? [own, c.url] : [c.url],
          facts,
          meets,
          unknown: must.filter((_, i) => said[i] === 'unknown'),
          differs: otherDate ? fails : undefined,
          ...(back ? { leg: 'back' as const } : {}),
          excerpt: note,
        })
      }
      // looked up with what we look for: a bare "Essity" or "Bella" finds anything by that name (12-23 soak)
      // a trip's entry is looked up only when it names a place of the trip or a carrier: a bare "Treviso" found wine
      const lookup = !trip || fareLike(name) || ends.some((e) => e.some((w) => name.toLowerCase().includes(w)))
      if (isOffer && !otherDate && lookup && searches.length < 6) searches.push({ text: lookupQuery(name, must[0], location), angle: 'list' })
    }
    await this.deps.store.pushCandidates(toRead)
    await this.addQueries(searches, run.rounds)
    // every list says what it gave, so a run's log shows where its time went (it8 12-25: six drom lists read in silence)
    await this.log('info', `list ${domainOf(c.url)}: ${entries.length} entries${offTopic ? `, ${offTopic} not about what we look for` : ''}${otherRoute ? `, ${otherRoute} other routes` : ''}${toRead.length ? `, ${toRead.length} to read` : ''}${searches.length ? `, ${searches.length} looked up` : ''}`)
  }

  /** A name that is only the kind of thing looked for ("репетитор по математике"), not one of them. */
  private genericName(p: Profile, name: string): boolean {
    const norm = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    const n = norm(name)
    return [p.item ?? '', ...p.segments].some((k) => k && norm(k) === n)
  }

  /** Stores a result, merged with one found before under the same name in the same place. */
  private async keep(
    run: Run,
    c: Candidate,
    r: Pick<Lead, 'key' | 'name' | 'what' | 'location' | 'fit' | 'why' | 'contacts' | 'sources' | 'facts' | 'meets' | 'unknown' | 'differs' | 'excerpt' | 'leg'>
  ) {
    // a firm is sought (a supplier, a maker): a shop's product listing is no firm (it6 12-24: an Amazon search page's
    // "Oliva Dorado Organic Extra Virgin Olive Oil" and spanish-oil.com's "Olive Oil Merula 500ml" were kept as
    // suppliers of bulk olive oil)
    if (run.profile!.resultKind === 'business' && (retailHost(c.url) || productName(r.name))) {
      await this.log('info', `skipped ${r.name}: a product in a shop, not a business`)
      return
    }
    if (run.profile!.resultKind === 'business' && originLabel(r.name, r.what ?? '')) {
      await this.log('info', `skipped ${r.name}: a protected origin name, not a business`)
      return
    }
    if (run.profile!.resultKind === 'business' && run.profile!.item && otherTrade(run.profile!.item, r.name, `${r.what ?? ''} ${r.why ?? ''}`)) {
      await this.log('info', `${r.name}: its own words name another trade than ${run.profile!.item}, kept lower`)
      r = { ...r, fit: Math.max(0, r.fit - 20) }
    }
    if (run.profile!.resultKind === 'offer') {
      const service = serviceOffer(r.name, r.what ?? '', priceOf(r.facts)?.value ?? '', run.brief.description)
      if (service) {
        await this.log('info', `skipped ${r.name}: a service (${service}), not the thing`)
        return
      }
      // a forum thread a year old or more holds no offer now (it8 12-25: a 2021 r/manchester comment "Facebook
      // marketplace or gumtree — £30" among bikes)
      const age = redditAge(c.url, this.deps.now())
      if (age !== undefined && age >= 1) {
        await this.log('info', `skipped ${r.name}: a thread from ${age} year(s) ago`)
        return
      }
      const pickup = run.profile!.checks?.trip || run.profile!.checks?.near ? undefined : pickupNear(run.brief.description, run.profile!.areas)
      const nearRow = pickup ? checkNear(pickup, `${r.name} ${r.location}`) : undefined
      if (pickup && (nearRow === 'no' || (nearRow !== 'yes' && otherTownInUrl(c.url, pickup.place)))) {
        await this.log('info', `skipped ${r.name}: in another town (${r.location || townInUrlOf(c.url) || r.name.slice(-30)}), collected in person`)
        return
      }
      const abroad = otherMarket(run.brief.description, run.profile!.areas, c.url, priceOf(r.facts)?.value ?? '', r.location)
      if (abroad) {
        await this.log('info', `skipped ${r.name}: a shop in another country (${abroad})`)
        return
      }
    }
    const existing = (await this.deps.store.getLead(this.runId, r.key)) ?? (await this.sameName(run, r.name, r.location, r.facts))
    const best = existing && existing.fit > r.fit ? existing : undefined
    const now = this.deps.now()
    // one itinerary sold twice today at a near price (Kiwi's 113 € and 114 €): the cheaper stays, no price change
    const twinPrice = existing && existing.key !== r.key ? priceOf(existing.facts)?.price : undefined
    const cheaperKept =
      twinPrice !== undefined && twinPrice < (priceOf(r.facts)?.price ?? 0) && (existing!.seenAt ?? existing!.foundAt) >= (run.schedule?.sessionStart ?? 0)
    // a daily task sees the same offer again: a fact that changed (a price) keeps its earlier value
    const factsNow = cheaperKept ? existing!.facts : (r.facts ?? []).some((f) => f.value) ? r.facts : undefined
    const changed =
      existing?.facts && factsNow && factsNow.some((f) => f.value && existing.facts!.some((o) => o.label === f.label && o.value && o.value !== f.value))
    const history = changed ? [...(existing!.history ?? []), { at: existing!.seenAt ?? existing!.foundAt, facts: existing!.facts! }].slice(-14) : existing?.history
    const lead: Lead = {
      key: existing?.key ?? r.key,
      runId: this.runId,
      kind: run.profile!.resultKind === 'person' || c.kind === 'person' ? 'person' : 'business',
      name: best?.name ?? r.name,
      what: best?.what || r.what,
      location: r.location || existing?.location || '',
      fit: Math.max(r.fit, existing?.fit ?? 0),
      why: best?.why || r.why,
      // the ad's own page before the search page it was first seen on (it11 12-25: one craigslist RAV4 kept with
      // "/search/area/denver?cat=cta" after its "/view/d/…" ad came)
      url:
        existing && ((existing.key.startsWith('list:') && !r.key.startsWith('list:')) || (searchLike(existing.url) && !searchLike(c.url))) ? c.url : (existing?.url ?? c.url),
      contacts: mergeContacts(existing?.contacts ?? [], r.contacts),
      people: existing?.people ?? [],
      sources: [...new Set([...(existing?.sources ?? []), ...r.sources])],
      query: existing?.query ?? c.query,
      engine: existing?.engine ?? c.engines[0],
      foundAt: existing?.foundAt ?? now,
      excerpt: best?.excerpt ?? r.excerpt,
      facts: factsNow ?? existing?.facts,
      meets: [...new Set([...(existing?.meets ?? []), ...(r.meets ?? [])])],
      unknown: (r.unknown ?? []).filter((u) => !(existing?.meets ?? []).includes(u)),
      // the date matches once any page shows it does
      differs: r.differs?.length && (!existing || existing.differs?.length) ? r.differs : undefined,
      ...(r.leg ?? existing?.leg ? { leg: r.leg ?? existing?.leg } : {}),
      seenAt: now,
      history,
    }
    await this.deps.store.putLead(lead)
    if (!existing) {
      await this.log('lead', `${lead.name} (${lead.fit})`)
      for (const e of c.engines) run.stats.byEngine[e] = (run.stats.byEngine[e] ?? 0) + 1
      const q = (await this.deps.store.queries(this.runId)).find((x) => x.text === c.query)
      if (q) {
        q.leads++
        await this.deps.store.putQuery(q)
      }
    }
    await this.recount(run)
  }

  /**
   * The same result under another key: one name, one town (its first word: "Москва — Казань" and "Москва, Казань"
   * are one place), and for an offer one price (two Delta fares are two offers). On a trip every result is on the
   * route, written each page's way ("JFK - MIA", "New York John F Kennedy Intl - Miami"), so the town is not compared
   * (12-23 run: 21 trains of the daily Moscow-Kazan route came twice).
   */
  private async sameName(run: Run, name: string, location: string, facts?: Lead['facts']): Promise<Lead | undefined> {
    // (an itinerary named with its times is one flight at two near prices: see sameFare)
    // a list page's "(Natl)" or "(used)" after the name is the same car (it10 12-25: a craigslist 2025 RAV4 Hybrid
    // at $16,950 from the search page and from its ad, two lines)
    const bare = (s: string) => firmName(s.replace(/\s*\([^)]{1,20}\)\s*/g, ' ').trim())
    const n = bare(name)
    if (n.length < 4) return undefined
    const town = townKey(location)
    const route = run.profile!.areas.length >= 2 && isRoute(run.brief.description)
    const price = run.profile!.resultKind === 'offer' ? priceOf(facts)?.price : undefined
    // the asked town itself says no more than "somewhere here": "Manchester" and "Egerton" are one ad's two places
    // (it11 12-25: "Ladies Reebok Paris Brand bicycle" £45 twice from one Gumtree page)
    const asked = new Set([...run.profile!.areas, run.brief.area ?? ''].map(townKey).filter(Boolean))
    // a name with a word more in front at the same price is one ad (it11 12-25: «Велосипед стелс 230 алюминиевый» and
    // «стелс 230 алюминиевый», 5 000 ₽, one vkupiprodai link); never for fares, where the times tell flights apart
    const fares = Boolean(run.profile!.checks?.trip) || route || /\d{1,2}:\d{2}/.test(name)
    // a name of three words or more: "Mountain Bike" at £50 may well be two bikes
    const specific = n.split(/\s+/).filter((w) => w.length > 1).length >= 3
    for (const l of await this.deps.store.leads(this.runId)) {
      const lp = price === undefined ? undefined : priceOf(l.facts)?.price
      if (bare(l.name) !== n && (fares || !specific || price === undefined || lp !== price || !wordsWithin(bare(l.name), n))) continue
      if (price !== undefined && lp !== undefined && lp !== price && !sameFare(name, price, lp) && !sameUnit(facts, l.facts)) continue
      if (route) return l
      const lt = townKey(l.location)
      if (!town || !lt || samePlace(location, l.location) || (specific && (asked.has(town) || asked.has(lt)))) return l
    }
    return undefined
  }

  /**
   * The counts on the card, written into the run the caller holds: a batch of pages is read with one run object, and
   * the next page's save put back the count from before (the task test set: a watch with 4 results showed "Leads: 0").
   */
  private async recount(run: Run) {
    const leads = await this.deps.store.leads(this.runId)
    run.stats.leads = leads.length
    run.stats.good = leads.filter((l) => l.fit >= GOOD_FIT).length
    run.stats.contacts = leads.reduce((n, l) => n + l.contacts.length, 0)
    await this.save(run)
  }
}

/**
 * A task's best results so far, written by code like its final answer (summarize), for a question asked in the task's
 * chat while it works or after it ended ("which is cheapest so far?"). undefined before its plan is made.
 */
export function resultsSoFar(run: Run, leads: Lead[]): string | undefined {
  if (!run.profile) return undefined
  if (run.summary && ['done', 'stopped', 'failed'].includes(run.status)) return run.summary
  const pool = [...leads].sort((a, b) => b.fit - a.fit)
  const ru = isRu(`${run.brief.description} ${run.profile.item ?? ''}`)
  if (!pool.length) return ru ? 'Пока ничего подходящего не найдено.' : 'Nothing that fits has been found yet.'
  const o = { ru, good: GOOD_FIT, queries: run.stats.queries, pages: run.stats.pages, blocked: [] }
  return run.profile.resultKind === 'offer' ? offerDigest(run.profile, pool, o) : firmsDigest(run.profile, pool, o)
}
