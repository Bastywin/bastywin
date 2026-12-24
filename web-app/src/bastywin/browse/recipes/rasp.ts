import { Blocked, withSite, type BlockedSite, type BrowseDeps } from '../engine'
import { dateInRow } from '../taskPage'
import { parsePrice } from './shops'

/**
 * Trips on Yandex Schedules (rasp.yandex.ru) between places in Russia and its neighbours (it3 12-24: every Russian
 * ticket site's form gave nothing for Moscow -> Kazan, and Kiwi has no Russian domestic flights). The results page
 * takes the trip in its address (/search/<plane|train|bus>/?fromName=..&toName=..&when=YYYY-MM-DD, the names in
 * Russian or English) and lists each trip with its number, carrier, times, stations, time on the way and the lowest
 * price of each fare class (a train: seat, couchette, compartment), each with its own link to buy.
 */

export const RASP = 'rasp.yandex.ru'

export type RaspKind = 'plane' | 'train' | 'bus'

/** The countries whose places Yandex Schedules knows (a country's name in English, as the trip reader gives it). */
const RASP_COUNTRY =
  /russia|belarus|kazakh|ukrain|uzbek|kyrgyz|armenia|azerbaijan|georgia|tajik|moldov|росси|беларус|белорус|казах|украин|узбек|киргиз|кыргыз|армени|азербайдж|грузи|таджик|молдав|молдов/i

export const raspCountry = (country?: string): boolean => !!country && RASP_COUNTRY.test(country)

export function raspUrl(kind: RaspKind, from: string, to: string, day: string): string {
  return `https://rasp.yandex.ru/search/${kind}/?fromName=${encodeURIComponent(from)}&toName=${encodeURIComponent(to)}&when=${day}`
}

/** One search: a kind of transport, the two places as typed into the address, the day. */
export type RaspSearch = { kind: RaspKind; from: string; to: string; day: string; url: string }

export type RawRaspRow = {
  number: string
  carrier: string
  model: string
  /** The day written in the departure (or arrival) cell: only on the first row of a day ("10 янв."). */
  date: string
  arrDate: string
  dep: string
  arr: string
  from: string
  to: string
  duration: string
  fares: Array<{ cls: string; price: string; link: string }>
  link: string
}

