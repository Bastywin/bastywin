import type { LeadStore, Page } from '../agents/leads/pipeline'
import type { Prompt } from '../agents/leads/prompts'
import type { Run } from '../agents/leads/types'
import { askedWriting, writeTaskMessages } from '../sales/taskMessages'
import { Blocked, hostOf, type BrowseDeps } from './engine'
import { PageBook, withEvidence } from './evidence'
import { contactLines, readTaskPage, type RouteAsk, type TaskPageOptions } from './taskPage'
import { kiwiPlace } from './recipes/kiwi'
import { stepLine, Trace } from './trace'
import { departureResults, keepResults, tripFlights, tripOf, type TripAsk } from './trips'
import { buyPrompt, homeCountry, maxPriceOf, productOf, shopCountry } from './intent'
import { money, searchShops, type BuyQuery, type BuyResult } from './recipes/shops'
import { cityOf } from './recipes/tutors'
import { wantsToBuy } from '../agents/find/prompts'

/**
 * Site browsing for every task kind (owner 12-24 11:18-11:20 "build it for everything"), joined to the lead and
 * find pipelines by one narrow hook (`Deps.browse`), so the pipelines' own reading and judging stay as they are:
 *
 * - open(url): every page a search found is opened in a site window and read as shown, with its contacts page,
 *   contact form and reviews (and on a ticket site, the route and date typed into its form). Human checks and
 *   refusals are never got around: the site is skipped and the log says it is blocked.
 * - begin(run): a trip's own date-entry searches (flights on Kiwi, any two places), each fare its own result;
 *   a purchase visits the shops of the person's country (the buying recipe), each offer its own result.
 * - end(run): the messages or posts the request asked for, each written from what was read on that page.
 * - store(): results are marked by what their opened page shows; snippet-only ones rank below (evidence.ts).
 *
 * "What I did": every step (site opened, words typed, blocked) goes into the run's log as it happens.
 */
/** A page as opened: its text for the pipelines, and where it ended and its own links for a site reader. */
export type OpenedPage = Page & { url?: string; links?: Array<{ url: string; text: string }> }

export interface TaskBrowse {
  open(url: string): Promise<OpenedPage>
  begin(run: Run, store: LeadStore, signal: AbortSignal, log: (line: string) => void): Promise<void>
  end(run: Run, store: LeadStore, signal: AbortSignal | undefined, log: (line: string) => void): Promise<void>
}

export type TaskBrowseOptions = {
  /** The browser for one step (the app's site windows; Chromium or saved pages in tests). */
  deps: (trace: Trace, lang: 'en' | 'ru', signal?: AbortSignal) => Promise<BrowseDeps> | BrowseDeps
  /** The plain page reader, for a site the window could not reach at all (never for a human check or a refusal). */
  fetch?: (url: string) => Promise<Page>
  llm?: (p: Prompt) => Promise<unknown>
  now?: () => number
  /** How pages are read before a task begins (or with no task: the Sales writer reading a lead's site). */
  defaults?: Partial<TaskPageOptions>
  /** The shop visits for a purchase (default: the country's shop list); tests pass their own. */
  shops?: (deps: BrowseDeps, q: BuyQuery) => Promise<BuyResult>
}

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

