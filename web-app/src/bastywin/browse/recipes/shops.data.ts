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

/**
 * Russian towns as a request names them (any case: «в Самаре», «Самара»), with their part of Avito's and Юла's
 * addresses (the same on both, checked on Юла's town list 01-02) and Фарпост's for the Far East. Words that are also
 * ordinary words or names are left out («находка», «Артём», «Владимир», «Орёл», «Чита», «Киров»).
 */
const RU_TOWNS: Array<[string, string, string, string?]> = [
  // («Москвич» is a car)
  [String.raw`москв(?:а|е|у|ы|ой)|moscow`, 'moskva', 'Москва'],
  [String.raw`(?:санкт-)?петербург\p{L}{0,2}|питер\p{L}{0,2}|спб|saint petersburg|st\.? petersburg`, 'sankt-peterburg', 'Санкт-Петербург'],
  [String.raw`новосибирск\p{L}{0,2}|novosibirsk`, 'novosibirsk', 'Новосибирск'],
  [String.raw`екатеринбург\p{L}{0,2}|екб|yekaterinburg|ekaterinburg`, 'ekaterinburg', 'Екатеринбург'],
  // «казан» alone is a cooking pot
  [String.raw`казан(?:ь|и|ью)|kazan`, 'kazan', 'Казань'],
  [String.raw`нижн\p{L}{0,3}\s+новгород\p{L}{0,2}|nizhn(?:y|iy|ij) novgorod`, 'nizhniy_novgorod', 'Нижний Новгород'],
  [String.raw`челябинск\p{L}{0,2}|chelyabinsk`, 'chelyabinsk', 'Челябинск'],
  [String.raw`самар(?:а|е|у|ы|ой)|samara`, 'samara', 'Самара'],
  [String.raw`омск(?:е|а|у|ом)?|omsk`, 'omsk', 'Омск'],
  // («ростовая кукла» is a costume)
  [String.raw`ростов(?:а|е|у|ом)?(?:[-\s]на[-\s]дону)?|rostov(?:[-\s]on[-\s]don)?`, 'rostov-na-donu', 'Ростов-на-Дону'],
  [String.raw`уф(?:а|е|у|ы|ой)|ufa`, 'ufa', 'Уфа'],
  [String.raw`красноярск\p{L}{0,2}|krasnoyarsk`, 'krasnoyarsk', 'Красноярск'],
  [String.raw`воронеж\p{L}{0,2}|voronezh`, 'voronezh', 'Воронеж'],
  [String.raw`перм(?:ь|и|ью)`, 'perm', 'Пермь'],
  [String.raw`волгоград\p{L}{0,2}|volgograd`, 'volgograd', 'Волгоград'],
  [String.raw`краснодар\p{L}{0,2}|krasnodar`, 'krasnodar', 'Краснодар'],
  [String.raw`саратов\p{L}{0,2}|saratov`, 'saratov', 'Саратов'],
  [String.raw`тюмен(?:ь|и|ью)|tyumen`, 'tyumen', 'Тюмень'],
  [String.raw`тольятти|togliatti|tolyatti`, 'tolyatti', 'Тольятти'],
  [String.raw`ижевск\p{L}{0,2}|izhevsk`, 'izhevsk', 'Ижевск'],
  [String.raw`барнаул\p{L}{0,2}|barnaul`, 'barnaul', 'Барнаул'],
  [String.raw`ульяновск\p{L}{0,2}|ulyanovsk`, 'ulyanovsk', 'Ульяновск'],
  [String.raw`иркутск\p{L}{0,2}|irkutsk`, 'irkutsk', 'Иркутск'],
  [String.raw`хабаровск\p{L}{0,2}|khabarovsk`, 'habarovsk', 'Хабаровск', 'khabarovsk'],
  [String.raw`ярославл(?:ь|е|я|ю|ем)|yaroslavl`, 'yaroslavl', 'Ярославль'],
  [String.raw`владивосток\p{L}{0,2}|vladivostok`, 'vladivostok', 'Владивосток', 'vladivostok'],
  [String.raw`махачкал\p{L}{0,2}|makhachkala`, 'mahachkala', 'Махачкала'],
  [String.raw`томск\p{L}{0,2}|tomsk`, 'tomsk', 'Томск'],
  [String.raw`оренбург\p{L}{0,2}|orenburg`, 'orenburg', 'Оренбург'],
  [String.raw`кемерово|kemerovo`, 'kemerovo', 'Кемерово'],
  [String.raw`новокузнецк\p{L}{0,2}|novokuznetsk`, 'novokuznetsk', 'Новокузнецк'],
  [String.raw`рязан(?:ь|и|ью)|ryazan`, 'ryazan', 'Рязань'],
  [String.raw`астрахан(?:ь|и|ью)|astrakhan`, 'astrahan', 'Астрахань'],
  [String.raw`пенз(?:а|е|у|ы|ой)|penza`, 'penza', 'Пенза'],
  [String.raw`липецк\p{L}{0,2}|lipetsk`, 'lipetsk', 'Липецк'],
  [String.raw`тул(?:а|е|у|ы|ой)`, 'tula', 'Тула'],
  [String.raw`калининград\p{L}{0,2}|kaliningrad`, 'kaliningrad', 'Калининград'],
  [String.raw`курск(?:е|а|у|ом)?|kursk`, 'kursk', 'Курск'],
  [String.raw`ставропол(?:ь|е|я|ю|ем)|stavropol`, 'stavropol', 'Ставрополь'],
  [String.raw`сочи|sochi`, 'sochi', 'Сочи'],
  [String.raw`калуг(?:а|е|у|и|ой)|kaluga`, 'kaluga', 'Калуга'],
  [String.raw`твер(?:ь|и)|tver`, 'tver', 'Тверь'],
  [String.raw`белгород\p{L}{0,2}|belgorod`, 'belgorod', 'Белгород'],
  [String.raw`брянск\p{L}{0,2}|bryansk`, 'bryansk', 'Брянск'],
  [String.raw`чебоксар(?:ы|ах)|cheboksary`, 'cheboksary', 'Чебоксары'],
  [String.raw`сургут\p{L}{0,2}|surgut`, 'surgut', 'Сургут'],
  [String.raw`мурманск\p{L}{0,2}|murmansk`, 'murmansk', 'Мурманск'],
  [String.raw`архангельск\p{L}{0,2}|arkhangelsk`, 'arhangelsk', 'Архангельск'],
  [String.raw`якутск\p{L}{0,2}|yakutsk`, 'yakutsk', 'Якутск'],
  [String.raw`улан-удэ|ulan-ude`, 'ulan-ude', 'Улан-Удэ'],
  [String.raw`петрозаводск\p{L}{0,2}|petrozavodsk`, 'petrozavodsk', 'Петрозаводск'],
  [String.raw`южно-сахалинск\p{L}{0,2}|yuzhno-sakhalinsk`, 'yuzhno-sahalinsk', 'Южно-Сахалинск', 'yuzhno-sakhalinsk'],
  [String.raw`комсомольск\p{L}{0,2}[-\s]на[-\s]амуре|komsomolsk-on-amur`, 'komsomolsk-na-amure', 'Комсомольск-на-Амуре', 'komsomolsk-na-amure'],
  [String.raw`магадан\p{L}{0,2}|magadan`, 'magadan', 'Магадан', 'magadan'],
  [String.raw`уссурийск\p{L}{0,2}|ussuriysk`, 'ussuriysk', 'Уссурийск', 'ussuriisk'],
  // two towns have this name on Юла and Avito: Фарпост's only
  [String.raw`благовещенск\p{L}{0,2}|blagoveshchensk`, '', 'Благовещенск', 'blagoveshchensk'],
  [String.raw`биробиджан\p{L}{0,2}|birobidzhan`, 'birobidzhan', 'Биробиджан', 'birobidzhan'],
]
const townRe = (p: string) => new RegExp(String.raw`(?<![\p{L}-])(?:${p})(?![\p{L}-])`, 'iu')
const RU_TOWN_RES = RU_TOWNS.map(([p, slug, name, farpost]) => ({ re: townRe(p), slug, name, farpost }))
/** The Russian town a request names (the first on our list it names), with its board addresses. */
export const ruTown = (text: string): { slug: string; name: string; farpost?: string } | undefined => RU_TOWN_RES.find((t) => t.re.test(text))
/** A Far East town Фарпост has its own pages for. */
const FAR_EAST = townRe(RU_TOWNS.filter((t) => t[3]).map((t) => t[0]).join('|'))

