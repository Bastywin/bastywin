import type { Prompt } from '../agents/leads/prompts'
import type { LeadStore } from '../agents/leads/pipeline'
import type { Lead } from '../agents/leads/types'
import { parseDates } from './dates'
import type { Llm } from './intent'
import { curSign, kiwiPlace, legText, searchFlights, type FlightResult, type Trip } from './recipes/kiwi'
import type { BrowseDeps } from './engine'
import type { Departure } from './taskPage'
import type { FlightOffer } from './types'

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
}

const TRIP_WORDS = /билет|ticket|рейс|flight|перел[её]т|авиа|\bfly\b|лететь|полететь|автобус|\bbus\b|coach|поезд|\btrain\b|электричк|маршрутк|ехать|поехать|доехать|добраться|travel to|get to|туда и обратно|round trip|one way|в одну сторону/i
const ROUTE = /\bfrom\b.+\bto\b|(?:^|\s)из\s.+\s(?:в|во|до|на)\s|\s[—–-]\s|→/i

export function transportOf(text: string): Transport {
  if (/самол[её]т|авиа|перел[её]т|рейс[ау]?\b|лететь|полететь|вылет|flight|\bfly\b|airline|plane/i.test(text)) return 'flight'
  if (/автобус|маршрутк|\bbus\b|coach/i.test(text)) return 'bus'
  if (/поезд|электричк|\bж\/?д\b|\btrain\b|rail/i.test(text)) return 'train'
  return 'any'
}

const place = { type: 'object', properties: { name: { type: 'string' }, city: { type: 'string' }, country: { type: 'string' } }, required: ['name', 'city', 'country'], additionalProperties: false }

/** The one model question for a trip: where from and where to, as named and in English. */
export function tripPrompt(text: string): Prompt {
  return {
    system:
      'You read a travel request. Return where the trip starts ("from") and where it goes ("to"): "name" is the place ' +
      'as the request names it, in the request\'s language, in the nominative case (for example "Минск", not ' +
      '"Минска"); "city" and "country" are the same place in English. Only places the request names.',
    user: text.slice(0, 600),
    schema: { type: 'object', properties: { from: place, to: place }, required: ['from', 'to'], additionalProperties: false },
    maxTokens: 160,
    temperature: 0,
  }
}

/**
 * The trip in a task's request, or undefined when it is not one (no route, or no date: without a date there is
 * nothing to enter, and the search alone answers). `areas` are the places the task's plan named.
 */
export async function tripOf(text: string, areas: string[], today: Date, llm?: Llm): Promise<TripAsk | undefined> {
  // a ticket or a way of travelling, and two places: "репетитор - математика завтра" is no trip
  if (!TRIP_WORDS.test(text) || (!ROUTE.test(text) && areas.length < 2)) return undefined
  const d = parseDates(text, today)
  if (!d.out) return undefined
  const lang = /[а-яё]/i.test(text) ? 'ru' : 'en'
  const oneWay = /one[- ]way|в одну сторону|без обратного/i.test(text)
  const returns = /обратн|назад|возвра|\bback\b|\breturn|round[- ]trip|туда[- ]и[- ]обратно|туда-обратно/i.test(text)
  const flexOut = !oneWay && !returns && !!d.back
  const base = { out: d.out, back: oneWay ? undefined : d.back, ...(flexOut ? { flexOut } : {}), transport: transportOf(text), lang } as const
  const plan = areas.map((a) => a.split(',')[0].trim()).filter(Boolean)
  const planned = plan.length >= 2 && plan[0].toLowerCase() !== plan[1].toLowerCase()
  if (llm) {
    try {
      const a = (await llm(tripPrompt(text))) as { from?: { name?: string; city?: string; country?: string }; to?: { name?: string; city?: string; country?: string } }
      const en = (x?: { city?: string; country?: string }) => (x?.city?.trim() ? { city: x.city.trim(), country: (x.country ?? '').trim() } : undefined)
      const from = a.from?.name?.trim() || a.from?.city?.trim()
      const to = a.to?.name?.trim() || a.to?.city?.trim()
      if (from && to && from.toLowerCase() !== to.toLowerCase() && named(text, from) && named(text, to)) return { ...base, from, to, fromEn: en(a.from), toEn: en(a.to) }
      // the model's names are not the request's own words: the plan's places, still with the English names for Kiwi
      if (planned && en(a.from) && en(a.to)) return { ...base, from: plan[0], to: plan[1], fromEn: en(a.from), toEn: en(a.to) }
    } catch {
      // no model answer: the plan's places
    }
  }
  if (planned) return { ...base, from: plan[0], to: plan[1] }
  return undefined
}

