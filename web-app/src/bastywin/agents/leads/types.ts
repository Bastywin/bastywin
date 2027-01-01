/**
 * Lead Finder: the first Bastywin agent. Types shared by the pipeline (pure, testable), its storage and the UI.
 * Design: docs/LEAD_AGENT_DESIGN.md. Owner decisions 12-21: leads can be businesses or private persons,
 * LinkedIn through search snippets is fine, runs only on the person's computer, free.
 */

export type Brief = {
  /** The only required field: what the business sells, to whom, anything the person knows. */
  description: string
  website?: string
  /** Known good clients, one per line (names or sites): the agent looks for more like them. */
  examples?: string
  /** City, region, country, several of them, or "worldwide". */
  area?: string
  /** Who to leave out (competitors, existing clients, kinds of buyers). */
  exclude?: string
  /** How long to run, in hours. */
  hours: number
  /** Stop early after this many leads (0 = no limit). */
  maxLeads: number
  /**
   * leads (default): buyers for a business. find: a Long search task from a chat (owner 12-22: "have a chat and do
   * immediate, but also add a thing where it says create a task and the duration"): tutors, suppliers, flats,
   * tickets; `description` is then the person's request. Same storage, card and controls, its own pipeline.
   */
  mode?: 'leads' | 'find'
  /** find: what the chat said before the request (place, budget, dates), a few lines. */
  context?: string
  /** find: a price watch (the "Buyer" ready-made task): results are offers and their price is noted. */
  watch?: boolean
  /** find, price watch: tell the person when an offer is below this price. */
  alertBelow?: number
  /**
   * find, buying (owner 12-24): every run visits each shop on the country's list itself (no web search) and reports
   * the lowest price and its change (watch), or only the listings that are new since the last run (keep looking).
   */
  shops?: { product: string; country: 'BY' | 'RU' | 'EU' | 'GB' | 'US'; city?: string; maxPrice?: number; keep?: boolean }
}

export type BuyerKind = 'business' | 'person' | 'both'

/** What the agent understood about who buys; the person checks it before the run starts. */
export type Profile = {
  /** What our business sells, one line: lets every later step tell buyers from competitors. */
  offer: string
  /** Words that describe sellers of the same thing (competitors): results with them are not buyers. */
  sellerWords: string[]
  /** Names businesses of the seller's own kind go by ("beauty salon", "nail studio"): competitors, never buyers. */
  sellerKinds?: string[]
  /** For a business that serves private people: what it does itself ("массаж"), so a found business NAMED so is a rival. */
  rivalNames?: string[]
  summary: string
  buyerKind: BuyerKind
  /** Kinds of buyers (segments), most promising first. */
  segments: string[]
  /** Who decides or uses it (job titles, or kinds of people). */
  roles: string[]
  /** Moments that make someone buy now (moving, hiring, a new law, ...). */
  triggers: string[]
  /** Places to search. */
  areas: string[]
  /** Languages to search in (ISO codes such as en, ru, de). */
  languages: string[]
  /** Words that point at a good buyer. */
  keywords: string[]
  exclude: string[]
  /** find: what ONE result is ("math tutor", "flight", "flat for rent"). */
  item?: string
  /** find: conditions every result must meet, from the request only (place, budget, level, dates). */
  must?: string[]
  /** find: facts noted for every result (price, rating, schedule). */
  fields?: string[]
  /** find: what the results are: businesses, people, offers or listings, any. */
  resultKind?: 'business' | 'person' | 'offer' | 'any'
  /** find: what the code checks itself (price limit, dates, a trip's ends), read from the request. */
  checks?: import('../find/conditions').Checks
}

/** scheduled: a daily task waiting for its next day's run. */
export type RunStatus = 'profiling' | 'review' | 'running' | 'scheduled' | 'paused' | 'done' | 'stopped' | 'failed'

/**
 * A task that runs every day (owner 12-22: "a task that has certain periodicity: for the next week, every day,
 * look for a way to get from city X to city Y"). The first run starts at once, then every day at `at`; each run
 * searches again (prices and offers change) and ends with that day's summary, compared with the days before.
 */
export type Schedule = {
  /** Local time of day, "HH:MM". */
  at: string
  /** How many days in all (the first run counts as day 1). */
  days: number
  /** How long each day's run searches, in hours. */
  sessionHours: number
  /** Runs finished so far. */
  done: number
  /** When the next run starts (ms since epoch); 0 while a run works. */
  nextAt: number
  /** When the current run started. */
  sessionStart?: number
}

export type RunStats = {
  queries: number
  results: number
  pages: number
  leads: number
  contacts: number
  /** Leads each search engine contributed to (engine scoreboard). */
  byEngine: Record<string, number>
  /** find: results that fit well (fit >= 60); "stop at N good results" counts these. */
  good?: number
}

