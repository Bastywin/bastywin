import { citiesOf, isCountry, isPlace, searchPlaces } from '../leads/places'
import type { Prompt } from '../leads/prompts'
import type { Brief, Hit, Lead, Profile } from '../leads/types'
import { dayText, namedTokens, requestChecks, requestTrip, serviceKind, withChecks } from './conditions'
import type { Checks } from './conditions'
import { boardAsk } from '../../browse/recipes/boards'
import { KIDS_ONLY } from '../../browse/recipes/shops'

/**
 * Long search ("Create a task" under a chat answer, owner 12-22): prompts for any kind of search, not only buyers:
 * tutors, suppliers, flats, tickets, doctors. Written for small local models (Gemma 4 E2B): one short job per call,
 * a fixed JSON form (llama.cpp turns it into a grammar), trimmed input. The plan is kept in the run's `profile`
 * (offer = goal, segments = kinds of results, areas = places, keywords = words people use, triggers = nice to have).
 */

const str = { type: 'string' }
const strs = (maxItems: number) => ({ type: 'array', items: str, maxItems })
const obj = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

export const isRu = (s: string) => /[А-Яа-яЁё]/.test(s)

const SAME_LANGUAGE = 'Write in the same language as the request.'
const MUST_RULE =
  'yes when the page says it; no ONLY when the page clearly says otherwise (another city, another date, a price ' +
  'above the limit); unknown when the page does not say.'

export function planPrompt(brief: Brief): Prompt {
  const parts = [`Request: ${brief.description.trim()}`]
  if (brief.context?.trim()) {
    parts.push(
      `Said before in the chat (only to fill in a place, budget or date the request leaves out, and only when it is ` +
        `about the same thing; the request decides what to look for):\n${brief.context.trim().slice(0, 1500)}`
    )
  }
  if (brief.area?.trim()) parts.push(`Place: ${brief.area.trim()}`)
  return {
    system:
      'You plan a long web search for a person. From their request, work out exactly what to look for.\n' +
      'goal: what the person wants, one short line.\n' +
      'item: what ONE result is, 1-4 words ("math tutor", "flight", "flat for rent", "plumber", "supplier of olive oil").\n' +
      'kinds: 2-5 kinds of good results, most promising first ("private math tutor", "math olympiad school").\n' +
      'must: 0-5 conditions every result must meet, short, ONLY from the request (place, budget, level, dates, size). ' +
      'Never invent conditions.\n' +
      'nice: 0-4 things that make a result better.\n' +
      'places: PLACES only (cities, regions or countries) where results must be; empty when the place does not ' +
      'matter (online, delivery).\n' +
      'fields: 1-4 facts to note for every result that the person will compare (price, rating, experience, dates, ' +
      'schedule, delivery).\n' +
      'words: 3-8 words or phrases people type when they look for this, in the language of the place.\n' +
      'languages: ISO codes to search in (the request\'s language and the place\'s language).\n' +
      'resultKind: business = companies, shops, schools, services; person = individual people (tutors, doctors, ' +
      'freelancers); offer = offers or listings (tickets, flats, cars, products); any = a mix.\n' +
      SAME_LANGUAGE,
    user: parts.join('\n\n'),
    schema: obj({
      goal: str,
      item: str,
      kinds: strs(5),
      must: strs(5),
      nice: strs(4),
      places: strs(6),
      fields: strs(4),
      words: strs(8),
      languages: strs(3),
      resultKind: { type: 'string', enum: ['business', 'person', 'offer', 'any'] },
    }),
    maxTokens: 600,
  }
}

const list = (v: unknown, max = 8) =>
  Array.isArray(v) ? [...new Set(v.map(String).map((s) => s.trim()).filter(Boolean))].slice(0, max) : []

const stem5 = (w: string) => w.toLowerCase().slice(0, 5)
const condWords = (s: string) => s.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 || /^\d+$/.test(w))

const LIMIT = /\b(?:under|below|less|up to|at most|max|cheaper|over|above|more than|at least|min|newer|older|or later|or earlier)\b|[<>≤≥]|(?:^|[^а-яё])(?:до|дешевле|дороже|не более|не больше|меньше|ниже|выше|больше|от|минимум|максимум|новее|старше|не старше)(?:$|[^а-яё])/i

/**
 * An offer is first of all the thing itself: without it as a condition a list of cars passed a Polestar and a
 * Nissan as "a used Toyota RAV4" (the task test set). The item goes first unless a condition already names it.
 */
export function offerMust(item: string, must: string[], description?: string, places: string[] = [], keep: string[] = []): string[] {
  const words = condWords(item).map(stem5)
  if (!words.length) return must
  // a kind of thing ("flight", "билет") is what every page searched for is about; as a condition the small model said
  // "no" to real flights (owner 12-24: Dubrovnik-Zagreb on Kayak skipped 9 times as "not flight"). Only a brand, a
  // model or a size the request names ("Toyota RAV4", "205/55 R16") is a condition.
  if (description !== undefined && !specificItem(item, description, places)) {
    // and a condition that only says the kind ("flight" in the plan's own list) goes too
    // the same words as the kind, no more and no fewer ("one-way" stays for "one-way flight")
    return must.filter((m) => {
      // a condition code checks stays (phone runs 9-10 12-30: the item «поезд» took «поездом» with it, the way was
      // no condition, and «билеты на поезд … на эту пятницу» was answered with Победа and Аэрофлот flights)
      if (keep.includes(m)) return true
      const ws = condWords(m).map(stem5)
      return !(ws.length && ws.every((w) => words.includes(w)) && words.every((w) => ws.includes(w)))
    })
  }
  const named = must.some((m) => {
    const have = new Set(condWords(m).map(stem5))
    return words.filter((w) => have.has(w)).length * 2 >= words.length
  })
  return named ? must : [item, ...must].slice(0, 5)
}

/**
 * A sort of the thing the request names and the plan's own searches leave out ("зимние" of "зимние шины", searched as
 * «б/у шины», «продажа шин»): a condition, or an all-season tyre "meets every condition" (it12 12-27 ru-winter-tyres:
 * the conditions were only "205/55 R16, комплект из 4 штук"). Russian adjectives only, as the request writes them; a
 * word of price or state ("недорогой", "новый") is a wish, and an English "used" is no must.
 */
const ADJ_RU = /^[а-яё]{4,}(?:ые|ие|ый|ий|ой|ая|яя|ое|ее|ую|юю|ых|их)$/u
const WISH_RU = /^(?:нов|недорог|дешев|дешёв|подерж|бюджет|хорош|лучш|качеств|люб|нужн|прост|обычн|удобн|надежн|надёжн|красив|отличн)/u
export function withSort(item: string, must: string[], searches: string[], description: string): string[] {
  const words = item.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length < 2) return must
  const desc = description.toLowerCase()
  const said = must.join(' ').toLowerCase()
  const add = words.filter(
    (w) =>
      ADJ_RU.test(w) &&
      !WISH_RU.test(w) &&
      // a child's of a thing only ever a child's («детская коляска»: run 13b 01-02, every stroller "not детскую")
      !(/^(?:детск|подростк)/u.test(w) && KIDS_ONLY.test(item)) &&
      desc.includes(w.slice(0, Math.max(4, w.length - 3))) &&
      !said.includes(stem5(w)) &&
      searches.some((q) => {
        const low = q.toLowerCase()
        return !low.includes(stem5(w)) && words.some((o) => o !== w && low.includes(stem5(o)))
      })
  )
  return add.length ? [...add, ...must].slice(0, 5) : must
}

/**
 * A firm or a person is not checked for the kind it was found as: "olive oil" among the conditions of olive-oil
 * suppliers was left "unknown" on every producer by the small model (it8 12-25: none met every condition). A
 * condition whose words are all the item's, naming no brand, model or size, goes.
 */
