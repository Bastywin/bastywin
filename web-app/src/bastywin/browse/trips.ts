import type { Prompt } from '../agents/leads/prompts'
import type { LeadStore } from '../agents/leads/pipeline'
import type { Lead } from '../agents/leads/types'
import { parseDates } from './dates'
import { maxPriceOf, type Llm } from './intent'
import { countrySlug, curSign, EUROPE, kiwiPlace, legMinutes, legText, searchAnywhere, searchFlights, type Destination, type FlightResult, type Trip } from './recipes/kiwi'
import type { BrowseDeps } from './engine'
import { raspCountry, raspUrl, type RaspKind, type RaspSearch, type RaspTrip } from './recipes/rasp'
import type { Departure } from './taskPage'
import type { FlightOffer, NearbyLeg } from './types'

/**
 * A task that is a trip (a route and a date, any places): the dates go into the sites themselves (owner 12-24
 * "tickets and dates go through the date-entry path, for any route"). Flights: Kiwi's search addresses carry the
 * places and dates. Buses, trains and any ticket site the search finds: the route and date are typed into the
 * site's own form when its page is opened (taskPage.ts). Each fare or departure becomes its own result.
 */

export type Transport = 'flight' | 'bus' | 'train' | 'any'

export type TripAsk = {
  /** The places as the person named them (in their language, for a site's own form). */
  from: string
  to: string
  /** The same places in English with their country (Kiwi's addresses). */
  fromEn?: { city: string; country: string }
  toEn?: { city: string; country: string }
  out: string
  back?: string
  /** Two dates and no word about a return ("26-30 December"): a one-way ticket on any of those days is as likely as a
   * round trip, so both are searched. */
  flexOut?: boolean
  transport: Transport
  lang: 'en' | 'ru'
  /**
   * What the destination is: one place, a country, or a region / "anywhere" ("any European city", "куда угодно"). Only
   * one place is typed into a ticket site's form; the others go to Kiwi's anywhere page.
   */
  toKind?: 'place' | 'country' | 'anywhere'
  /** A region named for "anywhere" ("Europe"): only its countries are kept. */
  region?: string
  /** More starting places joined by "or" ("from Dubrovnik or Tivat"). */
  fromMore?: Array<{ name: string; city: string; country: string }>
  /** Other days allowed for the way out / back ("туда 27 или 28 декабря"): searched too. */
  outAlso?: string[]
  backAlso?: string[]
  /** The highest price named, in its currency (Kiwi shows prices in it). */
  maxPrice?: number
  currency?: string
}

const ANYWHERE = /(?<!\p{L})(?:anywhere|any(?:\s+\p{L}+)?\s+(?:city|cities|destination|destinations|place|places|airport|country)|wherever|somewhere|куда угодно|куда-нибудь|куда-то|в люб\S*\s+(?:\p{L}+\s+)?(?:город|страну|точку|место|направлени)\S*|люб\S*\s+(?:город|направлени|мест)\S*)(?!\p{L})/iu
const REGIONS: Array<[RegExp, string]> = [[/europ|европ/i, 'Europe']]

/** A destination that is no one place: "any European city", "anywhere in Europe", "куда угодно", "в любой город Европы". */
export function anywhereIn(text: string): { region?: string } | undefined {
  const m = ANYWHERE.exec(text)
  if (!m) return undefined
  // the region named beside it ("any European city", "в любой город Европы", "anywhere in Europe")
  const near = text.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40)
  return { region: REGIONS.find(([re]) => re.test(near))?.[1] }
}

export const TRIP_WORDS = /билет|ticket|рейс|flight|перел[её]т|авиа|\bfly\b|лететь|полететь|автобус|\bbus\b|coach|поезд|\btrain\b|электричк|маршрутк|ехать|поехать|доехать|добраться|travel to|get to|туда и обратно|round trip|one way|в одну сторону/i
const ROUTE = /\bfrom\b.+\bto\b|(?:^|\s)из\s.+\s(?:в|во|до|на)\s|\s[—–-]\s|→/i

