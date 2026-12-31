import { contactsIn, domainOf, mergeContacts, rankEmails } from './contacts'
import { leadsDigest } from './digest'
import { blockPage, botPageQuery, queryKey, topicKey } from '../find/queries'
import { anglesPrompt, buyerOptions, leadPrompt, listPrompt, groupTriagePrompt, placeQueries, postsPrompt, postTriagePrompt, profilePrompt, seedQueries, triagePrompt, type Prompt } from './prompts'
import { citiesOf, cleanProfile, competitorText, healthBusiness, knownCity, namesPlace, onlyRivals, partnerRoles, partnerSegments, peopleSegment, peopleTrade, partnerName, preschoolPlace, privatePeopleProfile, schoolPupilsOnly, searchPlaces, servesPrivatePeople, textInArea, tradeText, vendorLead } from './places'
import type { Candidate, Contact, Hit, HitKind, Lead, LeadKind, Profile, Query, Run, RunEvent } from './types'
import { advertises, asksForTrade, communityGroup, districtOf, institutionChannel, redditAge, officialChannel, shopGroup, otherDistrict, partnerNote, townOf, rivalText, titleOfTrade, tradeStems, postAge } from './clients'

/**
 * The Lead Finder's work loop, free of the app: the model, search, page reading and storage come in as `Deps`,
 * so the same code runs in the app, in unit tests and in a live test against a real model and Tor.
 *
 * Every step saves its result before the next one starts, so a run that stops (app closed, computer asleep,
 * crash) continues where it was. Priority each turn: read a waiting candidate > run a waiting search > plan new
 * searches. The model is the slow part on a weak computer, so plain patterns do what they can first (contacts,
 * dedupe, junk sites) and the model gets one short job at a time.
 */

export interface LeadStore {
  getRun(id: string): Promise<Run | undefined>
  putRun(run: Run): Promise<void>
  queries(runId: string): Promise<Query[]>
  putQuery(q: Query): Promise<void>
  /** The next candidate to read, best guess first; removed from the queue. */
  takeCandidate(runId: string): Promise<Candidate | undefined>
  pushCandidates(list: Candidate[]): Promise<void>
  pendingCandidates(runId: string): Promise<number>
  /** URL keys and domains already looked at in this run. */
  hasSeen(runId: string, key: string): Promise<boolean>
  markSeen(runId: string, keys: string[]): Promise<void>
  /** Forgets every page a run has seen (a daily task reads them again the next day). */
  clearSeen(runId: string): Promise<void>
  getLead(runId: string, key: string): Promise<Lead | undefined>
  putLead(lead: Lead): Promise<void>
  leads(runId: string): Promise<Lead[]>
  addEvent(ev: RunEvent): Promise<void>
}

/** A page as read: its text, and (from a plain read or a site window) its links to the same site with their words. */
export type Page = { title: string; content: string; links?: Array<{ url: string; text: string }> }

export interface Deps {
  /** Asks the local model; resolves with the parsed JSON answer. */
  llm(prompt: Prompt): Promise<unknown>
  /** Searches one engine (results of several engines are merged here, so each lead knows its engine). */
  search(query: string, engine: string): Promise<Hit[]>
  /** Reads a page (through Tor in the app). */
  fetch(url: string): Promise<Page>
  engines: string[]
  store: LeadStore
  now(): number
  sleep(ms: number, signal?: AbortSignal): Promise<void>
  /** True while the person is chatting: the agent leaves the model to them. */
  busy?(): boolean
  /** Buying tasks: visits every shop on the list in site windows (see browse/recipes/shops.ts). */
  shops?(q: import('../../browse/recipes/shops').BuyQuery, signal?: AbortSignal, onStep?: (line: string) => void): Promise<import('../../browse/recipes/shops').BuyResult>
  /** Every task: pages opened in site windows, a trip's dates typed into the sites, the asked messages (browse/taskBrowse.ts). */
  browse?: import('../../browse/taskBrowse').TaskBrowse
}

/** Tunables; the defaults suit a weak laptop and polite use of the search engines through Tor. */
export const LIMITS = {
  /** Pause between two requests to search engines. */
  searchGapMs: 3000,
  /** A candidate must reach this first guess to be read. */
  minGuess: 40,
  /** A lead is kept from this fit up. */
  minFit: 45,
  /** Leads from this fit get a contact search when they have no e-mail. */
  contactSearchFit: 60,
  triageBatch: 10,
  /** Pages read at the same time through Tor (the model still does one job at a time). */
  readParallel: 4,
  queriesPerRound: 10,
  /** Places of a whole country added to each later round (each place: buyer types + a LinkedIn job title). */
  placesPerRound: 3,
  /** Wait before asking an engine that did not answer once more. */
  retryGapMs: 4000,
  /** An engine that failed this many searches in a row rests for the next engineRestSearches searches. */
  engineFailsToRest: 3,
  engineRestSearches: 10,
  /** Text given to the model per page (characters). */
  pageChars: 2600,
  listChars: 6000,
  /** Rounds in a row that bring no new search before the run ends early (everything is searched). */
  emptyRounds: 3,
  /** Not one search answered (Tor still connecting, no network): wait this long and try the searches again. */
  offlineRetryMs: 60_000,
  /** Pages tried for contacts on a business site besides the page found: at most `contactReads` that exist,
   *  out of at most `contactAttempts` addresses (a missing page costs a Tor round trip, not model time). */
  contactPaths: ['/contact', '/kontakt', '/contacts', '/impressum', '/contact-us', '/kontakty', '/about'],
  contactReads: 2,
  contactAttempts: 5,
  /** People kept as leads from one forum thread. */
  askersPerThread: 2,
}

/** Sites that are never a buyer's own page (encyclopedias, giant platforms, search engines). */
export const NOT_A_BUYER = [
  'wikipedia.org',
  'wikimedia.org',
  'youtube.com',
  'google.com',
  'bing.com',
  'duckduckgo.com',
  'amazon.',
  'ebay.',
  'aliexpress.',
  'pinterest.',
  'reddit.com/r/',
  'quora.com',
  'apple.com',
  'microsoft.com',
  'tiktok.com',
]

/** Forum threads, reddit, Q&A and community boards: where private buyers say in public what they need. */
const POST_URL =
  /reddit\.com\/(?:r\/[^/]+\/)?comments\/|redditmedia\.com\/r\/[^/]+\/comments\/|quora\.com\/[^/]+-[^/]+|\/threads?\/[^/]*\w[^/]*\.\d+|\/threads?\/\d+|\/topic\/\d+|\/t\/[^/]+\/\d+|\/questions?\/\w+|stackexchange\.com\/questions\/|city-data\.com\/forum\/[^/]+\/\d+|nextdoor\.com\/p\/|craigslist\.[a-z.]+\/.+\/\d+\.html|pikabu\.ru\/story\/|otvet\.mail\.ru\/question\/|\/forum\/(?:[^/]+\/)+\d+[-.]|showthread|viewtopic/i

