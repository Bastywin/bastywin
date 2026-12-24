import type { Profile } from '../leads/types'

/**
 * Which searches are worth making.
 *
 * Why (owner's ticket task, 12-24: 84 searches in 2 hours, 1 result): the small model's rounds wrote the same search
 * again and again with one word changed ("flight Dubrovnik Tivat December 26-30 deals", "... cheap", "... comparison",
 * "... aggregator") and searched for the tools instead of the thing ("flight comparison sites", "flight search engine
 * comparison", "flight booking forums advice"). A top agent never repeats a search in other words, and when it wants
 * offers it searches for the offers, not for sites about sites.
 */

/** Words that change nothing about what a search finds. */
const FILLER = new Set(
  (
    'a an the of for in on at to and or with best top cheap cheapest low cost budget deal deals offer offers ' +
    'option options price prices specific last minute compare comparison aggregator find search online now today ' +
    'info information list buy book booking sale available good great new latest 2026 2027 ' +
    'дешево дешевые дешевый недорого лучшие лучший цены цена купить найти онлайн сейчас список варианты вариант ' +
    'акции акция скидки скидка выгодно выгодные недорогие'
  ).split(' ')
)
const stem = (w: string) => w.toLowerCase().replace(/ё/g, 'е').slice(0, 5)

/** A search as the set of words that decide what it finds ("flight Dubrovnik Tivat December 26-30 deals" = "... cheap"). */
export function queryKey(text: string): string {
  const ws = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}-]+/u)
    .filter((w) => w && !FILLER.has(w))
    .map(stem)
  return [...new Set(ws)].sort().join(' ')
}

/** Searches for the tools, not the thing: comparison or review sites, search engines, forums asking for advice. */
const META =
  /\b(?:comparison|review|booking|search|travel|aggregator)\s+(?:sites?|engines?|platforms?|websites?|apps?)\b|\bsearch engines?\b|\b(?:forums?|reddit)\b.*\b(?:advice|recommendations?|tips)\b|\b(?:advice|tips)\b.*\bforums?\b|сайты?\s+(?:сравнения|отзывов|бронирования)|агрегатор\p{L}*\s+(?:сайт|билет)/iu

/**
 * A search not worth making for this plan: for offers (a ticket, a used car, a dishwasher), one that looks for sites
 * about sites; for a trip with alternative starts, one that writes two starts side by side as if one were the end.
 */
export function uselessQuery(text: string, p: Profile): string | undefined {
  if (p.resultKind === 'offer' && META.test(text)) return 'searches for sites, not offers'
  const from = p.checks?.trip?.from ?? []
  if (from.length > 1) {
    const low = text.toLowerCase()
    const at = from.map((f) => low.indexOf(stem(f))).filter((i) => i >= 0)
    if (at.length > 1 && !/\b(?:from|to|or)\b|(?:^|\s)(?:из|в|или)\s/.test(low)) return 'two starts as one route'
  }
  return undefined
}