export function taskBrowse(o: TaskBrowseOptions): { browse: TaskBrowse; book: PageBook; store: (inner: LeadStore) => LeadStore } {
  const book = new PageBook()
  const trace = new Trace(o.now)
  let ctx: Ctx | undefined
  trace.onStep((s) => ctx?.log(stepLine(s, ctx.lang)))
  // the sites whose contacts were looked for: their text, or '' when none was found
  const contactsOf = new Map<string, string>()

  const browse: TaskBrowse = {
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
      const deps = await o.deps(trace, lang, ctx?.signal)
      try {
        const p = await readTaskPage(deps, url, opts)
        book.put({ url, final: p.final, text: p.content, via: 'window', departures: p.route?.departures.length })
        if (origin && opts.contacts) contactsOf.set(origin, p.contactsPage ? `[${p.contactsPage}]\n${contactLines(p, lang)}` : '')
        if (ctx && p.route?.entered && p.route.departures.length) {
          const kept = await keepResults(ctx.store, ctx.runId, departureResults(p.route.departures, lang), `${p.route.ask.from} → ${p.route.ask.to}`, hostOf(p.final), (o.now ?? Date.now)())
          ctx.log(`${hostOf(p.final)}: ${kept} departures kept`)
        }
        return { title: p.title, content: p.content, url: p.final, links: p.links }
      } catch (e) {
        // a human check or a refusal is never read around: the site is skipped, and the log says why
        if (e instanceof Blocked && e.kind !== 'unreachable') throw new Error(`blocked: ${e.why}`)
        if (!o.fetch || deps.signal?.aborted) throw e
        const page = await o.fetch(url)
        book.put({ url, final: url, text: `${page.title}\n${page.content}`, via: 'http' })
        trace.add('note', 'the window did not open it; read the page as plain text instead', hostOf(url), url)
        return page
      }
    },

    async begin(run, store, signal, log) {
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
      // a trip is tickets or fares: not a search for people
      if (!find || run.brief.shops || kind === 'person') return
      const text = [run.brief.context ?? '', run.brief.description].join('\n').trim()
      const trip = await tripOf(text, run.profile?.areas ?? [], new Date((o.now ?? Date.now)()), o.llm).catch(() => undefined)
      if (signal.aborted) return
      // buying something: the shops of the person's country are visited too, each offer with its own price and link
      if (!trip && kind === 'offer' && (run.brief.watch || wantsToBuy(run.brief.description))) return shopStep(run, text, store, signal, log, lang)
      if (!trip) return
      ctx.trip = trip
      const place = !trip.toKind || trip.toKind === 'place'
      // only one place can be typed into a ticket site's form: "any European city" leaves those sites to the search
      if (place) ctx.opts = { ...ctx.opts, route: routeAsk(trip) }
      log(
        `trip: ${trip.from} → ${trip.to}, ${trip.out}${trip.back ? ` – ${trip.back}` : ''} (${trip.transport}): ` +
          (place ? "dates go into each ticket site's own search" : `${trip.toKind === 'country' ? 'a country' : 'no one place'} to go to: Kiwi's anywhere page; ticket sites by the search only`)
      )
      if (trip.transport !== 'flight' && trip.transport !== 'any') return
      try {
        const deps = await o.deps(trace, lang, signal)
        const r = await tripFlights(deps, trip)
        const kept = await keepResults(store, run.id, r.results, `${trip.from} → ${trip.to}`, 'kiwi.com', (o.now ?? Date.now)())
        log(`kiwi.com: ${kept} fares kept${r.note ? ` (${r.note})` : ''}${r.result?.blocked.length ? ` (blocked: ${r.result.blocked.map((b) => b.why).join('; ')})` : ''}`)
      } catch (e) {
        log(`kiwi.com not read: ${String((e as Error)?.message ?? e).slice(0, 120)}`)
      }
    },

    async end(run, store, signal, log) {
      const ask = askedWriting(run.brief.description)
      if (!ask || !o.llm || signal?.aborted) return
      await writeTaskMessages({ llm: o.llm, now: o.now ?? Date.now, page: (url) => book.get(url)?.text }, run, store, ask, log, signal)
    },
  }

  /** A purchase in any task: the country's shop list (browse/recipes/shops.ts), offers kept as results. */
  async function shopStep(run: Run, text: string, store: LeadStore, signal: AbortSignal, log: (line: string) => void, lang: 'en' | 'ru') {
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
    const q: BuyQuery = { product, country: shopCountry(text, homeCountry()), city: cityOf(text)?.key, maxPrice, text }
    try {
      const deps = await o.deps(trace, lang, signal)
      const r = await (o.shops ?? searchShops)(deps, q)
      const kept = await keepResults(store, run.id, shopResults(r, lang), product, 'shops', (o.now ?? Date.now)())
      const blocked = r.reads.filter((x) => x.status !== 'ok').map((x) => `${x.shop.host}: ${x.why ?? x.status}`)
      log(`shops of ${q.country}: ${kept} offers kept${blocked.length ? `; not read: ${blocked.join('; ')}` : ''}`)
    } catch (e) {
      log(`shops not read: ${String((e as Error)?.message ?? e).slice(0, 120)}`)
    }
  }

  return { browse, book, store: (inner) => withEvidence(inner, book) }
}

/** Shop offers as results: cheapest first, each with its price and the listing's own link. */
export function shopResults(r: BuyResult, lang: 'en' | 'ru') {
  const ru = lang === 'ru'
  return r.offers.slice(0, 40).map((x, i) => ({
    key: `shop:${x.url}`,
    name: x.title,
    what: [x.site, x.condition === 'used' ? (ru ? 'б/у' : 'used') : x.condition === 'new' ? (ru ? 'новое' : 'new') : ''].filter(Boolean).join(' · '),
    location: x.location ?? '',
    fit: Math.max(60, 85 - i),
    why: '',
    url: x.url,
    facts: [{ label: ru ? 'цена' : 'price', value: money(x.price!, x.currency) }],
  }))
}
