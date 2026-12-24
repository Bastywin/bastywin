import type { Lead, Profile } from '../leads/types'
import { priceOf } from './prompts'

/**
 * The answer to a purchase (a ticket, a car, a dishwasher), written by code: the offers that meet everything, cheapest
 * first, each with its price, its key facts and its link; then fares for other dates and what is not confirmed.
 *
 * Why (owner 12-24 "concrete results: exact prices and links, no overviews"; it1: the small model's three-line
 * summary named route pages with no price and dropped every link). A top agent answers "Ryanair DBV→KRK, Sat 26 Dec,
 * €29.79, <link>", and code writes that line without inventing anything.
 */
export function offerDigest(
  p: Profile,
  results: Lead[],
  o: { ru: boolean; good: number; since?: number; queries: number; pages: number }
): string {
  const ru = o.ru
  const must = (p.must ?? []).join(', ')
  const cost = (l: Lead) => priceOf(l.facts)?.price ?? Infinity
  const fits = results.filter((l) => l.fit >= o.good && !l.differs?.length).sort((a, b) => cost(a) - cost(b) || b.fit - a.fit)
  const other = results.filter((l) => l.differs?.length && priceOf(l.facts)).sort((a, b) => cost(a) - cost(b))
  const unsure = results.filter((l) => l.fit < o.good && !l.differs?.length).sort((a, b) => b.fit - a.fit || cost(a) - cost(b))
  const line = (l: Lead, i: number) => {
    const price = priceOf(l.facts)?.value ?? (ru ? 'цена не указана' : 'no price shown')
    const facts = (l.facts ?? [])
      .filter((f) => f.value && f.value !== priceOf(l.facts)?.value && !/price|cost|fare|цен|стоим|тариф/i.test(f.label))
      .slice(0, 2)
      .map((f) => f.value.slice(0, 60))
    const was = l.history?.length ? priceOf(l.history[l.history.length - 1].facts)?.value : undefined
    const fresh = o.since !== undefined && l.foundAt >= o.since ? (ru ? ' · НОВОЕ' : ' · NEW') : ''
    const note = l.differs?.length
      ? ru
        ? ` · не ${l.differs.join(', ')}`
        : ` · not ${l.differs.join(', ')}`
      : l.unknown?.length
        ? ru
          ? ` · не подтверждено: ${l.unknown.join(', ')}`
          : ` · not confirmed: ${l.unknown.join(', ')}`
        : ''
    return `${i + 1}. ${l.name.trim()} — ${price}${was && was !== price ? (ru ? ` (было ${was})` : ` (was ${was})`) : ''}${facts.length ? ` · ${facts.join(' · ')}` : ''}${note}${fresh} — ${l.url}`
  }
  const out: string[] = []
  if (fits.length) {
    out.push(ru ? `Подходят по всем условиям${must ? ` (${must})` : ''}: ${fits.length}. Сначала самые дешёвые:` : `Meet every condition${must ? ` (${must})` : ''}: ${fits.length}. Cheapest first:`)
    out.push(...fits.slice(0, 5).map(line))
  } else {
    out.push(ru ? `Ничего не выполняет все условия${must ? ` (${must})` : ''}.` : `Nothing meets every condition${must ? ` (${must})` : ''}.`)
  }
  if (other.length) {
    out.push(ru ? 'Цены этого маршрута на другие даты:' : 'Prices for other dates:')
    out.push(...other.slice(0, 3).map(line))
  }
  if (!fits.length && unsure.length) {
    out.push(ru ? 'Ближайшие, но страница не подтверждает всё:' : 'Closest, but the page does not confirm everything:')
    out.push(...unsure.slice(0, 3).map(line))
  }
  out.push(ru ? `Запросов: ${o.queries}, прочитано страниц: ${o.pages}.` : `Searches: ${o.queries}, pages read: ${o.pages}.`)
  return out.join('\n')
}
