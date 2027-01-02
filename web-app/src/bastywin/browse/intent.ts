import type { Prompt } from '../agents/leads/prompts'
import { parseDates } from './dates'
import { KIWI_PLACES, kiwiPlace, type KiwiPlace, type Trip } from './recipes/kiwi'
import { cityOf, subjectOf, wantsExam, type TutorQuery } from './recipes/tutors'
import type { BuyQuery } from './recipes/shops'
import { ruTown, SHOPS, type ShopCountry } from './recipes/shops.data'

/**
 * What a request asks the browsing agent to do, read mostly by code. The small local model is asked only one short
 * JSON question when code cannot find the places of a trip (a city that is not in our table).
 */

export type Lang = 'en' | 'ru'
export type Llm = (p: Prompt) => Promise<unknown>

export type BrowseIntent =
  | { kind: 'flights'; trip: Trip; lang: Lang }
  | { kind: 'tutors'; query: TutorQuery; lang: Lang }
  /**
   * Buying: once (the cheapest now, from every shop on the list), or a task over days: "watch" reports the lowest
   * price and its change every day, "keep" reports only the listings that are new since the last check.
   */
  | { kind: 'buy'; query: BuyQuery; lang: Lang; mode: 'once' | 'watch' | 'keep'; days?: number }
  /** A named site: its contacts page is found and read (phones, e-mails, messengers, address, contact form, reviews). */
  | { kind: 'site'; url: string; lang: Lang }
  /** Something is missing; the answer is this one question. */
  | { kind: 'ask'; question: string; lang: Lang }

export const langOf = (text: string): Lang => (/[а-яё]/i.test(text) ? 'ru' : 'en')

const FLIGHT_WORDS = /\b(flights?|fly|flying|airfares?|plane|air tickets?)\b|авиа|перел[её]т|(?<!\p{L})рейс|самол[её]т/iu
/** "tickets" / "билеты" alone is a flight only between two places ("билеты из Минска в Стамбул", not "в театр"). */
const TICKET_WORDS = /\btickets?\b|(?<!\p{L})билет/iu
const TUTOR_WORDS = /репетитор|\btutors?\b|\btutoring\b/i
const BUY_WORDS = /(?<!\p{L})(купить|куплю|покупк\p{L}*|дешев\p{L}*|дёшев\p{L}*|недорог\p{L}*|подешевле|за ценой|цен[аыуе] на|где дешевле|б\/у|продажа)(?!\p{L})|\b(buy|cheap|cheapest|cheaper|price of|prices? for|for sale|second[- ]hand|bargain)\b/iu

const CONTACT_WORDS = /(?<!\p{L})(контакт\p{L}*|телефон\p{L}*|почт[аыуе]|e-?mail|связаться|связи|написать|адрес\p{L}*|отзыв\p{L}*)(?!\p{L})|\b(contacts?|phones?|e-?mails?|reach|address|reviews?|get in touch)\b/iu
const TLD = 'by|ru|com|net|org|de|pl|eu|io|me|info|biz|shop|store|online|su|ua|kz|uk|it|fr|es|nl|at|ch|cz|lt|lv|ee|us|co|app|dev'

/** The site a request names ("контакты 21vek.by", "https://example.com/about"), as a full address; e-mails are not sites. */
export function siteOf(text: string): string | undefined {
  const m = new RegExp(String.raw`https?:\/\/[^\s)>\]"'«»]+|(?<![@\w.-])(?:[a-z0-9-]+\.)+(?:${TLD})(?![\w-])(?:\/[^\s)>\]"'«»]*)?`, 'i').exec(text)
  if (!m) return undefined
  const url = /^https?:/i.test(m[0]) ? m[0] : `https://${m[0]}`
  try {
    return new URL(url.replace(/[.,;:!?]+$/, '')).href
  } catch {
    return undefined
  }
}

/** The kind of request, by its words only (no model). */
export function kindOf(text: string): 'flights' | 'tutors' | 'buy' | 'site' | undefined {
  if (TUTOR_WORDS.test(text)) return 'tutors'
  if (FLIGHT_WORDS.test(text)) return 'flights'
  if (TICKET_WORDS.test(text) && (splitPlaces(text) || /(?:from|из)\s+\p{Lu}\p{L}+[^.]{0,40}?\s(?:to|в|во)\s+\p{Lu}/u.test(text))) return 'flights'
  if (siteOf(text) && CONTACT_WORDS.test(text)) return 'site'
  if (BUY_WORDS.test(text)) return 'buy'
  return undefined
}

