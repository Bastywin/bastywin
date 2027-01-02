import type { Prompt } from '../../agents/leads/prompts'
import type { BrowseDeps } from '../engine'
import type { Listing } from '../types'
import { MINIVANS, money, readShop, ROUGH_USD, usd, type BuyQuery, type ShopRead } from './shops'
import { OWNER_ASK, placeFits, ruTown, SHOPS, type Shop, type ShopCountry } from './shops.data'
import { BY_CITIES, RU_CITIES } from './tutors'

/**
 * Ads from people (owner 01-01 20:42 CET: a minivan rental in Minsk, «they specifically wanted … peer-to-peer
 * marketplaces … in Belarus there's one big one … Kufar. Why doesn't it find it?»). The ad boards were read only for
 * a purchase, and their filter put every rental aside as "a service"; the web search reaches a board's ads through
 * Tor, which Kufar and Avito refuse. Now a rental, or a request for private people's ads, reads the country's boards
 * (Kufar and Onliner Барахолка in Belarus, Avito in Russia, OLX in Poland) with the thing typed into their own search,
 * the way a purchase reads the shops. An ad is kept when it is the thing, in the town asked, offered (not a "wanted"
 * ad) and, for a rental, for rent (not a sale); each is its own result with its price and the ad's own link. Ads the
 * board marks as a company's or a sole trader's are said so and, when private people were asked for, come after.
 */

/** The boards: sites of people's own ads (owner 01-01 22:29: "a general question of looking through peer-to-peer marketplaces"). */
const BOARD_IDS = new Set(['kufar', 'baraholka', 'avito', 'youla', 'farpost', 'olx-pl', 'kleinanzeigen', 'gumtree', 'craigslist'])
/** The boards of a country; of a list of several (EU), those of the country the request names or the computer is in. */
export const boardsFor = (country: ShopCountry, text = '', tz?: string): Shop[] =>
  SHOPS.filter((s) => s.country === country && BOARD_IDS.has(s.id) && placeFits(s, text, tz))

/** The request asks for ads of private people: "из рук в руки", "от частных лиц", "без посредников", a board by name. */
const PRIVATE = OWNER_ASK

/**
 * The request is a rental: «аренда», «прокат», «напрокат», «сниму квартиру», "rent", "car hire". «снять» alone is not
 * («снять видео» is filming): only with a home or a room after it.
 */
const RENT =
  /(?<!\p{L})(?:аренд\p{L}*|арендова\p{L}*|прокат\p{L}*|напрокат|посуточн\p{L}*|сниму|снять\s+(?:\p{L}+\s+)?(?:квартир|комнат|дом|жиль|офис|помещен|дач|апартамент|гараж|коттедж|студи)\p{L}*|rent(?:al|als|ing|s)?|(?:car|van|bike|minivan|minibus|boat|camper|equipment|tool)\s+hire|hire\s+(?:a\s+)?(?:car|van|bike|minivan|minibus|boat|camper)|to\s+let|leas(?:e|ing)|wynaj\p{L}*|wypo[zż]ycz\p{L}*|miete\p{L}*|mieten|vermiet\p{L}*|verleih\p{L}*)(?!\p{L})/iu

export type BoardAsk = { rent: boolean; privateOnly: boolean }

/** Whether a request is for the boards at all: a rental, or private people's ads. */
export function boardAsk(text: string): BoardAsk | undefined {
  const rent = RENT.test(text)
  const privateOnly = PRIVATE.test(text)
  return rent || privateOnly ? { rent, privateOnly } : undefined
}

const BOARD_SCHEMA = {
  type: 'object',
  properties: { query: { type: 'string' }, names: { type: 'array', items: { type: 'string' }, maxItems: 5 }, service: { type: 'boolean' } },
  required: ['query', 'names', 'service'],
}

