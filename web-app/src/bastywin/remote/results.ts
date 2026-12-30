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

/** A job report sent to the phone (remote.ts endedText). */
const REPORT = /^(?:Готово|Done|Остановлено|Stopped)\s*:/

/** The numbered entries of a report ("1. Name — € 49.50 ..."). */
function entries(report: string): Array<{ n: string; text: string }> {
  return [...report.matchAll(/^\s*(\d{1,2})[.)]\s+(.+)$/gm)].map((m) => ({ n: m[1], text: m[2].trim() }))
}

/** The report the question is about: the one sharing most words with it, the newest on a tie. */
function reportFor(lines: ChatLine[], question: string): string | undefined {
  const q = [...new Set(words(question))]
  let best: { text: string; score: number } | undefined
  for (const l of lines) {
    if (l.role !== 'assistant' || !REPORT.test(l.text) || entries(l.text).length < 2) continue
    const bag = words(l.text)
    const score = q.filter((w) => bag.some((b) => sameWord(w, b))).length
    if (!best || score >= best.score) best = { text: l.text, score }
  }
  return best?.text
}

/**
 * For a question asking for the cheapest of the results: the cheapest priced entry of the report it is about, as a
 * line for the answer's reference. Empty when the question is another one, or fewer than two entries have a price.
 */
export function cheapestHint(lines: ChatLine[], question: string): string {
  if (!ASKS_CHEAPEST.test(question)) return ''
  const report = reportFor(lines, question)
  if (!report) return ''
  const priced = entries(report)
    .map((e) => {
      const p = priceIn(e.text)
      const eur = p ? moneyTotal([e.text], 'EUR') : undefined
      return p && eur ? { ...e, eur: eur.amount } : undefined
    })
    .filter((e): e is { n: string; text: string; eur: number } => !!e)
  if (priced.length < 2) return ''
  const low = priced.reduce((a, b) => (b.eur < a.eur ? b : a))
  const cut = low.text.length > 260 ? `${low.text.slice(0, 260)} …` : low.text
  return `CHECKED BY CODE in the results above: the lowest price is entry ${low.n}: ${cut}\nName this one as the cheapest, with its price, date and time as written, and say any warning its entry carries.`
}

/** The warnings the results put on a price or an offer (agents/find/digest.ts): the answer must not leave them out. */
const WARNING = /цена не похожа на настоящую|намного новее других за те же деньги|the price looks wrong|far newer than others at the same price/i

/**
 * The line to add when the answer named the cheapest entry without the warning on it. 12-30 phone run 7: «Самый
 * дешевый билет — 232М — 221 ₽» for an entry marked «цена не похожа на настоящую — проверьте на странице».
 */
export function cheapestCaveat(hint: string, answer: string, ru: boolean): string {
  if (!WARNING.test(hint) || /провер|не похож|ненастоящ|check|looks wrong|not real/i.test(answer)) return ''
  const url = hint.match(/https?:\/\/\S+/)?.[0]?.replace(/[.,;)»]+$/, '')
  return ru
    ? `Но цена у него не похожа на настоящую — проверьте её на странице${url ? `: ${url}` : '.'}`
    : `But its price looks wrong — check it on the page${url ? `: ${url}` : '.'}`
}