/** "ищи неделю", "следи 3 дня", "for 5 days", "a week" -> days. */
export function daysOf(text: string): number | undefined {
  const t = norm(text)
  if (/(?<!\p{L})(неделю|недели)(?!\p{L})|\b(a|one|for a) week\b/u.test(t)) return 7
  const m = /(?<!\p{L})(?:на\s+|в течение\s+|for\s+)?(\d+|один|два|две|три|четыре|пять|шесть|семь|one|two|three|four|five|six|seven|ten|десять)\s+(?:дн\p{L}*|день|days?|суток)(?!\p{L})/u.exec(t)
  if (!m) return undefined
  const words: Record<string, number> = { один: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, десять: 10, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10 }
  const n = /^\d+$/.test(m[1]) ? Number(m[1]) : words[m[1]]
  return n && n > 0 && n <= 30 ? n : undefined
}

const COMMAND = /(?<!\p{L})(найди|найти|поищи|ищу|ищи|хочу|купить|куплю|где|можно|мне|пожалуйста|следи|последи|отслеживай|за ценой|ценой|цену|цены|на|и|скажи|сообщи|дешевле|подешевле|очень|дешево|дёшево|недорого|самый|самые|дешевый|дешевая|дешевое|дешевые|лучше|в|во|для|с|find|me|please|buy|cheap|cheapest|cheaper|watch|track|the|a|an|price|prices|of|for|and|tell|where|is|it|in|keep|looking|search|look|days?|week|неделю|недели|дн\p{L}*|день|суток)(?!\p{L})/giu