export function kindOnly(item: string, must: string[], description: string, places: string[] = [], keep: string[] = []): string[] {
  const words = condWords(item).map(stem5)
  if (!words.length) return must
  return must.filter((m) => {
    // a condition code checks stays, even in the item's words (it13 12-27 en-bike-week: "adult" of "used adult
    // bicycle" was dropped, and a "Pink Kids 20 inch bike" met every condition)
    if (keep.includes(m)) return true
    const ws = condWords(m).map(stem5)
    return !(ws.length && ws.every((w) => words.includes(w)) && !namedTokens(m, description, places).length)
  })
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The item names a particular thing the request names: a number or size ("205/55 R16"), a brand or model written with
 * a capital ("used Toyota RAV4"; the request's first word aside, places aside), or Latin letters in a Russian request.
 */
export function specificItem(item: string, description: string, places: string[] = []): boolean {
  if (/\d/.test(item)) return true
  const placeStems = new Set(places.flatMap(condWords).map(stem5))
  const desc = description.replace(/^\s*\S+/, ' ')
  return condWords(item).some((w) => {
    if (placeStems.has(stem5(w))) return false
    const m = desc.match(new RegExp(`(?<![\\p{L}])${escapeRe(w)}`, 'iu'))
    if (!m) return false
    return /^[A-ZА-ЯЁ]/.test(m[0]) || (isRu(description) && /^[A-Za-z]/.test(m[0]))
  })
}

const DATE =
  /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?\b|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\d{1,2}\s*(?:январ|феврал|март|апрел|ма[йяе]|июн|июл|август|сентябр|октябр|ноябр|декабр)|\b\d{1,2}[./]\d{1,2}(?:[./]\d{2,4})?\b/i

/**
 * A date condition ("January 10", "10 января", "10.01"). An offer that differs only in the date is kept, marked and
 * ranked lower: fare pages a text reader can open show prices for sample dates (the task test set: 99 New York to
 * Miami fares skipped as "not January 10", the watch kept 4), and a fare on another date still tells the price level.
 */
// a day named only by a word: «на эту пятницу», «суббота», "next Saturday", «завтра» (phone run 9 12-30: «Отправление 1
// января … 00:20» on tutu.ru was skipped as «not на эту пятницу», the model's word, beside the code's «1 января»)
const DAY_WORD =
  /^(?:(?:на|в|во|к|this|next|on|by|for|the)\s+)?(?:(?:эт[уоа]|следующ\p{L}*|ближайш\p{L}*|this|next|coming)\s+)?(?:понедельник|вторник|сред[ауые]|четверг|пятниц[ауые]|суббот[ауые]|воскресень[еяю]|monday|tuesday|wednesday|thursday|friday|saturday|sunday|завтра|послезавтра|сегодня|tomorrow|today|day after tomorrow)$/iu

export function isDateCond(cond: string): boolean {
  return DATE.test(cond) || DAY_WORD.test(cond.trim().replace(/[.,;:!]+$/, ''))
}

/**
 * A wish, not a condition: "подешевле", "cheaper", "with good reviews" (no number). No single page can meet it, so as a
 * condition it dropped every result (the task test set: a Bosch dishwasher search kept 0 in 20 minutes). It ranks
 * results instead.
 */
const PREFER =
  /\b(?:cheap\w*|afford\w*|inexpensive|budget|low[- ]?cost|best|good|great|top|popular|reviews?|rated|rating)\b|недорог|дешев|дешёв|выгодн|бюджетн|лучш|хорош|отзыв|рейтинг|популярн/i
export function isPreference(cond: string): boolean {
  return PREFER.test(cond) && !/\d/.test(cond)
}

/**
 * A thing the request allows, not one it asks for: "можно б/у", "новые или б/у", "used is fine". As a condition every
 * new offer failed it (it5 12-24: a tyre search's plan had "б/у" as a must for "можно б/у"). It ranks results instead.
 */
export function allowedOnly(cond: string, description: string): boolean {
  const c = cond.trim()
  if (c.length < 2) return false
  const e = escapeRe(c)
  const t = description.replace(/\s+/g, ' ')
  return [
    `(?:можно|допустимо|допускается|не против|подойд[её]т|подойдут|сойд[её]т|or even)\\s+(?:и\\s+|даже\\s+)?${e}(?![\\p{L}])`,
    `(?:нов\\p{L}*|new)\\s+(?:или|or)\\s+${e}(?![\\p{L}])`,
    `(?<![\\p{L}])${e}\\s+(?:тоже\\s+|also\\s+)?(?:подойд|пойд[её]т|можно|устроит|норм|is fine|are fine|is ok|are ok|ok(?![\\p{L}])|okay|acceptable)`,
  ].some((r) => new RegExp(r, 'iu').test(t))
}

/**
 * A condition about the seller's service, not the thing: delivery, warranty, in stock. A list of goods
 * does not say it for each entry; the shop does, for all of them.
 */
const SERVICE = /deliver|shipping|warrant|in stock|доставк|гаранти|в наличии/i
export function isService(cond: string): boolean {
  return SERVICE.test(cond)
}
/** One-way: fare pages do not repeat it for each fare; a "no" stands when the text says round trip. */
const ONE_WAY = /one[- ]way|в одну сторону|в один конец|без обратного/i
const ROUND_TRIP = /round[- ]?trip|return (?:flight|ticket|fare)|туда[- ]и[- ]обратно|туда-обратно|с обратным/i
const NOT_SERVED = /\b(?:no|without|not)\s+(?:\w+\s+)?(?:deliver|shipping|warrant)|out of stock|без\s+(?:доставк|гаранти)|только самовывоз|нет в наличии|под заказ/i

/**
 * Brands and models a Russian request names in Latin letters ("посудомоечная машина Bosch"): the plan must keep them,
 * a small model dropped Bosch from the plan and then any dishwasher would do.
 */
export function latinNames(description: string, plan: string): string[] {
  if (!isRu(description)) return []
  const text = description.replace(/https?:\/\/\S+|\S+@\S+|www\.\S+/gi, ' ')
  const low = plan.toLowerCase()
  return [...new Set(text.match(/\b[A-Za-z][A-Za-z0-9-]*[A-Za-z0-9]\b/g) ?? [])].filter((w) => !low.includes(w.toLowerCase())).slice(0, 3)
}

/**
 * The person wants to buy something: results are offers with prices, whatever the plan says (the task test set: "a
 * used Toyota RAV4 under $22,000" was planned as "any result" and searched for car dealerships).
 */
const BUY = /\b(?:buy|buying|purchase|for sale)\b|\b(?:under|below|up to)\s*[$€£]\s?\d|[$€£]\s?\d[\d,.]*\s*(?:or less|max)|(?:^|[^а-яё])(?:куп(?:ить|лю|им|ит)|покупк|продаж|билет)/i
/**
 * "Где дешевле всего?", "the cheapest 55\" TV": asking for the lowest price is buying (it5 12-24: a tyre search with
 * "Где дешевле всего?" answered in prose and recommended a spare wheel). The cheapest way to get somewhere is a route,
 * planned as one.
 */
const CHEAPEST = /\b(?:cheapest|lowest price|best price)\b|дешевле\s+всего|где\s+(?:по)?дешевле|сам(?:ый|ая|ое|ые|ого|ую)\s+(?:деш[её]в|недорог|низк)|лучш[а-яё]*\s+цен/i
/**
 * A price limit written in words: "under 15000 dollars", "below 12k euros", "до 60 000 рублей", "до 1,5 млн руб"
 * (12-27 Forta live test: "a used Toyota RAV4 under 15000 dollars in Denver" was not a purchase, so the car itself
 * was no condition and a Subaru, a Jeep and a $40 dealer fee "met every condition"). A rate is no purchase ("a
 * tutor up to 2000 roubles an hour").
 */
const PRICE_LIMIT =
  /(?:\b(?:under|below|up to|less than|no more than|max(?:imum)?|within)\s+(?:[$€£]\s?)?\d[\d,.\s]*(?:k|thousand|grand)?\s*(?:dollars?|bucks|euros?|pounds?|usd|eur|gbp)\b|(?:^|[^а-яё])(?:до|дешевле|не дороже|меньше|в пределах)\s+\d[\d\s.,]*\s*(?:(?:тыс|млн|миллион)[а-яё.]*\s*)?(?:руб|₽|доллар|долл|евро|\$|€|тенге|₸))(?![^.!?\n]{0,16}(?:\bper\b|\ban? (?:hour|month|lesson|night)|\/\s?(?:hr|h|mo|час|мес)|в час|в месяц|за (?:час|урок|занятие|ночь|сутки)))/i

export function wantsToBuy(description: string): boolean {
  return BUY.test(description) || PRICE_LIMIT.test(description) || (CHEAPEST.test(description) && !requestTrip(description))
}

const PRICE_MARK = /₽|руб|\$\s?\d|€\s?\d|\d\s?(?:€|usd|eur|тенге|₸)/g

/**
 * The part of a page the model reads: pages read over Tor start with style sheets, login forms and menus, and the
 * first 2600 characters held no product and no price (the task test set: a Bosch dishwasher search read 27 shop pages
 * and kept 1). Style rules go; then the window with the most words of the plan and the most prices is read.
 */
export function focusText(text: string, words: string[], size: number): string {
  const clean = text.replace(/[^{}\n]{0,200}\{[^{}]{0,2000}\}/g, ' ').replace(/[ \t]{2,}/g, ' ')
  if (clean.length <= size) return clean
  const stems = [...new Set(words.flatMap(condWords).map(stem5))].filter((w) => w.length >= 3)
  const low = clean.toLowerCase()
  const step = Math.max(200, Math.floor(size / 4))
  let best = 0
  let bestScore = 0
  for (let at = 0; at < clean.length; at += step) {
    const w = low.slice(at, at + size)
    let score = Math.min(20, (w.match(PRICE_MARK) ?? []).length)
    for (const st of stems) score += Math.min(8, w.split(st).length - 1)
    // a tie keeps the earlier window: the top of a page names what it is about
    if (score > bestScore) {
      bestScore = score
      best = at
    }
    if (at + size >= clean.length) break
  }
  return clean.slice(best, best + size)
}

/** The words a page about what the plan looks for uses. */
export function planWords(p: Profile): string[] {
  return [p.item ?? '', ...p.segments, ...(p.must ?? []).filter((m) => !LIMIT.test(m)), ...p.keywords.slice(0, 3)]
}

/** Some word of the text is a word of the plan: what we look for, its kinds, conditions or words. */
export function aboutPlan(text: string, p: Profile): boolean {
  const words = condWords(text).map((w) => w.toLowerCase())
  const have = new Set(words.map(stem5))
  return planWords(p)
    .flatMap(condWords)
    .some((w) => {
      if (/^\d+$/.test(w)) return false
      const s = stem5(w)
      if (s.length >= 5) return have.has(s)
      // a four-letter word in its other forms: "bike" / "bikes", «шина» / «шины», "tyre" / "tyres" (it10 12-25)
      if (s.length < 4) return false
      const root = s.slice(0, 3)
      return words.some((t) => t.length <= 6 && t.startsWith(root) && /^\p{L}+$/u.test(t))
    })
}

/** A trip from one place to another: "из Москвы в Казань", "Москва — Казань", "from New York to Miami". */
const ROUTE = /\bfrom\b.+\bto\b|(?:^|\s)из\s.+\s(?:в|до)\s|\s[—–-]\s|→/i
export function isRoute(description: string): boolean {
  return ROUTE.test(description)
}

/** A condition that only names one of the places ("Казань", "в Казани", "Moscow"). */
export function placeOnly(cond: string, places: string[]): boolean {
  const have = new Set(places.flatMap(condWords).map(stem5))
  const ws = condWords(cond).filter((w) => !/^(the|and|для|или)$/i.test(w))
  return ws.length > 0 && ws.every((w) => have.has(stem5(w)))
}

/**
 * A "no" the text itself does not bear out: most words of the condition are in it ("10 января", "в одну сторону").
 * Small models say "no" when a page just does not repeat a condition; such a "no" counts as "unknown".
 */
export function doubtfulNo(cond: string, text: string, silentIsUnknown = false): boolean {
  // a "no" about a limit stands: "5000 rub per hour" shares words with "under 2000 rub per hour"
  if (LIMIT.test(cond)) return false
  // the seller's service is not said per entry: "no" only when the text says so ("без доставки")
  if (isService(cond)) return !NOT_SERVED.test(text)
  if (ONE_WAY.test(cond)) return !ROUND_TRIP.test(text)
  const ws = condWords(cond).map(stem5)
  const have = new Set(condWords(text).map(stem5))
  const found = ws.filter((w) => have.has(w)).length
  // A company's page that never mentions the condition does not say "no" to it (12-23 task test set: all 49
  // olive-oil producers read were skipped as "not cold-pressed, US": their pages say "extra virgin" and name no
  // market). Such a company is kept and ranked below those that say it; a date still has to be said.
  if (silentIsUnknown && found === 0 && !isDateCond(cond)) return true
  if (!ws.length) return false
  return found * 2 >= ws.length
}

/** The model's plan as the run keeps it; places are places only (a small model puts "online" or a field there). */
/**
 * A kind that names no kind ("компании", "сервисы", "транспорт", "services"): the 12-23 full run searched
 * "компании Москва" for cosmetics suppliers and got Rosneft and Lukoil. Such a kind is dropped; the thing is searched.
 */
const GENERIC_KIND =
  /^(?:компани[ияйю]|сервис(?:ы|а|ов)?|услуг[иа]?|организаци[ияй]|фирм[ыа]?|предприяти[яей]|бизнес[ы]?|варианты|способы|транспорт|companies|company|services?|businesses|business|firms?|organi[sz]ations?|providers?|options|ways|transport(?:ation)?)$/i

export function genericKind(k: string): boolean {
  return GENERIC_KIND.test(k.trim())
}

/**
 * A firm search's condition from the request's own "that …" clause when the plan gave none (it10 12-25: "suppliers
 * of cold-pressed olive oil in Spain that export in bulk to the US" came with no condition, and seven firms "met
 * every condition" with no word of the US). A request's ask is never lost to the small model's plan.
 */
export function firmMust(rk: unknown, must: string[], description: string): string[] {
  if (rk !== 'business') return must
  const m = description.match(/(?<![\p{L}])(?:that|who|which|которые|который|которая|что)\s+((?:[\p{L}\d'’-]+\s*){2,9})/iu)
  const clause = m?.[1].replace(/\s+/g, ' ').trim().replace(/[.,;:!?]+$/, '')
  if (!clause) return must
  if (!must.length) return [clause]
  // a condition the plan cut out of that clause is the clause (it15 12-30: "export" of "export in bulk to the US";
  // Aperoliva, exporting in bulk to the USA, was only "likely" while firms with no word of bulk or the US "met every
  // condition")
  const words = (t: string) => t.toLowerCase().match(/[\p{L}\d]+/gu) ?? []
  const own = new Set(words(clause))
  let taken = false
  return must.map((c) => {
    const w = words(c)
    if (taken || !w.length || new Set(w).size >= own.size || !w.every((x) => own.has(x))) return c
    taken = true
    return clause
  })
}

/** The conditions code checks itself (who it is for, a size, a count, a trip's time or way): never dropped as words of the item. */
export function coded(c: Checks): string[] {
  return [c.audience?.cond, c.quantity?.cond, c.duration?.cond, c.mode?.cond, ...(c.specs ?? []).map((sp) => sp.cond)].filter((x): x is string => Boolean(x))
}

export function asPlan(x: unknown, brief: Brief, today = new Date()): Profile {
  const o = (x ?? {}) as Record<string, unknown>
  const kinds = list(o.kinds, 5).filter((k) => !genericKind(k))
  const said = String(o.item ?? '').trim()
  // "транспорт" for a trip: the kinds are the thing ("поезд / автобус / самолёт")
  const item = (said && !genericKind(said) ? said : kinds.slice(0, 3).join(' / ')) || brief.description.trim().slice(0, 60)
  const rk = o.resultKind
  const asked = list(o.must, 5).filter((m) => !placeOnly(m, list(o.places, 6)))
  // "можно б/у" allows used ones: a wish like "подешевле", never a condition
  const allowed = (m: string) => allowedOnly(m, brief.description)
  const wishes = asked.filter((m) => isPreference(m) || allowed(m))
  const named = latinNames(brief.description, `${item} ${asked.join(' ')}`)
  const places = list(o.places, 6).filter((a) => isPlace(a) && !/^(online|anywhere|везде|онлайн|интернет)$/i.test(a) && !/^(?:any|любо)/i.test(a))
  const named0 = [...(named.length ? [named.join(' ')] : []), ...asked.filter((m) => !isPreference(m) && !allowed(m))]
  const checks = requestChecks(brief.description, named0, item, places, allowed, today)
  // who a thing is for is a condition of a purchase ("взрослый велосипед"), not of a tutor "для ребёнка"
  if (checks.audience && rk !== 'offer' && !brief.watch && !wantsToBuy(brief.description)) delete checks.audience
  const conds = withChecks(named0, checks, isDateCond)
  return {
    offer: String(o.goal ?? '').trim() || brief.description.trim().slice(0, 160),
    sellerWords: [],
    summary: item,
    buyerKind: rk === 'person' ? 'person' : rk === 'business' ? 'business' : 'both',
    segments: kinds.length ? kinds : [item],
    roles: [],
    triggers: [...wishes, ...list(o.nice, 4)].slice(0, 4),
    areas: places,
    languages: list(o.languages, 3),
    keywords: list(o.words, 8),
    exclude: [],
    item,
    // a place is already a place of the plan (scored apart): as a condition a small model answers "no" for any
    // page that does not repeat it (the task test set: Pobeda's own Moscow-Kazan page was "not Москва, Казань")
    // a wish ranks results instead ("подешевле"); a brand the request names stays ("Bosch")
    // a price limit and dates are checked by code (conditions.ts); the dates are one range, not two dates
    must: firmMust(rk, kindOnly(rk === 'offer' ? '' : item, offerMust(rk === 'offer' ? item : '', conds.slice(0, 6), brief.description, places, coded(checks)), brief.description, places, coded(checks)), brief.description),
    fields: list(o.fields, 4),
    resultKind: rk === 'business' || rk === 'person' || rk === 'offer' ? rk : 'any',
    ...(Object.keys(checks).length ? { checks } : {}),
  }
}

/** The plan in a few lines, for the prompts that judge results. */
export function planLines(p: Profile): string {
  const out = [`Looking for: ${p.offer}`, `One result is: ${p.item}`]
  const trip = p.checks?.trip
  if (trip) out.push(`Trip: from ${trip.from.join(' or ')} to ${trip.to.length ? trip.to.join(' or ') : 'anywhere'}`)
  // a return trip: fares home count too (it7 12-25: they were judged the wrong way)
  if (trip && p.checks?.back) out.push(`And back: from ${trip.to.join(' or ')} to ${trip.from.join(' or ')} on ${p.checks.back.text} (fares home are results too)`)
  else if (p.areas.length) out.push(`Places: ${p.areas.join('; ')}`)
  if (p.must?.length) out.push(`Must: ${p.must.join('; ')}`)
  return out.join('\n')
}

function kindLines(p: Profile): string {
  return p.segments.map((s, i) => `${i + 1}. ${s}`).join('\n')
}

export function triagePrompt(p: Profile, hits: Hit[]): Prompt {
  const lines = hits.map((h, i) => `${i}. ${h.title}\n   ${h.url}\n   ${h.snippet.slice(0, 220)}`)
  const n = hits.length
  return {
    system:
      `${planLines(p)}\n\nFor each web search result, in order, answer two things.\n` +
      `kind: one = the own page of ONE ${p.item} (one business, person, offer or listing); list = a page that lists, ` +
      'ranks, compares or recommends many (a directory, a "best of" article, reviews, a forum thread with ' +
      'recommendations, a site\'s search results); noise = anything else.\n' +
      `type: for one, the number of the kind below that it IS (0 if none); for list and noise 0.\n\nKinds:\n${kindLines(p)}`,
    user: `Results:\n${lines.join('\n')}`,
    schema: obj({
      kinds: { type: 'array', minItems: n, maxItems: n, items: { type: 'string', enum: ['one', 'list', 'noise'] } },
      types: { type: 'array', minItems: n, maxItems: n, items: { type: 'integer', minimum: 0, maximum: p.segments.length } },
    }),
    maxTokens: 40 + n * 12,
  }
}

export function resultPrompt(p: Profile, url: string, text: string, hint: string): Prompt {
  const fields = p.fields ?? []
  const must = p.must ?? []
  return {
    system:
      `${planLines(p)}\n\nYou read one web page and describe the ${p.item} it is about.\n` +
      `single: true if the page is about ONE ${p.item} (one business, person, offer or listing); false for lists, ` +
      'directories and articles about many.\n' +
      'type: the number of the kind below that it IS (0 if none).\n' +
      'name: its own name exactly as written on the page. what: what it is, a few words. location: its town or ' +
      'address, empty if the page does not say.\n' +
      (fields.length ? `facts: the value the page gives for each of: ${fields.join('; ')}. Empty when not given; never the field's name.\n` : '') +
      (must.length ? `must: in this order, for each condition: ${MUST_RULE} Conditions: ${must.join('; ')}.\n` : '') +
      'why: one short line from the page: why it fits what the person is looking for.\n' +
      `Never invent names, prices or facts. ${SAME_LANGUAGE.replace('request', 'request ("Looking for")')}\n\nKinds:\n${kindLines(p)}`,
    user: `Page (${hint}): ${url}\n${text}`,
    schema: obj({
      single: { type: 'boolean' },
      type: { type: 'integer', minimum: 0, maximum: p.segments.length },
      name: str,
      what: str,
      location: str,
      facts: factsSchema(fields),
      must: { type: 'array', minItems: must.length, maxItems: must.length, items: { type: 'string', enum: ['yes', 'no', 'unknown'] } },
      why: str,
    }),
    maxTokens: 360,
  }
}

export function listPrompt(p: Profile, url: string, text: string): Prompt {
  const must = p.must ?? []
  const fields = p.fields ?? []
  return {
    system:
      `${planLines(p)}\n\nThe page lists, ranks or recommends several. Copy out each single ${p.item} it names ` +
      '(not the site itself, not ads): its name, its website if the page gives it, its town, and a short note of ' +
      'what the page says about it (price, rating, why it is recommended). At most 15.\n' +
      // each entry is checked like a page of its own (the task test set: a "cheap dishwashers" article put every
      // brand in as a Bosch 45 cm result, and prices stayed in the note where the price watch could not see them)
      (fields.length ? `facts: for each entry, the value the page gives for each of: ${fields.join('; ')}. Empty when not given; never the field's name.\n` : '') +
      (must.length ? `must: for each entry, in this order, for each condition: ${MUST_RULE} Conditions: ${must.join('; ')}.\n` : '') +
      `Never invent entries, websites or prices. ${SAME_LANGUAGE.replace('request', 'request ("Looking for")')}`,
    user: `Page: ${url}\n${text}`,
    schema: obj({
      entries: {
        type: 'array',
        maxItems: 15,
        items: obj({
          name: str,
          website: str,
          location: str,
          note: str,
          facts: factsSchema(fields),
          must: { type: 'array', minItems: must.length, maxItems: must.length, items: { type: 'string', enum: ['yes', 'no', 'unknown'] } },
        }),
      },
    }),
    maxTokens: 1800,
  }
}

/**
 * Facts by field name: a small model fills a list of values out of order and repeats the field names in it
 * ("price=price; condition=21,590"), named keys it gets right.
 */
function factsSchema(fields: string[]) {
  return fields.length ? obj(Object.fromEntries(fields.map((f) => [f, str]))) : obj({})
}

/** The facts of an answer, by field name (or, from an older answer, in order); a value that is only a field's name is none. */
export function readFacts(fields: string[], facts: unknown): Array<{ label: string; value: string }> {
  const names = new Set(fields.map((f) => f.toLowerCase()))
  const at = (f: string, i: number) =>
    Array.isArray(facts) ? facts[i] : facts && typeof facts === 'object' ? (facts as Record<string, unknown>)[f] : undefined
  return fields.map((label, i) => {
    // «от 2 865 R»: a site's ruble sign read as the letter (ufs-online, 01-01 phone run 34: «(валюта не указана)»);
    // the rand's R comes before the number
    const v0 = String(at(label, i) ?? '').trim()
    const v = PRICE_LABEL.test(label) ? v0.replace(/(\d)[\s\u00a0]?R(?![\p{L}\d])/gu, '$1 ₽') : v0
    return { label, value: names.has(v.toLowerCase()) || /^(?:unknown|n\/?a|none|empty|null|-|—|–|not (?:specified|stated|listed|mentioned|given|available|shown)|unspecified|не указан[аоы]?|нет данных|нет информации|неизвестно)\.?$/i.test(v) ? '' : v }
  })
}

/** A price written in a text ("от 1 194 ₽", "$1,299", "15 000 руб."), for a price field the model left empty. */
const MONEY = /(?:(?:от|from)\s*)?(?:[$€£]\s?\d[\d\s.,]*\d|\d[\d\s.,]*\s?(?:₽|руб\.?|р\.|rub\b|usd\b|eur\b|\$|€|£|долл))/i

export function moneyIn(text: string): string | undefined {
  return text.replace(/\u00a0/g, ' ').match(MONEY)?.[0].trim()
}

// the money a price is in, by its sign or word: a list entry's own prices replace a fact only in the same money
const moneyKind = (t: string) =>
  /₽|руб|(?<![\p{L}])р\.|\brub\b/iu.test(t) ? 'rub' : /€|\beur\b|евро/iu.test(t) ? 'eur' : /£|\bgbp\b/i.test(t) ? 'gbp' : /\$|\busd\b|долл/iu.test(t) ? 'usd' : ''
// an amount off, back or as a bonus is no price of the thing («скидка 500 ₽», «кешбэк 171 ₽», "save $50")
const NOT_PAID = /(?:скидк\p{L}*|экономи\p{L}*|кешб[эе]к\p{L}*|кэшб[эе]к\p{L}*|бонус\p{L}*|баллов|сбор\p{L}*|залог\p{L}*|save|saving|off|discount|cashback|bonus|fee|deposit)[\s:–—-]*(?:от\s+|from\s+)?$/iu

/**
 * A list entry's price as its own words state it: a price fact that its note does not have, while the note names
 * prices of its own in the same money, gives way to the note's lowest one. 12-31 phone run 22: biletyplus's train page
 * gave 056М, 202Й and 232М each «от 1539 р. (самый дешевый)», the page's headline price; 056М's own words read
 * «Плацкарт от 2 411 ₽, Купе от 3 536 ₽, СВ от 13 057 ₽».
 */
export function ownPrice(facts: Array<{ label: string; value: string }>, note: string): Array<{ label: string; value: string }> {
  const i = facts.findIndex((f) => f.value && PRICE_LABEL.test(f.label))
  const said = i >= 0 ? priceNumber(facts[i].value) : NaN
  const kind = i >= 0 ? moneyKind(facts[i].value) : ''
  if (!Number.isFinite(said) || !kind) return facts
  const text = note.replace(/[\u00a0\u202f]/g, ' ')
  const own = [...text.matchAll(new RegExp(MONEY.source, 'gi'))]
    .filter((m) => !NOT_PAID.test(text.slice(Math.max(0, (m.index ?? 0) - 24), m.index)) && moneyKind(m[0]) === kind)
    .map((m) => ({ text: m[0].trim(), n: priceNumber(m[0]) }))
    .filter((x) => Number.isFinite(x.n) && x.n >= 10)
  if (!own.length || own.some((x) => Math.abs(x.n - said) < 0.5)) return facts
  const low = own.reduce((a, b) => (b.n < a.n ? b : a))
  return facts.map((f, j) => (j === i ? { ...f, value: low.text } : f))
}

/** A price no buyer pays: the market value, the list price, the old price ("Market Price: $20,820", "Старая цена"). */
const REFERENCE = /^(?:market\s+(?:price|value)|msrp|list\s+price|retail(?:\s+price)?|was|old\s+price|regular\s+price|original\s+price|рыночная\s+цена|старая\s+цена|цена\s+без\s+скидки|было)(?![\p{L}])\s*:?/iu
/** The price the buyer pays, as shops label it ("E-Price: $15,999", "Sale price", "Цена со скидкой"). */
const PAID = new RegExp(`(?:e-?price|sale\\s+price|our\\s+price|internet\\s+price|final\\s+price|special\\s+price|you\\s+pay|now|цена\\s+со\\s+скидкой|по\\s+акции|итого|сейчас)\\s*:?\\s*(${MONEY.source})`, 'i')

/**
 * The facts with an empty price field filled from a text that states a price (the note, the description), and a
 * reference price replaced by the price the buyer pays when the text gives it (it3: Groove Toyota's "Market Price:
 * $20,820" was shown for a car sold at "E-Price: $15,999").
 */
export function withPrice(facts: Array<{ label: string; value: string }>, ...texts: string[]): Array<{ label: string; value: string }> {
  const ref = facts.findIndex((f) => f.value && PRICE_LABEL.test(f.label) && REFERENCE.test(f.value.trim()))
  if (ref >= 0) {
    const paid = texts.map((t) => (t ?? '').replace(/\u00a0/g, ' ').match(PAID)?.[1]?.trim()).find(Boolean)
    if (paid) return facts.map((f, j) => (j === ref ? { ...f, value: paid } : f))
  }
  const i = facts.findIndex((f) => !f.value && PRICE_LABEL.test(f.label))
  if (i < 0) return facts
  const money = texts.map((t) => moneyIn(t ?? '')).find(Boolean)
  return money ? facts.map((f, j) => (j === i ? { ...f, value: money } : f)) : facts
}

export function anglesPrompt(opts: { plan: Profile; recent: string[]; good: string[]; found: string[]; count: number }): Prompt {
  const { plan: p } = opts
  return {
    system:
      `You plan web searches for a long search. ${planLines(p)}\n` +
      `Write ${opts.count} NEW searches, each 2-8 words, that find more single ${p.item} results or pages that list ` +
      'them. Mix angles: other kinds and words people use, review and rating sites, directories, forums where people ' +
      'recommend, nearby places, the language of the place. Never repeat a search already made.' +
      (p.checks?.trip
        ? ' For a trip, search the way people book one: the thing from the start ("flights from <start> <date>"), the ' +
          "start's airport or station and its departures, the carriers that leave from it, fare calendars; never two " +
          'places that are alternatives side by side as if one were the end.'
        : ''),
    user: [
      `Kinds: ${p.segments.join('; ')}`,
      p.keywords.length ? `Words people use: ${p.keywords.join('; ')}` : '',
      opts.good.length ? `Searches that found results: ${opts.good.slice(0, 8).join(' | ')}` : '',
      opts.found.length ? `Found so far: ${opts.found.slice(0, 8).join('; ')}` : '',
      `Already searched: ${opts.recent.slice(-40).join(' | ')}`,
    ]
      .filter(Boolean)
      .join('\n'),
    schema: obj({ queries: { type: 'array', maxItems: opts.count, items: obj({ text: str }) } }),
    maxTokens: 60 + opts.count * 30,
  }
}

/**
 * The answer when the task ends: the best few, why, and what to ask them. Plain text, short. A daily task's run
 * (`daily`) also says what is new or changed since the day before, and compares with that day's summary.
 */
export function summaryPrompt(
  p: Profile,
  results: Lead[],
  language: 'en' | 'ru',
  daily?: { since: number; earlier?: string }
): Prompt {
  const factText = (fs: Array<{ label: string; value: string }> | undefined) =>
    (fs ?? []).filter((f) => f.value).map((f) => `${f.label}: ${f.value}`).join('; ')
  const lines = results.map((r, i) => {
    const facts = factText(r.facts)
    const contact = r.contacts.find((c) => c.type === 'email' || c.type === 'phone')
    const before = r.history?.length ? factText(r.history[r.history.length - 1].facts) : ''
    const fresh = daily && r.foundAt >= daily.since ? (language === 'ru' ? ' | НОВОЕ сегодня' : ' | NEW today') : ''
    return (
      `${i + 1}. ${r.name} | ${r.what}${r.location ? ` | ${r.location}` : ''}${facts ? ` | ${facts}` : ''}` +
      `${before ? ` | before: ${before}` : ''}${fresh}` +
      `${r.meets?.length ? ` | meets: ${r.meets.join(', ')}` : ''}${r.unknown?.length ? ` | not said: ${r.unknown.join(', ')}` : ''}` +
      `${r.differs?.length ? ` | ${language === 'ru' ? 'цена на другую дату, не' : 'price for another date, not'} ${r.differs.join(', ')}` : ''}` +
      `${contact ? ` | ${contact.type}` : ''} | ${r.url}`
    )
  })
  const dailyRule = daily
    ? language === 'ru'
      ? ' Это ежедневная проверка: сначала одной строкой скажи, что нового или что изменилось (цена) по сравнению с прошлым разом.'
      : ' This is a daily check: first say in one line what is new or changed (a price) since the last check.'
    : ''
  return {
    system:
      (language === 'ru'
        ? 'Ты подводишь итог долгого поиска. Из найденного выбери 3 лучших варианта для того, что ищет человек. ' +
          'Для каждого: название, одна строка — почему он подходит (только по данным ниже), и что у него ещё нужно ' +
          'спросить. В конце одна строка: как выбрать. Не больше 120 слов. Ничего не выдумывай. ' +
          'Условие выполнено, только если оно указано в «meets»; «not said» значит не подтверждено — так и скажи. ' +
          'Цена на другую дату — не совпадение. Если ни один вариант не выполняет все условия, скажи это первой строкой, ' +
          'потом дай самые близкие и чего им не хватает.'
        : 'You sum up a long search. From the results below pick the 3 best for what the person is looking for. For ' +
          'each: its name, one line on why it fits (only from the data below), and what is still to ask them. End with ' +
          'one line on how to choose. At most 120 words. Never invent anything. ' +
          'A condition is met only if it is listed under "meets"; "not said" means not confirmed: say so. A price for ' +
          'another date is not a match. If no result meets every condition, say that in the first line, then give the ' +
          'closest ones and what they lack.') + dailyRule,
    user:
      `${planLines(p)}\n\nResults:\n${lines.join('\n')}` +
      (daily?.earlier ? `\n\n${language === 'ru' ? 'Итог прошлой проверки' : 'Last check'}:\n${daily.earlier.slice(0, 900)}` : ''),
    maxTokens: 450,
    temperature: 0.3,
  }
}

/** The first part of a list-like value; "б/у", "w/o", "24/7" are one word (it4: "б/у велосипеды" was searched as "б"). */
const short = (s: string) =>
  s
    .replace(/\s*\([^)]{4,}\)/g, '')
    .replace(/(?<![\p{L}\d])([\p{L}\d]{1,2})\/([\p{L}\d]{1,2})(?![\p{L}\d])/gu, '$1\u2044$2')
    .split(/[/,;]/)[0]
    .replace(/\u2044/g, '/')
    .replace(/\s+/g, ' ')
    .trim()

const TRADE =
  /supplier|wholesale|\bbulk\b|export|import|manufactur|producer|distribut|factory|поставщик|оптов|оптом|экспорт|импорт|производител|изготовител|завод|фабрик|дистрибьют/i

/**
 * Suppliers, makers, exporters of a whole country (12-23 task test set: "suppliers of cold-pressed olive oil in Spain
 * that export in bulk" went through Madrid, Barcelona, Valencia and found shops and restaurants): the country's trade
 * is searched in the country itself, with the words of the trade; its cities come later. The countries, else none.
 */
export function tradeCountries(p: Profile, brief: Brief): string[] {
  if (!TRADE.test([brief.description, p.item ?? '', ...p.segments].join(' '))) return []
  return [...new Set([brief.area ?? '', ...p.areas].map((a) => a.trim()).filter((a) => a && citiesOf(a)))]
}

/** "supplier of olive oil" -> "olive oil", "поставщики оливкового масла" -> "оливкового масла": the goods. */
const goodsOf = (item: string) =>
  item
    .replace(/^(?:(?:bulk|wholesale)\s+)?(?:suppliers?|wholesalers?|exporters?|producers?|manufacturers?|makers?|distributors?)(?:\s+of)?\s+/i, '')
    .replace(/^(?:поставщик|производител|экспортер|экспортёр|оптовик|дистрибьютор|изготовител)[а-яё]*\s+/i, '')
    .trim() || item

/** The first searches, no model needed: kinds, the item and people's words in each place, ratings and forums. */
export function seedQueries(p: Profile, brief: Brief): Array<{ text: string; angle: string }> {
  const ru = isRu(`${brief.description} ${p.item}`)
  const places = searchPlaces(p, brief)
  // a trip is searched with both its ends: "поезд Москва" alone gave only other routes (12-23 full run)
  const ends = p.areas.slice(0, 2)
  const trade = tradeCountries(p, brief)
  const trip = p.checks?.trip
  // a trip with ends the request names: from each start (alternatives are searched apart, never side by side: owner
  // 12-24 "from Dubrovnik or Tivat" was searched as "flight Dubrovnik Tivat", the route between them)
  // the plan's own place names ("Москва", not "Москвы" as the request writes it after "из")
  const named = (end: string) => p.areas.find((a) => condWords(a).some((w) => condWords(end).some((v) => stem5(v) === stem5(w)))) ?? end
  const where = trip
    ? trip.from.slice(0, 2).map((f) => (trip.to[0] ? `${named(f)} ${named(trip.to[0])}` : named(f)))
    : ends.length === 2 && isRoute(brief.description)
      ? [ends.join(' ')]
      : trade.length
        ? trade.slice(0, 2)
        : places.length
          ? places.slice(0, 3)
          : ['']
  const item = short(p.item ?? p.segments[0])
  const out: Array<{ text: string; angle: string }> = []
  if (trip) {
    const when = p.checks?.dates ? dayText(p.checks.dates.from, ru) : ''
    for (const from of trip.from.slice(0, 2)) {
      for (const to of trip.to.length ? trip.to.slice(0, 2) : ['']) {
        const route = ru ? `из ${from}${to ? ` в ${to}` : ''}` : `from ${from}${to ? ` to ${to}` : ''}`
        out.push({ text: `${item} ${route} ${when}`.replace(/\s+/g, ' ').trim(), angle: 'trip' })
        out.push({ text: `${ru ? 'дешевые билеты' : `cheap ${item}`} ${route}`.replace(/\s+/g, ' ').trim(), angle: 'trip' })
      }
    }
    // the last day of a range too, and which carriers leave the start (its airport's departures): a top agent
    // finds the airlines first, then their fares on the days asked
    const last = p.checks?.dates && p.checks.dates.to !== p.checks.dates.from ? dayText(p.checks.dates.to, ru) : ''
    const first = trip.from[0]
    if (last) out.push({ text: `${item} ${ru ? `из ${first}` : `from ${first}`}${trip.to[0] ? (ru ? ` в ${trip.to[0]}` : ` to ${trip.to[0]}`) : ''} ${last}`.replace(/\s+/g, ' ').trim(), angle: 'trip' })
    // the way back of a return trip, on its days: searched as its own trip (it7 12-25: no fare home was looked for)
    const back = p.checks?.back
    if (back && trip.to[0]) {
      const home = dayText(back.from, ru)
      for (const from of trip.from.slice(0, 2)) {
        const route = ru ? `из ${named(trip.to[0])} в ${named(from)}` : `from ${named(trip.to[0])} to ${named(from)}`
        out.push({ text: `${item} ${route} ${home}`.replace(/\s+/g, ' ').trim(), angle: 'trip' })
      }
      if (back.to !== back.from) out.push({ text: `${item} ${ru ? `из ${named(trip.to[0])} в ${named(trip.from[0])}` : `from ${named(trip.to[0])} to ${named(trip.from[0])}`} ${dayText(back.to, ru)}`.replace(/\s+/g, ' ').trim(), angle: 'trip' })
    }
    if (/flight|plane|fly|air|самол|авиа|рейс|перел[её]т/i.test(`${item} ${brief.description}`))
      for (const from of trip.from.slice(0, 2)) out.push({ text: ru ? `аэропорт ${from} расписание вылетов` : `${from} airport departures airlines`, angle: 'trip' })
  }
  const goods = goodsOf(item)
  for (const c of trade.slice(0, 2)) {
    const texts = !ru
      ? [`${goods} producers ${c}`, `${goods} exporters ${c}`, `bulk ${goods} wholesale ${c}`]
      : goods !== item // "поставщики оливкового масла": the goods are already in the right case
        ? [`${item} оптом ${c}`, `производители ${goods} ${c}`, `экспортёры ${goods} ${c}`]
        : [`${item} оптом ${c}`, `${item} производитель ${c}`, `${item} экспорт ${c}`]
    for (const text of texts) out.push({ text, angle: 'trade' })
  }
  // tickets, flats, products: the request itself is the best first search, then the thing on sale in each place
  if (p.resultKind === 'offer') out.push({ text: requestQuery(brief.description), angle: 'request' })
  // a thing on sale is searched with its size ("купить зимние шины 205/55 R16", it8 12-25: only the request carried
  // it), and never among the services around it (tyre fitting for tyres) unless the request asks for one
  const spec = p.resultKind === 'offer' ? (p.checks?.specs ?? []).map((sp) => sp.cond).filter((c) => !item.toLowerCase().includes(c.toLowerCase())).slice(0, 2).join(' ') : ''
  const kinds = p.resultKind === 'offer' && !trip ? p.segments.filter((k) => !serviceKind(k, brief.description)) : p.segments
  // private people's ads asked for («из рук в руки», "peer-to-peer"): the words their ads and the boards use, so the
  // web search reaches the boards of places the app has no list for (owner 01-01: a minivan rental in Minsk never
  // reached Kufar)
  const privateAds = boardAsk(brief.description)?.privateOnly
  for (const place of where) {
    const town = place.split(',')[0].trim()
    if (p.resultKind === 'offer') out.push({ text: `${ru ? 'купить' : ''} ${item} ${spec} ${ru ? '' : 'for sale'} ${town}`.replace(/\s+/g, ' ').trim(), angle: 'offer' })
    if (privateAds) {
      out.push({ text: `${item} ${town} ${ru ? 'от собственника' : 'by owner'}`.replace(/\s+/g, ' ').trim(), angle: 'private' })
      out.push({ text: `${item} ${town} ${ru ? 'частные объявления' : 'classifieds private'}`.replace(/\s+/g, ' ').trim(), angle: 'private' })
    }
    for (const k of kinds.slice(0, 3)) out.push({ text: `${short(k)} ${place}`.trim(), angle: 'kind' })
    if (trip && p.resultKind === 'offer') continue
    out.push({ text: `${ru ? 'лучшие' : 'best'} ${item} ${town}`.trim(), angle: 'rating' })
    out.push({ text: `${item} ${town} ${ru ? 'отзывы' : 'reviews'}`.trim(), angle: 'reviews' })
    out.push({ text: ru ? `посоветуйте ${item} ${town}`.trim() : `recommend ${item} ${town} reddit`.trim(), angle: 'forum' })
    for (const m of (p.must ?? []).slice(0, 2)) {
      if (!town || !m.toLowerCase().includes(town.toLowerCase())) out.push({ text: `${item} ${short(m)} ${town}`.trim(), angle: 'must' })
    }
    for (const w of p.keywords.slice(0, 2)) out.push({ text: `${short(w)} ${town}`.trim(), angle: 'words' })
  }
  return out
}

/** The next places of a whole country (its biggest cities), the same angles. */
export function placeQueries(p: Profile, places: string[], ru: boolean): Array<{ text: string; angle: string }> {
  const item = short(p.item ?? p.segments[0])
  const out: Array<{ text: string; angle: string }> = []
  for (const place of places) {
    const town = place.split(',')[0].trim()
    out.push({ text: `${short(p.segments[0])} ${place}`, angle: 'kind' })
    out.push({ text: `${ru ? 'лучшие' : 'best'} ${item} ${town}`, angle: 'rating' })
  }
  return out
}

/** A price as a number: "12 500 ₽" -> 12500, "$1,299.99" -> 1299.99, "от 3 400 руб." -> 3400; NaN if none. */
export function priceNumber(text: string): number {
  // spaces and commas count only between digits: "1 500, 2 000" is 1500, not 15002000
  const m = text.replace(/[\u00a0\u202f]/g, ' ').match(/\d(?:[\d.]|,(?=\d)|\s(?=\d))*/)
  if (!m) return NaN
  let n = m[0].replace(/\s+/g, '')
  if (n.includes(',') && n.includes('.')) {
    // the last mark is the decimal one: 1,234.56 or 1.234,56
    n = n.lastIndexOf(',') > n.lastIndexOf('.') ? n.replace(/\./g, '').replace(',', '.') : n.replace(/,/g, '')
  } else if (/,\d{3}(?!\d)/.test(n) && !/,\d{1,2}$/.test(n)) n = n.replace(/,/g, '')
  else n = n.replace(',', '.')
  if ((n.match(/\./g) ?? []).length > 1) n = n.replace(/\./g, '')
  return Number.parseFloat(n)
}

const PRICE_LABEL = /price|cost|fare|rate|цен|стоимост|тариф/i
/** Any money, by its sign, code or word. */
const ANY_MONEY = /[$€£₽¥₹₴₸₺]|руб|(?<![\p{L}])р\.|(?<![\p{L}])(?:usd|eur|rub|gbp|pln|czk|byn|uah|kzt|try|chf|aed|zł|kč|лв|грн|тенге|евро|долл\p{L}*|dollars?|euros?|pounds?)(?![\p{L}])/iu

/** The price fact of a result: the field named like a price, else the only field. */
const WATCH_ASK = /^(?:и\s+|and\s+)?(?:поищи|ищи|следи|последи|проверяй|проверь|смотри|отслеживай|сообщи|напиши|keep|watch|check|look|search|monitor|track|tell|let me know)(?![\p{L}])/iu
const WATCH_TIME = /недел|(?<![\p{L}])(?:дн\p{L}*|день|суток|ежедневно|каждый)(?![\p{L}])|\b(?:weeks?|days?|daily|every)\b/iu
const WATCH_INLINE =
  /,?\s*(?:(?:и\s+)?(?:поищи|ищи|следи|последи)(?:\s+(?:для меня|мне))?\s+)?(?:в течение|на протяжении)\s+(?:недели|\d+\s+(?:дн\p{L}*|суток))(?![\p{L}])|,?\s*\b(?:(?:and\s+)?(?:keep looking|keep searching|watch)\s+)?for (?:a|one|the next(?: \d+)?|\d+) (?:weeks?|days?)\b/giu

/**
 * The request as a search: its asking words dropped ("Find me", "Нужно"), cut at a word, not inside one (owner2: the
 * first search lost "under 100 euro" at 120 characters).
 */
export function requestQuery(description: string): string {
  const t = description
    .trim()
    .replace(/\s+/g, ' ')
    // what the agent is to do and for how long is no search: "Поищи для меня в течение недели", "keep looking for a
    // week" (it4: the whole sentence went into every day's first search)
    .split(/(?<=[.!?])\s+/)
    .filter((x, i) => i === 0 || !(WATCH_ASK.test(x) && WATCH_TIME.test(x)))
    .join(' ')
    .replace(WATCH_INLINE, '')
    .replace(/[\s,;]+([.!?]|$)/g, '$1')
    .replace(/[.!?]+$/, '')
    .replace(/^(?:please,?\s+)?(?:can you\s+|could you\s+)?(?:find|search|look|get|show)(?:\s+me)?(?:\s+for)?\s+|^(?:i\s+(?:need|want)|i'?m\s+looking\s+for)\s+(?:to\s+(?:buy|find)\s+)?/i, '')
    .replace(/^(?:пожалуйста,?\s+)?(?:найди(?:те)?|поищи(?:те)?|подбери(?:те)?|ищу|нужно|нужен|нужна|нужны|хочу|помогите\s+найти)(?:\s+(?:мне|для меня))?\s+/iu, '')
  if (t.length <= 150) return t
  const cut = t.slice(0, 150)
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), 80)).replace(/[,;:]$/, '')
}

const DIFFERENCE = /\b(?:below|above|under|over|less|more|off|cheaper|lower|higher)\s+(?:similar|average|market|the\s+(?:average|market)|than|retail|list)|\b(?:save|saving|savings|discount)\b|\bprice\s+drop|дешевле\s+(?:рынка|средн|аналог)|ниже\s+(?:рынка|средн)|выше\s+(?:рынка|средн)|скидк|экономия/i
export function priceOf(facts: Array<{ label: string; value: string }> | undefined): { value: string; price: number } | undefined {
  const f = (facts ?? []).find((x) => x.value && PRICE_LABEL.test(x.label)) ?? (facts?.length === 1 && facts[0].value ? facts[0] : undefined)
  if (!f) return undefined
  // a difference is no price ("$1,343 below similar cars", "save $50"): the part that is the price, if any
  const value = DIFFERENCE.test(f.value) ? f.value.split(/[;()]|,\s|\s[-–—]\s/).find((x) => /\d/.test(x) && !DIFFERENCE.test(x))?.trim() : f.value
  // a limit is no price: "до 200 евро" is the request written back (it8 12-25, "Trip.com — до 200 евро")
  if (!value || /^\s*(?:до|не\s+(?:дороже|более|больше)|up\s+to|under|below|less\s+than|max(?:imum)?|no\s+more\s+than)\s/iu.test(value)) return undefined
  // clock times with no money are no price (12-31 phone run 24: tutu's «16:38 12 ч 32 м в пути 05:10 1 янв, пт Казанский
  // вокзал…» in 082И's price field, every class of it sold out; shown as «— 16:38 … (валюта не указана)» among the fits)
  const CLOCK = /(?<![\d:])\d{1,2}:\d{2}(?![\d:])/g
  if (CLOCK.test(value) && !ANY_MONEY.test(value)) return undefined
  // the number is the money's, not an hour before it («20:40–08:00 от 8 590 ₽» was 20)
  const price = priceNumber(value.replace(CLOCK, ' '))
  // a bare small number is a rating or a score, not a price ("3.00" in a shop directory's price field; it9 12-25)
  if (price < 10 && !/[\p{L}$€£₽¥₹₴₸₺]/u.test(value)) return undefined
  return Number.isFinite(price) && price > 0 ? { value, price } : undefined
}

/**
 * Countries a shop can be in, by what a page shows: names and big cities (word starts), the site's country domain,
 * a country part of its address (bosch-home.com/kz/ru/), the money its prices are in. Language codes that are also
 * country codes (uk: Ukrainian, ca: Catalan) are not read from an address path.
 */
const MARKETS: Record<string, { names: string[]; tld: string[]; path?: boolean; money?: RegExp }> = {
  ru: { names: ['росси', 'russia', 'москв', 'moscow', 'петербург', 'petersburg', 'казан', 'kazan', 'новосибирск', 'екатеринбург', 'новгород', 'самар(?!канд)', 'сочи'], tld: ['ru', 'su', 'xn--p1ai'], money: /₽|(?<![\p{L}])руб|\brub\b/iu },
  us: {
    names: ['united states', 'usa', 'сша', 'америк', 'new york', 'los angeles', 'chicago', 'houston', 'phoenix', 'philadelphia', 'san antonio', 'san diego', 'dallas', 'austin', 'denver', 'miami', 'seattle', 'boston', 'atlanta', 'las vegas', 'orlando', 'san francisco', 'detroit', 'nashville', 'charlotte', 'minneapolis', 'tampa', 'california', 'texas', 'florida', 'colorado', 'new jersey', 'arizona', 'nevada', 'illinois', 'нью-йорк', 'майами', 'лос-анджелес', 'чикаго'],
    tld: ['us'],
  },
  kz: { names: ['казахстан', 'kazakhstan', 'алматы', 'almaty', 'астана', 'astana', 'шымкент', 'караганд', 'актобе', 'павлодар', 'атырау'], tld: ['kz'], path: true, money: /₸|тенге|\bkzt\b/i },
  by: { names: ['беларус', 'белорус', 'belarus', 'минск', 'minsk', 'гомел', 'брест', 'гродн', 'витебск', 'могил'], tld: ['by'], path: true, money: /\bbyn\b|бел\.?\s?руб/i },
  ua: { names: ['украин', 'ukrain', 'киев', 'kyiv', 'kiev', 'харьков', 'kharkiv', 'одесс', 'odesa', 'odessa', 'днепр', 'львов', 'lviv'], tld: ['ua'], path: true, money: /₴|(?<![\p{L}])грн|\buah\b/iu },
  uz: { names: ['узбекистан', 'uzbekistan', 'ташкент', 'tashkent', 'самарканд'], tld: ['uz'], path: true, money: /(?<![\p{L}])сум(?![\p{L}])|\buzs\b/iu },
  kg: { names: ['кыргызстан', 'киргиз', 'kyrgyz', 'бишкек', 'bishkek'], tld: ['kg'], path: true, money: /(?<![\p{L}])сом(?![\p{L}])|\bkgs\b/iu },
  md: { names: ['молдов', 'moldova', 'кишин', 'chisinau'], tld: ['md'], path: true },
  am: { names: ['армени', 'armenia', 'ереван', 'yerevan'], tld: ['am'], money: /֏/ },
  ge: { names: ['грузи', 'тбилиси', 'tbilisi', 'батуми', 'batumi'], tld: ['ge'], path: true, money: /₾/ },
  az: { names: ['азербайдж', 'azerbaijan', 'баку', 'baku'], tld: ['az'], money: /₼/ },
  uk: { names: ['великобритан', 'англи', 'britain', 'england', 'united kingdom', 'scotland', 'лондон', 'london', 'manchester', 'birmingham', 'glasgow', 'edinburgh', 'liverpool', 'leeds', 'bristol'], tld: ['uk'], money: /£|\bgbp\b/i },
  ie: { names: ['ирланд', 'ireland', 'dublin'], tld: ['ie'], path: true },
  ca: { names: ['канад', 'canada', 'toronto', 'montreal', 'vancouver', 'calgary', 'ottawa', 'edmonton', 'winnipeg'], tld: ['ca'], money: /\bc\$|\bca\$|\bcad\b/i },
  au: { names: ['австрал', 'australia', 'sydney', 'melbourne', 'brisbane', 'perth', 'adelaide'], tld: ['au'], path: true, money: /\ba\$|\bau\$|\baud\b/i },
  nz: { names: ['зеланд', 'zealand', 'auckland', 'wellington'], tld: ['nz'], path: true, money: /\bnz\$|\bnzd\b/i },
}

/** The countries a text names (its places): "Москва — Алматы" names ru and kz. */
export function namedMarkets(text: string): Set<string> {
  const low = text.toLowerCase().replace(/ё/g, 'е')
  const out = new Set<string>()
  for (const [code, m] of Object.entries(MARKETS)) {
    // a short name is a whole word ("usa" is not "usable")
    const re = (n: string) => new RegExp(`(?<![\\p{L}])${n.replace(/[-\s]/g, '[-\\s]?')}${n.length <= 4 ? '(?![\\p{L}])' : ''}`, 'u')
    if (m.names.some((n) => re(n).test(low))) out.add(code)
  }
  return out
}

/** The country a shop is in, by its address, the money of its price or the town it gives; undefined when not shown. */
export function marketOf(url: string, price: string, location: string): string | undefined {
  // sent from another country through the shop: eBay UK's "from United States", "from China" (it8 12-25: US, Israeli
  // and Chinese listings kept as Manchester bikes by the ebay.co.uk address)
  const from = location.match(/(?:^|[\s,])(?:ships\s+from|from|из)\s+([^,;()]+)$/i)?.[1]?.trim()
  if (from) {
    const named = [...namedMarkets(from)]
    if (named.length === 1) return named[0]
    if (isCountry(from)) return from.toLowerCase()
  }
  try {
    const u = new URL(url)
    const tld = u.hostname.toLowerCase().split('.').pop() ?? ''
    const first = u.pathname.toLowerCase().split('/').filter(Boolean)[0] ?? ''
    for (const [code, m] of Object.entries(MARKETS)) if (m.tld.includes(tld) || (m.path && first === code)) return code
  } catch {
    // no address: the price and the town still tell
  }
  for (const [code, m] of Object.entries(MARKETS)) if (code !== 'ru' && m.money?.test(price)) return code
  const towns = [...namedMarkets(location)]
  return towns.length === 1 ? towns[0] : undefined
}

/**
 * A shop in another country than the person's (12-23 run: a Bosch dishwasher in Kazan gave bosch-home.com/kz at
 * 349 990 ₸ and a shop in Minsk, both written as "Казань"): the country's code, or undefined. The person's country is
 * known for a Russian request (Russia) and an English one that names a US place; a country the request names itself
 * is never another one (a flight Moscow - Almaty is priced in tenge).
 */
export function otherMarket(description: string, areas: string[], url: string, price: string, location: string): string | undefined {
  const named = namedMarkets(`${description} ${areas.join(' ')}`)
  // an English request is at home where its places are: one country named is the person's (it6 12-24: US eBay bikes
  // in dollars kept for "in Manchester, under £80")
  const home = isRu(description) ? 'ru' : named.has('us') ? 'us' : named.size === 1 ? [...named][0] : undefined
  if (!home) return undefined
  const m = marketOf(url, price, location)
  return m && m !== home && !named.has(m) ? m : undefined
}