export function transportOf(text: string): Transport {
  // (12-25, it8 ru-tickets-dbv-milan: «собрать эту поездку» was read as a train and Kiwi never ran) «поездка» is a trip,
  // not a train; JS \b is ASCII-only, so Russian word edges are letter lookarounds with the u flag
  if (/самол[её]т|авиа|перел[её]т|(?<!\p{L})рейс(?:а|у|ом|ы|ов)?(?!\p{L})|лететь|полететь|вылет|flight|(?<!\p{L})fly(?!\p{L})|airline|plane/iu.test(text)) return 'flight'
  if (/автобус|маршрутк|(?<!\p{L})bus(?:es)?(?!\p{L})|coach/iu.test(text)) return 'bus'
  if (/поезд(?!к)|электричк|(?<!\p{L})ж\/?д(?!\p{L})|(?<!\p{L})trains?(?!\p{L})|(?<!\p{L})rail/iu.test(text)) return 'train'
  return 'any'
}

const place = { type: 'object', properties: { name: { type: 'string' }, city: { type: 'string' }, country: { type: 'string' } }, required: ['name', 'city', 'country'], additionalProperties: false }
const dest = {
  type: 'object',
  properties: { name: { type: 'string' }, city: { type: 'string' }, country: { type: 'string' }, kind: { type: 'string', enum: ['place', 'country', 'region', 'anywhere'] } },
  required: ['name', 'city', 'country', 'kind'],
  additionalProperties: false,
}

/** The one model question for a trip: where from and where to, as named and in English. */
export function tripPrompt(text: string): Prompt {
  return {
    system:
      'You read a travel request. Return where the trip starts ("from": every starting place the request names, ' +
      'several when joined by "or") and where it goes ("to"): "name" is the place as the request names it, in the ' +
      'request\'s language, in the nominative case (for example "Минск", not "Минска"); "city" and "country" are the ' +
      'same place in English. "kind" of "to": "place" for a city or airport, "country" for a whole country (city ' +
      'empty), "region" for a part of the world ("any European city": country empty, city empty), "anywhere" when ' +
      'any destination will do. Only places the request names.',
    user: text.slice(0, 600),
    schema: { type: 'object', properties: { from: { type: 'array', items: place, minItems: 1, maxItems: 4 }, to: dest }, required: ['from', 'to'], additionalProperties: false },
    maxTokens: 260,
    temperature: 0,
  }
}

/**
 * The trip in a task's request, or undefined when it is not one (no route, or no date: without a date there is
 * nothing to enter, and the search alone answers). `areas` are the places the task's plan named.
 */