/** The thing to type into a shop's search box, by code: the request without its command words, cities and times. */
export function productOf(text: string): string {
  let t = norm(text).replace(/[,.!?;:«»"()]/g, ' ')
  for (const c of Object.values({ ...CITY_WORDS })) t = t.replace(c, ' ')
  // "3 дня", "for 5 days", "under 200 €": times and budgets are not the thing
  t = t.replace(/(?<!\p{L})(\d+|один|два|две|три|четыре|пять|шесть|семь|десять|one|two|three|four|five|six|seven|ten)\s+(дн\p{L}*|день|суток|days?|weeks?|недел\p{L}*)(?!\p{L})/gu, ' ')
  t = t.replace(/(?<!\p{L})(до|не дороже|under|below|max|up to)\s*\d[\d\s]*(€|\$|eur\p{L}*|евро|руб\p{L}*|р\.|br|byn|usd|долл\p{L}*)?/gu, ' ')
  t = t.replace(COMMAND, ' ')
  return t.replace(/\s+/g, ' ').trim()
}

/** City names (in any case) removed from the product words. */
const CITY_WORDS = {
  minsk: /(?<!\p{L})минск\p{L}*|\bminsk\b/giu,
  moscow: /(?<!\p{L})москв\p{L}*|\bmoscow\b/giu,
  spb: /(?<!\p{L})(санкт-)?петербург\p{L}*|(?<!\p{L})питер\p{L}*/giu,
  other: /(?<!\p{L})(гомел|брест|гродн|витебск|могил[её]в|казан|екатеринбург|новосибирск)\p{L}*/giu,
}

const BUY_SCHEMA = {
  type: 'object',
  properties: { buying: { type: 'boolean' }, product: { type: 'string' }, maxPrice: { type: ['number', 'null'] } },
  required: ['buying', 'product', 'maxPrice'],
  additionalProperties: false,
}

/** The one model question for a purchase: is it one, and what to type into a shop's search box. */
export function buyPrompt(text: string): Prompt {
  return {
    system:
      'You read a request to a shopping assistant. "buying": true only if the person wants to buy something or find its price. ' +
      '"product": the thing itself as a short shop search query in the language of the request (brand, model, kind; no city, no dates, no words like cheap), ' +
      'for example "велосипед", "airpods pro 2", "iPhone 15 128GB". "maxPrice": the highest price they named, else null.',
    user: text.slice(0, 600),
    schema: BUY_SCHEMA,
    maxTokens: 120,
    temperature: 0,
  }
}

/** Great Britain named, or one of its larger towns. */
const GB_PLACE =
  /(?<!\p{L})(uk|u\.k\.|united kingdom|great britain|britain|england|scotland|wales|northern ireland|london|manchester|birmingham|leeds|glasgow|liverpool|edinburgh|bristol|sheffield|cardiff|belfast|newcastle|nottingham|leicester|southampton|brighton|coventry|bradford|aberdeen|portsmouth|plymouth|swansea|dundee)(?!\p{L})/iu

/** The country whose shop list to use: the city named, else the computer's own place (time zone), else by language. */
export function shopCountry(text: string, home?: ShopCountry): ShopCountry {
  const c = cityOf(text)
  if (c) return c.country
  if (/(?<!\p{L})(беларус|белорус|рб)(?!\p{L})/iu.test(text)) return 'BY'
  // a Russian town beyond the six of the tutors' list («в Самаре»): Russia's shops and boards, wherever the computer is
  if (ruTown(text)) return 'RU'
  if (/(?<!\p{L})(росси|рф)(?!\p{L})/iu.test(text)) return 'RU'
  // (it7 12-25 en-bike-week: «in Manchester, under £80» got the US list) a British place or a price in pounds
  if (GB_PLACE.test(text) || /£|(?<!\p{L})(gbp|pounds?)(?!\p{L})/iu.test(text)) return 'GB'
  if (/€|(?<!\p{L})(eur|euros?)(?!\p{L})/iu.test(text)) return 'EU'
  // a German or Polish place or word: the EU list, whose boards are gated by it (Kleinanzeigen, OLX)
  if (SHOPS.some((s) => s.country === 'EU' && s.where?.text.test(text))) return 'EU'
  if (home) return home
  return langOf(text) === 'ru' ? 'RU' : 'US'
}

/** Where this computer is, by its time zone (no address is looked up). */
export function homeCountry(tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''): ShopCountry | undefined {
  if (/Minsk/.test(tz)) return 'BY'
  if (/Moscow|Kaliningrad|Samara|Yekaterinburg|Omsk|Novosibirsk|Krasnoyarsk|Irkutsk|Yakutsk|Vladivostok|Magadan|Kamchatka|Volgograd|Saratov|Ulyanovsk|Astrakhan|Kirov/.test(tz)) return 'RU'
  if (/^America\//.test(tz)) return 'US'
  if (/^Europe\/(London|Belfast)$/.test(tz)) return 'GB'
  if (/^Europe\//.test(tz)) return 'EU'
  return undefined
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е')

type Mention = { at: number; end: number; place: KiwiPlace }

/** Places from our table named in the text ("Dubrovnik", "Дубровника", "TIV"), in order. */
export function placesIn(text: string): Mention[] {
  const t = norm(text)
  const out: Mention[] = []
  for (const p of KIWI_PLACES) {
    const names = [p.name, p.ru].map(norm)
    for (const n of names) {
      // Russian cases change the ending: match the stem (all but the last 1-2 letters) followed by letters
      const stem = /[а-я]/.test(n) && n.length >= 4 && /[аяоеиыь]$/.test(n) ? n.slice(0, -1) : n
      const re = new RegExp(`(?<!\\p{L})${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\p{L}{0,3}(?!\\p{L})`, 'gu')
      for (const m of t.matchAll(re)) out.push({ at: m.index ?? 0, end: (m.index ?? 0) + m[0].length, place: p })
    }
    for (const c of p.codes) {
      for (const m of text.matchAll(new RegExp(`(?<![A-Za-z])${c}(?![A-Za-z])`, 'g'))) out.push({ at: m.index ?? 0, end: (m.index ?? 0) + 3, place: p })
    }
  }
  out.sort((a, b) => a.at - b.at || b.end - a.end)
  // one mention per spot, and Milan's codes (MXP, BGY) count as Milan
  return out.filter((m, i) => !out.slice(0, i).some((o) => m.at < o.end && o.at < m.end))
}

const TO_MARK = /(?<!\p{L})(to|into|towards|в|во|до|на)(?!\p{L})|→|->|—|–|\s-\s/u
const OR_MARK = /(?<!\p{L})(or|and|или|либо|и)(?!\p{L})|,|\//u

/** "from A or B to C" / "из A или B в C": places before the first "to" are where from, the rest where to. */
export function splitPlaces(text: string): { from: KiwiPlace[]; to: KiwiPlace[] } | undefined {
  const ms = placesIn(text)
  if (ms.length < 2) return undefined
  const groups: KiwiPlace[][] = [[ms[0].place]]
  for (let i = 1; i < ms.length; i++) {
    const between = norm(text.slice(ms[i - 1].end, ms[i].at))
    if (TO_MARK.test(between) && !(OR_MARK.test(between) && groups.length > 1)) groups.push([ms[i].place])
    else groups[groups.length - 1].push(ms[i].place)
  }
  if (groups.length < 2) return undefined
  const uniq = (xs: KiwiPlace[]) => xs.filter((x, i) => xs.findIndex((y) => y.slug === x.slug) === i)
  return { from: uniq(groups[0]), to: uniq(groups[1]) }
}

/** "max 5 h each way", "не дольше 5 часов", "under 5 hours", "до 4,5 ч" -> minutes. */
export function maxFlightMinutes(text: string): number | undefined {
  const t = norm(text)
  const n = String.raw`(\d+(?:[.,]\d+)?)`
  const unit = String.raw`\s*(?:h|hrs?|hours?|ч|час\p{L}*)(?!\p{L})`
  const res = [
    new RegExp(String.raw`(?:max(?:imum)?|up to|under|less than|no more than|at most|within|не\s+(?:более|больше|дольше)|до|максимум|макс\.?)\s*${n}${unit}`, 'u'),
    new RegExp(String.raw`${n}${unit}\s*(?:max(?:imum)?|максимум|or less|или меньше)`, 'u'),
    new RegExp(String.raw`(?:≤|<=|<)\s*${n}${unit}`, 'u'),
  ]
  for (const re of res) {
    const m = re.exec(t)
    if (m) return Math.round(Number(m[1].replace(',', '.')) * 60)
  }
  return undefined
}

/** "under 200 €", "до 200 евро", "budget $300", "не дороже 150 eur", «до 100 р в сутки» -> { value, currency }. */
export function maxPriceOf(text: string): { value: number; currency: string } | undefined {
  const t = norm(text)
  const cur = String.raw`(€|eur\p{L}*|euro\p{L}*|евро|\$|usd|dollars?|доллар\p{L}*|byn|br(?!\p{L})|руб\p{L}*|₽|rub|р(?!\p{L})\.?)`
  // thousands apart by a comma, a dot or a space ("$9,000", "1.500 €", "1 500 р") before a plain number
  const n = String.raw`(\d{1,3}(?:[.,\s]\d{3})+(?:[.,]\d{1,2})?(?!\d)|\d[\d\s]{0,6}(?:[.,]\d+)?)`
  const lead = String.raw`(?:under|below|less than|max(?:imum)?|up to|no more than|at most|budget(?: of| is)?|до|не\s+дороже|дешевле|бюджет\p{L}*|максимум|в пределах)\s*`
  const m = new RegExp(lead + n + String.raw`\s*` + cur, 'u').exec(t) ?? new RegExp(lead + cur + String.raw`\s*` + n, 'u').exec(t)
  if (!m) return undefined
  const [a, b] = /\d/.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]]
  // (run 11b 01-01: "under $9,000" was 9, and an $850 camping kit was "over your 9")
  const x = a.replace(/\s/g, '')
  const th = /^(\d{1,3}(?:[.,]\d{3})+)(?:[.,](\d{1,2}))?$/.exec(x)
  const value = th ? Number(th[1].replace(/[.,]/g, '') + (th[2] ? `.${th[2]}` : '')) : Number(x.replace(',', '.'))
  const c = /€|eur|евро/.test(b) ? 'eur' : /\$|usd|doll|долл/.test(b) ? 'usd' : /byn|br/.test(b) ? 'byn' : 'rub'
  return value > 0 ? { value, currency: c } : undefined
}

const PLACE_SCHEMA = {
  type: 'object',
  properties: {
    from: { type: 'array', items: { type: 'object', properties: { city: { type: 'string' }, country: { type: 'string' } }, required: ['city', 'country'], additionalProperties: false }, maxItems: 4 },
    to: { type: 'array', items: { type: 'object', properties: { city: { type: 'string' }, country: { type: 'string' } }, required: ['city', 'country'], additionalProperties: false }, maxItems: 4 },
  },
  required: ['from', 'to'],
  additionalProperties: false,
}

/** The one model question: where from and where to, as English city and country names. */
export function placesPrompt(text: string): Prompt {
  return {
    system:
      'You read a travel request. Return the departure cities ("from") and destination cities ("to") the person named, ' +
      'in English, each with its country in English (for example {"city":"Tivat","country":"Montenegro"}). ' +
      'Several cities joined by "or" all go in the same list. Do not add cities that are not in the request.',
    user: text.slice(0, 600),
    schema: PLACE_SCHEMA,
    maxTokens: 200,
    temperature: 0,
  }
}

function asked(lang: Lang, ru: string, en: string): BrowseIntent {
  return { kind: 'ask', question: lang === 'ru' ? ru : en, lang }
}

/** Reads a request into what to browse, or undefined when it is not a request the browsing agent handles. */
export async function readIntent(text: string, today = new Date(), llm?: Llm, home?: ShopCountry): Promise<BrowseIntent | undefined> {
  const kind = kindOf(text)
  const lang = langOf(text)
  if (kind === 'buy') {
    let product = productOf(text)
    let maxPrice = maxPriceOf(text)?.value
    if (llm) {
      try {
        const a = (await llm(buyPrompt(text))) as { buying?: boolean; product?: string; maxPrice?: number | null }
        if (a.buying === false) return undefined
        if (a.product?.trim()) product = a.product.trim().slice(0, 80)
        if (!maxPrice && a.maxPrice && a.maxPrice > 0) maxPrice = a.maxPrice
      } catch {
        // no model: the words by code
      }
    }
    if (!product) return asked(lang, 'Что именно найти? Напишите вещь или модель.', 'What exactly should I look for? Name the thing or the model.')
    const country = shopCountry(text, home)
    const city = cityOf(text)?.key
    const days = daysOf(text)
    const watch = /(?<!\p{L})(следи|последи|отслеживай|мониторь)|\b(watch|track|monitor)\b/iu.test(text)
    return { kind: 'buy', lang, mode: days ? (watch ? 'watch' : 'keep') : 'once', days, query: { product, country, city, maxPrice, text } }
  }
  if (kind === 'site') return { kind: 'site', lang, url: siteOf(text)! }
  if (kind === 'tutors') {
    const c = cityOf(text)
    if (!c) return asked(lang, 'В каком городе искать репетитора (Минск, Гомель, Москва…)?', 'Which city should I look for a tutor in?')
    return { kind: 'tutors', lang, query: { text, country: c.country, city: c.key, subject: subjectOf(text), exam: wantsExam(text) } }
  }
  if (kind !== 'flights') return undefined
  const d = parseDates(text, today)
  let places = splitPlaces(text)
  if (!places && llm) {
    try {
      const a = (await llm(placesPrompt(text))) as { from?: Array<{ city: string; country: string }>; to?: Array<{ city: string; country: string }> }
      const conv = (xs?: Array<{ city: string; country: string }>) => (xs ?? []).filter((x) => x?.city).map((x) => kiwiPlace(x.city, x.country))
      const from = conv(a.from)
      const to = conv(a.to)
      if (from.length && to.length) places = { from, to }
    } catch {
      // model not available: ask the person instead
    }
  }
  if (!places) return asked(lang, 'Откуда и куда лететь? Напишите города, например «из Тивата в Милан».', 'Where from and where to? Name the cities, for example "Tivat to Milan".')
  if (!d.out) return asked(lang, 'На какую дату вылет (и когда обратно)?', 'Which day do you fly out (and when back)?')
  const price = maxPriceOf(text)
  const oneWay = /one[- ]way|в одну сторону|без обратного/i.test(text)
  return {
    kind: 'flights',
    lang,
    trip: {
      from: places.from,
      to: places.to,
      out: d.out,
      back: oneWay ? undefined : d.back,
      maxMinutes: maxFlightMinutes(text),
      maxPrice: price?.value,
      // the budget's currency is the one Kiwi shows prices in, so the budget is compared like for like
      currency: price?.currency ?? 'eur',
      nearby: true,
    },
  }
}