/** What to type into a board's search box, and the other names the thing goes by in its ads. */
export function boardPrompt(text: string, language: string): Prompt {
  return {
    system:
      'You read a request to find ads on a classifieds site (like Kufar, Avito or OLX). ' +
      `"query": what to type into the site's search box, 1-3 words in ${language}: the thing, and for a rental the rental word ` +
      '(for example "аренда минивэна", "прокат велосипеда", "аренда квартиры", "репетитор английского"); no city, no dates, no prices. ' +
      `"names": 1-5 other words for the same thing that ads use, in ${language} (for "минивэн": "микроавтобус", "минивен"). ` +
      '"service": true if the person wants someone to do something for them (a tutor, a plumber, cleaning, moving), false for a thing to buy or rent.',
    user: text.slice(0, 600),
    schema: BOARD_SCHEMA,
    maxTokens: 120,
    temperature: 0,
  }
}

export type BoardQuery = BuyQuery & {
  /** The other names of the thing (the query's own words count too). */
  names: string[]
  ask: BoardAsk
  /** Someone to do something (the boards that keep services apart are searched there). */
  service?: boolean
}

const low = (s: string) => s.toLowerCase().replace(/ё/g, 'е')
/** A word's stem: Russian words lose their ending («минивэна» -> «минивэ», «микроавтобуса» -> «микроавтобу»). */
const stem = (w: string) => (/[а-я]/.test(w) && w.length > 5 ? w.slice(0, Math.max(5, w.length - 2)) : w.length > 4 && /s$/.test(w) ? w.slice(0, -1) : w)

// words of the query that are the rental or the asking, not the thing
const NOT_THING =
  /^(?:аренд\p{L}*|арендова\p{L}*|прокат\p{L}*|напрокат|посуточн\p{L}*|почасов\p{L}*|сниму|снять|сдам|сдаю|сдается|сдаётся|rent\p{L}*|hire|lease|leasing|wynaj\p{L}*|wypo[zż]ycz\p{L}*|miete\p{L}*|mieten|vermiet\p{L}*|verleih\p{L}*|zur|zum|von|privat|od|от|из|рук|руки|частн\p{L}*|лиц|без|посредник\p{L}*|для|на|в|с|со|и|или|the|a|an|for|of|from|to|with|and|or|private|owner|owners|by)$/iu

/** Words for any vehicle, thing or service: never another name of a particular one. */
const GENERIC = /^(?:авто|автомобил\p{L}*|машин\p{L}*|транспорт\p{L}*|тачк\p{L}*|средств\p{L}*|услуг\p{L}*|вещ\p{L}*|товар\p{L}*|трансфер\p{L}*|перевоз\p{L}*|перевозк\p{L}*|доставк\p{L}*|такси|car|cars|auto|vehicles?|transport|transfers?|taxi|service|thing|item)$/iu

// the same thing under other names in ads: a minivan is a «микроавтобус» or a «бус» there too
const SAME: Array<[RegExp, string[]]> = [
  // (and its models, as ads name it: «Toyota Sienna for rent», «Аренда VW Caravelle»)
  [/^минив|^minivan/, ['минивэн', 'минивен', 'микроавтобус', 'бус', 'minivan', 'minibus', '7 мест', '8 мест', '7+1', '8+1', ...MINIVANS]],
  [/^микроавтоб|^minibus/, ['микроавтобус', 'минивэн', 'минивен', 'бус', 'minibus', 'minivan']],
  [/^автомоб|^машин|^авто$|^car$/, ['автомобил', 'машин', 'car']],
  [/^велосип|^bike|^bicycl/, ['велосипед', 'велик', 'bike', 'bicycle']],
  [/^квартир|^flat|^apartm/, ['квартир', 'студи', 'апартамент', 'flat', 'apartment']],
]

/** The stems an ad's title or heading must show one of: the query's thing words, the model's names, their known other names. */
const productWords = (product: string) =>
  low(product)
    .split(/[^\p{L}\p{N}+]+/u)
    .filter((w) => w && !NOT_THING.test(w) && !/^\d+$/.test(w))
/**
 * The other names of the thing the ads may use, without the broader ones («авто», «машина», «трансфер» for a minivan:
 * «Аренда авто в Минске» passed, real-app runs 3-4); a name of several words is judged by its words that are not the
 * rental («аренда авто»). As the model wrote them.
 */