export async function tripOf(text: string, areas: string[], today: Date, llm?: Llm): Promise<TripAsk | undefined> {
  // a ticket or a way of travelling, and two places (or a start and "anywhere"): "репетитор - математика завтра" is no trip
  const any = anywhereIn(text)
  if (!TRIP_WORDS.test(text) || (!ROUTE.test(text) && !any && areas.length < 2)) return undefined
  const d = parseDates(text, today)
  if (!d.out) return undefined
  const lang = /[а-яё]/i.test(text) ? 'ru' : 'en'
  const oneWay = /one[- ]way|в одну сторону|без обратного/i.test(text)
  const returns = /обратн|назад|возвра|\bback\b|\breturn|round[- ]trip|туда[- ]и[- ]обратно|туда-обратно/i.test(text)
  const flexOut = !oneWay && !returns && !!d.back
  const budget = maxPriceOf(text)
  const base = {
    out: d.out,
    back: oneWay ? undefined : d.back,
    ...(d.outAlso ? { outAlso: d.outAlso } : {}),
    ...(d.backAlso && !oneWay ? { backAlso: d.backAlso } : {}),
    ...(flexOut ? { flexOut } : {}),
    transport: transportOf(text),
    lang,
    ...(budget ? { maxPrice: budget.value, currency: budget.currency } : {}),
  } as const
  const plan = areas.map((a) => a.split(',')[0].trim()).filter(Boolean)
  const planned = plan.length >= 2 && plan[0].toLowerCase() !== plan[1].toLowerCase()
  type P = { name?: string; city?: string; country?: string; kind?: string }
  if (llm) {
    try {
      const a = (await llm(tripPrompt(text))) as { from?: P | P[]; to?: P }
      const froms = (Array.isArray(a.from) ? a.from : a.from ? [a.from] : []).filter((x) => (x.name || x.city)?.trim())
      const en = (x?: P) => (x?.city?.trim() ? { city: x.city.trim(), country: (x.country ?? '').trim() } : undefined)
      const first = froms[0]
      const from = first?.name?.trim() || first?.city?.trim()
      // (12-25, it8 en-owner-tickets-dbv-tiv-dec: "from Dubrovnik or Tivat", the any-city search ran from Dubrovnik only)
      // a second start Kiwi knows by the request's own word counts without the model's English city, and one the model
      // left out is taken from "<start> or <place>" in the request when Kiwi knows that place
      const more = froms
        .slice(1)
        .filter((x) => named(text, x.name?.trim() || x.city?.trim() || '') && (en(x) || kiwiAddress(x.name?.trim())))
        .map((x) => ({ name: (x.name || x.city)!.trim(), ...(en(x) ?? { city: (x.name || x.city)!.trim(), country: '' }) }))
      for (const extra of first ? startsBeside(text, first.name?.trim() || first.city?.trim() || '') : []) {
        if (!more.some((m) => kiwiPlace(m.city, m.country).slug === kiwiPlace(extra).slug)) more.push({ name: extra, city: extra, country: '' })
      }
      // a city the request names ("from Ostrava to Brno, any airline") stays one place; "any European city" never is one
      const toName = a.to?.name?.trim() || a.to?.city?.trim() || ''
      const onePlace = (!a.to?.kind || a.to.kind === 'place') && !!toName && named(text, toName) && !anywhereIn(toName)
      const kind = onePlace ? 'place' : any || a.to?.kind === 'region' || a.to?.kind === 'anywhere' ? 'anywhere' : a.to?.kind === 'country' && a.to.country?.trim() ? 'country' : 'place'
      if (from && named(text, from) && kind !== 'place') {
        // "any European city": no place to type into a form; Kiwi's anywhere page (or the country's) instead
        const region = any?.region ?? (a.to?.kind === 'region' ? REGIONS.find(([re]) => re.test(`${a.to?.name} ${a.to?.city}`))?.[1] : undefined)
        const to = kind === 'country' ? a.to!.country!.trim() : (a.to?.name?.trim() || (lang === 'ru' ? 'куда угодно' : 'anywhere'))
        return { ...base, from, to, fromEn: en(first), toKind: kind, ...(region ? { region } : {}), ...(kind === 'country' ? { toEn: { city: '', country: a.to!.country!.trim() } } : {}), ...(more.length ? { fromMore: more } : {}) }
      }
      const to = a.to?.name?.trim() || a.to?.city?.trim()
      if (from && to && from.toLowerCase() !== to.toLowerCase() && named(text, from) && named(text, to)) return { ...base, from, to, fromEn: en(first), toEn: en(a.to), toKind: 'place', ...(more.length ? { fromMore: more } : {}) }
      // the model's names are not the request's own words: the plan's places, still with the English names for Kiwi
      if (planned && !any && en(first) && en(a.to)) return { ...base, from: plan[0], to: plan[1], fromEn: en(first), toEn: en(a.to), toKind: 'place' }
    } catch {
      // no model answer: the plan's places
    }
  }
  if (any && plan.length) return { ...base, from: plan[0], to: lang === 'ru' ? 'куда угодно' : 'anywhere', toKind: 'anywhere', ...(any.region ? { region: any.region } : {}) }
  if (planned) return { ...base, from: plan[0], to: plan[1], toKind: 'place' }
  return undefined
}

/** The request names the place (any case ending: "из Остравы" names Острава), so the model did not make it up. */
/** Places joined to the start by "or" in the request that Kiwi knows ("from Dubrovnik or Tivat" -> ["Tivat"]). */
export function startsBeside(text: string, start: string): string[] {
  const stem = start.toLowerCase().replace(/ё/g, 'е').split(/[^\p{L}]+/u).filter((w) => w.length >= 3)[0]
  if (!stem) return []
  const low = text.toLowerCase().replace(/ё/g, 'е')
  const at = low.indexOf(stem.slice(0, Math.max(3, Math.min(5, stem.length - 1))))
  if (at < 0) return []
  const out: string[] = []
  const rest = text.slice(at).replace(/^[\p{L}-]+/u, '')
  for (const m of rest.matchAll(/^(?:\s*(?:,|\/)\s*|\s+(?:or|или|либо|and|и)\s+)(\p{L}[\p{L}-]{2,})/gu)) {
    const p = kiwiAddress(m[1])
    if (p && p.slug !== kiwiPlace(start).slug) out.push(m[1])
  }
  return out
}