export const SHOPS: Shop[] = [
  // Belarus
  // newest first: sorted by price, Kufar's first page is all parts and accessories under 5 р.
  { id: 'kufar', name: 'Kufar', host: 'kufar.by', country: 'BY', kind: 'used', currency: 'BYN', live: 'ok', search: (q, city) => `https://www.kufar.by/l${city ? `/r~${city}` : ''}?query=${enc(q)}` },
  { id: 'baraholka', name: 'Onliner Барахолка', host: 'baraholka.onliner.by', country: 'BY', kind: 'used', currency: 'BYN', live: 'ok', search: (q) => `https://baraholka.onliner.by/search.php?q=${enc(q)}` },
  // Onliner's catalogue has no search results page (its search is a script overlay): not on the list for now
  { id: '21vek', name: '21vek.by', host: '21vek.by', country: 'BY', kind: 'new', currency: 'BYN', live: 'ok', search: (q) => `https://www.21vek.by/search/?term=${enc(q)}` },
  // Russia. The big marketplaces are read in their own order (sorted by price, their first page is all cases and
  // glass); we sort what matches ourselves.
  { id: 'avito', name: 'Авито', host: 'avito.ru', country: 'RU', kind: 'used', currency: 'RUB', live: 'ok', cityOf: (t) => ruTown(t)?.slug || undefined,
    search: (q, city) => `https://www.avito.ru/${city ?? 'rossiya'}?q=${enc(q)}` },
  // people's ads like Avito's, all of Russia (VK); its cards are drawn by its script
  { id: 'youla', name: 'Юла', host: 'youla.ru', country: 'RU', kind: 'used', currency: 'RUB', live: 'ok', cityOf: (t) => ruTown(t)?.slug || undefined,
    search: (q, city) => `https://youla.ru/${city ?? 'all'}?q=${enc(q)}`, waitFor: 'figure[data-test-component="ProductCard"]' },
  // the Far East's board, used where the request names one of its towns; it asks busy addresses to tick "I am not a
  // robot" (the person ticks it; we never do)
  { id: 'farpost', name: 'Фарпост', host: 'farpost.ru', country: 'RU', kind: 'used', currency: 'RUB', live: 'check', cityOf: (t) => ruTown(t)?.farpost,
    where: { text: FAR_EAST, tz: /(?!)/ }, search: (q, city) => `https://www.farpost.ru/${city ?? 'vladivostok'}/?query=${enc(q)}` },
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
