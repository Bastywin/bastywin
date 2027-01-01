/** The browsing agent's shared types: what a page looks like to it, and what it can do there. */

export type SnapLink = { id: number; text: string; href: string }
export type SnapField = {
  id: number
  tag: string
  type: string
  name: string
  label: string
  value: string
  options?: Array<{ value: string; text: string }>
  checked?: boolean
  form?: number
}
export type SnapButton = { id: number; text: string; submit?: boolean; form?: number }

/** A human check on the page (CAPTCHA, Cloudflare, "access denied"): the person passes it, never the agent. */
export type BotCheck = { kind: 'captcha' | 'cloudflare' | 'denied'; why: string }

export type Snapshot = {
  url: string
  title: string
  lang: string
  text: string
  truncated: boolean
  headings: string[]
  links: SnapLink[]
  fields: SnapField[]
  buttons: SnapButton[]
  botcheck: BotCheck | null
}

export type Probe = { ready: string; quietMs: number; muts: number; res: number; textLen: number; url: string; title: string }

export type Action =
  | { kind: 'click'; id: number }
  | { kind: 'type'; id: number; value: string; enter?: boolean }
  | { kind: 'select'; id: number; value: string }
  | { kind: 'check'; id: number; value: boolean }
  | { kind: 'enter'; id: number }
  | { kind: 'submit'; id: number }
  | { kind: 'scroll'; toEnd?: boolean }
  | { kind: 'back' }
  | { kind: 'clickText'; text: string }

export type ActResult = { ok: boolean; error?: string; clicked?: string; chose?: string }

/** How a site is reached: through Tor (default) or directly from the person's address (asked once per site). */
export type Route = 'tor' | 'direct'

/**
 * The browser under the agent: the app's site window (Tauri), or Chromium in the tests. Only these four calls;
 * waiting for a page, reading it and acting on it are the page script's work (engine.ts).
 */
export interface SiteEngine {
  open(url: string, route: Route): Promise<{ id: string; loaded: boolean }>
  /** Evaluates JS in the page; returns the raw result (a JSON string, possibly JSON-encoded once more). */
  eval(id: string, js: string, timeoutMs?: number): Promise<unknown>
  show(id: string, show: boolean, title?: string): Promise<void>
  close(id: string): Promise<void>
  /** Whether a Tor route is possible on this computer at all. */
  torProxy(): Promise<boolean>
}

/** One thing the agent did, for "What I did" under the answer (owner 12-24). Recorded as it happens. */
export type StepKind = 'open' | 'typed' | 'search' | 'checked' | 'rejected' | 'blocked' | 'found' | 'note'
export type Step = { at: number; kind: StepKind; site?: string; text: string; url?: string }

/** A flight offer as the site shows it. */
export type FlightLeg = {
  dep: string
  arr: string
  /** ISO date-time of departure and arrival as the page gives them (local times). */
  depAt?: string
  arrAt?: string
  /** "+1" when it lands a day or more later. */
  plusDays?: number
  duration: string
  minutes: number
  stops: number
  via: string[]
  from: string
  to: string
  carriers: string[]
}
export type FlightOffer = {
  site: string
  /** The page the offer is on (the person opens it and finds the offer by time and price). */
  url: string
  price: number
  currency: string
  legs: FlightLeg[]
  selfTransfer: boolean
  seatsLeft?: number
  /** Which search found it: round trip, one leg, or a ground leg plan. */
  search: string
  /** Found from or to a nearby airport, not one the person named: which, and the ground leg to theirs. */
  nearby?: NearbyLeg
}

/** (12-25) A nearby airport standing in for one the person named: "Podgorica (TGD)", "about 3 h by car or bus to Dubrovnik". */
export type NearbyLeg = { place: string; placeRu: string; text: string; textRu: string }

/** A tutor (or any service provider) from a catalogue. */
export type Provider = {
  site: string
  id: string
  name: string
  url: string
  rating?: number
  reviews?: number
  city?: string
  /** Prices as written, e.g. "ЦТ по математике: 34 — 37 Br/60 мин." */
  prices: string[]
  /** The lowest price per hour found, and its currency (BYN, RUB, EUR). */
  priceFrom?: number
  currency?: string
  badges: string[]
  district?: string
  subjects: string[]
  about?: string
  /** Reviews read on the page: grade 1-5 when given, text, date when given. */
  reviewList: Array<{ grade?: number; text: string; date?: string; service?: string }>
  /** How to reach them: public phone, e-mail or site, else the platform's own button. */
  contact: string[]
}

/** A listing in a shop or classifieds site. */
export type Listing = {
  site: string
  title: string
  price?: number
  currency?: string
  priceText?: string
  /** Delivery cost when the listing shows one (0 = free delivery). */
  shipping?: number
  condition?: 'new' | 'used'
  location?: string
  seller?: string
  date?: string
  /** The shop's own heading for it («Велоспорт / Велозапчасти»). */
  filed?: string
  /** Placed by a company or a sole trader (true) or a private person (false), when the board says. */
  business?: boolean
  url: string
}