function named(text: string, place: string): boolean {
  const low = text.toLowerCase().replace(/ё/g, 'е')
  const words = place.toLowerCase().replace(/ё/g, 'е').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3)
  return words.length > 0 && words.every((w) => low.includes(w.slice(0, Math.max(3, Math.min(5, w.length - 1)))))
}

const money = (n: number, cur: string) => `${Math.round(n * 100) / 100} ${curSign(cur)}`

type Kept = Pick<Lead, 'key' | 'name' | 'what' | 'location' | 'fit' | 'why' | 'url' | 'facts'> & Partial<Pick<Lead, 'seller' | 'meets' | 'unknown'>>

/** Stores a fare or a departure; a price that changed since the last check is kept in its history. */
async function keepOne(store: LeadStore, runId: string, k: Kept, query: string, engine: string, now: number) {
  const existing = await store.getLead(runId, k.key)
  const changed = existing?.facts?.[0] && k.facts?.[0] && existing.facts[0].value !== k.facts[0].value
  await store.putLead({
    ...k,
    runId,
    kind: 'business',
    contacts: [],
    people: [],
    sources: [k.url],
    query,
    engine,
    foundAt: existing?.foundAt ?? now,
    seenAt: now,
    history: changed ? [...(existing!.history ?? []), { at: existing!.seenAt ?? existing!.foundAt, facts: existing!.facts! }].slice(-14) : existing?.history,
    message: existing?.message,
  })
}

/** The ground fact of a nearby airport: label "ground" (en) / "наземный путь" (ru); "Podgorica (TGD): about 3 h ...". */
function groundFact(n: NearbyLeg, ru: boolean): { label: string; value: string } {
  return { label: ru ? 'наземный путь' : 'ground', value: `${ru ? n.placeRu : n.place}: ${ru ? n.textRu : n.text}` }
}

/** Kiwi's fares as results: round trips (or two one-way tickets), else one-way flights, cheapest first. */
export function flightResults(r: FlightResult, lang: 'en' | 'ru'): Kept[] {
  const ru = lang === 'ru'
  const out: Kept[] = []
  const route = (o: FlightOffer) => `${o.legs[0]?.from ?? ''} — ${o.legs[o.legs.length - 1]?.to ?? ''}`
  const carriers = (o: FlightOffer) => [...new Set(o.legs.flatMap((l) => l.carriers))].join(' + ')
  if (r.trip.back) {
    const good = r.options.filter((o) => o.meets)
    const list = (good.length ? good : r.options).slice(0, 15)
    list.forEach((o, i) => {
      const legs = o.separate ? [o.out.legs[0], o.back!.legs[0]] : o.out.legs
      out.push({
        key: `trip:${o.out.url}|${legs.map((l) => `${l.from}${l.depAt ?? l.dep}`).join('|')}|${o.price}`,
        name: `${carriers(o.out)}${o.back ? ` / ${carriers(o.back)}` : ''}: ${legs.map((l) => `${l.from}→${l.to} ${l.dep}–${l.arr}`).join(', ')}`,
        what: `kiwi.com · ${o.separate ? (ru ? 'два билета в одну сторону' : 'two one-way tickets') : ru ? 'туда-обратно' : 'round trip'}`,
        location: route(o.out),
        fit: Math.max(55, (o.meets ? 85 : 62) - i),
        why: o.meets ? '' : o.misses.join('; '),
        url: o.out.url,
        facts: [
          { label: ru ? 'цена' : 'price', value: money(o.price, o.currency) },
          { label: ru ? 'туда' : 'out', value: legText(legs[0], lang) },
          ...(legs[1] ? [{ label: ru ? 'обратно' : 'back', value: legText(legs[1], lang) }] : []),
          // (12-25, it8 en-tickets-dbv-milan: a Podgorica row did not say it was the Podgorica way) a nearby airport
          // standing in for a named one says which and how far by land
          ...(o.nearby ?? []).map((n) => groundFact(n, ru)),
        ],
      })
    })
  } else {
    // the 12 cheapest and the 3 quickest (it7 12-25 NYC -> Miami: the 15 cheapest were all 1-stop, 7-27 h; the 3 h
    // nonstops were dearer and never kept)
    const cheap = r.oneWay.slice(0, 12)
    const quick = [...r.oneWay].sort((a, b) => legMinutes(a) - legMinutes(b) || a.price - b.price).filter((o) => !cheap.includes(o)).slice(0, 3)
    ;[...cheap, ...quick].sort((a, b) => a.price - b.price).forEach((o, i) => {
      out.push({
        key: `trip:${o.url}|${o.legs.map((l) => `${l.from}${l.depAt ?? l.dep}`).join('|')}|${o.price}`,
        name: `${carriers(o)}: ${o.legs.map((l) => `${l.from}→${l.to} ${l.dep}–${l.arr}`).join(', ')}`,
        what: `kiwi.com · ${ru ? 'в одну сторону' : 'one way'}`,
        location: route(o),
        fit: Math.max(55, 85 - i),
        why: '',
        url: o.url,
        facts: [
          { label: ru ? 'цена' : 'price', value: money(o.price, o.currency) },
          { label: ru ? 'рейс' : 'flight', value: o.legs.map((l) => legText(l, lang)).join(' / ') },
          ...(o.nearby ? [groundFact(o.nearby, ru)] : []),
        ],
      })
    })
  }
  return out
}