export type Run = {
  id: string
  createdAt: number
  startedAt?: number
  /** When the run stops by itself (ms since epoch); set when it starts. */
  deadline?: number
  brief: Brief
  profile?: Profile
  status: RunStatus
  /** Paused only because another run took the model: goes on by itself when that one is over (turns.ts). */
  waiting?: boolean
  /** When it was paused (by the person or for its turn): the deadline moves on by the time it waited (turns.ts). */
  pausedAt?: number
  /** Why it stopped or failed, in plain words. */
  note?: string
  stats: RunStats
  /** How many times the angle generator ran. */
  rounds: number
  /** How far a long search has gone through its places (searchPlaces): the first three are the first searches. */
  placeCursor?: number
  /** The local model the run asks (the chat's own model when started from a chat, so only one is loaded). */
  model?: string
  /** The chat that started it (Sales specialist), if any. */
  threadId?: string
  /** find: the short answer written when the task ends: the best few results, why, and what is still unknown. */
  summary?: string
  /** find: runs every day instead of once. */
  schedule?: Schedule
  /** find: a task changed in its chat: the search it replaced (what that one found stays in its card). */
  amendedFrom?: string
  /** find, daily: each day's summary, oldest first. */
  summaries?: Array<{ at: number; text: string }>
  /** find, price watch: the cheapest offer below the person's price, when one was found. */
  alert?: { at: number; name: string; value: string; price: number; url: string }
  /** find, buying: the lowest offer of each run, oldest first (the change since the last run is reported). */
  lows?: Array<{ at: number; price: number; currency: string; title: string; site: string; url: string }>
}

export type QueryStatus = 'pending' | 'done' | 'failed'

export type Query = {
  id: string
  runId: string
  text: string
  /** Which angle produced it (segment, role, trigger, linkedin, directory, lookalike, contact, news, ...). */
  angle: string
  round: number
  status: QueryStatus
  results: number
  leads: number
  createdAt: number
  /** Lead this query works for (contact or news search for one lead). */
  forLead?: string
  /** A list entry's name this query looks up (the firm its pages are about). */
  name?: string
}

export type HitKind = 'business' | 'person' | 'post' | 'group' | 'list' | 'news' | 'noise'

export type Hit = {
  title: string
  url: string
  snippet: string
}

export type Candidate = Hit & {
  runId: string
  kind: HitKind
  query: string
  /** The model's first guess, 0-100. */
  guess: number
  /** Engines that returned it. */
  engines: string[]
  /** Taken from a list page (its website is the list's word, not yet checked). */
  fromList?: boolean
}

export type ContactType =
  | 'email'
  | 'phone'
  | 'website'
  | 'linkedin'
  | 'facebook'
  | 'instagram'
  | 'x'
  | 'telegram'
  | 'vk'
  | 'whatsapp'
  | 'youtube'
  | 'tiktok'
  | 'address'

/** Where a contact came from: read on the page itself, seen in a search snippet, or guessed from a pattern. */
export type Confidence = 'page' | 'snippet' | 'guess'

export type Contact = {
  type: ContactType
  value: string
  /** A person's name and role, when the contact belongs to one person. */
  name?: string
  role?: string
  source: string
  confidence: Confidence
}

export type Lead = {
  /** Unique within a run: the site's domain for a business, the profile address for a person. */
  key: string
  runId: string
  /** A business, a private person (or a public post by one), or a group where buyers gather (to post in). */
  kind: LeadKind
  name: string
  /** What they do or who they are, one line. */
  what: string
  location: string
  /** How well they match the profile, 0-100, and why. */
  fit: number
  why: string
  /** Recent news or signal that makes now a good moment, with its source. */
  whyNow?: string
  url: string
  contacts: Contact[]
  /** Named people at a business (owners, directors, buyers), as written on its pages. */
  people: Array<{ name: string; role: string }>
  sources: string[]
  query: string
  engine?: string
  foundAt: number
  /** Their own words: page text, the post, or the group's description. Messages to them are written from it. */
  excerpt?: string
  /** A group's size as the page or snippet gives it ("12K members"). */
  members?: string
  /** find: the facts the task notes for each result (Profile.fields), as written on its page. */
  facts?: Array<{ label: string; value: string }>
  /** find: the conditions it meets, and those its page does not say (ask them). */
  meets?: string[]
  unknown?: string[]
  /** find, offers: the date conditions its page shows otherwise (a fare for other dates): ranked lower, never an alert. */
  differs?: string[]
  /** find, a board's ad: placed by a private person or by a company / sole trader, as the board marks it. */
  seller?: 'private' | 'business'
  /** find, a return trip: a fare of the way back (the trip the other way, on the days of the return). */
  leg?: 'back'
  /** find, daily: when it was last seen, and its facts on earlier days when they changed (a price that moved). */
  seenAt?: number
  history?: Array<{ at: number; facts: Array<{ label: string; value: string }> }>
  /**
   * What the result rests on (site browsing, owner 12-24): 'page' = its page was opened and shows the price,
   * contact or date; 'opened' = opened, but none of them on it; 'snippet' = only a search result (ranked below).
   */
  evidence?: 'page' | 'opened' | 'snippet'
  /** What its opened page did not bear out (a price the page does not show), or why it was not opened. */
  unverified?: string[]
  /** The message or post the request asked for, written from what was read on this result's own page. */
  message?: { channel: string; to: string; subject: string; body: string; hook: string; problems?: string[] }
}

export type LeadKind = 'business' | 'person' | 'group'

export type EventKind = 'search' | 'read' | 'lead' | 'info' | 'error'

/** One line of the run's log. Search words are shown exactly as sent, like in chat. */
export type RunEvent = {
  runId: string
  at: number
  kind: EventKind
  text: string
}
