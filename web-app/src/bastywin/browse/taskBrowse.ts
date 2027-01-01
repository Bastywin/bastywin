import type { LeadStore, Page } from '../agents/leads/pipeline'
import type { Prompt } from '../agents/leads/prompts'
import type { Run } from '../agents/leads/types'
import { askedWriting, writeTaskMessages } from '../sales/taskMessages'
import { Blocked, hostOf, type BrowseDeps } from './engine'
import { PageBook, withEvidence } from './evidence'
import { contactLines, readTaskPage, type RouteAsk, type TaskPageOptions } from './taskPage'
import { kiwiPlace } from './recipes/kiwi'
import { stepLine, Trace } from './trace'
import { departureResults, keepResults, raspPlan, raspResults, TRIP_WORDS, tripFlights, tripOf, type TripAsk } from './trips'
import { RASP, searchRasp } from './recipes/rasp'
import { buyPrompt, homeCountry, maxPriceOf, productOf, shopCountry } from './intent'
import { askedCurrency, money, searchShops, type BuyQuery, type BuyResult } from './recipes/shops'
import { SHOPS, type Shop } from './recipes/shops.data'
import { boardAsk, boardLanguage, boardPrompt, boardResults, boardsFor, searchBoards, thingNames, type BoardAsk, type BoardQuery, type BoardResult } from './recipes/boards'
import { BY_CITIES, cityOf, RU_CITIES } from './recipes/tutors'
import { priceOf, wantsToBuy } from '../agents/find/prompts'
import { checkPrice, checkSeller, isPriceCond, ownSays, PRIVATE_COND } from '../agents/find/conditions'

/**
 * Site browsing for every task kind (owner 12-24 11:18-11:20 "build it for everything"), joined to the lead and
 * find pipelines by one narrow hook (`Deps.browse`), so the pipelines' own reading and judging stay as they are:
 *
 * - open(url): every page a search found is read plainly first (as before, through Tor); a site window, read as
 *   shown with its contacts page, contact form and reviews (and on a ticket site, the route and date typed into its
 *   form), only for a page the plain read could not give, a host a recipe or a ticket form needs, or a contacts
 *   follow-up the read page lacks. Human checks and refusals are never got around: the site is skipped for the
 *   rest of the run and the log says it is blocked, once.
 * - begin(run): a trip's own date-entry searches (flights on Kiwi, any two places), each fare its own result;
 *   a purchase visits the shops of the person's country (the buying recipe), each offer its own result; a rental
 *   or a request for private people's ads reads the country's ad boards (Kufar, Avito…), each ad its own result.
 * - end(run): the messages or posts the request asked for, each written from what was read on that page.
 * - store(): results are marked by what their opened page shows; snippet-only ones rank below (evidence.ts).
 *
 * "What I did": every step (site opened, words typed, blocked) goes into the run's log as it happens.
 */
/** A page as opened: its text for the pipelines, and where it ended and its own links for a site reader. */
export type OpenedPage = Page & { url?: string; links?: Array<{ url: string; text: string }> }

export interface TaskBrowse {
  open(url: string): Promise<OpenedPage>
  /** What it did, for the task's counters: the searches typed into sites and the pages read (12-28: a tyre task kept
   * 29 shop offers and still said "Searches: 0, pages read: 0"). */
  begin(run: Run, store: LeadStore, signal: AbortSignal, log: (line: string) => void): Promise<BeginCount | void>
  end(run: Run, store: LeadStore, signal: AbortSignal | undefined, log: (line: string) => void): Promise<void>
}

