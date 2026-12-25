/**
 * Where things are sold, per country (owner 12-24: "for buying you need the list of places where these items are
 * sold"). One entry per shop: its search page with the words in it (cheapest first only where that does not bring up parts first), and
 * whether it sells new things, used things (people's ads), or compares shops' prices.
 *
 * `live` says what we know from real visits on 2026-12-24: 'ok' (read), 'refused' (an error or "turn off the VPN"
 * page instead of results, to Tor's address and to our server's), 'check' (a "are you human" check: the person
 * passes it in the shown window, we never get around it), 'untested'. Tor first everywhere; the Belarusian and
 * Russian shops refuse Tor and open directly when the person allows it.
 */

export type ShopCountry = 'BY' | 'RU' | 'EU' | 'GB' | 'US'

export type Shop = {
  id: string
  name: string
  host: string
  country: ShopCountry
  kind: 'new' | 'used' | 'compare'
  /** The search page for these words; `city` is the person's city key (minsk, moskva…) where the shop has one. */
  search: (q: string, city?: string) => string
  /**
   * A second results page to read when the first (cheapest first) holds only things that are not the thing: on eBay
   * the cheapest are empty boxes and cases, so the best-match page is read too.
   */
  more?: (q: string, city?: string) => string
  /** A selector that shows the results are on the page (else the page is read once it settles). */
  waitFor?: string
  /** The currency a bare "р." or no sign means on this shop. */
  currency: string
  live: 'ok' | 'refused' | 'check' | 'untested'
}

const enc = encodeURIComponent

/** Avito's city part of the address. */
const AVITO_CITY: Record<string, string> = { moskva: 'moskva', msk: 'moskva', spb: 'sankt-peterburg', kazan: 'kazan', ekb: 'ekaterinburg', nsk: 'novosibirsk', nn: 'nizhniy_novgorod' }

export const SHOPS: Shop[] = [
  // Belarus
  // newest first: sorted by price, Kufar's first page is all parts and accessories under 5 р.
  { id: 'kufar', name: 'Kufar', host: 'kufar.by', country: 'BY', kind: 'used', currency: 'BYN', live: 'ok', search: (q, city) => `https://www.kufar.by/l${city ? `/r~${city}` : ''}?query=${enc(q)}` },
  { id: 'baraholka', name: 'Onliner Барахолка', host: 'baraholka.onliner.by', country: 'BY', kind: 'used', currency: 'BYN', live: 'ok', search: (q) => `https://baraholka.onliner.by/search.php?q=${enc(q)}` },
  // Onliner's catalogue has no search results page (its search is a script overlay): not on the list for now
  { id: '21vek', name: '21vek.by', host: '21vek.by', country: 'BY', kind: 'new', currency: 'BYN', live: 'ok', search: (q) => `https://www.21vek.by/search/?term=${enc(q)}` },
  // Russia. The big marketplaces are read in their own order (sorted by price, their first page is all cases and
  // glass); we sort what matches ourselves.
  { id: 'avito', name: 'Авито', host: 'avito.ru', country: 'RU', kind: 'used', currency: 'RUB', live: 'ok', search: (q, city) => `https://www.avito.ru/${AVITO_CITY[city ?? ''] ?? 'rossiya'}?q=${enc(q)}` },
  { id: 'ozon', name: 'Ozon', host: 'ozon.ru', country: 'RU', kind: 'new', currency: 'RUB', live: 'refused', search: (q) => `https://www.ozon.ru/search/?text=${enc(q)}` },
  { id: 'ymarket', name: 'Яндекс Маркет', host: 'market.yandex.ru', country: 'RU', kind: 'compare', currency: 'RUB', live: 'check', search: (q) => `https://market.yandex.ru/search?text=${enc(q)}` },
  { id: 'wb', name: 'Wildberries', host: 'wildberries.ru', country: 'RU', kind: 'new', currency: 'RUB', live: 'ok', search: (q) => `https://www.wildberries.ru/catalog/0/search.aspx?search=${enc(q)}` },
  { id: 'dns', name: 'DNS', host: 'dns-shop.ru', country: 'RU', kind: 'new', currency: 'RUB', live: 'ok', search: (q) => `https://www.dns-shop.ru/search/?q=${enc(q)}` },
  // Europe
  { id: 'ebay-de', name: 'eBay.de', host: 'ebay.de', country: 'EU', kind: 'used', currency: 'EUR', live: 'ok', search: (q) => `https://www.ebay.de/sch/i.html?_nkw=${enc(q).replace(/%20/g, '+')}&_sop=15`, more: (q) => `https://www.ebay.de/sch/i.html?_nkw=${enc(q).replace(/%20/g, '+')}&_sop=12`, waitFor: 'li.s-card, li.s-item' },
  { id: 'idealo', name: 'idealo', host: 'idealo.de', country: 'EU', kind: 'compare', currency: 'EUR', live: 'ok', search: (q) => `https://www.idealo.de/preisvergleich/MainSearchProductCategory.html?q=${enc(q).replace(/%20/g, '+')}` },
  { id: 'amazon-de', name: 'Amazon.de', host: 'amazon.de', country: 'EU', kind: 'new', currency: 'EUR', live: 'refused', search: (q) => `https://www.amazon.de/s?k=${enc(q).replace(/%20/g, '+')}&s=price-asc-rank` },
  { id: 'olx-pl', name: 'OLX.pl', host: 'olx.pl', country: 'EU', kind: 'used', currency: 'PLN', live: 'refused', search: (q) => `https://www.olx.pl/oferty/q-${enc(q.trim().replace(/\s+/g, '-'))}/?search%5Border%5D=filter_float_price:asc` },
  // Great Britain (it7 12-25 en-bike-week: «in Manchester, under £80» searched ebay.com and kept US listings in $)
  { id: 'ebay-uk', name: 'eBay.co.uk', host: 'ebay.co.uk', country: 'GB', kind: 'used', currency: 'GBP', live: 'untested', search: (q) => `https://www.ebay.co.uk/sch/i.html?_nkw=${enc(q).replace(/%20/g, '+')}&_sop=15`, more: (q) => `https://www.ebay.co.uk/sch/i.html?_nkw=${enc(q).replace(/%20/g, '+')}&_sop=12`, waitFor: 'li.s-card, li.s-item' },
  { id: 'amazon-uk', name: 'Amazon.co.uk', host: 'amazon.co.uk', country: 'GB', kind: 'new', currency: 'GBP', live: 'untested', search: (q) => `https://www.amazon.co.uk/s?k=${enc(q).replace(/%20/g, '+')}` },
  // USA and elsewhere
  { id: 'ebay', name: 'eBay', host: 'ebay.com', country: 'US', kind: 'used', currency: 'USD', live: 'ok', search: (q) => `https://www.ebay.com/sch/i.html?_nkw=${enc(q).replace(/%20/g, '+')}&_sop=15`, more: (q) => `https://www.ebay.com/sch/i.html?_nkw=${enc(q).replace(/%20/g, '+')}&_sop=12`, waitFor: 'li.s-card, li.s-item' },
  { id: 'amazon', name: 'Amazon', host: 'amazon.com', country: 'US', kind: 'new', currency: 'USD', live: 'untested', search: (q) => `https://www.amazon.com/s?k=${enc(q).replace(/%20/g, '+')}&s=price-asc-rank` },
]

export const shopsFor = (country: ShopCountry): Shop[] => SHOPS.filter((s) => s.country === country)