/** Every trip row of a rasp.yandex.ru results page (runs in the page). */
export function raspExtract(doc: Document): { rows: RawRaspRow[]; empty: boolean; day: string; title: string } {
  const clean = (s: unknown) =>
    String(s == null ? '' : s)
      .replace(/[   ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  const text = (root: ParentNode | null, sel: string) => clean(root?.querySelector(sel)?.textContent)
  const href = (a: Element | null) => (a ? (a as HTMLAnchorElement).href || a.getAttribute('href') || '' : '')
  // a station is a link, or (for a city's own stop) plain text beside the time
  const station = (cell: Element | null) => text(cell, '.TableStation__station') || text(cell, '.TableTimeAndStations__stationHolder')
  const rows: RawRaspRow[] = []
  for (const tr of Array.from(doc.querySelectorAll('.SearchSegments__segment'))) {
    const dep = tr.querySelector('.TableTimeAndStations__departure')
    const arr = tr.querySelector('.TableTimeAndStations__arrival')
    const fares = Array.from(tr.querySelectorAll('.TariffsListItem'))
      .map((li) => ({ cls: text(li, '.TariffsListItem__tariffClass'), price: text(li, '.TariffsListItem__price'), link: href(li.querySelector('a')) }))
      .filter((f) => f.price)
    rows.push({
      number: text(tr, '.SegmentTitle__number'),
      carrier: text(tr, '.SegmentTransport__item_company'),
      model: text(tr, '.SegmentTransport__item_model'),
      date: text(dep, '.TableTimeAndStations__date'),
      arrDate: text(arr, '.TableTimeAndStations__date'),
      dep: text(dep, '.TableTimeAndStations__time'),
      arr: text(arr, '.TableTimeAndStations__time'),
      from: station(dep),
      to: station(arr),
      duration: text(tr, '.TableDuration'),
      fares,
      link: href(tr.querySelector('a.SegmentBuyLink')),
    })
  }
  return { rows, empty: !!doc.querySelector('.SearchErrorBase'), day: text(doc, '.DateHintsLinks__selectedDate'), title: clean(doc.title) }
}

/** One trip as the page shows it: its day and times, stations, the lowest fare and every fare class. */
export type RaspTrip = {
  kind: RaspKind
  number: string
  carrier: string
  model: string
  from: string
  to: string
  date: string
  dep: string
  arrDate: string
  arr: string
  duration: string
  price?: number
  currency?: string
  fares: Array<{ cls: string; price: number; currency: string }>
  /** The cheapest fare's own link to buy, else the row's, else the search page. */
  url: string
  /** The search's route as the page names it ("Москва — Казань"). */
  route: string
}

const nextDay = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/**
 * The page's rows as trips. A row's day is the one its own cell writes, else the day of the row above it (the page
 * writes it once per day), else the results header's day; an arrival with no day of its own and an earlier time is
 * the next morning.
 */
export function raspTrips(page: ReturnType<typeof raspExtract>, s: RaspSearch): RaspTrip[] {
  let day = (page.day && dateInRow(page.day, s.day)) || s.day
  // "Расписание самолетов Москва — Казань, цена билетов, ..." -> "Москва — Казань"
  const head = page.title.split(',')[0].replace(/^Расписание\s+\S+\s+/i, '').trim()
  const route = / — /.test(head) ? head : ''
  const out: RaspTrip[] = []
  for (const r of page.rows) {
    if (r.date) day = dateInRow(r.date, s.day) ?? day
    if (!r.dep) continue
    const arrDate = (r.arrDate && dateInRow(r.arrDate, s.day)) || (r.arr && r.arr < r.dep ? nextDay(day) : day)
    const priced = r.fares
      .map((f) => ({ f, p: parsePrice(f.price, 'RUB') }))
      .filter((x): x is { f: RawRaspRow['fares'][number]; p: { value: number; currency: string } } => Boolean(x.p && x.p.value > 0))
      .sort((a, b) => a.p.value - b.p.value)
    const best = priced[0]
    out.push({
      kind: s.kind,
      number: r.number,
      carrier: r.carrier,
      model: r.model,
      from: r.from,
      to: r.to,
      date: day,
      dep: r.dep,
      arrDate,
      arr: r.arr,
      duration: r.duration,
      price: best?.p.value,
      currency: best?.p.currency,
      fares: priced.map((x) => ({ cls: x.f.cls, price: x.p.value, currency: x.p.currency })),
      url: best?.f.link || r.link || s.url,
      route,
    })
  }
  return out
}

/** Opens one results page and reads its trips; prices may fill in after the rows, so they are waited for briefly. */
export async function readRasp(deps: BrowseDeps, s: RaspSearch): Promise<{ trips: RaspTrip[]; empty: boolean }> {
  return withSite(deps, s.url, { waitFor: '.SearchSegments__segment, .SearchErrorBase', waitMs: 30_000 }, async (w) => {
    let page = await w.extract(raspExtract)
    if (page.rows.length && !page.rows.some((r) => r.fares.length)) {
      await w.waitFor('.TariffsListItem__price', 8000)
      page = await w.extract(raspExtract)
    }
    return { trips: raspTrips(page, s), empty: page.empty && !page.rows.length }
  })
}

/**
 * Every planned search, one window at a time. A human check (Yandex's SmartCaptcha) is never passed by us: the
 * site is blocked for the rest of the searches, with the page tried.
 */
export async function searchRasp(deps: BrowseDeps, plan: RaspSearch[]): Promise<{ trips: RaspTrip[]; searched: string[]; blocked: BlockedSite[] }> {
  const trips: RaspTrip[] = []
  const blocked: BlockedSite[] = []
  for (const s of plan) {
    if (blocked.length || deps.signal?.aborted) break
    deps.trace.sent(RASP, `${s.from} → ${s.to}, ${s.day} (${s.kind})`, s.url)
    try {
      const r = await readRasp(deps, s)
      trips.push(...r.trips)
      deps.trace.add('checked', r.empty ? `no ${s.kind} trips on ${s.day}` : `${r.trips.length} ${s.kind} trips on ${s.day}`, RASP, s.url)
    } catch (e) {
      if (e instanceof Blocked) {
        blocked.push({ site: RASP, why: e.why, url: e.url ?? s.url })
        deps.trace.add('blocked', e.why, RASP, s.url)
      } else deps.trace.add('note', `could not read: ${String((e as Error)?.message ?? e).slice(0, 120)}`, RASP, s.url)
    }
  }
  return { trips, searched: plan.map((p) => p.url), blocked }
}