/**
 * A ticket site's departures after the route and date were typed into its form, each its own result, named from
 * the row's own words (its stations, carrier), dated from the row or the results header, never from the ask.
 */
export function departureResults(list: Departure[], lang: 'en' | 'ru'): Kept[] {
  const ru = lang === 'ru'
  const priced = list.filter((d) => d.dep && (d.price !== undefined || d.priceText))
  const cheapest = Math.min(...priced.map((d) => d.price ?? Infinity))
  return priced.slice(0, 30).map((d) => ({
    key: `trip:${d.site}|${d.date ?? 'date?'}|${d.dep}|${d.arr ?? ''}|${d.price ?? d.priceText}|${d.route}`,
    name: `${d.site}: ${d.route} ${d.dep}${d.arr ? `–${d.arr}` : ''}`.trim(),
    // room for a train's own end past the asked one («056М Москва — Екатеринбург … Казань-Пасс.», 12-30 phone run 15)
    what: d.text.slice(0, 200),
    location: d.route,
    fit: (d.price !== undefined && d.price === cheapest ? 80 : 72) - (d.date ? 0 : 10),
    why: d.date ? '' : ru ? 'дата на сайте не указана' : 'the site shows no date for it',
    url: d.url,
    // the row's own route and date in one line ("Острава ÚAN → Брно 25.12 06:40–09:05"), as Kiwi's fares have it; a
    // row with no date of its own gets no date at all (the asked day is never written in)
    facts: [
      { label: ru ? 'цена' : 'price', value: d.priceText ?? (d.price !== undefined ? money(d.price, d.currency ?? '') : '') },
      d.date
        ? { label: ru ? 'рейс' : 'departs', value: `${d.route} ${d.date.split('-').reverse().slice(0, 2).join('.')} ${d.dep}${d.arr ? `–${d.arr}` : ''}`.trim() }
        : { label: ru ? 'маршрут' : 'route', value: `${d.route} ${d.dep}${d.arr ? `–${d.arr}` : ''}`.trim() },
    ],
  }))
}

/** Kiwi's destinations for a region or "anywhere": each destination with its lowest price for a day, cheapest first. */
export function anywhereResults(list: Destination[], region: string | undefined, lang: 'en' | 'ru'): Kept[] {
  const ru = lang === 'ru'
  return list.slice(0, 30).map((d, i) => ({
    key: `trip:kiwi|anywhere|${d.from}|${(d.slug ?? d.name).toLowerCase()}|${d.date ?? ''}|${d.price}`,
    name: `${d.from} → ${d.name}${d.carriers.length ? ` (${d.carriers.join(' + ')})` : ''}`,
    what: `kiwi.com · ${d.url.includes('/no-return') ? (ru ? 'в одну сторону' : 'one way') : ru ? 'туда-обратно' : 'round trip'}, ${ru ? 'самая низкая цена на день' : 'the lowest price for the day'}`,
    location: `${d.from} — ${d.name}`,
    fit: Math.max(55, 85 - i),
    why: region && !d.country ? (ru ? `страна не указана: проверьте, что это ${region}` : `the page does not say the country: check it is in ${region}`) : '',
    url: d.url,
    facts: [
      { label: ru ? 'цена' : 'price', value: money(d.price, d.currency) },
      // the route and the day the page showed, in one line as Kiwi's fares have it ("Dubrovnik → Barcelona 26.12")
      { label: ru ? 'рейс' : 'flight', value: `${d.from} → ${d.name}${d.date ? ` ${d.date.split('-').reverse().slice(0, 2).join('.')}` : ''}${d.dep ? ` ${d.dep}${d.arr ? `–${d.arr}` : ''}` : ''}${d.carriers.length ? ` · ${d.carriers.join(' + ')}` : ''}` },
    ],
  }))
}

