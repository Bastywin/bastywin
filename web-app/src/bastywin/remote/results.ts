/**
 * Questions about results already sent to the phone ("which of them is the cheapest?"), checked by code. The small
 * local model reads a list of a dozen offers and picks a wrong one more often than not when the prices are close
 * or in other money (12-27 Forta live test: "$7,694" named the cheapest RAV4 while "$6,199" was in the list). The
 * prices in the list are read here and the cheapest one goes with the question as a checked fact.
 */
import { moneyTotal, priceIn } from '../agents/find/conditions'
import { sameWord, words } from './memory'
import type { ChatLine } from './router'

const ASKS_CHEAPEST =
  /\b(?:cheapest|lowest[-\s]priced?|lowest price|least expensive|best price)\b|сам(?:ый|ая|ое|ые|ого|ую)\s+(?:дешёв|дешев|недорог|выгодн)\p{L}*|дешевле\s+(?:всего|всех)|(?:минимальн|наименьш|самую\s+низк|самая\s+низк)\p{L}*\s+цен/iu

/** Any warning a results line carries (agents/find/digest.ts): a wrong-looking price, a far newer car, times that clash, a list link. */
const WARNING_IN = /проверьте|check the page|check it|find it there|найдите там|не подтвержден|not confirmed|·\s*не\s|·\s*not\s/i
/** A report where nothing met every condition: its first list is near fits or other dates. */
const NONE_FITS = /Ничего не выполняет все условия|Nothing meets every condition/

/** A job report sent to the phone (remote.ts endedText). */
const REPORT = /^(?:Готово|Done|Остановлено|Stopped)\s*:/

/** The numbered entries of a report ("1. Name — € 49.50 ..."). */
function entries(report: string): Array<{ n: string; text: string }> {
  return [...report.matchAll(/^\s*(\d{1,2})[.)]\s+(.+)$/gm)].map((m) => ({ n: m[1], text: m[2].trim() }))
}

/**
 * The entries of a report's first list: those that meet every condition (or, when none does, those that may). The
 * lists after it are prices on other dates, ways back, offers not confirmed (phone run 9 12-30: «Самый дешевый билет —
 * 130Х — от 1190 ₽» was a price under «Цены этого маршрута на другие даты» for a Friday the list above priced 1 683 ₽).
 */
function firstList(report: string): Array<{ n: string; text: string }> {
  const out: Array<{ n: string; text: string }> = []
  for (const line of report.split('\n')) {
    const m = line.match(/^\s*(\d{1,2})[.)]\s+(.+)$/)
    if (m) out.push({ n: m[1], text: m[2].trim() })
    else if (out.length && line.trim()) break
  }
  return out
}

/**
 * The report the question is about: the newest one, unless an older one shares at least twice its words with the
 * question (12-30 phone run 12: «самый дешевый» right after the Friday train report was answered from the Saturday
 * report of an hour before, «130Х от 1 810 ₽», which shared one word more; "the cheapest bike" after a ticket report
 * still finds the bike report).
 */
function reportFor(lines: ChatLine[], question: string): string | undefined {
  const q = [...new Set(words(question))]
  // the same request searched again: only its newest report (12-30 phone run 10: «самый дешевый — 1 683 ₽, 00:20» came
  // from the run before's report of the same Friday train search, which shared more words with the question than
  // the newest one)
  const head = (t: string) => t.split('\n')[0].trim()
  const newest = new Map<string, ChatLine>()
  for (const l of lines) if (l.role === 'assistant' && REPORT.test(l.text)) newest.set(head(l.text), l)
  const found: Array<{ text: string; score: number }> = []
  for (const l of lines) {
    // a report that found nothing is a report too: an older one's offers are no answer about it (12-30 phone run 13:
    // «130Х от 1 683 ₽» from a search two runs before, after «Ничего подходящего не нашлось» for this Friday)
    if (l.role !== 'assistant' || !REPORT.test(l.text) || newest.get(head(l.text)) !== l) continue
    const bag = words(l.text)
    found.push({ text: l.text, score: q.filter((w) => bag.some((b) => sameWord(w, b))).length })
  }
  if (!found.length) return undefined
  const top = Math.max(...found.map((f) => f.score))
  return [...found].reverse().find((f) => f.score * 2 >= top)?.text
}

/** What an entry says it lacks: «· не 1 января» (agents/find/digest.ts marks fares for another day so). */
const LACKS = /·\s*(?:не|not)\s+[^·—\n]+?\s*(?=·|—|$)/m

/**
 * An entry cut to about n characters, with what it lacks kept whole. 12-31 phone run 22: the 056М entry was cut inside
 * «не 1 января» and the phone heard «Но это цена не на 1 ян …: на нужный день подходящего ничего не нашлось».
 */
function clip(t: string, n: number): string {
  if (t.length <= n) return t
  const m = LACKS.exec(t)
  if (!m || m.index + m[0].length <= n) return `${t.slice(0, n)} …`
  return `${t.slice(0, Math.min(n, m.index)).trimEnd()} … ${m[0].trim()}`
}

/**
 * For a question asking for the cheapest of the results: the cheapest priced entry of the report it is about, as a
 * line for the answer's reference. Empty when the question is another one, or fewer than two entries have a price.
 */