export type TaskBrowseOptions = {
  /** The browser for one step (the app's site windows; Chromium or saved pages in tests). */
  deps: (trace: Trace, lang: 'en' | 'ru', signal?: AbortSignal) => Promise<BrowseDeps> | BrowseDeps
  /** The plain page reader, tried first for every page (a window only when it is not enough; see open). */
  fetch?: (url: string) => Promise<Page>
  llm?: (p: Prompt) => Promise<unknown>
  now?: () => number
  /** How pages are read before a task begins (or with no task: the Sales writer reading a lead's site). */
  defaults?: Partial<TaskPageOptions>
  /** The shop visits for a purchase (default: the country's shop list); tests pass their own. */
  shops?: (deps: BrowseDeps, q: BuyQuery) => Promise<BuyResult>
  /** The ad boards for a rental or private people's ads (default: the country's boards); tests pass their own. */
  boards?: (deps: BrowseDeps, q: BoardQuery, boards?: Shop[]) => Promise<BoardResult>
}

export type BeginCount = { queries: number; pages: number }

type Ctx = { runId: string; store: LeadStore; lang: 'en' | 'ru'; opts: TaskPageOptions; trip?: TripAsk; signal?: AbortSignal; log: (line: string) => void }

/** What a ticket site's form gets, and every way its rows may name the places (as named, English, airport codes). */
export function routeAsk(trip: TripAsk): RouteAsk {
  const names = (named: string, en?: { city: string; country: string }) => {
    const out = [named]
    if (en?.city) out.push(en.city, ...kiwiPlace(en.city, en.country).codes)
    return [...new Set(out.filter(Boolean))]
  }
  const days: string[] = []
  for (let d = new Date(`${trip.out}T12:00:00Z`); days.length < 31; d.setUTCDate(d.getUTCDate() + 1)) {
    days.push(d.toISOString().slice(0, 10))
    if (!trip.flexOut || !trip.back || days[days.length - 1] >= trip.back) break
  }
  return { from: trip.from, to: trip.to, date: trip.out, back: trip.back, lang: trip.lang, fromNames: names(trip.from, trip.fromEn), toNames: names(trip.to, trip.toEn), days }
}

/** A guessed contacts address ("/contacts", "/kontakty"): the pipelines try a few when a page shows no phone. */
const GUESSED = /^\/(contact|contacts|kontakty|kontakt|contact-us|contacts-us)\/?$/i

/** A plain read shorter than this (readable text) is a script page: the window shows what it draws. */
export const MIN_READABLE = 600

/** Hosts our recipes read in site windows: Kiwi, the shop list, the tutor sites. */
const RECIPE_HOSTS = [...new Set(['kiwi.com', 'profi.ru', 'repetitors.info', ...SHOPS.map((s) => s.host)])]
const recipeHost = (host: string) => RECIPE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))

/** The words a reader sees, without markup. */
export const readableLength = (text: string) =>
  text
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim().length