/**
 * Yandex Schedules for a trip between two places of Russia and its neighbours: the kinds of transport asked ('any' =
 * plane, train and bus), the person's own place words when Cyrillic (else the English city), the day out (each day of
 * a range, as many as fit in 6 searches) and the day back the other way. Empty for any other trip.
 */
export function raspPlan(ask: TripAsk): RaspSearch[] {
  if (ask.toKind && ask.toKind !== 'place') return []
  if (!ask.fromEn || !ask.toEn || !raspCountry(ask.fromEn.country) || !raspCountry(ask.toEn.country)) return []
  const kinds: RaspKind[] = ask.transport === 'flight' ? ['plane'] : ask.transport === 'train' ? ['train'] : ask.transport === 'bus' ? ['bus'] : ['plane', 'train', 'bus']
  const word = (named: string, en: { city: string }) => (/[а-яёіўєї]/i.test(named) ? named : en.city || named)
  const from = word(ask.from, ask.fromEn)
  const to = word(ask.to, ask.toEn)
  const outDays = ask.flexOut ? days(ask.out, ask.back, Math.max(1, Math.floor(6 / kinds.length))) : [ask.out]
  const plan: RaspSearch[] = []
  for (const day of outDays) for (const kind of kinds) plan.push({ kind, from, to, day, url: raspUrl(kind, from, to, day) })
  if (ask.back && !ask.flexOut) for (const kind of kinds) plan.push({ kind, from: to, to: from, day: ask.back, url: raspUrl(kind, to, from, ask.back) })
  return plan
}

/** Yandex Schedules' trips: each its own result, priced ones cheapest first, with its day, times and stations. */
export function raspResults(list: RaspTrip[], lang: 'en' | 'ru'): Kept[] {
  const ru = lang === 'ru'
  const kind = (k: RaspKind) => (ru ? { plane: 'самолёт', train: 'поезд', bus: 'автобус' } : { plane: 'plane', train: 'train', bus: 'bus' })[k]
  const dm = (iso: string) => iso.split('-').reverse().slice(0, 2).join('.')
  const sorted = [...list].sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || `${a.date} ${a.dep}`.localeCompare(`${b.date} ${b.dep}`))
  return sorted.slice(0, 40).map((t, i) => ({
    key: `trip:rasp|${t.kind}|${t.number || t.carrier}|${t.date}|${t.dep}|${t.from}|${t.to}|${t.price ?? ''}`,
    name: `${[t.number, t.carrier].filter(Boolean).join(' ') || kind(t.kind)}: ${t.from} → ${t.to}`,
    // the search's route as the page names it, so the route is the page's own words
    what: `rasp.yandex.ru · ${kind(t.kind)}${t.route ? ` · ${t.route}` : ''}${t.model ? ` · ${t.model}` : ''}`,
    location: `${t.from} — ${t.to}`,
    fit: t.price !== undefined ? Math.max(60, 85 - i) : 55,
    why: t.price !== undefined ? '' : ru ? 'цена на сайте не указана' : 'the site shows no price',
    url: t.url,
    facts: [
      ...(t.price !== undefined ? [{ label: ru ? 'цена' : 'price', value: money(t.price, t.currency ?? 'RUB') }] : []),
      { label: ru ? 'отправление' : 'departs', value: `${dm(t.date)} ${t.dep}${t.from ? `, ${t.from}` : ''}` },
      { label: ru ? 'прибытие' : 'arrives', value: `${dm(t.arrDate)} ${t.arr}${t.to ? `, ${t.to}` : ''}` },
      ...(t.duration ? [{ label: ru ? 'в пути' : 'duration', value: t.duration }] : []),
      ...(t.fares.length > 1 ? [{ label: ru ? 'классы' : 'fares', value: t.fares.map((f) => `${f.cls || '?'} ${money(f.price, f.currency)}`).join('; ') }] : []),
    ],
  }))
}

