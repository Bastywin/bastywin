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
  /** The site's own city for its address, read off the request (Craigslist's «denver», Gumtree's «Manchester»). */
  cityOf?: (text: string) => string | undefined
  /** Within a list of several countries (EU): used only where the request or the computer is in its country. */
  where?: { text: RegExp; tz: RegExp }
  /** The language its search box takes. */
  lang?: string
  /** The search page for a service (someone to do something), where the site keeps services apart. */
  services?: (q: string, city?: string) => string
  /** The search page of private owners' ads only (Craigslist's "by owner"): its ads are then private people's. */
  owners?: (q: string, city?: string) => string
}

/** The request asks for private people's ads: "из рук в руки", "от частных лиц", "by owner", a board by name. */
export const OWNER_ASK =
  /(?<!\p{L})(?:из\s+рук\s+в\s+руки|от\s+частн\p{L}*|частн\p{L}*\s+(?:лиц\p{L}*|объявлен\p{L}*|предложен\p{L}*|владел\p{L}*|продав\p{L}*|арендодат\p{L}*)|частник\p{L}*|от\s+(?:собственник\p{L}*|хозя\p{L}*|владельц\p{L}*)|без\s+посредник\p{L}*|объявлени\p{L}*|барахолк\p{L}*|peer[\s-]?to[\s-]?peer|p2p|private\s+(?:sellers?|owners?|persons?|people|individuals?|listings?|ads?|landlords?)|by\s+(?:the\s+)?owners?|from\s+(?:private\s+)?(?:people|individuals|owners|locals)|classifieds?|kufar|куфар\p{L}*|avito|авито|olx|baraholka)(?!\p{L})/iu

const enc = encodeURIComponent

/** Craigslist's own sites of the larger US cities (no city: its main site picks the visitor's region). */
const CRAIGSLIST: Array<[RegExp, string]> = [
  [/new\s*york|brooklyn|manhattan|queens|bronx|nyc/i, 'newyork'], [/los\s*angeles|(?<![a-z])la(?![a-z])|hollywood/i, 'losangeles'],
  [/chicago/i, 'chicago'], [/houston/i, 'houston'], [/phoenix/i, 'phoenix'], [/philadelphia|philly/i, 'philadelphia'],
  [/san\s*antonio/i, 'sanantonio'], [/san\s*diego/i, 'sandiego'], [/dallas|fort\s*worth/i, 'dallas'], [/austin/i, 'austin'],
  [/san\s*francisco|oakland|san\s*jose|bay\s*area|sf(?![a-z])/i, 'sfbay'], [/seattle/i, 'seattle'], [/denver/i, 'denver'],
  [/boston/i, 'boston'], [/miami/i, 'miami'], [/atlanta/i, 'atlanta'], [/washington|(?<![a-z])dc(?![a-z])/i, 'washingtondc'],
  [/portland/i, 'portland'], [/las\s*vegas/i, 'lasvegas'], [/detroit/i, 'detroit'], [/minneapolis|st\.?\s*paul/i, 'minneapolis'],
  [/orlando/i, 'orlando'], [/tampa/i, 'tampa'], [/charlotte/i, 'charlotte'], [/nashville/i, 'nashville'], [/sacramento/i, 'sacramento'],
  [/st\.?\s*louis/i, 'stlouis'], [/pittsburgh/i, 'pittsburgh'], [/baltimore/i, 'baltimore'], [/raleigh|durham/i, 'raleigh'],
  [/salt\s*lake/i, 'saltlakecity'], [/kansas\s*city/i, 'kansascity'], [/columbus/i, 'columbus'], [/indianapolis/i, 'indianapolis'],
  [/cleveland/i, 'cleveland'], [/cincinnati/i, 'cincinnati'], [/new\s*orleans/i, 'neworleans'], [/honolulu|hawaii/i, 'honolulu'],
]
const craigslistCity = (text: string) => CRAIGSLIST.find(([re]) => re.test(text))?.[1]
const craigslistUrl = (cat: string, q: string, city?: string, owners = false) =>
  `https://www.craigslist.org/search/${city ? `area/${city}?cat=${cat}&` : `${cat}?`}${owners ? 'purveyor=owner&' : ''}query=${enc(q).replace(/%20/g, '+')}`

/** Gumtree takes the town as typed: the British town the request names. */
const GB_TOWNS =
  /(?<!\p{L})(london|manchester|birmingham|leeds|glasgow|liverpool|edinburgh|bristol|sheffield|cardiff|belfast|newcastle|nottingham|leicester|southampton|brighton|coventry|hull|bradford|stoke|wolverhampton|plymouth|derby|swansea|reading|aberdeen|york|oxford|cambridge|milton keynes|portsmouth|norwich|luton|bolton|sunderland)(?!\p{L})/iu