/** A phone (9 to 15 digits) or an e-mail written in a page's text. */
export function hasContact(text: string): boolean {
  if (/[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)*\.\p{L}{2,}/u.test(text)) return true
  for (const m of text.match(/\+?\(?\d[\d\s().-]{7,20}\d/g) ?? []) {
    const n = m.replace(/\D/g, '').length
    if (n >= 9 && n <= 15 && !/^\d{4}-\d{2}-\d{2}/.test(m.trim())) return true
  }
  return false
}

/** Why a plain read failed, when the site refused it (403/429, Access Denied, a check); otherwise undefined. */
export function refusedWhy(err: string): string | undefined {
  if (!err) return undefined
  if (/access denied/i.test(err)) return 'Access Denied'
  if (/captcha/i.test(err)) return 'CAPTCHA'
  const code = /\bHTTP\s*(401|403|429|451)\b/i.exec(err)?.[1]
  if (code) return code === '429' ? 'HTTP 429, too many requests' : `HTTP ${code}`
  if (/forbidden|too many requests|request blocked|human|robot|bot check|TOR_TURNED_AWAY/i.test(err)) return err.slice(0, 80)
  return undefined
}

/** A page that came back but is a refusal or a human check (a plain read of it gives nothing to use). */
function refusedPage(p: Page): string | undefined {
  const t = `${p.title}\n${p.content}`
  if (readableLength(t) > 2000) return undefined
  if (/access denied|request blocked|403 forbidden|доступ (к сайту )?ограничен/i.test(t)) return 'Access Denied'
  if (/captcha|are you a robot|verify (that )?you are (a )?human|checking your browser|just a moment\.\.\.|attention required|не робот|ddos-guard|ddos guard/i.test(t)) return 'a human check'
  return undefined
}

export function taskBrowse(o: TaskBrowseOptions): { browse: TaskBrowse; book: PageBook; store: (inner: LeadStore) => LeadStore } {
  const book = new PageBook()
  const trace = new Trace(o.now)
  let ctx: Ctx | undefined
  trace.onStep((s) => ctx?.log(stepLine(s, ctx.lang)))
  // the sites whose contacts were looked for: their text, or '' when none was found
  const contactsOf = new Map<string, string>()

  // this run's hosts: refused (a human check, Access Denied, 403/429) are skipped; plain reads that failed or came
  // back as a script page go straight to a window; a ticket site's form is filled once per host
  let blocked = new Map<string, string>()
  let windowOnly = new Set<string>()
  let formTried = new Set<string>()
  const block = (host: string, why: string) => {
    if (blocked.has(host)) return
    blocked.set(host, why)
    const line = `blocked: ${host} (${why}), skipped for this run`
    if (ctx) ctx.log(line)
    else trace.add('blocked', `${why}, skipped for this run`, host)
  }

  /** Why a page that was read plainly still needs a window, or '' when the plain read is enough. */
  const windowWhy = (host: string, text: string, opts: TaskPageOptions, origin: string): string => {
    if (readableLength(text) < MIN_READABLE) return 'script'
    if (recipeHost(host)) return 'recipe'
    // a ticket site in a trip task: the route goes into its form, once per host in the run
    if (opts.route && !formTried.has(host) && TRIP_WORDS.test(text)) return 'form'
    // the contacts follow-up, only when the page shows no contact and the site's contacts were not looked for yet
    if (opts.contacts && origin && !contactsOf.has(origin) && !hasContact(text)) return 'contacts'
    return ''
  }

  /** The site window: the page as shown, its contacts and reviews pages, a ticket site's form. */
  async function windowRead(url: string, origin: string, opts: TaskPageOptions, lang: 'en' | 'ru'): Promise<OpenedPage> {
    const deps = await o.deps(trace, lang, ctx?.signal)
    const p = await readTaskPage(deps, url, opts)
    book.put({ url, final: p.final, text: p.content, via: 'window', departures: p.route?.departures.length })
    if (origin && opts.contacts) contactsOf.set(origin, p.contactsPage ? `[${p.contactsPage}]\n${contactLines(p, lang)}` : '')
    if (opts.route) formTried.add(hostOf(url))
    if (ctx && p.route?.entered && p.route.departures.length) {
      const kept = await keepResults(ctx.store, ctx.runId, departureResults(p.route.departures, lang), `${p.route.ask.from} → ${p.route.ask.to}`, hostOf(p.final), (o.now ?? Date.now)())
      ctx.log(`${hostOf(p.final)}: ${kept} departures kept`)
    }
    return { title: p.title, content: p.content, url: p.final, links: p.links }
  }

  const browse: TaskBrowse = {
    /**
     * A plain read first (it2 12-24: a window for every page halved the pages read); a site window only for a page
     * the plain read could not give (failed, refused, a script page), a host a recipe or a ticket form needs, or a
     * contacts follow-up the read page lacks. A host that refused is not asked again in the run.
     */
    async open(url: string): Promise<OpenedPage> {
      const lang = ctx?.lang ?? o.defaults?.lang ?? 'en'
      const opts: TaskPageOptions = ctx?.opts ?? { contacts: true, reviews: false, lang, ...o.defaults }
      let origin = ''
      let path = ''
      try {
        const u = new URL(url)
        origin = u.origin
        path = u.pathname
      } catch {
        // not an address: the reader says so
      }
      if (origin && GUESSED.test(path) && contactsOf.has(origin)) {
        // the site's own contacts link was followed already: no window for a guessed address
        const text = contactsOf.get(origin)!
        if (!text) throw new Error('no contacts page on the site')
        return { title: hostOf(url), content: text }
      }
      const host = hostOf(url)
      const no = blocked.get(host)
      if (no) throw new Error(`blocked: ${host} (${no}), skipped for this run`)

      let fetched: Page | undefined
      let fetchWhy = ''
      const plain = async () => {
        try {
          fetched = await o.fetch!(url)
          const refused = refusedPage(fetched)
          if (refused) [fetched, fetchWhy] = [undefined, refused]
        } catch (e) {
          fetchWhy = String((e as Error)?.message ?? e).replace(/^Error:\s*/, '')
        }
      }
      // a host whose plain read failed or gave a script page earlier in the run goes straight to the window
      const skipped = windowOnly.has(host)
      if (o.fetch && !skipped && !ctx?.signal?.aborted) await plain()
      const text = fetched ? `${fetched.title}\n${fetched.content}` : ''
      const kept = (extra = '') => {
        const page = extra ? { ...fetched!, content: `${fetched!.content}\n\n${extra}` } : fetched!
        book.put({ url, final: url, text: extra ? `${text}\n${extra}` : text, via: 'http' })
        return page
      }
      const why = fetched ? windowWhy(host, text, opts, origin) : 'fetch'
      if (!why) {
        // a read page with no contact: the site's contacts found earlier in this run are added
        const known = origin && opts.contacts && !hasContact(text) ? contactsOf.get(origin) : ''
        return kept(known || '')
      }
      if (!fetched && fetchWhy && o.fetch) windowOnly.add(host)
      if (why === 'script') windowOnly.add(host)
      try {
        return await windowRead(url, origin, opts, lang)
      } catch (e) {
        // a human check or a refusal is never read around: the site is skipped for the run, and the log says why
        if (e instanceof Blocked && e.kind !== 'unreachable') {
          block(host, e.why)
          throw new Error(`blocked: ${e.why}`)
        }
        if (ctx?.signal?.aborted) throw e
        // the window could not open it at all: what the plain read gave (said), or the plain read's refusal
        if (skipped && o.fetch) await plain()
        if (fetched) {
          trace.add('note', 'the window did not open it; read the page as plain text instead', host, url)
          return kept()
        }
        const refusal = refusedWhy(fetchWhy)
        if (refusal) {
          block(host, refusal)
          throw new Error(`blocked: ${refusal}`)
        }
        throw e
      }
    },

    async begin(run, store, signal, log) {
      blocked = new Map()
      windowOnly = new Set()
      formTried = new Set()
      const lang = /[а-яё]/i.test(`${run.brief.description} ${run.profile?.item ?? ''}`) ? 'ru' : 'en'
      const find = run.brief.mode === 'find'
      const kind = run.profile?.resultKind
      ctx = {
        runId: run.id,
        store,
        lang,
        signal,
        log,
        // offers rest on their price; businesses and people on their contacts (and, for a service, its reviews)
        opts: { contacts: !(find && kind === 'offer'), reviews: find && (kind === 'business' || kind === 'person'), lang },
      }
      if (!find || run.brief.shops) return
      // a rental or private people's ads: the ad boards (owner 01-01: a minivan rental in Minsk never reached Kufar);
      // by the request's own words, not the chat before it
      const board = boardAsk(run.brief.description)
      // any search a person makes for themselves (to buy, to rent, someone to do a job) reads the peer-to-peer boards
      // too (owner 01-01 22:29: "not an ad hoc question, a general question of looking through peer-to-peer
      // marketplaces"); suppliers, wholesale and clients for a business do not
      const consumer = !B2B.test(`${run.brief.description} ${run.profile?.item ?? ''}`)
      // a trip is tickets or fares: not a search for people (people's own ads on a board are)
      if (kind === 'person' && !board && !consumer) return
      const text = [run.brief.context ?? '', run.brief.description].join('\n').trim()
      // the request's own words first: the chat before it only when they are no trip ("search again, cheaper") (phone
      // runs 9-10 12-30: «… на субботу» was searched on Friday 1 January, the day of «на эту пятницу» in its context)
      const today = new Date((o.now ?? Date.now)())
      const trip =
        (await tripOf(run.brief.description, run.profile?.areas ?? [], today, o.llm).catch(() => undefined)) ??
        (run.brief.context?.trim() ? await tripOf(text, run.profile?.areas ?? [], today, o.llm).catch(() => undefined) : undefined)
      if (signal.aborted) return
      // a rental is no purchase even with a price limit («до 100 р в сутки»): the shop filter puts rentals aside
      if (!trip && board?.rent) return boardStep(run, text, board, store, signal, log, lang)
      // buying something: the shops of the person's country are visited too, each offer with its own price and link
      if (!trip && kind === 'offer' && (run.brief.watch || wantsToBuy(run.brief.description))) return shopStep(run, text, store, signal, log, lang)
      if (!trip && (board || consumer)) return boardStep(run, text, board ?? { rent: false, privateOnly: false }, store, signal, log, lang)
      if (!trip) return
      ctx.trip = trip
      const count: BeginCount = { queries: 0, pages: 0 }
      const place = !trip.toKind || trip.toKind === 'place'
      // only one place can be typed into a ticket site's form: "any European city" leaves those sites to the search
      if (place) ctx.opts = { ...ctx.opts, route: routeAsk(trip) }
      log(
        `trip: ${trip.from} → ${trip.to}, ${trip.out}${trip.back ? ` – ${trip.back}` : ''} (${trip.transport}): ` +
          (place ? "dates go into each ticket site's own search" : `${trip.toKind === 'country' ? 'a country' : 'no one place'} to go to: Kiwi's anywhere page; ticket sites by the search only`)
      )
      // Russia and its neighbours: Yandex Schedules by address (it3: every Russian ticket site's form gave nothing, and
      // Kiwi has no domestic flights there); planes, trains and buses as asked. Kiwi still runs for flights.
      const rasp = raspPlan(trip)
      if (rasp.length) {
        // (it6 12-24 ru-tickets-watch: a plane request kept trains 130Х/232М/286М, their names run together) Yandex
        // Schedules is read by its recipe, on the page of the asked transport only: its own form, if a search finds
        // the site, would list every transport and is read cell-blind, so it is not filled again this run
        formTried.add(RASP)
        try {
          const deps = await o.deps(trace, lang, signal)
          const r = await searchRasp(deps, rasp)
          const kept = await keepResults(store, run.id, raspResults(r.trips, lang), `${trip.from} → ${trip.to}`, RASP, (o.now ?? Date.now)())
          count.queries++
          if (!r.blocked.length) count.pages++
          log(`${RASP}: ${kept} trips kept${r.blocked.length ? ` (blocked: ${r.blocked.map((b) => b.why).join('; ')})` : ''}`)
        } catch (e) {
          log(`${RASP} not read: ${String((e as Error)?.message ?? e).slice(0, 120)}`)
        }
        if (signal.aborted) return count
      }
      if (trip.transport !== 'flight' && trip.transport !== 'any') return count
      try {
        const deps = await o.deps(trace, lang, signal)
        const r = await tripFlights(deps, trip)
        const kept = await keepResults(store, run.id, r.results, `${trip.from} → ${trip.to}`, 'kiwi.com', (o.now ?? Date.now)())
        count.queries++
        if (!r.result?.blocked.length) count.pages++
        log(`kiwi.com: ${kept} fares kept${r.note ? ` (${r.note})` : ''}${r.result?.blocked.length ? ` (blocked: ${r.result.blocked.map((b) => b.why).join('; ')})` : ''}`)
      } catch (e) {
        log(`kiwi.com not read: ${String((e as Error)?.message ?? e).slice(0, 120)}`)
      }
      return count
    },

    async end(run, store, signal, log) {
      const ask = askedWriting(run.brief.description)
      if (!ask || !o.llm || signal?.aborted) return
      await writeTaskMessages({ llm: o.llm, now: o.now ?? Date.now, page: (url) => book.get(url)?.text }, run, store, ask, log, signal)
    },
  }

  /** A purchase in any task: the country's shop list (browse/recipes/shops.ts), offers kept as results. */
  async function shopStep(run: Run, text: string, store: LeadStore, signal: AbortSignal, log: (line: string) => void, lang: 'en' | 'ru'): Promise<BeginCount | void> {
    let product = (run.profile?.item ?? '').trim() || productOf(text)
    let maxPrice = maxPriceOf(text)?.value
    if (o.llm) {
      try {
        const a = (await o.llm(buyPrompt(text))) as { product?: string; maxPrice?: number | null }
        if (a.product?.trim()) product = a.product.trim().slice(0, 80)
        if (!maxPrice && a.maxPrice && a.maxPrice > 0) maxPrice = a.maxPrice
      } catch {
        // no model answer: the plan's item
      }
    }
    if (!product) return
    const country = shopCountry(text, homeCountry())
    const q: BuyQuery = { product, country, city: cityOf(text)?.key, maxPrice, currency: askedCurrency(text, country), text }
    try {
      const deps = await o.deps(trace, lang, signal)
      const r = await (o.shops ?? searchShops)(deps, q)
      const kept = await keepResults(store, run.id, shopResults(r, lang), product, 'shops', (o.now ?? Date.now)())
      // a shop that opened and had nothing is no shop that refused (run 11: Craigslist was «not read (the site refused
      // the visit)» when its page had no listing the reader saw)
      const blocked = r.reads.filter((x) => x.status === 'blocked').map((x) => `${x.shop.host}: ${x.why ?? x.status}`)
      const empty = r.reads.filter((x) => x.status !== 'blocked' && !r.offers.some((f) => f.site === x.shop.host)).map((x) => x.shop.host)
      log(`shops of ${q.country}: ${kept} offers kept${empty.length ? `; nothing fitting on: ${empty.join(', ')}` : ''}${blocked.length ? `; not read: ${blocked.join('; ')}` : ''}`)
      // each shop is one search typed into its own box; the ones that answered are pages read
      return { queries: r.reads.length, pages: r.reads.filter((x) => x.status === 'ok').length }
    } catch (e) {
      log(`shops not read: ${String((e as Error)?.message ?? e).slice(0, 120)}`)
    }
  }

  /** A rental or private people's ads in any task: the country's ad boards (browse/recipes/boards.ts), ads kept as results. */
  async function boardStep(run: Run, text: string, ask: BoardAsk, store: LeadStore, signal: AbortSignal, log: (line: string) => void, lang: 'en' | 'ru'): Promise<BeginCount | void> {
    const country = shopCountry(text, homeCountry())
    const boards = boardsFor(country, run.brief.description)
    if (!boards.length) return
    const language = boardLanguage(country, boards)
    let query = ''
    let names: string[] = []
    let service = false
    if (o.llm) {
      try {
        const a = (await o.llm(boardPrompt(run.brief.description, language))) as { query?: string; names?: unknown; service?: unknown }
        query = (a.query ?? '').trim().slice(0, 60)
        names = Array.isArray(a.names) ? a.names.map(String).map((x) => x.trim()).filter((x) => x && x.length <= 40).slice(0, 5) : []
        service = a.service === true
      } catch {
        // no model answer: the plan's words
      }
    }
    if (!query) query = boardFallback(run, country) || productOf(run.brief.description)
    const city = cityOf(text)?.key
    query = withoutTown(query, city)
    if (!query) return
    const q: BoardQuery = { product: query, country, city, maxPrice: maxPriceOf(run.brief.description)?.value, currency: askedCurrency(run.brief.description, country), text: run.brief.description, names, ask, service }
    try {
      const deps = await o.deps(trace, lang, signal)
      const r = await (o.boards ?? searchBoards)(deps, q, boards)
      const kept = await keepResults(store, run.id, markBoardAds(boardResults(r, lang), run.profile), query, 'boards', (o.now ?? Date.now)())
      const blocked = r.reads.filter((x) => x.status === 'blocked').map((x) => `${x.shop.host}: ${x.why ?? x.status}`)
      // the other names the ads were matched by (the broader ones the model gave are not)
      const used = thingNames(q)
      const also = used.length ? `, also ${used.map((n) => `«${n}»`).join(', ')}` : ''
      // the boards read that had no such ad are said too (real-app run 9: Craigslist had no «rent minivan» in Denver,
      // and the answer never said it was looked at)
      const empty = r.reads.filter((x) => x.status !== 'blocked' && !r.ads.some((a) => a.site === x.shop.host)).map((x) => x.shop.host)
      log(`boards of ${country}: ${kept} ads kept («${query}»${also})${empty.length ? `; nothing fitting on: ${empty.join(', ')}` : ''}${blocked.length ? `; not read: ${blocked.join('; ')}` : ''}`)
      return { queries: r.reads.length, pages: r.reads.filter((x) => x.status === 'ok').length }
    } catch (e) {
      log(`boards not read: ${String((e as Error)?.message ?? e).slice(0, 120)}`)
    }
  }

  return { browse, book, store: (inner) => withEvidence(inner, book) }
}

/** Board ads that may count as good results at most: the rest are listed, and the web search goes on. */
const BOARD_GOOD = 8
/**
 * The board's ads against the plan's conditions. An ad is no page the model read: what its own title and heading say
 * is met, the rest left to check, and then it is no good result (a Craigslist plumber's ad is not "licensed, installs
 * tankless heaters" because the plan asks it). Offers are checked again by the store's gate, with the same words.
 * Only the first few count as good: 27 of them filled a task's limit and ended it in 2 minutes (real-app run 3).
 */
export function markBoardAds<T extends { name: string; what: string; fit: number; facts: Array<{ label: string; value: string }>; seller?: 'private' | 'business' }>(
  ads: T[],
  p: Pick<NonNullable<Run['profile']>, 'must' | 'checks' | 'resultKind'> | undefined
): Array<T & { meets?: string[]; unknown?: string[] }> {
  const must = p?.resultKind === 'offer' ? [] : p?.must ?? []
  let good = 0
  return ads.map((l) => {
    const own = `${l.name} ${l.what}`
    const price = priceOf(l.facts)?.value
    const said = (m: string): boolean =>
      PRIVATE_COND.test(m)
        ? checkSeller(m, own, l.seller) === 'yes'
        : isPriceCond(m) && p?.checks?.price
          ? Boolean(price) && checkPrice(p.checks.price, price!) === 'yes'
          : ownSays(m, own)
    const meets = must.filter(said)
    const unknown = must.filter((m) => !said(m))
    let fit = unknown.length ? Math.min(l.fit, 58) : l.fit
    if (fit >= 60 && ++good > BOARD_GOOD) fit = 58
    return { ...l, fit, ...(must.length ? { meets, ...(unknown.length ? { unknown } : {}) } : {}) }
  })
}

/**
 * A search for a business, not for oneself: suppliers, wholesale, makers, clients or partners. The peer-to-peer boards
 * are people's own ads, so these do not read them.
 */
export const B2B =
  /(?<!\p{L})(?:поставщик\p{L}*|опт(?:ом|ов\p{L}*)|производител\p{L}*|экспорт\p{L}*|импорт\p{L}*|дистрибьют\p{L}*|дистрибут\p{L}*|завод\p{L}*|фабрик\p{L}*|клиент\p{L}*|заказчик\p{L}*|покупател\p{L}*|ученик\p{L}*|учениц\p{L}*|тендер\p{L}*|suppliers?|wholesale\p{L}*|bulk|manufacturers?|exporters?|importers?|distributors?|factor(?:y|ies)|b2b|clients?|customers?|buyers?|students?|pupils?|tenders?|vendors?|oem)(?!\p{L})/iu

/** Without a model answer: the plan's search words in the board's own script (Cyrillic for Belarus and Russia), else its item. */
export function boardFallback(run: Pick<Run, 'profile'>, country: string): string {
  const cyr = country === 'BY' || country === 'RU'
  const fits = (w: string) => (cyr ? /[а-яё]/i.test(w) : !/[а-яё]/i.test(w))
  const words = [...(run.profile?.keywords ?? []), run.profile?.item ?? '', ...(run.profile?.segments ?? [])].map((w) => w.trim()).filter(Boolean)
  return (words.find(fits) ?? '').split(/\s+/).slice(0, 4).join(' ')
}

/** The query without the town (the board's address carries it): «аренда минивэна Минск» -> «аренда минивэна». */
export function withoutTown(query: string, city?: string): string {
  const names = [city ? BY_CITIES[city]?.ru ?? RU_CITIES[city]?.ru : undefined, city].filter(Boolean) as string[]
  let out = query
  for (const n of names) out = out.replace(new RegExp(`(?<!\\p{L})(?:в\\s+)?${n.slice(0, 4)}\\p{L}*`, 'giu'), ' ')
  return out.replace(/\s+/g, ' ').trim()
}

/** Shop offers as results: cheapest first, each with its price and the listing's own link. */
export function shopResults(r: BuyResult, lang: 'en' | 'ru') {
  const ru = lang === 'ru'
  const sure = r.offers.slice(0, 40).map((x, i) => ({
    key: `shop:${x.url}`,
    name: x.title,
    what: [x.site, x.condition === 'used' ? (ru ? 'б/у' : 'used') : x.condition === 'new' ? (ru ? 'новое' : 'new') : '', x.business === true ? (ru ? 'компания или ИП' : 'a company or dealer') : x.business === false ? (ru ? 'частное лицо' : 'a private person') : ''].filter(Boolean).join(' · '),
    location: x.location ?? '',
    fit: Math.max(60, 85 - i),
    why: '',
    url: x.url,
    facts: [{ label: ru ? 'цена' : 'price', value: money(x.price!, x.currency) }],
    ...sellerOf(x),
  }))
  // (it6 12-24) maybe the thing: the title does not state the size asked; ranked after, and said so
  const maybe = (r.unconfirmed ?? []).slice(0, Math.max(0, 40 - sure.length)).map((x, i) => ({
    key: `shop:${x.url}`,
    name: x.title,
    what: [x.site, x.condition === 'used' ? (ru ? 'б/у' : 'used') : x.condition === 'new' ? (ru ? 'новое' : 'new') : '', x.business === true ? (ru ? 'компания или ИП' : 'a company or dealer') : x.business === false ? (ru ? 'частное лицо' : 'a private person') : ''].filter(Boolean).join(' · '),
    location: x.location ?? '',
    fit: Math.max(40, 58 - i),
    why: ru ? 'размер в названии не указан — проверить на странице' : 'the size is not in the title — check it on the page',
    url: x.url,
    facts: [{ label: ru ? 'цена' : 'price', value: money(x.price!, x.currency) }],
    ...sellerOf(x),
  }))
  return [...sure, ...maybe]
}

/**
 * Who placed a used thing's ad, where its board says (Kufar's company mark, Craigslist's by-owner and dealer parts):
 * "by owner" asked for is then met or not by the ad itself, and the answer says which.
 */
function sellerOf(x: { business?: boolean }): { seller?: 'private' | 'business' } {
  if (x.business === undefined) return {}
  return { seller: x.business ? 'business' : 'private' }
}