export function thingNames(q: Pick<BoardQuery, 'product' | 'names'>): string[] {
  const words = productWords(q.product)
  const broad = (n: string) => GENERIC.test(n) && !words.some((w) => GENERIC.test(w))
  return q.names.filter((n) => {
    const kept = low(n).split(/\s+/).filter((w) => w && !NOT_THING.test(w))
    return kept.length > 0 && !kept.every(broad)
  })
}

export function thingStems(q: Pick<BoardQuery, 'product' | 'names'>): string[] {
  const words = productWords(q.product)
  const names = thingNames(q).map((n) => low(n).split(/\s+/).filter((w) => w && !NOT_THING.test(w)).join(' '))
  const out = new Set<string>()
  for (const w of [...words, ...names]) {
    // a name of two words is matched whole ("7 мест"); one word by its stem
    out.add(/\s/.test(w) ? w : stem(w))
    for (const [re, more] of SAME) if (re.test(w)) for (const m of more) out.add(/\s/.test(m) ? m : stem(m))
  }
  return [...out]
}

const esc = (s: string) => s.replace(/[+.*?^${}()|[\]\\]/g, '\\$&')
/** The stem in a text: a name of two words or with digits whole ("7 мест" is no "17 мест"), a short word with its ending («бус», «буса»), else as a word's start. */
function hasStem(text: string, s: string): boolean {
  if (/\s|\d/.test(s)) return new RegExp(`(?<![\\p{L}\\p{N}])${esc(s)}(?![\\p{L}\\p{N}])`, 'u').test(text)
  if (s.length <= 3) return new RegExp(`(?<![\\p{L}\\p{N}])${esc(s)}(?:${/[а-я]/.test(s) ? '[а-я]{0,2}' : 's?'})(?![\\p{L}])`, 'u').test(text)
  return new RegExp(`(?<!\\p{L})${esc(s)}`, 'u').test(text)
}

/** A "wanted" ad: someone looking for the thing, not offering it. */
const WANTED = /^(?:куплю|покупаю|ищу|сниму|арендую|возьму|buying|wanted|wtb|iso|looking\s+for|szukam|kupię|suche|gesucht)(?!\p{L})/iu
/** A sale ad, where a rental is asked. */
const SALE = /^(?:продам|продаю|продается|продаётся|продажа|for\s+sale|sprzedam|verkaufe)(?!\p{L})/iu
/** An ad that is for rent: its title or the board's heading says so. */
const FOR_RENT =
  /аренд|прокат|напрокат|сда[юёе]|сдам|посуточн|почасов|на\s+час|на\s+сутк|с\s+водител|без\s+водител|трансфер|перевоз|(?<!\p{L})(?:rent|rental|hire|to\s+let|wynaj|wypo[zż]ycz|vermiet|verleih)|miet/iu
/** A cargo vehicle: not what a person asking for a minivan or a car wants, unless they named goods or a move. */
// an extra-long van and a body length («экстралонг», «4.7м») are a cargo van's
const CARGO = /грузов|фургон|рефрижератор|самосвал|экстралонг|(?<![\p{L}])\d+\s?куб|(?<!\p{L})куб\.|(?<![\p{L}\d])\d[.,]\d\s?м(?![\p{L}\d])|(?<!\p{L})(?:cargo|freight|lorry|truck|extra\s?long)(?!\p{L})/iu
const CARGO_ASKED = /груз|переезд|вещ|мебел|фургон|cargo|moving|furniture|removal|truck|lorry/iu
/** Headings of parts, accessories, toys and collections: what is around the thing, not the thing. */
const AROUND = /запчаст|аксессуар|игрушк|коллекцион|сувенир|(?<!\p{L})(?:parts|accessor\p{L}*|toys?)(?!\p{L})/iu
/** A scale model, a toy car or a souvenir of the thing. */
const MODEL = /масштабн\p{L}*|(?<![\p{L}\d])1\s?[:/]\s?\d{2}(?!\d)|машинк\p{L}*|игрушк\p{L}*|сувенир\p{L}*|брелок\p{L}*|(?<!\p{L})(?:miniature|scale\s+model|toy)(?!\p{L})/iu