/** The request names the place (any case ending: "из Остравы" names Острава), so the model did not make it up. */
function named(text: string, place: string): boolean {
  const low = text.toLowerCase().replace(/ё/g, 'е')
  const words = place.toLowerCase().replace(/ё/g, 'е').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3)
  return words.length > 0 && words.every((w) => low.includes(w.slice(0, Math.max(3, Math.min(5, w.length - 1)))))
}

const money = (n: number, cur: string) => `${Math.round(n * 100) / 100} ${curSign(cur)}`

type Kept = Pick<Lead, 'key' | 'name' | 'what' | 'location' | 'fit' | 'why' | 'url' | 'facts'>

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
        ],
      })
    })
  } else {
    r.oneWay.slice(0, 15).forEach((o, i) => {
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
        ],
      })
    })
  }
  return out
}

/** A ticket site's departures for the day typed into its form, each its own result. */
export function departureResults(list: Departure[], ask: { from: string; to: string }, lang: 'en' | 'ru'): Kept[] {
  const ru = lang === 'ru'
  const priced = list.filter((d) => d.dep && (d.price !== undefined || d.priceText))
  const cheapest = Math.min(...priced.map((d) => d.price ?? Infinity))
  return priced.slice(0, 30).map((d) => ({
    key: `trip:${d.site}|${d.date}|${d.dep}|${d.arr ?? ''}|${d.price ?? d.priceText}`,
    name: `${d.site}: ${ask.from} → ${ask.to} ${d.dep}${d.arr ? `–${d.arr}` : ''}`,
    what: d.text.slice(0, 120),
    location: `${ask.from} — ${ask.to}`,
    fit: d.price !== undefined && d.price === cheapest ? 80 : 72,
    why: '',
    url: d.url,
    facts: [
      { label: ru ? 'цена' : 'price', value: d.priceText ?? (d.price !== undefined ? money(d.price, d.currency ?? '') : '') },
      { label: ru ? 'отправление' : 'departs', value: `${d.date.split('-').reverse().slice(0, 2).join('.')} ${d.dep}${d.arr ? ` → ${d.arr}` : ''}` },
    ],
  }))
}

/** Flights for the trip on Kiwi (any two places: Kiwi's address is built from the English names). */
export async function tripFlights(deps: BrowseDeps, ask: TripAsk, currency?: string): Promise<{ results: Kept[]; result?: FlightResult }> {
  if (!ask.fromEn || !ask.toEn) return { results: [] }
  const trip: Trip = {
    from: [kiwiPlace(ask.fromEn.city, ask.fromEn.country)],
    to: [kiwiPlace(ask.toEn.city, ask.toEn.country)],
    out: ask.out,
    back: ask.back,
    flexOut: ask.flexOut,
    currency: currency ?? 'eur',
    nearby: true,
  }
  const result = await searchFlights(deps, trip, ask.lang, 2)
  return { results: flightResults(result, ask.lang), result }
}

export async function keepResults(store: LeadStore, runId: string, list: Kept[], query: string, engine: string, now: number): Promise<number> {
  for (const k of list) await keepOne(store, runId, k, query, engine, now)
  return list.length
}