const gumtreeTown = (text: string) => GB_TOWNS.exec(text)?.[1]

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
  { id: 'olx-pl', name: 'OLX.pl', host: 'olx.pl', country: 'EU', kind: 'used', currency: 'PLN', live: 'refused', search: (q) => `https://www.olx.pl/oferty/q-${enc(q.trim().replace(/\s+/g, '-'))}/?search%5Border%5D=filter_float_price:asc`, lang: 'Polish',
    where: { text: /(?<!\p{L})(polsk\p{L}*|poland|polish|warszaw\p{L}*|warsaw|krak[oó]w\p{L}*|krakow|wroc[lł]aw\p{L}*|gda[nń]sk\p{L}*|pozna[nń]\p{L}*|[lł][oó]d[zź]|szczecin\p{L}*|lublin\p{L}*|katowic\p{L}*|польш\p{L}*|варшав\p{L}*)(?!\p{L})|[ąęłńśźż]/iu, tz: /^Europe\/Warsaw$/ } },
  // Germany's own ad board (01-01, owner: people's own ads everywhere): read plainly, the search words in German
  { id: 'kleinanzeigen', name: 'Kleinanzeigen', host: 'kleinanzeigen.de', country: 'EU', kind: 'used', currency: 'EUR', live: 'ok', lang: 'German',
    search: (q) => `https://www.kleinanzeigen.de/s-${enc(q.trim().toLowerCase().replace(/\s+/g, '-'))}/k0`,
    where: { text: /(?<!\p{L})(deutschland|germany|german|berlin|hamburg|m[uü]nchen|munich|k[oö]ln|cologne|frankfurt|stuttgart|d[uü]sseldorf|leipzig|dresden|hannover|n[uü]rnberg|bremen|essen|dortmund|германи\p{L}*|берлин\p{L}*|мюнхен\p{L}*)(?!\p{L})|[äöüß]/iu, tz: /^Europe\/(Berlin|Busingen)$/ } },
  // Great Britain (it7 12-25 en-bike-week: «in Manchester, under £80» searched ebay.com and kept US listings in $)
  { id: 'ebay-uk', name: 'eBay.co.uk', host: 'ebay.co.uk', country: 'GB', kind: 'used', currency: 'GBP', live: 'untested', search: (q) => `https://www.ebay.co.uk/sch/i.html?_nkw=${enc(q).replace(/%20/g, '+')}&_sop=15`, more: (q) => `https://www.ebay.co.uk/sch/i.html?_nkw=${enc(q).replace(/%20/g, '+')}&_sop=12`, waitFor: 'li.s-card, li.s-item' },
  { id: 'amazon-uk', name: 'Amazon.co.uk', host: 'amazon.co.uk', country: 'GB', kind: 'new', currency: 'GBP', live: 'untested', search: (q) => `https://www.amazon.co.uk/s?k=${enc(q).replace(/%20/g, '+')}` },
  // Great Britain's ad board: the town as typed
  { id: 'gumtree', name: 'Gumtree', host: 'gumtree.com', country: 'GB', kind: 'used', currency: 'GBP', live: 'ok', lang: 'English', cityOf: gumtreeTown,
    search: (q, town) => `https://www.gumtree.com/search?q=${enc(q).replace(/%20/g, '+')}${town ? `&search_location=${enc(town)}` : ''}` },
  // USA and elsewhere
  // Craigslist: the city's own site; services are kept apart from things for sale
  { id: 'craigslist', name: 'Craigslist', host: 'craigslist.org', country: 'US', kind: 'used', currency: 'USD', live: 'ok', lang: 'English', cityOf: craigslistCity,
    // its own address form (the town's subdomain redirects there); the results are drawn by its script
    search: (q, city) => craigslistUrl('sss', q, city),
    services: (q, city) => craigslistUrl('bbb', q, city),
    owners: (q, city) => craigslistUrl('sss', q, city, true),
    // its drawn cards only: its script takes the plain list away before it draws them (run 11c 01-02: the plain list
    // ended the wait, and the page was read in between with nothing on it)
    waitFor: 'div.cl-search-result, li.cl-search-result' },
  { id: 'ebay', name: 'eBay', host: 'ebay.com', country: 'US', kind: 'used', currency: 'USD', live: 'ok', search: (q) => `https://www.ebay.com/sch/i.html?_nkw=${enc(q).replace(/%20/g, '+')}&_sop=15`, more: (q) => `https://www.ebay.com/sch/i.html?_nkw=${enc(q).replace(/%20/g, '+')}&_sop=12`, waitFor: 'li.s-card, li.s-item' },
  { id: 'amazon', name: 'Amazon', host: 'amazon.com', country: 'US', kind: 'new', currency: 'USD', live: 'untested', search: (q) => `https://www.amazon.com/s?k=${enc(q).replace(/%20/g, '+')}&s=price-asc-rank` },
]

export const shopsFor = (country: ShopCountry): Shop[] => SHOPS.filter((s) => s.country === country)

/** A shop of a list of several countries fits where the request names its country or the computer is there. */
export const placeFits = (s: Shop, text: string, tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''): boolean =>
  !s.where || s.where.text.test(text) || s.where.tz.test(tz)