/** Why an ad is not what was asked, or undefined when it is. */
export function notTheAd(l: Listing, q: BoardQuery): string | undefined {
  const title = low(l.title)
  const filed = low(l.filed ?? '')
  const asked = low(q.text)
  if (WANTED.test(title) || /(?<!\p{L})спрос(?!\p{L})/u.test(filed)) return 'someone looking for one (a "wanted" ad), not an offer'
  const stems = thingStems(q)
  const inTitle = stems.some((s) => hasStem(title, s))
  // (real-app run 01-01) Kufar's heading lists the kinds an offer covers («Автобус,Микроавтобус,Минивэн,Легковой»): an
  // ad whose title names another kind on that list is that kind («Аренда автобуса 20 мест», «Прокат легкового авто»)
  if (stems.length && !inTitle) {
    const kinds = (l.filed ?? '').split(' / ').map((part) => part.split(',').map((k) => low(k.trim())).filter(Boolean)).find((ks) => ks.some((k) => stems.some((s) => hasStem(k, s))))
    const other = kinds?.find((k) => !stems.some((s) => hasStem(k, s)) && hasStem(title, stem(k)))
    if (other) return `${other}, not the thing (the title names it)`
  }
  if (stems.length && !inTitle && !stems.some((s) => hasStem(filed, s))) {
    const thing = q.product.split(/\s+/).filter((w) => !NOT_THING.test(w)).join(' ') || q.product
    return `not the thing (no «${thing}» in the title)`
  }
  if (q.ask.rent) {
    if (SALE.test(title)) return 'for sale, not for rent'
    if (!FOR_RENT.test(title) && !FOR_RENT.test(filed)) return 'for sale, not for rent (no rental in the title or the heading)'
  }
  if (CARGO.test(title) && !CARGO_ASKED.test(`${asked} ${low(q.product)}`)) return 'a cargo vehicle, not asked'
  const around = AROUND.exec(filed)
  if (around && !AROUND.test(asked)) return `the board files it under «${l.filed}», not the thing`
  const model = MODEL.exec(title)
  if (model && !MODEL.test(asked)) return `a model or a toy («${model[0]}»), not the thing`
  const town = (q.city ? BY_CITIES[q.city]?.ru ?? RU_CITIES[q.city]?.ru : undefined) ?? (q.country === 'RU' ? ruTown(q.text)?.name : undefined)
  // a district, a metro station or a street names no town («р-н Октябрьский», «м. Беляево»): the board's town page holds it
  const place = l.location ?? ''
  const address = /^(?:р-н|район|мкр\.?|микрорайон|м\.|метро|ул\.|улица|пр-т|проспект|пер\.|остановка|округ)\s/iu.test(place) || (/(?<!\p{L})(?:р-н|район|округ)(?!\p{L})/u.test(place) && !place.includes(','))
  if (town && l.location && !address && !low(l.location).includes(low(town).slice(0, 4))) return `in another town (${l.location})`
  if (q.maxPrice && l.price !== undefined) {
    const cur = q.currency ?? l.currency ?? ''
    const conv = l.currency && l.currency !== cur && ROUGH_USD[l.currency] && ROUGH_USD[cur]
    const inAsked = conv ? Math.round(usd(l.price, l.currency) / ROUGH_USD[cur]) : l.price
    if (inAsked > q.maxPrice) return `${money(l.price, l.currency)} (${conv ? `about ${inAsked} ${cur}, ` : ''}over your ${q.maxPrice})`
  }
  return undefined
}

export type BoardResult = { query: BoardQuery; reads: ShopRead[]; ads: Listing[]; rejected: Array<{ title: string; site: string; why: string }>; checkedAt: number }