/** Every day from a to b (ISO dates), both included, at most `max`. */
function days(a: string, b: string | undefined, max: number): string[] {
  const out: string[] = []
  for (let d = new Date(`${a}T12:00:00Z`); out.length < max && (!b || d <= new Date(`${b}T12:00:00Z`)); d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(d.toISOString().slice(0, 10))
    if (!b) break
  }
  return out
}

/** Flights for the trip on Kiwi: any two places (addresses from the English names), or a region / "anywhere". */
/**
 * The Kiwi address of a place: from the model's English name, or (it7 12-25 tickets-dbv-milan: the model gave no English
 * name, Kiwi was never opened and the round trip got no fares) from the request's own word when Kiwi knows that place
 * ("Dubrovnik", «Милан»). An unknown place without an English name gets no address: a made-up one opens an empty page.
 */
export function kiwiAddress(name?: string, en?: { city: string; country: string }) {
  if (en?.city) return kiwiPlace(en.city, en.country)
  const p = name?.trim() ? kiwiPlace(name.trim()) : undefined
  return p?.codes.length ? p : undefined
}

export async function tripFlights(deps: BrowseDeps, ask: TripAsk, currency?: string): Promise<{ results: Kept[]; result?: FlightResult; note?: string }> {
  const start = kiwiAddress(ask.from, ask.fromEn)
  if (!start) return { results: [], note: `not searched: no Kiwi address for "${ask.from}"` }
  const from = [start, ...(ask.fromMore ?? []).map((x) => (x.country ? kiwiPlace(x.city, x.country) : kiwiAddress(x.name)) ?? kiwiPlace(x.city))]
    .filter((p, i, all) => all.findIndex((q) => q.slug === p.slug) === i)
  const cur = (currency ?? ask.currency ?? 'eur').toLowerCase()
  if (ask.toKind === 'anywhere' || ask.toKind === 'country') {
    const country = ask.toKind === 'country' && ask.toEn?.country ? countrySlug(ask.toEn.country) : undefined
    const base = { from, days: [...new Set([...(ask.flexOut || !ask.back ? days(ask.out, ask.flexOut ? ask.back : undefined, 5) : [ask.out]), ...(ask.outAlso ?? [])])], back: ask.flexOut ? undefined : ask.back, currency: cur, maxPrice: ask.maxPrice }
    // Europe has its own grid on Kiwi ("europe": Europe's places only); other regions: the anywhere grid, filtered
    let r = await searchAnywhere(deps, { ...base, to: country ?? (ask.region === 'Europe' ? 'europe' : 'anywhere'), countries: country ? [country] : ask.region === 'Europe' ? EUROPE : undefined })
    // a country Kiwi does not take as a destination: its anywhere page, that country's places only
    if (country && !r.destinations.length && !r.blocked.length) r = await searchAnywhere(deps, { ...base, to: 'anywhere', countries: [country] })
    const note = `${r.destinations.length} destinations${r.dropped.region ? `, ${r.dropped.region} outside ${country ?? ask.region}` : ''}${r.dropped.price ? `, ${r.dropped.price} over ${ask.maxPrice}` : ''}${r.blocked.length ? `; blocked: ${r.blocked[0]}` : ''}`
    return { results: anywhereResults(r.destinations, country ?? ask.region, ask.lang), note }
  }
  const dest = kiwiAddress(ask.to, ask.toEn)
  if (!dest) return { results: [], note: `not searched: no Kiwi address for "${ask.to}"` }
  const trip: Trip = {
    from,
    to: [dest],
    out: ask.out,
    back: ask.back,
    flexOut: ask.flexOut,
    ...(ask.outAlso ? { outAlso: ask.outAlso } : {}),
    ...(ask.backAlso ? { backAlso: ask.backAlso } : {}),
    maxPrice: ask.maxPrice,
    currency: cur,
    nearby: true,
  }
  const result = await searchFlights(deps, trip, ask.lang, 2)
  return { results: flightResults(result, ask.lang), result }
}

export async function keepResults(store: LeadStore, runId: string, list: Kept[], query: string, engine: string, now: number): Promise<number> {
  for (const k of list) await keepOne(store, runId, k, query, engine, now)
  return list.length
}