/** Groups, communities and channels where buyers gather: places to post in, not one buyer. */
const GROUP_URL =
  /reddit\.com\/r\/[A-Za-z0-9_]+\/?(?:$|\?|about|top|hot|new)|facebook\.com\/groups\/[^/?#]+|linkedin\.com\/groups\/\d+|(?:^|\/\/)t\.me\/(?:s\/)?[A-Za-z0-9_]{4,}\/?$|vk\.com\/(?:club|public)\d+|ok\.ru\/group\/|meetup\.com\/[^/?#]+\/?$|discord\.(?:gg|com\/invite)\/|groups\.google\.com\/g\/|\/forums\/[^/]+\.\d+\/?$|viewforum\.php|city-data\.com\/forum\/[a-z-]+\/?$/i

export function isGroup(url: string): boolean {
  return GROUP_URL.test(url) && !/\/comments\//.test(url)
}

/**
 * A VK or OK community under its short name (vk.com/mama_rostovdon), told from a person's page by what the search
 * shows of it (it4 12-24: "Мамы Ростова-на-Дону" went to the business reader and was skipped as "not one business";
 * only vk.com/club123 and vk.com/public123 counted as groups).
 */
/** A town an organisation writes in its name: "г.Донецка", "г. Таганрог", "города Батайска". */
export function townInName(name: string): string | undefined {
  return name.match(/(?:^|[\s,(«"])(?:г\.|гор\.|города?)\s?([А-ЯЁ][а-яё]+(?:-[А-ЯЁа-яё][а-яё]+)*)/u)?.[1]
}

/**
 * A group's name as the card shows it: its title without the site's part ("Leeds Mums | Facebook" -> "Leeds Mums"),
 * r/<name> for a subreddit, and a Telegram page's "Telegram: View @mama_rnd" as "@mama_rnd" (landing shots 12-27).
 */
export function groupName(title: string, url: string): string {
  const sub = url.match(/reddit\.com\/r\/([A-Za-z0-9_]+)/i)
  if (sub) return `r/${sub[1]}`
  const name = title
    .replace(/^Telegram:\s*(?:View|Contact|Join|Launch)\s+/i, '')
    .replace(/\s*[|\-–—]\s*(Facebook|Reddit|LinkedIn|Telegram|Meetup|VK|ВКонтакте)\b.*$/i, '')
    .replace(/^Reddit - Dive into anything$/i, '')
    .trim()
  return name || title
}

/** A person's or a firm's profile page (LinkedIn, Instagram), where no one asks for anything. */
export function profilePage(url: string): boolean {
  return /linkedin\.com\/(?:in|company|school)\/|instagram\.com\/(?!p\/|reel\/)[A-Za-z0-9_.]+\/?(?:$|\?)/i.test(url)
}

/** A Telegram bot: t.me/<name>bot, or "Telegram: Launch @<name>bot". */
export function isBot(url: string, title = ''): boolean {
  return /(?:t\.me|telegram\.me)\/(?:s\/)?[A-Za-z0-9_]*bot\/?(?:[?#]|$)/i.test(url) || /@[A-Za-z0-9_]*bot\b/i.test(title)
}

/** A location that names a big city ("Тольятти", "ул. Ленина 5, Самара"); a bare address or a small town gives none. */
/**
 * A place the model gave that the town list does not know, which its page names more often than the asked town: the
 * firm is there, and the town in the page's menu says nothing (it11 12-25: a Naberezhnye Chelny management company,
 * its page's city menu naming Казань, as a Kazan partner).
 */
export function elsewherePage(location: string, area: string, text: string): boolean {
  // a town's name only: an address ("ул. Баумана 5") or a long line is not compared
  if (/\d/.test(location) || location.trim().split(/[\s,]+/).length > 3 || /(?<![\p{L}])(?:ул|улица|пр|просп|проспект|пер|наб|шоссе|street|st|road|rd|avenue|ave)(?![\p{L}])/iu.test(location)) return false
  const stem = (s: string) => (s.toLowerCase().replace(/ё/g, 'е').match(/\p{L}{3,}/u) ?? [''])[0].slice(0, 5)
  const loc = stem(location)
  const asked = stem(area.split(',')[0])
  if (loc.length < 4 || !asked || loc === asked || namesPlace(location.toLowerCase(), area)) return false
  const count = (st: string) => (text.toLowerCase().replace(/ё/g, 'е').match(new RegExp(`(?<![\\p{L}])${st}`, 'gu')) ?? []).length
  const here = count(loc)
  return here >= 2 && here > count(asked)
}

/** A site's own search results page: a query in its link ("?text=", "?q="). */
export function searchResults(url: string): boolean {
  try {
    return /[?&](?:text|q|query|search|keywords?)=/i.test(new URL(url).search)
  } catch {
    return false
  }
}

/**
 * A site's category of many, named as one: a plural trade and a town («Организаторы свадеб в Самаре» on profi.ru,
 * it12 12-27 ru-nails-clients, kept as a partner firm; "Wedding planners in Leeds").
 */
export function categoryTitle(name: string): boolean {
  const n = name.trim().replace(/\s*[|—–-]\s*[^|—–-]{0,40}$/, '').trim()
  return (
    /^[А-ЯЁ][а-яё]{3,}(?:ы|и)\s+(?:[а-яё-]+\s+){0,3}в\s+(?:г\.\s*)?[А-ЯЁ][а-яё-]+$/u.test(n) ||
    /^(?:(?:[Tt]he\s+)?(?:[Bb]est|[Tt]op)\s+(?:\d+\s+)?)?[A-Za-z][a-z]+(?:\s+[a-z]+){0,2}(?:s|men)\s+(?:in|near)\s+[A-Z][a-z]+(?:,?\s+[A-Z]{2})?$/u.test(n)
  )
}

export function answerPlace(location: string | undefined): string | undefined {
  const l = (location ?? '').trim()
  return l.length >= 3 && knownCity(l) ? l : undefined
}

/**
 * A job ad or a jobs board: no business to sell to (it7 12-25: "hireful", a recruiter's Property Manager ad read on
 * five job boards, became a property manager partner with the boards' mailboxes as its e-mail).
 */
const JOB_HOST = /(?:^|\.)(?:hh\.ru|superjob\.ru|rabota\.ru|zarplata\.ru|trudvsem\.ru|avito\.ru\/[^/]+\/vakansii|indeed\.[a-z.]+|glassdoor\.[a-z.]+|reed\.co\.uk|totaljobs\.com|cv-library\.co\.uk|jobmove\.com|smartjobfinder\.net|learn4good\.com|hiredonline\.co\.uk|monster\.[a-z.]+|ziprecruiter\.com|simplyhired\.com)$/i
const JOB_PATH = /\/(?:jobs?|careers?|vacanc(?:y|ies)|vakansi[iy]|vacancies|job-?listings?)(?:\/|$|-)/i
const JOB_TITLE = /(?<![\p{L}])(?:jobs?|vacanc(?:y|ies)|hiring|salar(?:y|ies)|role closed|job expired|ваканси[яи]|зарплат\p{L}*)(?![\p{L}])/iu
/**
 * A job seeker's résumé (it9 12-25 bakery: a restaurant manager's résumé on careerist.ru got a baker's offer as a
 * partner): a person looking for work, never a client or a partner.
 */
export function resumePage(url: string, title: string): boolean {
  let path = ''
  try {
    path = new URL(url).pathname
  } catch {
    // the title decides
  }
  return /\/(?:resumes?|cv|rezyume)(?:\/|$|-|\.)/i.test(path) || /^\s*(?:резюме|resume|résumé|cv)(?![\p{L}])/iu.test(title)
}

// a country a place line names: the UK by its parts, the US by its name or a state's code after a comma
const COUNTRIES: Array<[RegExp, string]> = [
  [/(?<![\p{L}])(?:uk|u\.k\.|united kingdom|england|scotland|wales|great britain|northern ireland)(?![\p{L}])/iu, 'gb'],
  [/(?<![\p{L}])(?:usa|u\.s\.a?\.|united states|сша)(?![\p{L}])/iu, 'us'],
  [/,\s*(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)(?:\s+\d{5})?\s*$/u, 'us'],
  // a US county ("St. Clair County", it12 12-27: an HOA in Leeds, Alabama, for a handyman in Leeds, UK); a UK council
  // ("Kent County Council") and "County Durham" are not
  [/(?<![\p{L}])[A-Z][a-z.]+(?:\s+[A-Z][a-z.]+)?\s+County(?!\s+(?:Council|Hall|Court))(?![\p{L}])/u, 'us'],
  [/(?<![\p{L}])(?:canada|канада)(?![\p{L}])/iu, 'ca'],
  [/(?<![\p{L}])(?:australia|австралия)(?![\p{L}])/iu, 'au'],
  [/(?<![\p{L}])(?:ireland|éire|ирландия)(?![\p{L}])/iu, 'ie'],
  [/(?<![\p{L}])(?:россия|russia|рф)(?![\p{L}])/iu, 'ru'],
]
const countryOf = (s: string) => COUNTRIES.find(([re]) => re.test(s))?.[1]

/**
 * A group in another country than a local search's: a US state after a town ("Seattle WA"), another country named,
 * or, for a Russian request, a site of another post-Soviet country (onliner.by, .kz, .ua).
 */
export function foreignGroup(title: string, url: string, areas: string[], ru: boolean): boolean {
  const ours = [...areas, ru ? 'Россия' : ''].filter(Boolean)
  if (otherCountry(title.replace(/\s*[|•·]\s*/g, ', '), ours)) return true
  if (/(?<![\p{L}])[A-Z][a-z]+,?\s+(?:WA|NY|CA|TX|FL|IL|OR|NJ|MA|PA|GA|AZ|CO|NC|OH|MI|VA|MN|NV)(?![\p{L}])/u.test(title) && !ours.some((a) => countryOf(a) === 'us')) return true
  let host = ''
  try {
    host = new URL(url).hostname
  } catch {
    // no address
  }
  return ru && /\.(?:by|kz|ua|uz|kg|md|am|ge|az|lv|lt|ee)$/i.test(host)
}

/**
 * A place in another country than the search's, both named (it9 12-25 handyman: an HOA manager in "Mountain Brk, AL",
 * near Leeds, Alabama, was a partner of a handyman in Leeds, UK).
 */
export function otherCountry(location: string, areas: string[]): boolean {
  const theirs = countryOf(location)
  if (!theirs) return false
  const ours = areas.map(countryOf).filter(Boolean)
  return ours.length > 0 && !ours.includes(theirs)
}

export function jobAd(url: string, title: string): boolean {
  let host = ''
  let path = ''
  try {
    const u = new URL(url)
    host = u.hostname.replace(/^www\./, '')
    path = u.pathname
  } catch {
    // no address: the title decides
  }
  return JOB_HOST.test(host) || (JOB_PATH.test(path) && JOB_TITLE.test(title)) || /(?<![\p{L}])(?:role closed|job expired)(?![\p{L}])/iu.test(title)
}

/** A government body by its name or address: an inspectorate, a ministry, an administration, a .gov site. */
export function authority(name: string, url: string): boolean {
  let host = ''
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    // the name decides
  }
  return (
    /государственн\p{L}* (?:жилищн\p{L}* )?(?:инспекц|комитет|служб)|инспекци[яи]|министерств|администраци[яи]|департамент|прокуратур|(?<![\p{L}])(?:ministry|inspectorate|department of|city council|county council|government)(?![\p{L}])/iu.test(name) ||
    /(?:^|\.)gov(?:\.[a-z]{2})?$|(?:^|\.)gov[a-z]{2,5}\.ru$|(?:^|\.)gov\.ru$/.test(host)
  )
}

/** A "not found" page: "404", "Страница не найдена", "Page not found". */
export function notFound(title: string): boolean {
  // an expired or parked site is not there either (it10 12-25: "Squarespace - Website Expired" kept as a partner)
  // a bot check is no page either (it12 12-27: kazan.awdb.ru's «Antibot Cloud» kept as a Kazan firm)
  return /(?<![\d.,])404(?![\d.,])|не найден[аo]?|page not found|not found|запрошенная страница|website expired|antibot|anti-bot|just a moment|attention required|ddos-guard|checking your browser|проверка браузера|вы не робот|доступ ограничен|access denied|(?:domain|account) (?:has )?(?:expired|been suspended)|domain (?:is )?for sale|(?:сайт|домен|аккаунт)\s+(?:заблокирован|не оплачен|продаётся|продается)|срок (?:регистрации|оплаты) (?:домена|хостинга)/i.test(title)
}

/** A name that is only the site's own address, for a page below its home: "big-book-relax.ru" for /svadebnye-agentstva/. */
const LATIN: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' }
/** Cyrillic written in Latin letters, as Russian sites name their domains ("регоператоры" -> "regoperatory"). */
export function latinOf(s: string): string {
  return [...s.toLowerCase()].map((ch) => LATIN[ch] ?? ch).join('').replace(/[^a-z0-9-]/g, '')
}

export function sectionOfSite(name: string, url: string): boolean {
  let host = ''
  let path = '/'
  try {
    const u = new URL(url)
    host = u.hostname.replace(/^www\./, '').toLowerCase()
    path = u.pathname
  } catch {
    return false
  }
  const n = name.trim().toLowerCase().replace(/^www\./, '').replace(/^https?:\/\//, '').replace(/\/$/, '')
  const site = (h: string) => h.split('.').slice(-2).join('.')
  // the site's name written in Cyrillic: «Регоператоры.ру» for regoperatory.ru's Voronezh list (it11 12-25 handyman)
  const cyr = n.replace(/\.(?:ру|рф|ru|com|ком|net|org)$/u, '')
  const named = n === host || n === site(host) || n === site(host).split('.')[0] || (/[а-яё]/.test(cyr) && latinOf(cyr) === site(host).split('.')[0])
  return named && path.replace(/\/(?:index\.\w+)?$/, '').length > 1 && !/^\/(?:contacts?|about|kontakty|o-nas|контакты)\/?$/i.test(path)
}

/** "mail.opinions.ru" and "opinions.ru" are one site. */
function sameSite(a: string, b: string): boolean {
  // "lpmproperties.co.uk" keeps three labels: "co.uk" is no site
  const base = (h: string) => {
    const ls = h.toLowerCase().replace(/^www\./, '').split('.')
    return ls.slice(ls.length > 2 && /^(?:co|com|org|net|gov|ac|edu|ltd|plc|msk|spb)$/.test(ls[ls.length - 2]) ? -3 : -2).join('.')
  }
  return Boolean(a && b) && base(a) === base(b)
}

const SOCIAL_TYPES = new Set(['facebook', 'instagram', 'x', 'telegram', 'vk', 'youtube', 'tiktok', 'linkedin'])
const LAT: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' }
const latin = (s: string) => [...s.toLowerCase()].map((ch) => LAT[ch] ?? ch).join('')

/** The handle of a social page: facebook.com/StoneacreProperties -> stoneacreproperties. */
export function handleOf(url: string): string {
  return (url.replace(/^https?:\/\/(?:www\.|m\.)?[^/]+\/?/i, '').split(/[/?#]/).filter((x) => x && !/^(?:pages|groups|company|profile\.php|people|channel|c|s|user)$/i.test(x))[0] ?? '').toLowerCase()
}

/** A domain or a handle that carries the business's name ("Stoneacre Properties" -> stoneacre...; "Иголка" -> igolka). */
export function namesDomain(name: string, where: string): boolean {
  const w = where.toLowerCase().replace(/[^a-z0-9а-яё]/g, '')
  if (!w) return false
  const words = name.split(/[^\p{L}\p{N}]+/u).filter((x) => x.length >= 4 && !/^(?:ltd|limited|properties|property|group|company|компания|агентство|студия|салон|ооо)$/i.test(x))
  return words.some((x) => {
    const l = latin(x).replace(/[^a-z0-9]/g, '')
    return (l.length >= 4 && w.includes(l.slice(0, 5))) || w.includes(x.toLowerCase().slice(0, 5))
  })
}

export function namedCommunity(h: { url: string; title: string; snippet: string }): boolean {
  if (!/^https?:\/\/(?:m\.)?(?:vk\.com|ok\.ru)\/(?!id\d|wall|photo|video|feed|search|topic|board|app\d|market|im\b|away|profile|music|clips|story|@)[A-Za-z0-9_.]{3,}\/?(?:$|\?)/i.test(h.url)) return false
  return communityGroup(h.title) || /сообществ|участник|подписчик|групп[аеыу]|паблик|чат(?![\p{L}])|community|members|subscribers/iu.test(`${h.title} ${h.snippet.slice(0, 300)}`)
}

/** One key per group, whichever of its pages a search returned (r/Austin, r/Austin/top, a Facebook group's post). */
export function groupKey(url: string): string {
  const r = url.match(/reddit\.com\/r\/([A-Za-z0-9_]+)/i)
  if (r) return `reddit:r/${r[1].toLowerCase()}`
  const f = url.match(/facebook\.com\/groups\/([^/?#]+)/i)
  if (f) return `facebook:${f[1].toLowerCase()}`
  const t = url.match(/t\.me\/(?:s\/)?([A-Za-z0-9_]+)/i)
  if (t) return `telegram:${t[1].toLowerCase()}`
  // one VK group however it is linked: "club212700860?to=…", "public212700860", "perm_motoviliha?from=profile"
  // (it10 12-25 ru-nails-clients: «Подслушано Самара» twice)
  const v = url.match(/(?:\/\/|\.)vk\.com\/(?:(?:club|public|event)(\d+)|([A-Za-z0-9_.]+))(?=[/?#]|$)/i)
  if (v) return `vk:${v[1] ?? v[2].toLowerCase()}`
  return urlKey(url)
}

/** "12K members", "3 400 участников": a group's size as written. */
export function membersIn(text: string): string | undefined {
  const m = text.match(/(\d[\d.,\s]*\s?[KkMmкКтыс.]*)\s*(members|участник\S*|подписчик\S*|subscribers|readers|followers|weekly visitors)/i)
  return m ? `${m[1].trim()} ${m[2]}` : undefined
}

/** What a person wrote, with the thread around it: the reply to them is written from this. */
function postExcerpt(text: string, asker: string, need: string): string {
  const flat = text.replace(/\s+/g, ' ')
  const at = flat.toLowerCase().indexOf(asker.toLowerCase())
  const around = at >= 0 ? flat.slice(Math.max(0, at - 300), at + 1200) : flat.slice(0, 1200)
  return `${need}\n\n${around}`.trim().slice(0, 1600)
}

/** A page's text, squeezed, for the messages written to this lead later. */
function excerptOf(text: string, max = 1500): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, max)
}

/** How strongly a post shows the need: asking for a seller beats weighing it beats only having the problem. */
const INTENT_SCORE: Record<string, number> = { asks: 85, considering: 70, problem: 55, no: 0 }

/**
 * The askers of one thread kept as leads: the most certain first, at most `n`. In the 12-23 live test five posters of
 * one woman.ru thread about Kazan salons (complaints, not asks) filled the salon's top five; a real ask is mostly the
 * thread's opening post, the replies are advice (often a salon advertising itself).
 */
export function topAskers<T extends { intent?: string }>(people: T[], fallback: number, n = LIMITS.askersPerThread): T[] {
  const score = (p: T) => INTENT_SCORE[p.intent ?? ''] ?? fallback
  return [...people].sort((a, b) => score(b) - score(a)).slice(0, n)
}

/** Where people talk, kept by the post's own id so reddit.com, old.reddit and redditmedia copies are one thread. */
export function postKey(url: string): string {
  const m = url.match(/(?:reddit|redditmedia)\.com\/.*?comments\/([a-z0-9]+)/i)
  return m ? `reddit:${m[1].toLowerCase()}` : urlKey(url)
}

export function isPost(url: string): boolean {
  return POST_URL.test(url)
}

/** Directories, review and booking sites: they name buyers (a list to mine) but are never a buyer themselves. */
export const DIRECTORY = /(?:^|\.)(?:yelp\.[a-z.]+|tripadvisor\.[a-z.]+|opentable\.com|yellowpages\.[a-z.]+|bbb\.org|angi\.com|thumbtack\.com|houzz\.com|foursquare\.com|eater\.com|timeout\.com|zomato\.com|booking\.com|expedia\.com|hotels\.com|indeed\.com|glassdoor\.com|bidnetdirect\.com|2gis\.ru|zoon\.ru|yell\.ru|spravker\.ru|rubrikator\.org|orgpage\.ru|list-org\.com)$/

/** A name the model made up from the profile instead of reading it: too long, a sentence, or not on the page. */
export function plausibleName(name: string, text: string, offer = false): boolean {
  const n = name.trim()
  // an offer's name is its title, commas and all ("iPhone 13, 128 gb , Чёрный цвет"; it8 12-25: two Youla ads in
  // Moscow were dropped by the comma rule meant for a list of names)
  if (n.length < 2 || n.length > (offer ? 140 : 70) || n.split(/\s+/).length > (offer ? 18 : 9)) return false
  // "N/A", "unknown", "не указано": the model's word that it found none (it7 12-25: a lead named "N/A" from nhs.uk)
  if (NO_PLACE.test(n.replace(/\.$/, ''))) return false
  if (!offer && /[,;]\s.*[,;]\s/.test(n)) return false
  const words = n.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3)
  const low = text.toLowerCase()
  return words.length === 0 || words.some((w) => low.includes(w))
}

/**
 * Titles of pages that list many places or people ("12 best new restaurants in Denver", "member directory",
 * "топ-10 кафе"): mined for names without asking the model, which tends to call such pages noise. "New York to Miami"
 * is a place, not "new restaurants in".
 */
const LIST_TITLE =
  /\b(?:top|best|list|lists|directory|directories|guide|members?|exhibitors?|rankings?|openings|new\s+(?!york|jersey|mexico|orleans|delhi|zealand|hampshire|england|haven|brunswick)\w+\s+(?:in|to)|where to|places to)\b|\b\d{1,3}\s+(?:best|top|new|great|popular|must)\b|(?:^|\s)(?:топ|лучшие|лучших|список|каталог|рейтинг|справочник|участники|новые)(?:\s|$|-)/i

export function looksLikeList(hit: Hit): boolean {
  return LIST_TITLE.test(hit.title) || LIST_PATH.test(pathOf(hit.url))
}
// a ranking in the address when the title does not say it (it12 12-27: allrightleeds.co.uk/top-property-management-leeds/,
// a blog's ranking of letting agents, became the firm «All Right Leeds» and got a letter)
const LIST_PATH = /\/(?:the-)?(?:top|best|luchsh\w*|reyting|rejting)(?:-\d+)?-[a-z]/i
const pathOf = (url: string) => {
  try {
    return new URL(url).pathname
  } catch {
    return ''
  }
}

/** Results whose title says they sell what we sell. */
/** Words that say the buyers are private people (English, Russian, German, Spanish, French). */
export const PERSON_WORDS =
  /(?:home ?owners?|private (?:person|people|individuals?|clients?|customers?)|individuals?|consumers?|families|parents|patients|tourists|residents|households?|частн\S*|домовлад\S*|семь\S*|родител\S*|privatkunden|hausbesitzer|particulares|particuliers)/i

/** An error as words: the app's page reader rejects with plain objects ("[object Object]" in the 12-22 log). */
export function errText(e: unknown): string {
  if (e instanceof Error) return e.message
  if (typeof e === 'string') return e
  if (e && typeof e === 'object') {
    const o = e as Record<string, unknown>
    const m = o.message ?? o.error ?? o.reason
    if (m !== undefined) return typeof m === 'string' ? m : JSON.stringify(m)
    try {
      return JSON.stringify(e)
    } catch {
      return 'unknown error'
    }
  }
  return String(e)
}

/** A page that keeps repeating what we sell is a seller's page, whatever the model said. */
export function sellerPage(text: string, sellerWords: string[]): boolean {
  const t = text.toLowerCase()
  let n = 0
  for (const w of sellerWords) if (w.length >= 4) n += t.split(w).length - 1
  return n >= 4
}

export function looksLikeSeller(hit: Hit, sellerWords: string[]): boolean {
  const t = `${hit.title} ${hit.url}`.toLowerCase()
  return sellerWords.some((w) => w.length >= 4 && t.includes(w))
}

/** Profile pages behind a login: read from the search snippet, never fetched. */
export const SNIPPET_ONLY = /(?:^|\.)(?:linkedin\.com|facebook\.com|instagram\.com|x\.com|twitter\.com|vk\.com|ok\.ru)$/

/** A group's opened page shows it: its handle ("vk.com/kir_samara" -> kir_samara) or its own name (5+ letters). */
export function groupShown(text: string, url: string, title: string): boolean {
  const fold = (x: string) => x.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ')
  const t = fold(text)
  const handle = url.match(/(?:vk\.(?:com|ru)|t\.me(?:\/s)?|facebook\.com\/groups|ok\.ru(?:\/group)?)\/([A-Za-z0-9_.-]+)/i)?.[1] ?? ''
  if (handle && !/^(?:club|public|event)\d+$/i.test(handle) && t.includes(handle.toLowerCase())) return true
  const name = fold(title.replace(/\s*[|\-–—]\s*(?:VK|ВКонтакте|Telegram|Facebook|OK|Одноклассники)\b.*$/i, '').split(/\s+[|—–]\s+/)[0]).trim()
  return name.replace(/[^\p{L}\p{N}]/gu, '').length >= 5 && t.includes(name)
}

/**
 * Whether a candidate's page is opened: not a profile behind a login, but a public VK community is (its name, about
 * and members show without one; it7 12-25: Кировский район groups never opened ranked below city-wide chats).
 */
export function opensPage(c: Pick<Candidate, 'url' | 'kind'>): boolean {
  const d = domainOf(c.url)
  return !SNIPPET_ONLY.test(d) || (c.kind === 'group' && /(?:^|\.)vk\.(?:com|ru)$/.test(d) && !/\/(?:id\d+|wall-?\d+_\d+)$/.test(c.url))
}

export function urlKey(url: string): string {
  try {
    // a link copied out of a page's HTML keeps its "&amp;" (it6 12-24: one drom list read twice, once that way)
    const u = new URL(plainUrl(url))
    const params = [...u.searchParams].filter(([k]) => !/^utm_|^fbclid$|^gclid$|^ref$/.test(k))
    const q = params.map(([k, v]) => `${k}=${v}`).join('&')
    return `${u.hostname.replace(/^www\./, '').toLowerCase()}${u.pathname.replace(/\/+$/, '')}${q ? '?' + q : ''}`
  } catch {
    return url.trim().toLowerCase()
  }
}

/** A URL as written in HTML ("?a=1&amp;b=2") made plain ("?a=1&b=2"). */
export function plainUrl(url: string): string {
  // the address alone: a model's word after it is no part of it (12-31 phone run 18: «https://www.tutu.ru/poezda/Moskva/
  // Kazan/ (implied)» was read and shown as the link); a sentence's comma or full stop after it neither
  const token = (url.trim().split(/\s+/)[0] ?? '').replace(/&amp;/gi, '&').replace(/[,.;:]+$/, '')
  // a closing bracket of the text around it, not of the address ("(see example.com/a)"; wiki's "/Foo_(bar)" stays)
  return token.endsWith(')') && !token.includes('(') ? token.slice(0, -1) : token
}

/**
 * A town as the model wrote it, or nothing when it wrote that it does not know: "N/A", "unknown", "не указано". The
 * 12-23 soak searched "Essity N/A" and "Амедис unknown", and "Not specified" kept one firm from matching itself.
 */
const NO_PLACE = /^(?:n\/?a|none|null|unknown|not (?:specified|mentioned|given|stated|known)|нет|не указан[оаы]?|неизвестн[а-яё]*|[-—?]+)$/i

export function placeOf(location: string | undefined): string {
  const t = (location ?? '').trim().replace(/\.$/, '')
  return NO_PLACE.test(t) ? '' : t
}

/**
 * A name that is a firm's by its form ("AMALIDA Properties Ltd", "Smart Group", "Greenhill Roofing", "ООО «Уют»"): a
 * business, whatever segment it was found for (it8 12-25: letting agents and a roofer listed as "people looking").
 */
/** A site's home page: a firm's own front door, never where a person asks for something. */
export function homePage(url: string): boolean {
  return /^https?:\/\/[^/]+\/?(?:index\.\w+)?(?:[?#].*)?$/i.test(url.trim())
}

export function firmLike(name: string): boolean {
  return /(?<![\p{L}])(?:ltd|limited|llc|l\.l\.c\.|inc|plc|gmbh|properties|property|group|management|roofing|lettings|estates?|agents?|agency|company|services|solutions|homes|ооо|оао|зао|пао|ип|агентство|компания|группа компаний)(?![\p{L}])/iu.test(name)
}

/** A list page titled for the seller's own kind, for a business that serves private people (its profile names rivals). */
export function listOfRivals(title: string, profile: Profile, url = '', description = ''): boolean {
  if (!profile.rivalNames) return false
  if (competitorText(title, profile.sellerKinds) || competitorText(title, profile.rivalNames) || titleOfTrade(title, profile)) return true
  // a business directory's page that names the trade at all ("ТОП ателье Перми" on yell.ru): its entries are rivals
  // (it8 12-25: four of its ateliers looked up across 20 directory pages, the district's groups never searched)
  if (!url || !servesPrivatePeople(profile) || !DIRECTORY.test(domainOf(url))) return false
  const have = new Set(title.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3).map((w) => w.toLowerCase().replace(/ё/g, 'е').slice(0, 5)))
  return tradeStems(profile, description).some((s) => have.has(s))
}

/** "Parametric Portfolio Associates, LLC" and "parametric portfolio associates" are one firm. */
export function firmName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[,.]?\s+(llc|l\.l\.c\.|inc|incorporated|ltd|limited|corp|corporation|co|company|plc|gmbh|ооо|ип|ао|пао)\.?$/i, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

// legal and official forms, a lone letter ("г." for a town) and the like, in Latin letters
const FIRM_FORMS = /^(?:[a-z]|ooo|oao|zao|pao|ao|ip|mkp|mup|mbou|mou|gbou|madou|mbdou|mdou|chou|ano|nko|mo|tszh|tsn|zhsk|uk|llc|ltd|limited|inc|plc|corp|co|gmbh|company|kompaniya|agentstvo|an)$/

/**
 * A firm's name as words in Latin letters, so one firm matches however a page writes it: without legal forms, the
 * place, quotes, or what follows a dash, bar or comma ("OK event, ивент-агентство Самара" -> ok event).
 */
// a legal form written out in full is its short form ("Товарищество собственников жилья «Вертикаль»" is "ТСЖ
// «Вертикаль»"; it9 12-25: both were partners of a handyman)
const LONG_FORMS: Array<[RegExp, string]> = [
  [/товарищество\s+собственников\s+жиль\p{L}*/giu, 'ТСЖ'],
  [/товарищество\s+собственников\s+недвижимост\p{L}*/giu, 'ТСН'],
  [/жилищно[-\s]строительн\p{L}*\s+кооператив\p{L}*/giu, 'ЖСК'],
  [/управляющ\p{L}*\s+компани\p{L}*/giu, 'УК'],
  [/общество\s+с\s+ограниченной\s+ответственностью/giu, 'ООО'],
]
export function firmWords(name: string, places: string[] = []): string[] {
  const stems = new Set(places.flatMap(placeStems))
  const short = LONG_FORMS.reduce((s, [re, to]) => s.replace(re, to), name)
  return latin(short.split(/\s+[-–—|•·]\s+|,\s+/)[0])
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !FIRM_FORMS.test(w) && !(w.length >= 4 && stems.has(w.slice(0, 5))))
}

/**
 * The firm a looked-up list entry's page is about, when the model named another (the directory's publisher): the
 * entry's name if the page's head (its title and first lines, where a page names what it is about) shows its words and
 * the model's name shares none of them.
 */
export function entryName(said: string, entry: string, page: string, places: string[] = []): string | undefined {
  const own = firmWords(entry, places).filter((w) => w.length >= 4)
  if (!own.length) return undefined
  const named = new Set(firmWords(said, places))
  if (own.some((w) => named.has(w))) return undefined
  const text = latin(page)
  return own.every((w) => text.includes(w)) ? entry.trim() : undefined
}

/**
 * One firm's words: the same, or the shorter (two words at least) begins the longer and the rest has no number ("Детский
 * сад 1" is not "Детский сад 17"), or ends it after the trade's words ("Организация детских праздников Счастье детям"
 * and "Счастье детям" from two directories got two messages; it8 12-25).
 */
export function sameWords(a: string[], b: string[]): boolean {
  if (!a.length || !b.length) return false
  if (sameInstitution(a, b)) return true
  if (a.join(' ') === b.join(' ')) return a.join('').length >= 4
  const [s, l] = a.length < b.length ? [a, b] : [b, a]
  if (s.length < 2) return false
  if (s.every((w, i) => l[i] === w)) return !l.slice(s.length).some((w) => /\d/.test(w))
  // the firm's own name after two words of its trade at least ("Свадебное агентство …"; one more word is a brand of its
  // own: "Bright Home Care" is not "Home Care"), with no numbers, long enough not to be a common phrase
  return l.length - s.length >= 2 && !l.some((w) => /\d/.test(w)) && s.join('').length >= 8 && s.every((w, i) => l[l.length - s.length + i] === w)
}

/**
 * A firm's own name as a page sets it apart: in quotes («Клуб для детей и подростков "Антропос"»), or first with its kind
 * after a comma ("Антропос, детский и подростковый досуговый центр"); lowercase, in Latin letters. Undefined when none.
 */
export function ownName(name: string): string | undefined {
  const q = name.match(/["«“„]([^"«»“”„]{3,40})["»”“]/)
  const c = q ? undefined : name.match(/^([^,]{3,40}),\s+\p{Ll}/u)
  const own = latin((q?.[1] ?? c?.[1] ?? '').trim())
  return own.replace(/[^a-z0-9]/g, '').length >= 4 ? own.replace(/[^a-z0-9]+/g, ' ').trim() : undefined
}

/**
 * One firm by its own name and its kind (it15 12-30 ru-bakery-messages: «Клуб для детей и подростков "Антропос"»,
 * «Антропос, детский и подростковый досуговый центр» and «Детский и Подростковый досуговый центр "Антропос"» were three
 * partners): the same own name, and a word of the kind in common when both say their kind (two «Улыбка» of other kinds
 * stay two).
 */
export function sameOwnName(a: string, b: string): boolean {
  const na = ownName(a)
  if (!na || na !== ownName(b)) return false
  const rest = (x: string) => new Set(latin(x).split(/[^a-z0-9]+/).filter((w) => w.length >= 5 && !na.split(' ').includes(w)).map((w) => w.slice(0, 5)))
  const [ra, rb] = [rest(a), rest(b)]
  return !ra.size || !rb.size || [...ra].some((w) => rb.has(w))
}

/** Why a channel of its own (an authority's, a school's, a shop's) ranks low: others' posts are not published there. */
export function ownChannelNote(ru: boolean, whose: 'authority' | 'school' | 'shop'): string {
  const who = ru
    ? { authority: 'официальный канал власти', school: 'канал школы или детского сада', shop: 'канал компании или магазина' }[whose]
    : { authority: "an authority's own channel", school: "a school's own channel", shop: "a business's own channel" }[whose]
  return ru ? `${who}: чужую рекламу там обычно не публикуют` : `${who}: sellers' posts are usually not allowed`
}

// a numbered institution's kind, however a page writes it ("СОШ", "Средняя общеобразовательная школа", "Школа")
const INSTITUTION_KIND: Array<[RegExp, string]> = [
  [/^(?:shkol|sosh|oosh|nosh|school)/, 'school'],
  [/^(?:gimnazi|gymnas)/, 'gymnasium'],
  [/^(?:litse|lyce)/, 'lyceum'],
  [/^(?:sad|detsad|kindergar|yasl|nurser)/, 'kindergarten'],
]
// what a numbered institution's official name adds ("муниципальное бюджетное общеобразовательное учреждение")
const INSTITUTION_WORDS =
  /^(?:srednya[a-z]*|sredn[a-z]*|obshcheobrazovatel[a-z]*|munitsipal[a-z]*|byudzhet[a-z]*|avtonomn[a-z]*|kazenn[a-z]*|gosudarstvenn[a-z]*|uchrezhdeni[a-z]*|obrazovatel[a-z]*|doshkol[a-z]*|detsk[a-z]*|nachaln[a-z]*|osnovn[a-z]*|g|goroda?|no|nomer|secondary|primary|high|public|state|number)$/

/**
 * One numbered school, gymnasium or kindergarten written three ways: one number, one kind, and no word of a name the
 * other lacks (it9 12-25: "Средняя школа №61", "МБОУ "Школа № 61"" and "Средняя общеобразовательная школа № 61" were
 * three partners). "Школа № 61 имени Гагарина" is "Школа № 61"; "Детский сад 17 Солнышко" is not "Детский сад 17 Ромашка".
 */
export function sameInstitution(a: string[], b: string[]): boolean {
  const nums = (x: string[]) => x.filter((w) => /^\d+$/.test(w)).sort().join(',')
  if (!nums(a) || nums(a) !== nums(b)) return false
  const kindOf = (w: string) => INSTITUTION_KIND.find(([re]) => re.test(w))?.[1]
  const kinds = new Set(b.map(kindOf).filter(Boolean))
  if (!a.map(kindOf).some((k) => k && kinds.has(k))) return false
  const rest = (x: string[]) => x.filter((w) => !/^\d+$/.test(w) && !kindOf(w) && !INSTITUTION_WORDS.test(w))
  const [ra, rb] = [rest(a), rest(b)]
  return ra.every((w) => rb.includes(w)) || rb.every((w) => ra.includes(w))
}

// words a place line shares with others of other towns ("Воронежская область" and "Московская область")
const PLACE_WORDS = /^(?:oblast[a-z]*|region[a-z]*|respublik[a-z]*|kra[iy]|rayon[a-z]*|district|county|centre|center|central|tsentr[a-z]*|north|south|west|east|severn[a-z]*|yuzhn[a-z]*|zapadn[a-z]*|vostochn[a-z]*|gorod|city|street|ulitsa|road|yorkshire)$/

/** Two place lines naming one town, in any alphabet ("Voronezh" and "Воронежская область, Воронеж"); an empty one names any. */
export function sameTown(a: string, b: string): boolean {
  if (!a.trim() || !b.trim()) return true
  const sb = new Set(placeStems(b))
  return placeStems(a).some((w) => sb.has(w))
}

/** A place line's own words as 5-letter Latin stems ("Leeds city centre" -> leeds). */
function placeStems(s: string): string[] {
  return latin(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !PLACE_WORDS.test(w)).map((w) => w.slice(0, 5))
}

export function normQuery(q: string): string {
  return q.toLowerCase().replace(/["'«»]/g, '').replace(/\s+/g, ' ').trim()
}

export function id(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
}

function asProfile(x: unknown): Profile {
  const o = (x ?? {}) as Record<string, unknown>
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String).map((s) => s.trim()).filter(Boolean) : [])
  let kind: Profile['buyerKind'] = o.buyerKind === 'person' || o.buyerKind === 'both' ? o.buyerKind : 'business'
  // small models answer "business" for "homeowners": the buyers' own words decide
  const said = [o.summary, ...(Array.isArray(o.segments) ? o.segments : []), ...(Array.isArray(o.roles) ? o.roles : [])].join(' ')
  if (kind === 'business' && PERSON_WORDS.test(said)) kind = 'both'
  return {
    offer: String(o.offer ?? '').trim(),
    sellerWords: list(o.sellerWords).map((w) => w.toLowerCase()),
    sellerKinds: list(o.sellerKinds),
    summary: String(o.summary ?? '').trim(),
    buyerKind: kind,
    segments: list(o.segments),
    roles: list(o.roles),
    triggers: list(o.triggers),
    areas: list(o.areas),
    languages: list(o.languages),
    keywords: list(o.keywords),
    exclude: list(o.exclude),
  }
}

export class LeadRunner {
  private lastSearch = 0
  /** Sites whose pages came back as a block page in this run: not asked again. */
  private blockedHosts = new Set<string>()
  /** Searches in this session that brought anything back: none means the web is out of reach, not that nothing is left. */
  private answered = 0
  /** Engines that keep failing (a robot check on every request) rest for a while instead of slowing every search. */
  private engineFails: Record<string, number> = {}
  private engineRestUntil: Record<string, number> = {}
  private searchCount = 0
  /** The angle of the last search that was not for a lead's contacts: list lookups and new searches take turns. */
  private lastAngle = ''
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

  /** Step 1: the profile of who buys, from the brief (and the website when given). Leaves the run for review. */
  async makeProfile(signal?: AbortSignal): Promise<Run> {
    const run = await this.run()
    let siteText: string | undefined
    if (run.brief.website) {
      try {
        const url = /^https?:\/\//.test(run.brief.website) ? run.brief.website : `https://${run.brief.website}`
        siteText = (await (this.deps.browse ? this.deps.browse.open(url) : this.deps.fetch(url))).content
        await this.log('read', url)
      } catch (e) {
        await this.log('error', `website: ${errText(e).slice(0, 160)}`)
      }
    }
    if (signal?.aborted) return run
    // only a link was given: without its text there is nothing true to build buyers from
    if (!run.brief.description.trim() && !siteText?.trim()) throw new Error(`could not read ${run.brief.website ?? 'the website'}`)
    // places only, and never the business's own name in what the search looks for
    let profile = cleanProfile(asProfile(await this.deps.llm(profilePrompt(run.brief, siteText))), run.brief)
    // a Russian business with an English buyer profile would be searched for in English: asked once more
    const cyr = (xs: string[]) => xs.filter((x) => /[А-Яа-яЁё]/.test(x)).length
    if (/[А-Яа-яЁё]/.test(run.brief.description || siteText || '') && cyr(profile.segments) * 2 < profile.segments.length) {
      await this.log('info', 'the buyer profile came back in English for a Russian business: asked again in Russian')
      const again = cleanProfile(asProfile(await this.deps.llm(profilePrompt(run.brief, siteText, true))), run.brief)
      if (again.segments.length && cyr(again.segments) > cyr(profile.segments)) profile = again
    }
    const ru = /[А-Яа-яЁё]/.test(run.brief.description || siteText || '')
    if (onlyRivals(profile)) {
      // a salon's "buyers" came back as salon owners: asked again, told which ones were its rivals
      await this.log('info', `the buyers named are businesses like this one (${profile.segments.slice(0, 3).join('; ')}): asked again`)
      const again = cleanProfile(asProfile(await this.deps.llm(profilePrompt(run.brief, siteText, false, profile.segments.slice(0, 4)))), run.brief)
      if (again.segments.length && !onlyRivals(again)) profile = again
      else {
        await this.log('info', 'the buyers came back as rivals again: looking for those who send clients to such a business')
        profile = { ...profile, segments: partnerSegments(ru, healthBusiness(profile), tradeText(profile)), roles: partnerRoles(ru, healthBusiness(profile), tradeText(profile)), buyerKind: 'both' }
      }
    }
    // the request's own words decide over the model's buyer kind: "I'm a handyman" serves private people
    const trade = peopleTrade(run.brief.description)
    if (trade && !servesPrivatePeople(profile)) {
      await this.log('info', `the request names a trade that serves private people ("${trade}"): searched as one`)
      profile = { ...profile, buyerKind: 'both', sellerKinds: [trade, ...(profile.sellerKinds ?? [])].slice(0, 6) }
    }
    if (servesPrivatePeople(profile)) {
      // private people are found where they ask (forums, groups); those who send clients are businesses to reach
      await this.log('info', 'a business that serves private people: looking for people who ask for it and those who send it clients')
      profile = privatePeopleProfile(profile, ru, run.brief.description)
    }
    if (!profile.segments.length) throw new Error('the model gave no buyer segments')
    if (!profile.areas.length && run.brief.area) profile.areas = [run.brief.area]
    // the run's title and every later step read the description: from the website's own offer when none was given
    if (!run.brief.description.trim()) run.brief.description = profile.offer || run.brief.website || ''
    run.profile = profile
    run.status = 'review'
    await this.save(run)
    return run
  }

  /** Step 2 (after the person checked the profile): the run starts, with its deadline. */
  async start(profile?: Profile): Promise<Run> {
    const run = await this.run()
    if (profile) run.profile = profile
    if (!run.profile) throw new Error('no profile yet')
    const now = this.deps.now()
    run.startedAt = run.startedAt ?? now
    run.deadline = run.deadline ?? now + run.brief.hours * 3600_000
    run.status = 'running'
    await this.save(run)
    if ((await this.deps.store.queries(this.runId)).length === 0) {
      await this.addQueries(seedQueries(run.profile, run.brief), 0)
    }
    return run
  }

  /** Works until the deadline, the lead limit, a stop or a pause (the signal), or nothing is left to search. */
  async loop(signal: AbortSignal): Promise<Run> {
    let emptyRounds = 0
    let began = false
    for (;;) {
      if (signal.aborted) return this.run()
      const run = await this.run()
      if (run.status !== 'running') return run
      if (!began && this.deps.browse) {
        began = true
        const did = await this.deps.browse.begin(run, this.deps.store, signal, (t) => void this.log('read', t))
        if (did && (did.queries || did.pages)) {
          run.stats.queries += did.queries
          run.stats.pages += did.pages
          await this.save(run)
        }
      }
      if (run.deadline && this.deps.now() >= run.deadline) return this.finish(run, 'time')
      if (run.brief.maxLeads > 0 && run.stats.leads >= run.brief.maxLeads) return this.finish(run, 'leads')
      while (this.deps.busy?.() && !signal.aborted) await this.deps.sleep(5000, signal)
      try {
        if (await this.readNextCandidate(run)) continue
        if (await this.runNextQuery(run, signal)) continue
        const added = await this.planRound(run)
        emptyRounds = added > 0 ? 0 : emptyRounds + 1
        if (emptyRounds >= LIMITS.emptyRounds) {
          if (this.answered === 0 && run.stats.queries > 0) {
            // no search answered: nothing was searched yet (owner 12-23, a task "completed" at once): try again
            await this.log('error', 'no search answered (no connection?): trying again in a minute')
            for (const q of await this.deps.store.queries(this.runId)) {
              if (q.status === 'failed') await this.deps.store.putQuery({ ...q, status: 'pending' })
            }
            run.note = 'no_search'
            await this.save(run)
            emptyRounds = 0
            await this.deps.sleep(LIMITS.offlineRetryMs, signal)
            continue
          }
          return this.finish(run, 'exhausted')
        }
      } catch (e) {
        if (signal.aborted) return this.run()
        await this.log('error', String(e instanceof Error ? e.message : e).slice(0, 200))
        await this.deps.sleep(10_000, signal)
      }
    }
  }

  private async finish(run: Run, why: 'time' | 'leads' | 'exhausted'): Promise<Run> {
    run.status = 'done'
    run.note = this.answered === 0 && run.stats.queries > 0 ? 'no_search' : why
    await this.save(run)
    await this.log('info', `finished: ${run.note}`)
    await this.deps.browse?.end(run, this.deps.store, undefined, (t) => void this.log('info', t)).catch((e) => this.log('error', `messages: ${String(e).slice(0, 160)}`))
    // the short answer: what was found and what was not, after the messages are written
    const leads = await this.deps.store.leads(this.runId)
    const done = (await this.deps.store.getRun(this.runId)) ?? run
    done.summary = leadsDigest(done, leads, /[А-Яа-яЁё]/.test(run.brief.description))
    await this.save(done)
    return done
  }

  private async addQueries(list: Array<{ text: string; angle: string; forLead?: string; name?: string }>, round: number): Promise<number> {
    const made = await this.deps.store.queries(this.runId)
    const existing = new Set(made.map((q) => normQuery(q.text)))
    // the model's ideas: the same search reworded is made once, a topic on two boards at most
    const keys = new Set(made.map((q) => queryKey(q.text)))
    const topics = new Map<string, number>()
    for (const q of made) topics.set(topicKey(q.text), (topics.get(topicKey(q.text)) ?? 0) + 1)
    let added = 0
    const dropped: string[] = []
    for (const q of list) {
      const text = q.text.trim().slice(0, 160)
      const key = normQuery(text)
      if (!text || existing.has(key) || botPageQuery(text)) continue
      const own = round > 0 && q.angle !== 'list' && q.angle !== 'contact' && !q.forLead
      const topic = topicKey(text)
      if (own && (keys.has(queryKey(text)) || (topic && (topics.get(topic) ?? 0) >= 2))) {
        dropped.push(text)
        continue
      }
      existing.add(key)
      keys.add(queryKey(text))
      topics.set(topic, (topics.get(topic) ?? 0) + 1)
      await this.deps.store.putQuery({
        id: id(),
        runId: this.runId,
        text,
        angle: q.angle,
        round,
        status: 'pending',
        results: 0,
        leads: 0,
        createdAt: this.deps.now(),
        forLead: q.forLead,
        ...(q.name ? { name: q.name } : {}),
      })
      added++
    }
    if (dropped.length) await this.log('info', `searches not made (the same again): ${dropped.slice(0, 6).join(' · ')}`)
    return added
  }

  /** New searches from the model, steered by what found buyers so far. */
  private async planRound(run: Run): Promise<number> {
    const queries = await this.deps.store.queries(this.runId)
    const leads = (await this.deps.store.leads(this.runId)).sort((a, b) => b.fit - a.fit)
    const answer = (await this.deps.llm(
      anglesPrompt({
        profile: run.profile!,
        examples: run.brief.examples,
        recent: queries.filter((q) => !q.forLead).map((q) => q.text),
        goodAngles: queries.filter((q) => q.leads > 0).sort((a, b) => b.leads - a.leads).map((q) => q.text),
        goodLeads: leads.slice(0, 8).map((l) => `${l.name} (${l.what}, ${l.location})`),
        round: run.rounds,
        count: LIMITS.queriesPerRound,
      })
    )) as { queries?: Array<{ text?: string; angle?: string }> }
    run.rounds++
    // a whole country: the next three of its biggest cities each round, beside the model's own ideas
    const places = searchPlaces(run.profile!, run.brief)
    const from = run.placeCursor ?? 3
    const next = places.slice(from, from + LIMITS.placesPerRound)
    run.placeCursor = from + next.length
    await this.save(run)
    // people in Russia ask on VK and forums, not on reddit (ru14: "ремонт крана Воронеж reddit" x20)
    const ruProfile = /[А-Яа-яЁё]/.test(`${run.brief.description} ${run.profile!.offer}`)
    const list = [
      ...(answer?.queries ?? [])
        .filter((q) => q.text)
        .map((q) => ({ text: ruProfile ? String(q.text).replace(/\breddit\b/gi, 'форум').replace(/\bfacebook\b/gi, 'вконтакте') : String(q.text), angle: String(q.angle ?? 'other') })),
      ...placeQueries(run.profile!, next),
    ]
    const added = await this.addQueries(list, run.rounds)
    await this.log('info', `planned ${added} new searches (round ${run.rounds}${next.length ? `; places: ${next.join(' · ')}` : ''})`)
    return added
  }

  private async paceSearch(signal?: AbortSignal) {
    const wait = this.lastSearch + LIMITS.searchGapMs - this.deps.now()
    if (wait > 0) await this.deps.sleep(wait, signal)
    this.lastSearch = this.deps.now()
  }

  /** One search on every chosen engine, merged; new results are sorted by the model and the good ones queued. */
  private async runNextQuery(run: Run, signal: AbortSignal): Promise<boolean> {
    const pending = (await this.deps.store.queries(this.runId)).filter((x) => x.status === 'pending')
    // contact searches for found leads go first: they finish a lead. Then a name a list gave and a new search take
    // turns: a list pays only once its names are looked up, and they waited behind every planned search (12-23 full
    // run: 8 searches in 20 minutes, 150 names to look up, none looked up, 9 leads)
    const lookup = this.lastAngle !== 'list' ? pending.find((x) => x.angle === 'list') : undefined
    const q = pending.find((x) => x.forLead) ?? lookup ?? pending.find((x) => x.angle !== 'list') ?? pending[0]
    if (!q) return false
    if (!q.forLead) this.lastAngle = q.angle
    const merged = new Map<string, Hit & { engines: string[] }>()
    const failed: string[] = []
    await this.paceSearch(signal)
    if (signal.aborted) return true
    // every engine at once: each is a different site on its own Tor circuit, so this is still one search each
    this.searchCount++
    const resting = (e: string) => (this.engineRestUntil[e] ?? 0) > this.searchCount
    const asked = this.deps.engines.some((e) => !resting(e)) ? this.deps.engines.filter((e) => !resting(e)) : this.deps.engines
    const answers: Array<{ engine: string; hits: Hit[] | null }> = await Promise.all(
      asked.map(async (engine) => {
        try {
          return { engine, hits: await this.deps.search(q.text, engine) }
        } catch {
          return { engine, hits: null }
        }
      })
    )
    // an engine that answered last time but not now (a robot check, a slow Tor exit) gets one more try a few
    // seconds later on a new circuit (12-22 test: DuckDuckGo missed 32 of 42 searches); one that keeps failing
    // rests for the next searches instead of costing every search a wait (12-22 comparison: half the searches)
    const missed = answers.filter((a) => !a.hits && !(this.engineFails[a.engine] > 0))
    if (missed.length && !signal.aborted) {
      await this.deps.sleep(LIMITS.retryGapMs, signal)
      for (const a of missed) {
        if (signal.aborted) break
        a.hits = await this.deps.search(q.text, a.engine).catch(() => null)
      }
    }
    for (const a of answers) {
      if (a.hits) this.engineFails[a.engine] = 0
      else if ((this.engineFails[a.engine] = (this.engineFails[a.engine] ?? 0) + 1) >= LIMITS.engineFailsToRest) {
        this.engineRestUntil[a.engine] = this.searchCount + LIMITS.engineRestSearches
      }
    }
    for (const { engine, hits } of answers) {
      if (!hits) {
        failed.push(engine)
        continue
      }
      for (const h of hits) {
        const k = urlKey(h.url)
        const m = merged.get(k)
        if (m) m.engines.push(engine)
        else merged.set(k, { ...h, engines: [engine] })
      }
    }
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
    if (q.forLead) {
      await this.contactsFromSnippets(q, [...merged.values()])
      return true
    }
    const fresh: Array<Hit & { engines: string[] }> = []
    const people = run.profile!.buyerKind !== 'business'
    const posts: Candidate[] = []
    const groups: Candidate[] = []
    for (const h of merged.values()) {
      const k = urlKey(h.url)
      if (await this.deps.store.hasSeen(this.runId, k)) continue
      // groups and communities: places to post in, judged by who their members are
      if (isGroup(h.url) || namedCommunity(h)) {
        const gk = groupKey(h.url)
        if (await this.deps.store.hasSeen(this.runId, gk)) continue
        await this.deps.store.markSeen(this.runId, [k, gk])
        groups.push({ ...h, runId: this.runId, kind: 'group', guess: 0, query: q.text })
        continue
      }
      // private buyers: a forum thread goes straight to the post reader (reddit and Q&A sites included)
      if (people && isPost(h.url)) {
        const pk = postKey(h.url)
        if (await this.deps.store.hasSeen(this.runId, pk)) continue
        await this.deps.store.markSeen(this.runId, [k, pk])
        posts.push({ ...h, runId: this.runId, kind: 'post', guess: 0, query: q.text })
        continue
      }
      if (NOT_A_BUYER.some((d) => h.url.includes(d))) continue
      if (looksLikeSeller(h, run.profile!.sellerWords)) continue
      fresh.push(h)
    }
    await this.deps.store.markSeen(this.runId, fresh.map((h) => urlKey(h.url)))
    if (posts.length) await this.deps.store.pushCandidates(await this.triagePosts(run, posts))
    if (groups.length) await this.deps.store.pushCandidates(await this.triageGroups(run, groups))
    const onlyPeople = run.profile!.buyerKind === 'person'
    const lists = fresh.filter((h) => looksLikeList(h) || DIRECTORY.test(domainOf(h.url)))
    // lists name businesses: no use when only private people buy
    if (!onlyPeople) await this.deps.store.pushCandidates(lists.map((h) => ({ ...h, runId: this.runId, kind: 'list' as const, guess: 60, query: q.text })))
    const single = fresh.filter((h) => !lists.includes(h))
    for (let i = 0; i < single.length; i += LIMITS.triageBatch) {
      const batch = single.slice(i, i + LIMITS.triageBatch)
      const answer = (await this.deps.llm(triagePrompt(run.profile!, batch))) as { kinds?: HitKind[]; types?: number[] }
      const keep: Candidate[] = []
      batch.forEach((h, i) => {
        const kind = answer?.kinds?.[i]
        const type = Number(answer?.types?.[i] ?? 0)
        // earlier types are the more promising ones (the profile lists them best first)
        const score = type > 0 ? 80 - Math.min(30, (type - 1) * 5) : 0
        if (!kind || kind === 'noise' || kind === 'news' || score < LIMITS.minGuess) return
        if (onlyPeople && kind !== 'person') return
        // a directory page is a list to mine, whatever the model called it
        const k: HitKind = DIRECTORY.test(domainOf(h.url)) ? 'list' : kind
        keep.push({ ...h, runId: this.runId, kind: k, guess: score, query: q.text })
      })
      await this.deps.store.pushCandidates(keep)
    }
    return true
  }

  /** A contact search for one lead: e-mails and phones in the snippets that name the lead or its domain. */
  private async contactsFromSnippets(q: Query, hits: Hit[]) {
    const lead = await this.deps.store.getLead(this.runId, q.forLead!)
    if (!lead) return
    const domain = lead.kind === 'business' ? domainOf(lead.url) : ''
    const nameWords = lead.name.toLowerCase().split(/\s+/).filter((w) => w.length > 2)
    let found: Contact[] = []
    for (const h of hits) {
      const text = `${h.title} ${h.snippet}`
      const low = text.toLowerCase()
      const aboutLead = (domain && low.includes(domain)) || (nameWords.length > 0 && nameWords.every((w) => low.includes(w)))
      if (!aboutLead) continue
      found = mergeContacts(found, contactsIn(text, h.url, 'snippet').filter((c) => c.type === 'email' || c.type === 'phone' || c.type === 'linkedin'))
    }
    if (found.length) {
      lead.contacts = rankEmails(mergeContacts(lead.contacts, found), domain)
      await this.deps.store.putLead(lead)
      await this.recount()
    }
  }

  /** Takes a few candidates, reads their pages at the same time, then lets the model look at them one by one. */
  private async readNextCandidate(run: Run): Promise<boolean> {
    const batch: Candidate[] = []
    while (batch.length < LIMITS.readParallel) {
      const c = await this.deps.store.takeCandidate(this.runId)
      if (!c) break
      batch.push(c)
    }
    if (!batch.length) return false
    // a list whose search title already names businesses like ours ("Маникюр в Самаре — 2ГИС") is not opened: it3
    // 12-24 opened 23 such directories in one run (a site window each) to skip them after reading
    const rivals = batch.filter((c) => c.kind === 'list' && listOfRivals(c.title, run.profile!, c.url, run.brief.description))
    for (const c of rivals) await this.log('info', `skipped ${c.url}: a list of businesses like ours`)
    batch.splice(0, batch.length, ...batch.filter((c) => !rivals.includes(c)))
    if (!batch.length) return true
    const pages = await Promise.all(batch.map((c) => (opensPage(c) ? this.readPage(c.url) : Promise.resolve(undefined))))
    for (let i = 0; i < batch.length; i++) {
      const c = batch[i]
      if (c.kind === 'list') await this.mineList(run, c, pages[i])
      else if (c.kind === 'post') await this.readPosts(run, c, pages[i])
      else if (c.kind === 'group') await this.readGroup(run, c, pages[i])
      else await this.readLead(run, c, pages[i])
    }
    return true
  }

  private async readPage(url: string, quietIfMissing = false): Promise<Page | undefined> {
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
      if (!quietIfMissing && !/skipped for this run/.test(errText(e))) await this.log('error', `could not read ${url}: ${errText(e).slice(0, 120)}`)
      return undefined
    }
  }

  /**
   * A lead already found under the same firm name in the same place (or with no place known). Pages write one firm
   * their own way (it6 12-24: "IRINA KULIKOVA" and "Ирина Куликова", "City Home" and "City Home - Leeds", Stoneacre in
   * "Chapel Allerton, Leeds", "Leeds" and "LS15"); in a local search every lead is in the area, so the town does not part them.
   */
  private async sameFirm(run: Run, name: string, location: string): Promise<Lead | undefined> {
    const areas = run.profile?.areas ?? []
    const local = areas.length > 0 && areas.every((a) => !citiesOf(a))
    return (await this.deps.store.leads(this.runId)).find((l) => {
      if (l.kind === 'group' || !(local || sameTown(location, l.location))) return false
      const places = [location, l.location, ...areas]
      return sameWords(firmWords(name, places), firmWords(l.name, places)) || sameOwnName(name, l.name)
    })
  }

  private async readLead(run: Run, c: Candidate, page: Page | undefined) {
    const domain = domainOf(c.url)
    const snippetOnly = SNIPPET_ONLY.test(domain)
    const key = snippetOnly || c.kind === 'person' ? urlKey(c.url) : domain
    if (!key) return
    if (!snippetOnly && c.kind === 'business') {
      if (await this.deps.store.hasSeen(this.runId, `domain:${domain}`)) return
      await this.deps.store.markSeen(this.runId, [`domain:${domain}`])
    }
    let text = `${c.title}\n${c.snippet}`
    let contacts: Contact[] = contactsIn(`${c.url} ${text}`, c.url, snippetOnly ? 'snippet' : 'snippet')
    const sources = [c.url]
    if (!page && c.fromList) {
      // a site copied from a list that does not open: look the business up by name instead of guessing
      await this.addQueries([{ text: `${c.title} ${c.snippet}`.trim(), angle: 'list' }], run.rounds)
      return
    }
    // many sites turn Tor away (403): the search result is still enough to judge the lead
    if (page) {
      run.stats.pages++
      text = `${page.title}\n${page.content}`
      contacts = mergeContacts(contacts, contactsIn(page.content, c.url, 'page'))
      if (c.kind === 'business' && !contacts.some((x) => x.type === 'email' || x.type === 'phone')) {
        let origin = ''
        try {
          origin = new URL(c.url).origin
        } catch {
          /* keep empty */
        }
        // the likely contact pages at the same time; missing ones cost a Tor round trip, not model time
        const paths = origin ? LIMITS.contactPaths.filter((path) => urlKey(origin + path) !== urlKey(c.url)).slice(0, LIMITS.contactAttempts) : []
        const more = await Promise.all(paths.map((path) => this.readPage(origin + path, true)))
        let reads = 0
        for (let i = 0; i < paths.length && reads < LIMITS.contactReads; i++) {
          const m = more[i]
          if (!m) continue
          run.stats.pages++
          const found = contactsIn(m.content, origin + paths[i], 'page')
          if (!found.length) continue
          reads++
          contacts = mergeContacts(contacts, found)
          sources.push(origin + paths[i])
          text += `\n\n[${paths[i]}]\n${m.content.slice(0, 600)}`
        }
      }
      await this.save(run)
    }
    if (jobAd(c.url, `${c.title} ${page?.title ?? ''}`)) {
      await this.log('info', `skipped ${c.url}: a job ad, not a business`)
      return
    }
    if (resumePage(c.url, `${c.title} ${page?.title ?? ''}`)) {
      await this.log('info', `skipped ${c.url}: a résumé of someone looking for work`)
      return
    }
    // a page the site says is not there (it7 12-25: wedhub's 404 page became a partner with the portal's contacts)
    if (page && notFound(page.title)) {
      await this.log('info', `skipped ${c.url}: the page is not there (${page.title.slice(0, 60)})`)
      return
    }
    const hint = page ? c.kind : 'search snippet only'
    const answer = (await this.deps.llm(leadPrompt(run.profile!, c.url, text.slice(0, LIMITS.pageChars), hint))) as {
      type?: number
      competitor?: boolean
      single?: boolean
      kind?: 'business' | 'person'
      name?: string
      what?: string
      location?: string
      people?: Array<{ name: string; role: string }>
      whyNow?: string
      asker?: string
      need?: string
    }
    if (answer?.asker?.trim() && answer.need?.trim() && run.profile!.buyerKind !== 'business' && !answer.competitor) {
      await this.savePost(run, c, answer.asker.trim(), answer.need.trim(), placeOf(answer.location), contacts, sources, text)
      return
    }
    if (page && sellerPage(text, run.profile!.sellerWords)) {
      await this.log('info', `skipped ${c.url}: competitor`)
      return
    }
    const options = buyerOptions(run.profile!)
    const type = Number(answer?.type ?? 0)
    if (!answer || type < 1 || type > options.length || answer.competitor || answer.single === false || !answer.name?.trim()) {
      await this.log('info', `skipped ${c.url}: ${!answer || type < 1 ? 'not a buyer type' : answer.competitor ? 'competitor' : 'not one business'}`)
      return
    }
    const segment = options[type - 1]
    // named only by the site, on a page deep inside it: a portal's section ("big-book-relax.ru" for its
    // /svadebnye-agentstva/ catalogue; it7 12-25), not one business
    if (!snippetOnly && sectionOfSite(answer.name!, c.url)) {
      await this.log('info', `skipped ${c.url}: a section of ${domain}, not one business`)
      return
    }
    // a site's search results hold many businesses: «119 event-менеджеров» from uslugi.yandex.ru's "?text=организатор
    // свадеб" page got a letter as one firm (it11 12-25 bakery)
    if (searchResults(c.url)) {
      await this.log('info', `skipped ${c.url}: a site's search results, not one business`)
      return
    }
    if (categoryTitle(answer.name ?? '') || categoryTitle(c.title)) {
      await this.log('info', `skipped ${c.url}: a site's category («${(answer.name ?? c.title).slice(0, 50)}»), not one business`)
      return
    }
    // its own location decides; the page's words only when it gives none (it6 12-24: a Tolyatti wedding agency's
    // Yandex page said "Самара" in its menu and passed as a Samara partner)
    const place = (answerPlace(answer.location) ?? `${answer.location ?? ''} ${text.slice(0, 1500)}`).toLowerCase()
    const inArea =
      !otherCountry(answer.location ?? '', [...run.profile!.areas, run.brief.area ?? '']) &&
      [...run.profile!.areas, run.brief.area ?? ''].some(
        (a) => a.split(',')[0].trim().length > 2 && namesPlace(place, a) && !elsewherePage(answer.location ?? '', a, `${c.title} ${text}`)
      )
    const reachable = contacts.some((x) => x.type === 'email' || x.type === 'phone')
    // the score: matches a buyer type (earlier types weigh more), in the area, reachable, a reason to call now
    const fit = Math.min(100, 55 - Math.min(15, (type - 1) * 3) + (inArea ? 20 : 0) + (reachable ? 10 : 0) + (answer.whyNow?.trim() ? 10 : 0))
    if (fit < LIMITS.minFit) return
    // a list entry looked up by name, and the page names it: the firm is the entry, not the directory's publisher the
    // model named (it8 12-25: «Издательство «АВЕГА»» for awega.ru's page of «ВЕРТИКАЛЬ, УПРАВЛЯЮЩАЯ КОМПАНИЯ»)
    const entry = (await this.deps.store.queries(this.runId)).find((x) => x.text === c.query && x.angle === 'list')?.name
    const renamed = entry ? entryName(answer.name!, entry, `${c.title}\n${text.slice(0, 600)}`, run.profile!.areas) : undefined
    if (renamed) {
      await this.log('info', `${c.url}: named ${answer.name!.slice(0, 40)}, the page is about ${renamed.slice(0, 40)}`)
      answer.name = renamed
    }
    if (!plausibleName(answer.name, `${c.title} ${c.url} ${text}`) || notFound(answer.name ?? '')) return
    if (looksLikeSeller({ title: `${answer.name} ${answer.what ?? ''}`, url: c.url, snippet: '' }, run.profile!.sellerWords)) return
    if (vendorLead(`${answer.name} ${answer.what ?? ''}`, run.profile!)) {
      await this.log('info', `skipped ${c.url}: a vendor (${(answer.what ?? '').slice(0, 60)})`)
      return
    }
    if (competitorText(`${answer.name} ${answer.what ?? ''}`, run.profile!.sellerKinds) || competitorText(answer.name, run.profile!.rivalNames)) {
      await this.log('info', `skipped ${c.url}: a business like ours, a competitor (${(answer.what ?? '').slice(0, 60)})`)
      return
    }
    const privateClients = servesPrivatePeople(run.profile!)
    if (privateClients && rivalText(`${answer.name} ${answer.what ?? ''}`, tradeStems(run.profile!, run.brief.description))) {
      await this.log('info', `skipped ${c.url}: offers the same service, a competitor (${(answer.what ?? '').slice(0, 60)})`)
      return
    }
    // a business that serves private people: an organisation is a partner that may send clients, below the clients
    const partner = privateClients && !peopleSegment(segment)
    // the people who look for the service are people: a firm's own page found for them is a business teaching or doing
    // the same, or none of theirs (it8 12-25 tutor: Maximumtest's home page under "ищут", a language school as a client)
    if (privateClients && !partner && !snippetOnly && (answer.kind === 'business' || firmLike(answer.name!) || homePage(c.url))) {
      await this.log('info', `skipped ${c.url}: a business, not one of the people who look (${(answer.what ?? answer.name ?? '').slice(0, 60)})`)
      return
    }
    // an authority is no partner of a local service (it7 12-25: a state housing inspectorate for a handyman)
    if (partner && authority(answer.name!, c.url)) {
      await this.log('info', `skipped ${c.url}: an authority, not a partner (${answer.name!.slice(0, 60)})`)
      return
    }
    // a school pupils' service: a preschool centre sends it no one (it14 12-30 ru-math-tutor-minsk: «Дошкольный центр
    // развития ребёнка № 91», «БЭБИУМ» as partners of a maths tutor; the plan's kindergarten searches were already off)
    if (partner && schoolPupilsOnly(run.brief.description) && preschoolPlace(`${answer.name} ${answer.what ?? ''}`)) {
      await this.log('info', `skipped ${c.url}: a place for small children, not a partner of a school pupils' service (${answer.name!.slice(0, 60)})`)
      return
    }
    // a local service's partner in another town sends it no one (it4: wedding salons in Izhevsk and Moscow for an
    // atelier in Perm's Motovilikha district)
    if (partner && !inArea && answer.location?.trim() && run.profile!.areas.length) {
      await this.log('info', `skipped ${c.url}: in another town (${answer.location.trim().slice(0, 40)})`)
      return
    }
    // nor one whose own page, opened, never names the town (it10 12-25: Evernest and Anthony's, US property managers,
    // as partners of a handyman in Leeds)
    const areas = [...run.profile!.areas, run.brief.area ?? ''].filter((a) => a.split(',')[0].trim().length > 2)
    if (partner && !inArea && page && !snippetOnly && areas.length && !areas.some((a) => namesPlace(`${c.title} ${c.snippet} ${text}`.toLowerCase(), a))) {
      await this.log('info', `skipped ${c.url}: its page names no place of ${areas[0]}`)
      return
    }
    // or a town written in its own name ("МБОУ СОШ №2 г.Донецка" for a tutor in Rostov-on-Don; it6 12-24)
    const named = townInName(answer.name)
    if (partner && named && run.profile!.areas.length && !run.profile!.areas.some((a) => namesPlace(named.toLowerCase(), a))) {
      await this.log('info', `skipped ${c.url}: in another town (${named})`)
      return
    }
    // a listing site's page shows the site's own social pages (an onthemarket page gave facebook.com/rightmove.co.uk
    // as a letting agent's; it6 12-24): off the business's own site, a social page counts when its handle is its name
    const own = answer.name ?? ''
    if (!snippetOnly && !namesDomain(own, domain)) contacts = contacts.filter((x) => !SOCIAL_TYPES.has(x.type) || namesDomain(own, handleOf(x.value)))
    // and its own mailbox (it7 12-25: info@opinions.ru written to as "Ремонт Сити Казань")
    if (!snippetOnly && !namesDomain(own, domain)) contacts = contacts.filter((x) => x.type !== 'email' || !sameSite(x.value.split('@')[1] ?? '', domain))
    if (snippetOnly) contacts = mergeContacts(contacts, [{ type: domain.includes('linkedin') ? 'linkedin' : this.socialType(domain), value: c.url, source: c.url, confidence: 'snippet' }])
    const existing = (await this.deps.store.getLead(this.runId, key)) ?? (await this.sameFirm(run, answer.name, placeOf(answer.location)))
    if (run.profile!.buyerKind === 'person' && answer.kind !== 'person') {
      await this.log('info', `skipped ${c.url}: a business, but private people buy`)
      return
    }
    const lead: Lead = {
      key: existing?.key ?? key,
      runId: this.runId,
      // the matched type decides: a segment when only businesses buy is a business, a kind of person is a person
      // (a personal profile such as linkedin.com/in/ is a decision maker: a person even when businesses buy)
      // a partner that sends clients is a business (it9 12-25: «PUDRA салон свадебных платьев» and a clothes shop's
      // site were partners of kind "person")
      kind: /linkedin\.com\/in\//.test(c.url)
        ? 'person'
        : partner || run.profile!.buyerKind === 'business' || firmLike(answer.name)
          ? 'business'
          : type > run.profile!.segments.length || run.profile!.buyerKind === 'person'
            ? 'person'
            : answer.kind === 'person' || c.kind === 'person' ? 'person' : 'business',
      name: answer.name.trim(),
      what: (answer.what ?? '').trim(),
      location: placeOf(answer.location),
      fit: partner ? Math.max(LIMITS.minFit, fit - 15) : fit,
      why: [partner ? partnerNote(/[А-Яа-яЁё]/.test(run.brief.description)) : '', segment, inArea ? answer.location?.trim() : ''].filter(Boolean).join(' · '),
      whyNow: answer.whyNow?.trim() || undefined,
      url: c.url,
      contacts: rankEmails(mergeContacts(existing?.contacts ?? [], contacts), snippetOnly ? '' : domain),
      excerpt: excerptOf(text) || existing?.excerpt,
      people: (answer.people ?? []).filter((p) => p.name?.trim()).slice(0, 5),
      sources: [...new Set([...(existing?.sources ?? []), ...sources])],
      query: c.query,
      engine: c.engines[0],
      foundAt: existing?.foundAt ?? this.deps.now(),
    }
    await this.deps.store.putLead(lead)
    if (!existing) {
      await this.log('lead', `${lead.name} (${lead.fit})`)
      for (const e of c.engines) run.stats.byEngine[e] = (run.stats.byEngine[e] ?? 0) + 1
      const queries = await this.deps.store.queries(this.runId)
      const q = queries.find((x) => x.text === c.query)
      if (q) {
        q.leads++
        await this.deps.store.putQuery(q)
      }
    }
    await this.recount(run)
    if (lead.kind === 'business' && fit >= LIMITS.contactSearchFit && !lead.contacts.some((x) => x.type === 'email')) {
      const where = lead.location ? ` ${lead.location}` : ''
      await this.addQueries([{ text: `"${lead.name}"${where} email`, angle: 'contact', forLead: key }], run.rounds)
    }
  }

  /** A private person who wrote in public that they need what we sell: the post is the lead and the way to reach them. */
  /** The area words a post must name: the town, and the region after it ("Austin, Texas" -> austin, texas, tx). */
  private areaWords(run: Run): string[] {
    const words = new Set<string>()
    for (const a of [...run.profile!.areas, run.brief.area ?? '']) {
      for (const part of a.toLowerCase().split(',').map((x) => x.trim())) if (part.length > 1) words.add(part)
    }
    if (words.has('texas')) words.add('tx')
    return [...words].filter((w) => !/^(worldwide|global|anywhere|everywhere|весь мир)$/.test(w))
  }

  private namesArea(run: Run, text: string): boolean {
    const words = this.areaWords(run)
    if (!words.length) return true
    const t = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `
    return words.some((w) => t.includes(` ${w.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `)) || textInArea(text, words)
  }

  /** Keeps groups whose members are our buyers; earlier buyer types score higher. */
  private async triageGroups(run: Run, groups: Candidate[]): Promise<Candidate[]> {
    const keep: Candidate[] = []
    // a local service: its town's or district's community groups are where its clients are (it3 12-24: the model
    // called "Подслушано Краснодар" and the Krasnodar mothers' chats not buyers, 0 of 5, and kept a rival tutor's group)
    if (servesPrivatePeople(run.profile!) || run.profile!.buyerKind === 'person') {
      const local = groups.filter((g) => communityGroup(`${g.title} ${g.snippet.slice(0, 160)}`) && this.namesArea(run, `${g.title} ${g.snippet}`))
      keep.push(...local.map((g) => ({ ...g, guess: 75 })))
      groups = groups.filter((g) => !local.includes(g))
      if (local.length) await this.log('info', `groups: ${local.length} community groups of the area kept`)
    }
    for (let i = 0; i < groups.length; i += LIMITS.triageBatch) {
      const batch = groups.slice(i, i + LIMITS.triageBatch)
      const answer = (await this.deps.llm(groupTriagePrompt(run.profile!, batch))) as { types?: number[] }
      batch.forEach((g, j) => {
        const type = Number(answer?.types?.[j] ?? 0)
        if (type > 0) keep.push({ ...g, guess: 75 - Math.min(20, (type - 1) * 4) })
      })
    }
    if (groups.length > keep.length) await this.log('info', `groups: ${keep.length} of ${groups.length} kept (members are buyers)`)
    return keep
  }

  /** A group to post in: its name, size and description (from its page when it opens, else the search result). */
  private async readGroup(run: Run, c: Candidate, page: Page | undefined) {
    const key = groupKey(c.url)
    if (await this.deps.store.getLead(this.runId, key)) return
    // a Telegram bot is no group of people (it6 12-24: "Telegram: Launch @motoviliha25_bot" kept at fit 85)
    if (isBot(c.url, c.title)) {
      await this.log('info', `skipped ${c.url}: a bot, not a group`)
      return
    }
    if (page) run.stats.pages++
    // a logged-out VK visit often gets a login wall or a cut-down page that names no group: the search result then
    // says more (a1's evidence gate counts a page only when it shows the handle or the name; 12-25)
    const shown = page && groupShown(`${page.title}\n${page.content}`, c.url, c.title) ? page : undefined
    const text = shown ? `${shown.title}\n${shown.content}` : `${c.title}\n${c.snippet}`
    // a studio's page, a master's channel, a forum for the trade's masters: rivals, not where clients are (ru14)
    // only for a service to private people: a B2B seller's buyers share its words (advisors' groups for plan software)
    const local = servesPrivatePeople(run.profile!) || run.profile!.buyerKind === 'person'
    if (local && rivalText(`${c.title} ${c.snippet} ${text.slice(0, 600)}`, tradeStems(run.profile!, run.brief.description))) {
      await this.log('info', `skipped group ${c.title.slice(0, 60)}: the same trade (rivals or its masters)`)
      return
    }
    const name = groupName(c.title, c.url)
    const inArea = this.namesArea(run, `${c.title} ${c.snippet} ${c.url}`)
    // a local service's group in another country, where its area is not named (it10 12-25: «Сиэтл | Объявления |
    // Seattle WA» and onliner.by's clothes forum among an atelier's Perm groups)
    if (local && !inArea && foreignGroup(c.title, c.url, run.profile!.areas, /[А-Яа-яЁё]/.test(run.brief.description))) {
      await this.log('info', `skipped group ${c.title.slice(0, 60)}: in another country`)
      return
    }
    // a group of another district of the town ranks below the town's own and the district's (it7 12-25)
    const district = local ? districtOf(run.brief.description, run.profile!.areas[0] ?? '') : undefined
    // another town's group that shares the district's name (it15 12-30: «Маникюр Педикюр Красноярск Кировский район»
    // placed in "Самара, Кировский" for a Samara master): its title names a known city, the snippet never the town
    const home = townOf(run.brief.area ?? run.profile!.areas[0] ?? '', district)
    const city = local && home ? knownCity(c.title) : undefined
    if (city && !namesPlace(city, home) && !namesPlace(home, city) && !namesPlace(`${c.title} ${c.snippet}`, home)) {
      await this.log('info', `skipped group ${c.title.slice(0, 60)}: in another town (${city})`)
      return
    }
    const elsewhere = otherDistrict(`${c.title} ${c.url}`, district, run.profile!.areas.join(' '))
    // in a district's request its own groups come before the whole town's (it10 12-25: Perm-wide channels at 85 above
    // «Подслушано Мотовилиха» and «Соседи Мотовилихинский район»), and each says which it is
    const ownPart = Boolean(district) && namesPlace(`${c.title} ${c.snippet.slice(0, 160)}`, district!)
    // an authority's channel posts its own news: listed, below the residents' own groups (it8 12-25: @admkir63 first)
    const official = officialChannel(`${c.title}\n${text}`)
    const school = official && institutionChannel(`${c.title}\n${text}`)
    // a shop's own group takes no one else's posts either (it9 12-25: a dress shop's VK group got an atelier's post)
    const shop = !official && shopGroup(`${c.title}\n${text}`)
    const townWide = Boolean(district) && inArea && !elsewhere && !ownPart
    // a local service's group that names no place of the area ranks below the area's own (it12 12-27: vladmama.net,
    // Vladivostok's parents' forum, at 52 among Rostov's groups)
    const fit = Math.min(100, c.guess + (inArea ? 10 : 0) + (ownPart ? 10 : 0)) - (townWide ? 10 : 0) - (elsewhere ? 25 : 0) - (official || shop ? 30 : 0) - (local && !inArea ? 10 : 0)
    // where it is, as far as it says: "Пермь, Мотовилиха" only for a group that names Мотовилиха
    const where = run.brief.area ?? run.profile!.areas[0] ?? ''
    const [town, part] = district ? [townOf(where, district), district] : where.split(',').map((x) => x.trim())
    // a district read from a handle's Latin letters is not written as a place name
    const location = !inArea ? '' : elsewhere ? (/^[a-z]/.test(elsewhere) ? town : `${town}, ${elsewhere} район`) : district ? (ownPart ? `${town}, ${district}` : town) : part && !namesPlace(`${c.title} ${c.snippet}`, part) ? town : where
    const lead: Lead = {
      key,
      runId: this.runId,
      kind: 'group',
      name,
      what: c.snippet.replace(/\s+/g, ' ').trim().slice(0, 200),
      location,
      fit,
      why: [buyerOptions(run.profile!)[0] ?? '', inArea ? run.brief.area ?? '' : '', elsewhere ? `${elsewhere} район, не ваш` : '', official || shop ? ownChannelNote(/[А-Яа-яЁё]/.test(run.brief.description), school ? 'school' : shop ? 'shop' : 'authority') : ''].filter(Boolean).join(' · '),
      url: c.url,
      contacts: [],
      people: [],
      sources: [c.url],
      query: c.query,
      engine: c.engines[0],
      foundAt: this.deps.now(),
      excerpt: excerptOf(text),
      members: membersIn(`${c.snippet} ${page?.content.slice(0, 3000) ?? ''}`),
    }
    await this.deps.store.putLead(lead)
    await this.log('lead', `group ${name} (${fit})`)
    for (const e of c.engines) run.stats.byEngine[e] = (run.stats.byEngine[e] ?? 0) + 1
    await this.recount(run)
  }

  /** Keeps threads whose writer wants, weighs or needs what we sell, in the area; the score follows how clearly. */
  private async triagePosts(run: Run, posts: Candidate[]): Promise<Candidate[]> {
    const keep: Candidate[] = []
    const local = posts.filter((p) => this.namesArea(run, `${p.title} ${p.snippet} ${p.url}`))
    for (let i = 0; i < local.length; i += LIMITS.triageBatch) {
      const batch = local.slice(i, i + LIMITS.triageBatch)
      const answer = (await this.deps.llm(postTriagePrompt(run.profile!, batch))) as { intents?: string[] }
      batch.forEach((p, j) => {
        const guess = INTENT_SCORE[answer?.intents?.[j] ?? 'no'] ?? 0
        if (guess > 0) keep.push({ ...p, guess })
      })
    }
    if (posts.length > keep.length) await this.log('info', `threads: ${keep.length} of ${posts.length} kept (in the area and about it)`)
    return keep
  }

  private async readPosts(run: Run, c: Candidate, page: Page | undefined) {
    // a profile is no one asking (it12 12-27: a language school's director's LinkedIn profile, found for «посоветуйте
    // репетитора английского», was listed as a parent looking for a tutor)
    if (profilePage(c.url)) {
      await this.log('info', `skipped ${c.url}: a profile, not a post`)
      return
    }
    if (!page) {
      // reddit and many forums turn Tor away: the thread itself, as the search showed it, is the lead
      if (c.snippet.trim()) await this.savePost(run, c, c.title.trim(), c.snippet.trim(), '', [], [c.url], `${c.title}\n${c.snippet}`, false, c.guess)
      return
    }
    run.stats.pages++
    const text = `${page.title}\n${page.content}`.slice(0, LIMITS.listChars)
    const answer = (await this.deps.llm(postsPrompt(run.profile!, c.url, text))) as { people?: Array<{ name?: string; words?: string; place?: string; intent?: string }> }
    const found = (answer?.people ?? []).filter((p) => p.name?.trim() && p.words?.trim())
    if (!found.length) await this.log('info', `no one on ${c.url} asks for it`)
    // a person from another town in a local thread is not a lead for this area
    const here = found.filter((p) => !(p.place?.trim() && !this.namesArea(run, p.place)))
    for (const p of topAskers(here, c.guess)) {
      await this.savePost(run, c, p.name!.trim(), p.words!.trim(), p.place ?? '', [], [c.url], text, true, INTENT_SCORE[p.intent ?? ''] ?? c.guess)
    }
  }

  private async savePost(run: Run, c: Candidate, asker: string, need: string, location: string, contacts: Contact[], sources: string[], text: string, checkName = true, intentScore = INTENT_SCORE.asks) {
    // a name the page does not show is invented
    if (checkName && !text.toLowerCase().includes(asker.toLowerCase().slice(0, 12))) return
    // a master of the same trade advertising, not a client asking (ru14: "Муж на час. ВОРОНЕЖ. ...")
    if ((servesPrivatePeople(run.profile!) || run.profile!.buyerKind === 'person') && advertises(need, tradeStems(run.profile!, run.brief.description))) {
      await this.log('info', `skipped ${asker}: an ad of the same trade, not a client`)
      return
    }
    // asked about something else (a room to let, not a handyman)
    if ((servesPrivatePeople(run.profile!) || run.profile!.buyerKind === 'person') && !asksForTrade(`${need} ${c.title} ${c.snippet}`, run.profile!, run.brief.description)) {
      await this.log('info', `skipped ${asker}: asks for something else (${need.slice(0, 60)})`)
      return
    }
    // asked years ago: no one to write to now (a Reddit thread seen only in the search: its id tells the year)
    const age = postAge(text, asker, this.deps.now()) ?? redditAge(c.url, this.deps.now())
    if (age !== undefined && age >= 2) {
      await this.log('info', `skipped ${asker}: asked ${age} years ago`)
      return
    }
    const key = `${postKey(c.url)}#${asker.toLowerCase()}`
    if (await this.deps.store.getLead(this.runId, key)) return
    // the page names the place, not the model's answer: it echoes the search (it12 12-27 ru-nails-clients: nata_lee
    // asking for a manicure on mom.life, a nationwide app, became «Ищут: nata_lee (Самара)» at 100; her post names no town)
    const place = `${c.title} ${c.url} ${text.slice(0, 2000)}`.toLowerCase()
    const areas = [...run.profile!.areas, run.brief.area ?? ''].filter((a) => a.split(',')[0].trim().length > 2)
    const inArea = !areas.length || areas.some((a) => namesPlace(place, a)) || textInArea(place, areas.map((a) => a.toLowerCase()))
    const reachable = contacts.some((x) => x.type === 'email' || x.type === 'phone')
    const local = servesPrivatePeople(run.profile!) || run.profile!.buyerKind === 'person'
    // they said they need it: that is the reason to write now; somewhere not named, a local service's asker comes after
    const fit = Math.min(100, intentScore + (inArea ? 10 : 0) + (reachable ? 5 : 0)) - (age === 1 ? 15 : 0) - (local && !inArea ? 25 : 0)
    if (!inArea) location = ''
    await this.deps.store.putLead({
      key,
      runId: this.runId,
      kind: 'person' as LeadKind,
      name: asker,
      what: need.slice(0, 200),
      excerpt: postExcerpt(text, asker, need),
      location: location.trim(),
      fit,
      // who the person is: the first buyer type (for a salon, the people looking for it), not a job title like HR manager
      why: [run.profile!.segments[0] ?? run.profile!.roles[0] ?? '', inArea ? location.trim() : ''].filter(Boolean).join(' · '),
      whyNow: need.slice(0, 200),
      url: c.url,
      contacts,
      people: [],
      sources,
      query: c.query,
      engine: c.engines[0],
      foundAt: this.deps.now(),
    })
    await this.log('lead', `${asker} (${fit}): ${need.slice(0, 80)}`)
    for (const e of c.engines) run.stats.byEngine[e] = (run.stats.byEngine[e] ?? 0) + 1
    await this.recount(run)
  }

  private socialType(domain: string): Contact['type'] {
    if (domain.includes('facebook')) return 'facebook'
    if (domain.includes('instagram')) return 'instagram'
    if (domain.includes('vk.com')) return 'vk'
    if (domain.includes('x.com') || domain.includes('twitter')) return 'x'
    return 'website'
  }

  /** A directory or list page: every entry becomes a candidate (with a site) or a search (without one). */
  private async mineList(run: Run, c: Candidate, page: Page | undefined) {
    if (!page) return
    run.stats.pages++
    await this.save(run)
    if (jobAd(c.url, `${c.title} ${page.title}`)) {
      await this.log('info', `skipped ${c.url}: a jobs list, not businesses`)
      return
    }
    // for a business that serves private people, a list of businesses like it ("Лучшие салоны красоты Казани") lists
    // its rivals, not its clients (12-23 test: the salon's asks brought ten such lists and their names were looked up
    // one by one). Only then: a firm that sells to firms may name its buyers' kind among its own.
    if (listOfRivals(`${c.title} ${page.title}`, run.profile!, c.url, run.brief.description)) {
      await this.log('info', `skipped ${c.url}: a list of businesses like ours`)
      return
    }
    const answer = (await this.deps.llm(listPrompt(run.profile!, c.url, page.content.slice(0, LIMITS.listChars)))) as {
      entries?: Array<{ name: string; website: string; location: string }>
    }
    const withSite: Candidate[] = []
    const searches: Array<{ text: string; angle: string; name?: string }> = []
    const places = new Set([...run.profile!.areas, run.brief.area ?? ''].map((a) => a.toLowerCase().split(',')[0].trim()))
    const here = new Set<string>()
    const local = servesPrivatePeople(run.profile!)
    const trade = local ? tradeStems(run.profile!, run.brief.description) : []
    for (const e of answer?.entries ?? []) {
      if (!e.name?.trim()) continue
      const nm = e.name.trim().toLowerCase()
      // entries that are only a place ("Golden", "Denver") or a seller are not buyers
      if (places.has(nm) || nm === (e.location ?? '').trim().toLowerCase()) continue
      if (looksLikeSeller({ title: e.name, url: e.website ?? '', snippet: '' }, run.profile!.sellerWords)) continue
      if (vendorLead(e.name, run.profile!)) continue
      if (competitorText(e.name, run.profile!.sellerKinds) || competitorText(e.name, run.profile!.rivalNames)) continue
      // a local service: only the kinds that send it clients (a "salons nearby" list names its rivals)
      if (local && !partnerName(e.name, run.profile!)) continue
      // its own trade in the name is a rival, whatever partner word it shares (it4: "Мастерская Александра
      // Мастерские по ремонту одежды" passed as a partner of an atelier by "одежды" of "магазины одежды")
      if (local && rivalText(e.name, trade)) continue
      const site = plainUrl(e.website ?? '')
      if (/^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+/i.test(site)) {
        const url = /^https?:\/\//.test(site) ? site : `https://${site}`
        // the list's own site, its home page ("zoon.ru" for each firm of a zoon.ru list): no site of the entry's;
        // looked up by name (it3 12-24: one list put zoon.ru in 19 times, and it was opened 20 times)
        if (domainOf(url) === domainOf(c.url) && /^https?:\/\/[^/]+\/?$/.test(url)) {
          if (searches.length < 10) searches.push({ text: `${e.name} ${e.location ?? ''}`.trim(), angle: 'list', name: e.name })
          continue
        }
        if (here.has(urlKey(url)) || (await this.deps.store.hasSeen(this.runId, urlKey(url)))) continue
        here.add(urlKey(url))
        withSite.push({ title: e.name, url, snippet: placeOf(e.location), runId: this.runId, kind: 'business', guess: c.guess, query: c.query, engines: c.engines, fromList: true })
      } else if (searches.length < 10) {
        searches.push({ text: `${e.name} ${e.location ?? ''}`.trim(), angle: 'list', name: e.name })
      }
    }
    await this.deps.store.markSeen(this.runId, withSite.map((x) => urlKey(x.url)))
    await this.deps.store.pushCandidates(withSite)
    await this.addQueries(searches, run.rounds)
    await this.log('info', `list ${c.url}: ${withSite.length} sites, ${searches.length} names to look up`)
  }

  /**
   * The counts on the card. With the run the caller holds, they are written into it: a batch of pages is read with
   * one run object, and the next page's save put back the count from before (the task test set: 2 leads, "Leads: 0").
   */
  private async recount(held?: Run) {
    const run = held ?? (await this.run())
    const leads = await this.deps.store.leads(this.runId)
    run.stats.leads = leads.length
    run.stats.contacts = leads.reduce((n, l) => n + l.contacts.length, 0)
    await this.save(run)
  }
}

/** A new run in the store, ready for `makeProfile`. */
/**
 * A step's copy of the run, saved: a stop or a pause the person made while the step worked wins over the copy's
 * "running" (12-27 Forta live test: "стоп" answered "stopped 1", then "статус" said the search was still running,
 * because the step in flight saved its copy afterwards and nothing ran it any more).
 */
export function withPersonStatus(copy: Run, stored: Run | undefined): Run {
  // a stop wins over a plan in the works too (12-31 phone run 16: «стоп» answered «Остановлено» for a ticket search
  // being planned; the plan's save wrote "profiling" over it, the search started and came back 15 minutes later)
  const stoppedMeanwhile = stored?.status === 'stopped' && ['profiling', 'review', 'paused'].includes(copy.status)
  if (stoppedMeanwhile || (copy.status === 'running' && stored && (stored.status === 'stopped' || stored.status === 'paused'))) {
    stored = stored!
    copy.status = stored.status
    copy.note = stored.note
    // paused for its turn: the mark that makes it go on by itself and the time it paused go with the status (12-30
    // phone run 6: a ticket search paused for a client search was saved "paused" without them and never went on)
    if (stored.waiting) copy.waiting = stored.waiting
    else delete copy.waiting
    if (stored.pausedAt) copy.pausedAt = stored.pausedAt
    else delete copy.pausedAt
  }
  return copy
}

export function newRun(brief: Run['brief'], now: number): Run {
  return {
    id: id(),
    createdAt: now,
    brief,
    status: 'profiling',
    stats: { queries: 0, results: 0, pages: 0, leads: 0, contacts: 0, byEngine: {} },
    rounds: 0,
  }
}