/** The ads that are the thing, private people's first when they were asked for, then by price (those with none last). */
export function sortAds(reads: ShopRead[], q: BoardQuery): { ads: Listing[]; rejected: BoardResult['rejected'] } {
  const ads: Listing[] = []
  const rejected: BoardResult['rejected'] = []
  for (const r of reads) {
    for (const l of r.listings) {
      const why = notTheAd(l, q)
      if (why) rejected.push({ title: l.title, site: l.site, why })
      else if (!ads.some((a) => a.url === l.url)) ads.push(l)
    }
  }
  const who = (l: Listing) => (q.ask.privateOnly ? (l.business === false ? 0 : l.business === undefined ? 1 : 2) : 0)
  const price = (l: Listing) => (l.price ? usd(l.price, l.currency) : Infinity)
  ads.sort((a, b) => who(a) - who(b) || Number(!titleNames(a, q)) - Number(!titleNames(b, q)) || price(a) - price(b))
  return { ads, rejected }
}

/** The ad's own title names the thing (not only the board's heading: «Аренда авто с водителем» under «…,Минивэн»). */
export function titleNames(l: Listing, q: Pick<BoardQuery, 'product' | 'names'>): boolean {
  const title = low(l.title)
  return thingStems(q).some((s) => hasStem(title, s))
}

/** Every board of the country, two at a time, with the query typed into its own search. */
/** A board's search page for the query: its town from the request where it has its own (Craigslist), its services part for a job. */
export function boardUrl(s: Shop, q: Pick<BoardQuery, 'product' | 'city' | 'text' | 'service'> & { ask?: BoardAsk }): string {
  const city = s.cityOf ? s.cityOf(q.text) : q.city
  return q.service && s.services ? s.services(q.product, city) : q.ask?.privateOnly && s.owners ? s.owners(q.product, city) : s.search(q.product, city)
}

export async function searchBoards(deps: BrowseDeps, q: BoardQuery, boards: Shop[] = boardsFor(q.country, q.text), parallel = 2): Promise<BoardResult> {
  const reads: ShopRead[] = []
  const queue = [...boards]
  await Promise.all(
    Array.from({ length: Math.min(parallel, queue.length) }, async () => {
      for (let s = queue.shift(); s; s = queue.shift()) {
        if (deps.signal?.aborted) return
        reads.push(await readShop(deps, s, q, boardUrl(s, q)))
      }
    })
  )
  reads.sort((a, b) => boards.indexOf(a.shop) - boards.indexOf(b.shop))
  const { ads, rejected } = sortAds(reads, q)
  for (const x of rejected.slice(0, 12)) deps.trace.add('rejected', `${x.title.slice(0, 80)}: ${x.why}`, x.site)
  return { query: q, reads, ads, rejected, checkedAt: deps.now() }
}

/** The ads as results: each with its board, heading, who placed it, its price and the ad's own link. */
export function boardResults(r: BoardResult, lang: 'en' | 'ru') {
  const ru = lang === 'ru'
  const priv = r.query.ask.privateOnly
  return r.ads.slice(0, 40).map((x, i) => {
    const who = x.business === true ? (ru ? 'компания или ИП' : 'a company or sole trader') : x.business === false ? (ru ? 'частное лицо' : 'a private person') : ''
    // a company's ad where private people were asked for: still shown (on Kufar every rental is a company's or a sole
    // trader's), but below a good result: it does not meet «от частных лиц», and 27 of them filling a limit of 25 ended
    // the search in 2 minutes before any web search for private ads (real-app run 01-01); only the heading naming the
    // thing: ranked after those whose title does
    const company = priv && x.business === true
    const fit = company ? Math.max(40, 58 - Math.floor(i / 3)) : Math.max(60, 85 - i - (titleNames(x, r.query) ? 0 : 8))
    return {
      key: `board:${x.url}`,
      name: x.title,
      what: [x.site, x.filed, who].filter(Boolean).join(' · '),
      location: x.location ?? '',
      fit,
      why: '',
      url: x.url,
      facts: x.price !== undefined ? [{ label: ru ? 'цена' : 'price', value: money(x.price, x.currency) }] : [],
      ...(x.business === undefined ? {} : { seller: x.business ? ('business' as const) : ('private' as const) }),
    }
  })
}

/** The language the boards' search boxes take. */
export function boardLanguage(country: ShopCountry, boards: Shop[] = []): string {
  return boards.find((b) => b.lang)?.lang ?? (country === 'BY' || country === 'RU' ? 'Russian' : 'English')
}
