import { urlKey } from '../leads/pipeline'

export type PageLink = { url: string; text: string }

const words = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1)

/**
 * A list entry's own page: the page's link whose words are the entry's name (and its price, when the link shows
 * one), found by code among the links the page itself has; never a link the model wrote.
 *
 * Why (it3 12-24): a craigslist search's "2025 Toyota RAV4 Hybrid LE AWD, $16,950" was kept with the search page as
 * its link, and a VIN report's "comparable listings" with the report's own address. A top agent hands over the
 * listing itself. A name that two links fit equally well gets none: a wrong item's link is worse than the list's.
 */
export function entryLink(links: PageLink[] | undefined, name: string, price: string | undefined, listUrl: string, place = ''): string | undefined {
  if (!links?.length) return undefined
  const want = [...new Set(words(name))]
  if (want.length < 2) return undefined
  const digits = (price ?? '').replace(/[.,]\d{2}(?!\d)/, '').replace(/\D/g, '')
  const list = urlKey(listUrl)
  const scored = links
    .filter((l) => l.url && urlKey(l.url) !== list)
    .map((l) => {
      const have = new Set(words(l.text))
      const cover = want.filter((w) => have.has(w)).length / want.length
      // "$16,950", "16 950 ₽": thousands written apart are one number
      const nums: string[] = l.text.replace(/(\d)[,.\u00a0\u202f ](?=\d{3}(?!\d))/g, '$1').match(/\d+/g) ?? []
      const priced = digits.length >= 2 && nums.includes(digits) ? 0.5 : 0
      const tight = have.size ? want.filter((w) => have.has(w)).length / have.size : 0
      return { url: l.url, cover, score: cover + priced + tight * 0.1 }
    })
    .filter((s) => s.cover >= 0.8)
    .sort((a, b) => b.score - a.score)
  if (!scored.length) return byPriceAndPlace(links, digits, place, list)
  if (scored[1] && scored[1].score === scored[0].score && urlKey(scored[1].url) !== urlKey(scored[0].url)) return undefined
  return scored[0].url
}

/**
 * The one card on the list with the entry's price and place, when the entry is named by its description and not its
 * title (it11 12-25, Gumtree: "Ladies Reebok Paris Brand bicycle" £45 is the description of the card titled "Cheap
 * Ladies, city/commuter bike…", which links /p/city-bikes/…/15117263). Two such cards give none.
 */
function byPriceAndPlace(links: PageLink[], digits: string, place: string, list: string): string | undefined {
  const town = words(place.split(',')[0] ?? '')[0] ?? ''
  if (digits.length < 2 || town.length < 3) return undefined
  const hits = new Set(
    links
      .filter((l) => l.url && urlKey(l.url) !== list)
      .filter((l) => {
        const nums: string[] = l.text.replace(/(\d)[,.\u00a0\u202f ](?=\d{3}(?!\d))/g, '$1').match(/\d+/g) ?? []
        return nums.includes(digits) && words(l.text).includes(town)
      })
      .map((l) => urlKey(l.url))
  )
  if (hits.size !== 1) return undefined
  const key = [...hits][0]
  return links.find((l) => urlKey(l.url) === key)?.url
}