export function cheapestHint(lines: ChatLine[], question: string): string {
  if (!ASKS_CHEAPEST.test(question)) return ''
  const report = reportFor(lines, question)
  if (!report) return ''
  if (!entries(report).length)
    return `CHECKED BY CODE in the results above: the latest report on this («${report.split('\n')[0].trim().slice(0, 160)}») lists no offers. Say that this search found nothing; name no ticket or price from earlier searches.`
  const first = firstList(report)
  const later = entries(report).length > first.length
  const priced = first
    .map((e) => {
      const p = priceIn(e.text)
      const eur = p ? moneyTotal([e.text], 'EUR') : undefined
      return p && eur ? { ...e, eur: eur.amount } : undefined
    })
    .filter((e): e is { n: string; text: string; eur: number } => !!e)
  // one priced entry is the answer only when other lists could be taken for it
  if (!priced.length || (priced.length < 2 && !later)) return ''
  const low = priced.reduce((a, b) => (b.eur < a.eur ? b : a))
  const cut = clip(low.text, 260)
  // one price for several (12-30 phone run 14: 130Х 00:20, 112М 16:15 and 096Н 16:23 all at 1 683 ₽; the answer was
  // «Самый дешевый билет — 1 683 ₽, отправление 00:20», no train named)
  const ties = priced.filter((e) => Math.abs(e.eur - low.eur) <= low.eur * 0.005)
  const short = (t: string) => clip(t, 160)
  // a warning only when the entry has one (run 9: «Внимание: этот билет может быть не самым удобным по времени
  // отправления» for an entry with none)
  const warned = ties.length > 1 ? ties.some((e) => WARNING_IN.test(short(e.text))) : WARNING_IN.test(cut)
  const warn = warned ? ', and say the warning its entry carries' : '; add no warning or advice of your own'
  const others = later ? '\nThe lists after the first one are other dates, the way back or offers not confirmed: never the cheapest.' : ''
  // (phone run 11 12-30: «Самый дешевый билет — … от 1 574 ₽, отправление в 00:20» for a fare marked «не 1 января»)
  const lack = (ties.length > 1 ? ties[0] : low).text.match(LACKS)?.[0].replace(/^·\s*/, '').trim()
  const none = NONE_FITS.test(report)
    ? `\nNothing in these results meets every condition: say so first, then name this one with what its entry says it lacks (${lack ? `«${lack}»: another date` : 'another date, not confirmed'}).`
    : ''
  if (ties.length > 1)
    return `CHECKED BY CODE in the results above: ${ties.length} entries of the first list share the lowest price:\n${ties.slice(0, 4).map((e) => `entry ${e.n}: ${short(e.text)}`).join('\n')}\nSay that these cost the same, and name each by its own name or number (a train, a flight, a shop) with its time as written${warn}.${others}${none}`
  return `CHECKED BY CODE in the results above: the lowest price is entry ${low.n} of the first list: ${cut}\nName this one as the cheapest, by its own name or number (a train, a flight, a shop), with its price, date and time as written${warn}.${others}${none}`
}

// a price as an entry writes it: «от 1302 ₽», "from $129", «1 683 ₽»
const PRICE_WRITTEN = /(?:(?:от|from)\s+)?(?:[$€£]\s?\d[\d\s.,]*\d|[$€£]\s?\d|\d(?:[\d\s.,]*\d)?\s?(?:₽|руб\p{L}*\.?|€|\$|£|₸|евро|euros?\b))/iu

/**
 * The price to add when the answer named the cheapest entry the code found without any price (12-31 phone run 31: «Самый
 * дешевый билет — Поезд 130Х. Отправляется в 00:20.» for «Поезд 130Х — от 1302 ₽ (Купе), …»).
 */
export function cheapestPrice(hint: string, answer: string, ru: boolean): string {
  if (priceIn(answer)) return ''
  const entry = hint.match(/the lowest price is entry \d+ of the first list: (.+)/)?.[1] ?? hint.match(/^entry \d+: (.+)$/m)?.[1]
  const price = entry?.match(PRICE_WRITTEN)?.[0].replace(/\s+/g, ' ').trim()
  if (!price) return ''
  const tie = /share the lowest price/.test(hint)
  return ru ? `${tie ? 'Цена у них одна' : 'Цена'}: ${price}.` : `${tie ? 'They cost the same' : 'Price'}: ${price}.`
}

/** The warnings the results put on a price or an offer (agents/find/digest.ts): the answer must not leave them out. */
const WARNING = /цена не похожа на настоящую|намного новее других за те же деньги|the price looks wrong|far newer than others at the same price/i

/**
 * The line to add when the answer named the cheapest entry without the warning on it. 12-30 phone run 7: «Самый
 * дешевый билет — 232М — 221 ₽» for an entry marked «цена не похожа на настоящую — проверьте на странице».
 */
export function cheapestCaveat(hint: string, answer: string, ru: boolean): string {
  // an entry for another day, nothing meeting every condition (phone run 11: «… от 1 574 ₽, отправление в 00:20» for a
  // fare marked «не 1 января»), and the answer silent on it
  const lacks = /Nothing in these results meets every condition/.test(hint) ? hint.match(/·\s*(?:не|not)\s+([^·—\n…]+?)\s*(?:·|—|$)/m)?.[1] : undefined
  if (lacks && !new RegExp(`(?:не|not)\\s+(?:на\\s+|for\\s+)?${lacks.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|друг\\p{L}*\\s+(?:дат|ден|дн)|another (?:date|day)|other (?:date|day)`, 'iu').test(answer))
    return ru ? `Но это цена не на ${lacks}: на нужный день подходящего ничего не нашлось.` : `But that fare is not for ${lacks}: nothing that fits was found for that day.`
  if (!WARNING.test(hint) || /провер|не похож|ненастоящ|check|looks wrong|not real/i.test(answer)) return ''
  const url = hint.match(/https?:\/\/\S+/)?.[0]?.replace(/[.,;)»]+$/, '')
  return ru
    ? `Но цена у него не похожа на настоящую — проверьте её на странице${url ? `: ${url}` : '.'}`
    : `But its price looks wrong — check it on the page${url ? `: ${url}` : '.'}`
}
