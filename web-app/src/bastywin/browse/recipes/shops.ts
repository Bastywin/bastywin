import { Blocked, blockedLines, withSite, type BrowseDeps } from '../engine'
import type { Listing } from '../types'
import { OWNER_ASK, placeFits, ruTown, shopsFor, type Shop, type ShopCountry } from './shops.data'
import { BY_CITIES, RU_CITIES } from './tutors'

/**
 * Buying: every shop on the person's country list is visited (its own search page, cheapest first), the listings
 * are read off the page, the ones that are not the thing (a case, an empty box, spare parts) or over the budget are
 * put aside with why, and the answer gives the cheapest with price, shop and exact link, plus which shops could not
 * be read and why.
 */

type RawListing = {
  title: string
  priceText: string
  shippingText: string
  link: string
  condition: string
  location: string
  date: string
  seller: string
  /** The shop's own heading for it, when it has one (Kufar: «Велозапчасти», «Спрос» = someone wants to buy). */
  filed?: string
  /** The board says who placed it: a company (or a sole trader) = true, a private person = false; unknown = undefined. */
  business?: boolean
}

/**
 * Reads the listings of any shop's results page: the price tags are found, the repeated blocks around them are the
 * cards, and each card gives its title, price, delivery, link, condition, place and date. Runs inside the page
 * (self-contained). Also returns the start of the page text, to tell an error page from "no results".
 */
export function listingsExtract(doc: Document, pageUrl?: string): { items: RawListing[]; pageText: string; title: string; noneSaid?: boolean } {
  const clean = (s: unknown) =>
    String(s == null ? '' : s)
      .replace(/[\s   ]+/g, ' ')
      .replace(/[⁦-⁩​-‏]/g, '')
      .trim()
  // ƃ and Ҕ: the Belarusian rouble's sign as Onliner and 21vek draw it (their fonts); "р." elsewhere
  const CUR = String.raw`(?:€|\$|£|zł|Br|BYN|бел\.?\s?руб\.?|руб\.?|р\.|₽|ƃ|Ҕ|EUR|USD|PLN|GBP|RUB)`
  const NUM = String.raw`(?:\d{1,3}(?:[ \u00a0\u202f\u2009.,]\d{3})+(?:\s?[.,]\d{1,2})?|\d+(?:\s?[.,]\d{1,2})?)`
  const PRICE = new RegExp(String.raw`(?:${CUR}\s?${NUM})|(?:${NUM}\s?${CUR})`)
  // ",39 Ҕ" is the end of "520 ,39 Ҕ" (the shop splits the number); "от 25,59 Ҕ/мес" is an instalment, not the price
  const isPrice = (t: string) => t.length >= 2 && t.length <= 48 && PRICE.test(t) && !/^[.,]/.test(t) && !/\/\s?мес|в месяц|per month|\/\s?mo\b|\/\s?monat|mtl\./i.test(t)
  const body = doc.body
  if (!body) return { items: [], pageText: '', title: clean(doc.title) }
  const base = pageUrl || (doc.location && doc.location.href) || ''
  // the smallest elements that hold one price tag ("$1.99", "1 299 р.", "ab 199,00 €")
  const priceEls: Element[] = []
  for (const el of Array.from(body.querySelectorAll('*'))) {
    if (/^(SCRIPT|STYLE|NOSCRIPT|SVG|OPTION|SELECT|INPUT|TEXTAREA)$/i.test(el.tagName)) continue
    const t = clean(el.textContent)
    if (!isPrice(t)) continue
    if (Array.from(el.children).some((ch) => isPrice(clean(ch.textContent)))) continue
    priceEls.push(el)
  }
  const sig = (el: Element) =>
    el.tagName +
    '.' +
    Array.from(el.classList)
      .filter((c) => !/\d/.test(c))
      .sort()
      .slice(0, 3)
      .join('.')
  const hasPrice = (x: Element) => priceEls.some((q) => x.contains(q))
  const linkOf = (x: Element) =>
    Array.from(x.querySelectorAll('a[href]')).find((a) => {
      const h = a.getAttribute('href') || ''
      return h && !h.startsWith('#') && !/^javascript:/i.test(h)
    })
  // a card: a block repeated beside its siblings (same tag and classes), with a price and a link of its own
  const cards: Element[] = []
  for (const pe of priceEls) {
    let a: Element = pe
    for (let depth = 0; depth < 14 && a.parentElement && a.parentElement !== body; depth++) {
      const p: Element = a.parentElement
      const s = sig(a)
      const same = Array.from(p.children).filter((x) => x !== a && sig(x) === s && hasPrice(x))
      const text = clean(a.textContent)
      if (same.length >= 2 && (linkOf(a) || a.tagName === 'A') && text.length >= 20) {
        if (!cards.includes(a)) cards.push(a)
        break
      }
      a = p
    }
  }
  // the list is the biggest group of such cards (plus groups nearly as big: "VIP" and ordinary ads)
  const groups = new Map<string, Element[]>()
  for (const c of cards) {
    if (cards.some((o) => o !== c && o.contains(c))) continue
    const k = sig(c) + '|' + (c.parentElement ? sig(c.parentElement) : '')
    groups.set(k, [...(groups.get(k) || []), c])
  }
  const sizes = Array.from(groups.values()).map((g) => g.length)
  const biggest = sizes.length ? Math.max(...sizes) : 0
  const chosen = Array.from(groups.values())
    .filter((g) => g.length >= 3 && g.length >= biggest * 0.4)
    .flat()
  const COND = /^(new|brand new|used|pre-owned|open box|refurbished|excellent - refurbished|very good - refurbished|good - refurbished|for parts or not working|neu|gebraucht|neuwertig|новый|новая|новое|новые|б\/у|бу|восстановленный|nowy|nowe|używany|używane)$/i
  const DATE = /^(сегодня|вчера|today|yesterday|heute|gestern|dzisiaj|wczoraj)\b|^\d{1,2}\s(янв|фев|мар|апр|ма[йя]|июн|июл|авг|сен|окт|ноя|дек)\S*|^\d{1,2}:\d{2}$|^\d{1,2}\.\d{1,2}\.\d{2,4}$/i
  const LOC = /^located in |^from |(минск|москва|гомель|брест|гродно|витебск|могил[её]в|санкт-петербург|казань|обл\.|область|район|р-н)/i
  // (it8, rixtrema-42: an "in Manchester, used is fine" pickup ranked rows as open when the card said "Collection in
  // Bolton" or "Located in: Stockport") the item's town, collection place first: it is nearer than "Located in <country>"
  const NEAR = /^(?:collection|pick[- ]?up|abholung) (?:in|from|at|only from):?\s(?!person\b)/i
  const LOC_PREFIX = /^(?:located in|item location|collection (?:in|from|at|only from)|pick[- ]?up (?:in|from|at)|abholung in):?\s*/i
  const items: RawListing[] = []
  for (const card of chosen) {
    const leaves = Array.from(card.querySelectorAll('*'))
      .filter((e) => !Array.from(e.children).some((ch) => clean(ch.textContent)))
      .map((e) => clean(e.textContent))
      .filter((t) => t && t.length <= 160)
    // not the cart, favourites, compare or sign-in links a card carries (Wildberries' longest link is its cart)
    const anchors = Array.from(card.querySelectorAll('a[href]')).filter((a) => !/^(#|javascript:)/i.test(a.getAttribute('href') || '') && !/\/(lk|cart|basket|korzina|wishlist|favou?rites?|compare|login|signin|auth)(\/|\?|$)/i.test(a.getAttribute('href') || ''))
    if (card.tagName === 'A') anchors.unshift(card)
    // screen-reader words inside links ("Opens in a new window or tab", in the shop's language) are not the title
    const HIDDEN = /Opens in a new window or tab|Wird in neuem Fenster oder Tab geöffnet|S'ouvre dans une nouvelle fenêtre ou un nouvel onglet|Si apre in una nuova finestra o scheda|Se abre en una nueva ventana o pestaña|Otwiera się w nowym oknie lub karcie|Открывается в новом окне или вкладке/gi
    const visibleText = (el: Element) => {
      const c = el.cloneNode(true) as Element
      for (const h of Array.from(c.querySelectorAll('.clipped, .sr-only, .visually-hidden, [aria-hidden="true"]'))) h.remove()
      return clean(c.textContent).replace(HIDDEN, '').trim()
    }
    // a link drawn over the whole card has no text, only its label (Wildberries)
    const textOf = (a: Element) => visibleText(a) || clean(a.getAttribute('aria-label'))
    const titled = card.querySelector('[class*="title" i], h1, h2, h3, h4, [itemprop="name"]')
    // the link of the title (Барахолка's longer link under it is its forum section), else the longest link
    const titleLink = titled && ((titled.matches('a[href]') ? titled : titled.querySelector('a[href]')) || titled.closest('a[href]'))
    const main = (titleLink && anchors.includes(titleLink) ? titleLink : undefined) || anchors.slice().sort((x, y) => textOf(y).length - textOf(x).length)[0] || anchors[0]
    if (!main) continue
    let link = ''
    try {
      link = new URL(main.getAttribute('href') || '', base).href
    } catch {
      continue
    }
    const img = card.querySelector('img[alt]')
    const title = [titled ? visibleText(titled) : '', textOf(main), main.getAttribute('title') || '', img ? clean(img.getAttribute('alt')).replace(/\s*(Image|Bild) \d+ (of|von) \d+$/i, '') : '']
      .map((t) => t.replace(HIDDEN, '').replace(/^(New listing|Neues Angebot|Новое объявление)\s*/i, '').trim())
      .find((t) => t.length >= 4 && !isPrice(t))
    if (!title) continue
    const prices = Array.from(card.querySelectorAll('*')).filter((e) => priceEls.includes(e))
    const shipEl = prices.find((e) => /^\+/.test(clean(e.textContent)) || /deliver|shipping|postage|versand|доставк|dostaw/i.test(clean(e.parentElement ? e.parentElement.textContent : '')))
    const priceEl = prices.find((e) => e !== shipEl && !/^\+/.test(clean(e.textContent)) && !/^(was|statt|uvp)\b/i.test(clean(e.textContent)) && !(e.closest('s, del, strike')))
    if (!priceEl) continue
    const freeShip = leaves.find((t) => /^free (delivery|shipping)|^kostenloser versand|^бесплатная доставка/i.test(t))
    items.push({
      title: title.slice(0, 200),
      priceText: clean(priceEl.textContent),
      shippingText: shipEl ? clean(shipEl.textContent) : freeShip ? '0' : '',
      link,
      condition: leaves.find((t) => COND.test(t)) || '',
      location: (leaves.find((t) => NEAR.test(t) && t.length <= 80) || leaves.find((t) => (LOC.test(t) || LOC_PREFIX.test(t)) && t.length <= 80) || '').replace(LOC_PREFIX, ''),
      date: leaves.find((t) => DATE.test(t)) || '',
      seller: '',
    })
  }
  // the page itself says nothing was found (else a page without ads may simply not have loaded)
  const NONE_SAID = /ничего не (?:найдено|нашлось|нашли)|не найдено ни|объявлений не найдено|не нашлось|товаров сейчас нет|нет (?:объявлений|товаров|результатов)|(?<![\d\s])0 объявлений|no (?:exact )?(?:results|matches)|nothing (?:was )?found|no (?:items|listings|ads) (?:were )?found|keine (?:ergebnisse|treffer|anzeigen)|nichts gefunden|brak (?:wyników|ogłoszeń)|nie znaleźliśmy/i
  const full = clean(body.textContent)
  return { items, pageText: full.slice(0, 400), title: clean(doc.title), noneSaid: NONE_SAID.test(full) }
}

/**
 * DNS: its price tags arrive by a second request that may not come (over Tor it often does not); the card's own
 * delivery widget carries the price (data-price), so the card is read from there when the tag is missing.
 */
export function dnsExtract(doc: Document): RawListing[] {
  const clean = (s: unknown) =>
    String(s == null ? '' : s)
      .replace(/[\s\u00a0]+/g, ' ')
      .trim()
  const out: RawListing[] = []
  for (const card of Array.from(doc.querySelectorAll('.catalog-product'))) {
    const a = card.querySelector('a.catalog-product__name') as HTMLAnchorElement | null
    if (!a) continue
    const tag = clean(card.querySelector('.product-buy__price')?.textContent)
    const data = card.querySelector('[data-price]')?.getAttribute('data-price')
    const priceText = /\d/.test(tag) ? tag : data && /^\d+$/.test(data) ? `${data} ₽` : ''
    if (!priceText) continue
    let link = ''
    try {
      link = new URL(a.getAttribute('href') || '', 'https://www.dns-shop.ru/').href
    } catch {
      continue
    }
    out.push({ title: clean(a.textContent).replace(/\s*\[[^\]]*\]\s*$/, ''), priceText, shippingText: '', link, condition: 'new', location: '', date: '', seller: '' })
  }
  return out
}

/**
 * Kufar keeps its ads in the page's JSON (Next.js): read from there when present (title, price in BYN, place, date,
 * link), else the generic reader is used. Self-contained.
 */
/**
 * Craigslist's results (run 11, 01-01: the generic reader found none; the app read the page before its script drew
 * them): its cards (gallery or list: title, price, place, date, the ad's link) or, without its script, its plain list.
 * Self-contained.
 */
export function craigslistExtract(doc: Document): RawListing[] {
  const clean = (s: unknown) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim()
  const out: RawListing[] = []
  const seen: Record<string, true> = {}
  const add = (title: string, link: string, priceText: string, location: string, date: string) => {
    if (!title || !link || seen[link]) return
    seen[link] = true
    out.push({ title, priceText, shippingText: '', link, condition: 'used', location, date, seller: '' })
  }
  for (const c of Array.from(doc.querySelectorAll('.cl-search-result'))) {
    const a = c.querySelector('a.posting-title') || c.querySelector('a.main') || c.querySelector('a[href]')
    const title = clean(c.querySelector('.posting-title .label')?.textContent) || clean(c.getAttribute('title')) || clean(a?.textContent)
    add(title, a?.getAttribute('href') || '', clean(c.querySelector('.priceinfo')?.textContent), clean(c.querySelector('.result-location')?.textContent), clean(c.querySelector('.result-posted-date')?.textContent))
  }
  if (!out.length) {
    for (const li of Array.from(doc.querySelectorAll('li.cl-static-search-result'))) {
      const a = li.querySelector('a[href]')
      add(clean(li.querySelector('.title')?.textContent) || clean(li.getAttribute('title')), a?.getAttribute('href') || '', clean(li.querySelector('.price')?.textContent), clean(li.querySelector('.location')?.textContent), '')
    }
  }
  return out
}

/**
 * Юла: its script draws the cards (a linked figure with the name, the price and the town); the general reader misses
 * the first row, which is laid out apart (01-02: the cheapest minivan, a Citroen Berlingo, was in it). Ad cards
 * between them have no figure and are not read.
 */
export function youlaExtract(doc: Document): RawListing[] {
  const clean = (s: unknown) => String(s == null ? '' : s).replace(/[\s\u00a0]+/g, ' ').trim()
  const out: RawListing[] = []
  const seen: Record<string, true> = {}
  for (const f of Array.from(doc.querySelectorAll('figure[data-test-component="ProductCard"]'))) {
    const a = f.closest('a[href]')
    let link = ''
    try {
      link = new URL(a?.getAttribute('href') || '', 'https://youla.ru/').href
    } catch {
      continue
    }
    if (!a?.getAttribute('href')) continue
    const title = clean(a?.getAttribute('title')) || clean(f.querySelector('[data-test-block="ProductName"]')?.textContent)
    if (!title || !link || seen[link]) continue
    seen[link] = true
    const price = f.querySelector('[data-test-component="Price"]') || f.querySelector('[data-test-block="ProductPrice"]')
    // «95 000 ₽руб.»: the sign, not the word drawn under it
    const priceText = clean(price?.textContent).replace(/\s*₽?\s*руб\.?$/, ' ₽')
    out.push({ title, priceText, shippingText: '', link, condition: '', location: clean(f.querySelector('[data-test-component="Badges"]')?.textContent), date: '', seller: '' })
  }
  return out
}

export function kufarExtract(doc: Document): RawListing[] {
  const el = doc.getElementById('__NEXT_DATA__')
  if (!el) return []
  let data: unknown
  try {
    data = JSON.parse(el.textContent || '')
  } catch {
    return []
  }
  const out: RawListing[] = []
  const seen = new Set<unknown>()
  const param = (list: unknown, key: string): string => {
    if (!Array.isArray(list)) return ''
    const p = list.find((x) => x && (x.p === key || x.pl === key))
    return p ? String(p.vl ?? p.v ?? '') : ''
  }
  const walk = (x: unknown, depth: number) => {
    if (!x || typeof x !== 'object' || depth > 12 || seen.has(x)) return
    seen.add(x)
    if (Array.isArray(x)) {
      for (const y of x) walk(y, depth + 1)
      return
    }
    const o = x as Record<string, unknown>
    if (typeof o.ad_link === 'string' && typeof o.subject === 'string') {
      // price_byn is in kopecks ("15000" = 150 р.); "0" = free or by agreement
      const kop = Number(o.price_byn ?? 0)
      out.push({
        title: o.subject,
        priceText: kop > 0 ? `${(kop / 100).toFixed(kop % 100 ? 2 : 0)} р.` : '',
        shippingText: '',
        link: o.ad_link,
        condition: param(o.ad_parameters, 'condition'),
        location: [param(o.ad_parameters, 'region'), param(o.ad_parameters, 'area')].filter(Boolean).join(', '),
        date: typeof o.list_time === 'string' ? o.list_time.slice(0, 10) : '',
        seller: param(o.account_parameters, 'name'),
        // Kufar marks the ads of companies and sole traders; the rest are private people's
        business: typeof o.company_ad === 'boolean' ? o.company_ad : undefined,
        filed: [param(o.ad_parameters, 'category'), ...Object.values(o.ad_parameters ?? []).map((x) => (x && typeof x === 'object' && /_type$/.test(String((x as { p?: string }).p)) && (x as { p?: string }).p !== 'remuneration_type' ? String((x as { vl?: string }).vl ?? '') : ''))].filter(Boolean).join(' / '),
      })
      return
    }
    for (const v of Object.values(o)) walk(v, depth + 1)
  }
  walk(data, 0)
  return out
}

/** "1 299,00 €" -> 1299, "$1,299.99" -> 1299.99, "1.299 €" -> 1299, "34 — 37 р." -> 34. */
export function parsePrice(text: string, defaultCurrency: string): { value: number; currency: string } | undefined {
  const t = text.replace(/[\u00a0\u202f\u2009]/g, ' ').replace(/(\d)\s+([.,]\d{1,2})(?!\d)/g, '$1$2')
  const m = /(\d{1,3}(?:[ .,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)/.exec(t)
  if (!m) return undefined
  let n = m[1].replace(/ /g, '')
  const seps = n.match(/[.,]/g) ?? []
  if (seps.length) {
    const last = Math.max(n.lastIndexOf('.'), n.lastIndexOf(','))
    const decimal = new Set(seps).size === 2 || (seps.length === 1 && n.length - last - 1 !== 3)
    n = decimal ? n.slice(0, last).replace(/[.,]/g, '') + '.' + n.slice(last + 1) : n.replace(/[.,]/g, '')
  }
  const value = Number(n)
  if (!Number.isFinite(value)) return undefined
  const currency = /€|eur/i.test(t)
    ? 'EUR'
    : /\$|usd/i.test(t)
      ? 'USD'
      : /£|gbp/i.test(t)
        ? 'GBP'
        : /zł|pln/i.test(t)
          ? 'PLN'
          : /byn|br\b|бел|ƃ|Ҕ/i.test(t)
            ? 'BYN'
            : /₽|rub/i.test(t)
              ? 'RUB'
              : /руб|р\./.test(t)
                ? defaultCurrency === 'BYN' ? 'BYN' : 'RUB'
                : defaultCurrency
  return { value, currency }
}

export type BuyQuery = {
  /** The thing, in the words a shop's search box takes ("велосипед", "airpods pro 2"). */
  product: string
  country: ShopCountry
  city?: string
  maxPrice?: number
  /** The currency of maxPrice (askedCurrency): a listing in another one is compared after a rough conversion. */
  currency?: string
  /** Things whose words the person used: "чехол" in the request means a case is wanted. */
  text: string
}

const MAIN_CURRENCY: Record<ShopCountry, string> = { BY: 'BYN', RU: 'RUB', EU: 'EUR', GB: 'GBP', US: 'USD' }

/** The currency a price limit is in: its sign or name in the request, else the country's own. */
export function askedCurrency(text: string, country: ShopCountry): string {
  if (/£|(?<!\p{L})(gbp|pounds?|фунт\p{L}*)(?!\p{L})/iu.test(text)) return 'GBP'
  if (/€|(?<!\p{L})(eur|euros?|евро)(?!\p{L})/iu.test(text)) return 'EUR'
  if (/₽|(?<!\p{L})(rub|руб\p{L}*)(?!\p{L})/iu.test(text) && country !== 'BY') return 'RUB'
  if (/(?<!\p{L})(byn|бел\.?\s?руб\p{L}*)(?!\p{L})/iu.test(text)) return 'BYN'
  if (/(?<!\p{L})(zł|zl|pln|złot\p{L}*)(?!\p{L})/iu.test(text)) return 'PLN'
  if (/\$|(?<!\p{L})(usd|dollars?|доллар\p{L}*)(?!\p{L})/iu.test(text)) return 'USD'
  return MAIN_CURRENCY[country]
}

/** Words that name the same thing in titles ("bicycle" for "bike"); the asked word's stem -> what also counts. */
// (it12 12-27 en-bike-week: «Kona Lanai 26in Wheels Grey Hardtail Adult MTB» was "no bike in the title")
// a minivan's ad names its model, not its kind (run 11b 01-01: «2007 Mazda 5» and a Chrysler «mobility van» were
// "not the thing (no minivan in the title)"); each name as ads write it and no other thing is called (no bare
// "caravan": a trailer in Britain; "kia sedona", not the town)
export const MINIVANS = ['mini van', 'mini-van', 'minivan', 'sienna', 'odyssey', 'grand caravan', 'dodge caravan', 'town & country', 'town and country', 'town&country', 'pacifica', 'kia sedona', 'kia carnival', 'nissan quest', 'mazda5', 'mazda 5', 'routan', 'chrysler voyager', 'grand voyager', 'plymouth voyager', 'previa', 'estima', 'alphard', 'touran', 'sharan', 'ford galaxy', 'zafira', 'renault scenic', 'grand scenic', 'renault espace', 'c-max', 's-max', 'seat alhambra', 'toyota verso', 'corolla verso', 'windstar', 'freestar', 'uplander', 'hyundai entourage', 'pontiac montana', 'staria', 'starex', 'hyundai h-1', 'vito tourer', 'v-class', 'caravelle', 'multivan', 'минивэн', 'минивен', 'микроавтобус',
  // (run 12 01-02, Юла in Moscow: Mazda MPV and Mitsubishi Xpander put aside as "no «минив» in the title") the
  // minivans Russian boards are full of. Avito keeps «Компактвэн» apart from «Минивэн»: the van-based five-seaters
  // (Berlingo, Partner, Kangoo, Doblo, Caddy), often the cargo version, are not on the list
  'mazda mpv', 'xpander', 'serena', 'stepwgn', 'step wgn', 'honda freed', 'toyota noah', 'voxy', 'sienta', 'elysion', 'elgrand',
  'toyota wish', 'honda stream', 'delica', 'stavic', 'rodius', 'chevrolet orlando', 'carens', 'grand picasso', 'grand c4 picasso',
  'spacetourer', 'tourneo custom', 'viano', 'premacy', 'vellfire', 'trajet', 'lodgy', 'ulysse', 'peugeot 807', 'citroen c8',
  'lancia voyager', 'toyota isis', 'honda mobilio', 'mitsubishi grandis', 'nissan presage', 'nissan lafesta', 'toyota ipsum', 'toyota estima']
const SAME_THING: Record<string, string[]> = {
  bike: ['bicycle', 'cycle', 'mtb', 'bmx'],
  bikes: ['bicycle', 'cycle', 'mtb', 'bmx'],
  bicycle: ['bike', 'mtb', 'bmx'],
  велосип: ['велик'],
  minivan: MINIVANS,
  minivans: MINIVANS,
  // the request's word is cut to its stem («минивэн» -> «минив»)
  минив: MINIVANS,
  минивэн: MINIVANS,
  минивен: MINIVANS,
  миниве: MINIVANS,
  минивэ: MINIVANS,
}

// (it7 12-25 en-bike-week: «Retrospec Remi Adult Bike Helmet» passed for "adult bike") an accessory named right after
// the thing ("Bike Helmet", "bike lock") or before it in Russian («Шлем велосипедный»); the thing "with" one is kept
const ACCESSORY_EN =
  /^(helmets?|locks?|pumps?|lights?|lamps?|bells?|racks?|baskets?|saddles?|seats?|pedals?|tyres?|tires?|tubes?|chains?|mudguards?|fenders?|kickstands?|stands?|bags?|panniers?|covers?|carriers?|trailers?|computers?|mounts?|holders?|gloves|shorts|jerseys?|bottles?|cages?|grips?|brakes?|derailleurs?|cassettes?|cranks?|trainers?|tools?|repair|parts?|accessor\p{L}*)$/iu
const ACCESSORY_RU =
  /(?<!\p{L})(шлем\p{L}*|замок|замки|насос\p{L}*|фонар\p{L}*|звон\p{L}*|багажник\p{L}*|корзин\p{L}*|седл\p{L}*|сидень\p{L}*|педал\p{L}*|покрышк\p{L}*|камер\p{L}*|цеп[ьи]\p{L}*|крыл\p{L}*|подножк\p{L}*|сумк\p{L}*|перчатк\p{L}*|фляг\p{L}*|тормоз\p{L}*|велокомпьютер\p{L}*|держател\p{L}*|станок|ремкомплект\p{L}*|аксессуар\p{L}*)(?!\p{L})/iu
const WHOLE_BIKE = /(?<!\p{L})(?:hardtail|(?:full|front|dual|rear)\s+suspension|\d+\s*-?\s*(?:speeds?|spd|gears?)(?!\p{L}))/iu
function accessoryOf(title: string, stem: string, asked: string): string | undefined {
  const t = title.toLowerCase().replace(/ё/g, 'е')
  if (/[а-я]/.test(stem)) {
    const acc = ACCESSORY_RU.exec(t)
    if (!acc || asked.includes(acc[0])) return undefined
    const at = t.indexOf(stem)
    // «Шлем велосипедный», «Велосипедный шлем»: the accessory first, or the thing only as a describing word
    if (at < 0) return undefined // the thing goes by another name in this title («велик»)
    if (acc.index < at || new RegExp(`(?<!\\p{L})${stem}\\p{L}*(н|ск)(ый|ая|ое|ые|ого|ую|ий|ой)(?!\\p{L})`, 'u').test(t)) return acc[0]
    return undefined
  }
  // a whole bike's title names how it is built: its brakes are a feature («Kona Lanai 26in Wheels Grey Hardtail Adult
  // MTB V-Brakes Front Suspension», it12 12-27)
  if (/^(?:bike|bicycle|cycle|mtb|bmx)/.test(stem) && WHOLE_BIKE.test(t)) return undefined
  const words = t.split(/[^\p{L}\p{N}&+]+/u).filter(Boolean)
  for (let i = 0; i < words.length; i++) {
    if (!words[i].startsWith(stem)) continue
    // the next word, or the one after a size or a describing word ("Bike Helmet", "bike 2 locks"); never past with/and
    for (const j of [i + 1, i + 2]) {
      const w = words[j]
      if (!w || /^(with|and|plus|incl\p{L}*|including|&|\+|w|comes|has)$/u.test(w)) break
      if (ACCESSORY_EN.test(w) && !asked.includes(w.replace(/s$/, ''))) return w
    }
  }
  return undefined
}

const STOP = new Set(['и', 'в', 'на', 'для', 'с', 'the', 'a', 'an', 'for', 'with', 'of'])

// (it4 ru-bike-week: the product "велосипед взрослый б/у" asked every title for "взросл", "б" and "у", and every real
// bike was put aside) the item's condition is never a title word: a used bike's listing does not say "б/у"
const CONDITION =
  /(?<!\p{L})(?:б\s*\/\s*у|бу|used|new|brand new|нов(?:ый|ая|ое|ые|ого|ую)|как нов\p{L}*|refurbished|восстановленн\p{L}*|подержанн\p{L}*|second[- ]hand|pre-?owned|в хорошем состоянии|in good condition)(?!\p{L})/giu

// A describing word is not asked of the title (sellers write "Велосипед Stels 26", not "взрослый горный велосипед"),
// except who it is for when sellers do say it (kids' and teens' things); an opposite in the title still puts it aside.
const SAID_ADJ = /^(детск|подростк|kids?|children|childrens|junior|baby)/
/** Things only ever for a child: «детская» is then no word the seller writes («Коляска Tutis 2 в 1»; run 13 01-02). */
export const KIDS_ONLY = /(?<!\p{L})(?:коляск\p{L}*|автокресл\p{L}*|манеж\p{L}*|подгузник\p{L}*|слинг\p{L}*|эргорюкзак\p{L}*|ходунк\p{L}*|радионян\p{L}*|strollers?|prams?|pushchairs?|buggy|car seats?|playpens?|diapers?|nappies)(?!\p{L})/iu
const SOFT_EN = new Set(['adult', 'adults', 'mens', 'men', 'womens', 'women', 'ladies', 'unisex', 'mountain', 'road', 'city', 'folding'])
const OPPOSITE: Array<[RegExp, RegExp]> = [
  [/^(взросл|adult)/, /(?<!\p{L})(детск|подростк|kids?|children)/u],
  [/^(детск|kids?|children)/, /(?<!\p{L})(взросл|adult)/u],
  [/^(мужск|mens?$)/, /(?<!\p{L})(женск|womens?|ladies)/u],
  [/^(женск|womens?$|ladies)/, /(?<!\p{L})(мужск|mens?(?!\p{L}))/u],
]
const isRuAdj = (w: string) => /^[а-я]{4,}(ый|ий|ой|ая|яя|ое|ее|ые|ие|ую|юю|ого|его)$/.test(w)

const stem = (w: string) => (/[а-я]/.test(w) && w.length > 5 ? w.slice(0, Math.max(5, w.length - 2)) : w)

// (it8 ru-winter-tyres, rixtrema-42: the product "зимние шины 205/55 R16 комплект 4 шт" put every single-tyre card
// aside for lacking "компле", "4", "шт") how many to buy is not a word of the thing: a count ("комплект из 4 штук",
// "4 шт", "set of 4", "пара", "pair") and a bare «комплект» leave the title words; a piece's price is shown for the count
const QTY =
  /(?<![\p{L}\p{N}])(?:(?:комплект\p{L}*|набор\p{L}*|упаковк\p{L}*|set|pack|kit)\s+(?:из\s+|of\s+)?(\d{1,3})(?:\s*(?:шт\.?|штук\p{L}*|pcs?\.?|pieces?))?|(?:из\s+)?(\d{1,3})\s*(?:шт\.?|штук\p{L}*|pcs?\.?|pieces?)|(пар[аую]|pair)(?:\s+of)?)(?![\p{L}\p{N}])/giu
const BARE_SET = /(?<!\p{L})комплект\p{L}*(?!\p{L})/giu
/** How many pieces the person wants (2-50), when the words say a count; else undefined. */
export function quantityOf(text: string): number | undefined {
  for (const m of text.toLowerCase().matchAll(QTY)) {
    const n = m[3] ? 2 : Number(m[1] ?? m[2])
    if (n >= 2 && n <= 50) return n
  }
  return undefined
}
/** The listing is itself a set or a lot ("комплект 4 шт", "set of 4", "пара"): its price is not multiplied. */
function titleIsLot(title: string): boolean {
  return new RegExp(QTY.source, 'iu').test(title.toLowerCase()) || /(?<!\p{L})(?:комплект|набор|lot of|\d\s?[x×]\s?\p{L})/iu.test(title)
}
const EACH = /за (?:штуку|шт\.?|одну|один|колесо|шину)|(?<!\p{L})(?:each|apiece|per (?:piece|item|tyre|tire|unit))(?!\p{L})/iu

function productWords(product: string): Array<{ w: string; soft: boolean }> {
  const all = product
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(CONDITION, ' ')
    .replace(QTY, ' ')
    .replace(BARE_SET, ' ')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !STOP.has(w))
    .map((w) => ({ w: stem(w), soft: (isRuAdj(w) || SOFT_EN.has(w)) && (!SAID_ADJ.test(w) || KIDS_ONLY.test(product)) }))
  // only describing words left (or nothing else): the title must have them
  return all.some((x) => !x.soft) ? all : all.map((x) => ({ ...x, soft: false }))
}

/** The words a title must contain (Russian words by their stem: "велосипед" matches "велосипеды"); the item's condition and describing words are left out. */
export function wordsOf(product: string): string[] {
  return productWords(product).filter((x) => !x.soft).map((x) => x.w)
}

/** The describing words left out of wordsOf ("взросл", "горн", "adult"): never asked of the title, only their opposites are put aside. */
export function softWordsOf(product: string): string[] {
  return productWords(product).filter((x) => x.soft).map((x) => x.w)
}

/** A copy sold as one ("копия", "реплика", "1:1", "Premium Copy", "на новейшем чипе", the clone chips JL / Airoha / Bluetrum). */
export const COPY =
  /(?<!\p{L})(копи[яиюей]|реплик\p{L}*|подделк\p{L}*|клон\p{L}*|аналог|copy|replica|fake|lux|luxe|люкс|имитаци\p{L}*)(?!\p{L})|(?<![\d.])1\s?:\s?1(?![\d.])|(?<!\p{L})(?:чип\p{L}*\s+)?(jl|airoha|huilian|bluetrum|blutrum|jerry)(?!\p{L})|(?<!\p{L})(?:на|с|with|on)\s+(?:нов\p{L}*|последн\p{L}*|топов\p{L}*|лучш\p{L}*|latest|newest|new|best|top)\s+(?:чип\p{L}*|chips?)(?!\p{L})|(?<!\p{L})premium\s+(?:\S+\s+){0,2}?(?:copy|качеств\p{L}*|quality|чип\p{L}*|chips?)(?!\p{L})|(?<!\p{L})(?:чип\p{L}*|chips?)\s+premium(?!\p{L})/iu

/** Earphones (any brand): the model codes clone earphones are sold under ("i12 TWS", "Bingo VT-i13 AirPods Pro 2"). */
const EARPHONES = /airpods?|наушник|earbuds?|ohrhörer|(?<!\p{L})tws(?!\p{L})/iu
const CLONE_CODE = /(?<![\p{L}\d])(?:[a-z]{1,3}-)?i(?:7|9|1\d)s?(?![\p{L}\d])/iu

/** A kind of thing for children ("Детский велосипед", "трехколесный", "беговел"), told apart when the person named no age. */
const KIDS = /(?<!\p{L})(детск\p{L}*|подростк\p{L}*|kids?|children|child|тр[её]хколес\p{L}*|беговел\p{L}*|tricycle|balance bike)(?!\p{L})/iu
const AGE_SAID = /(?<!\p{L})(детск|дет[еи]|ребен|ребён|сын|доч|подрост|внук|внуч|kids?|child|son|daughter|teen|взросл|adult|мужск|женск|mens?|womens?)/iu
/** A child's one, in a search where the person named no age (an unnamed "велосипед" is usually a grown-up's): listed after. */
export const kidsOne = (o: Listing, q: BuyQuery) =>
  !isModel(q.product) && !AGE_SAID.test(`${q.text} ${q.product}`) && (KIDS.test(o.title) || childWheel(o.title) !== undefined)

/** Someone buying, not selling ("Куплю …", "WTB"). */
const WANTED = /^(куплю|покупаю|ищу|buying|wtb|wanted|kaufe|suche|szukam|kupię)(?!\p{L})/iu

/** The request is for a vehicle (a toy car, «машинка», is then not it). */
const VEHICLE = /(?<!\p{L})(?:авто|автомобил\p{L}*|легков\p{L}*|минив\p{L}*|микроавтобус\p{L}*|внедорожник\p{L}*|кроссовер\p{L}*|седан\p{L}*|хэтчбек\p{L}*|пикап\p{L}*|cars?|minivans?|suvs?|pickups?|sedans?)(?!\p{L})/iu

/** Services and toys named after the thing ("Ремонт велосипедов", "игрушка велосипед"). */
const NOT_GOODS = /(?<!\p{L})(ремонт\p{L}*|прокат\p{L}*|аренд\p{L}*|услуг\p{L}*|игрушк\p{L}*|игрушечн\p{L}*|repair\p{L}*|rental|hire|toy|spielzeug|reparatur)(?!\p{L})/iu

// (it6 12-24 ru-bike-week: «Горный велосипед Downhill 1:8, оранжевый», 508 ₽, kept at fit 85 for "велосипед взрослый б/у")
// a scale model, a miniature, a souvenir or a keychain shaped like the thing; the shop's link often says it when the
// title does not (market.yandex.ru /card/miniatyurnyy-gornyy-velosiped-18-…). Same words as find's PART list (7d08687).
const MODEL_OF =
  /(?<!\p{L})(миниатюр\p{L}*|сувенир\p{L}*|брелок\p{L}*|брелоки|статуэтк\p{L}*|фигурк\p{L}*|масштабн\p{L}*\s+модел\p{L}*|сборн\p{L}*\s+модел\p{L}*|miniature|figurine|keychain|key\s*ring|die-?cast|scale\s+model)(?!\p{L})|(?<![\d:.,])1\s?:\s?(?:[5-9]|1[0-2]|16|18|20|24|32|35|36|43|48|64|72|87)(?![\d:])/iu
const MODEL_SLUG = /(?<![a-z])(miniatyur|miniatjur|miniature|suvenir|souvenir|brelok|keychain|figurk|statuetk|diecast|die-cast)/i
/** "1:8", «миниатюрный», a souvenir: a model of the thing, not the thing (unless the person asked for one). */
function modelOf(l: Listing, asked: string): string | undefined {
  const m = MODEL_OF.exec(l.title)
  if (m && !MODEL_OF.test(asked)) return m[0].trim()
  let path = ''
  try {
    path = decodeURIComponent(new URL(l.url).pathname)
  } catch {
    path = l.url ?? ''
  }
  const slug = MODEL_SLUG.exec(path)
  return slug && !MODEL_OF.test(asked) && !/(миниатюр|сувенир|брелок|модел|miniature|souvenir|keychain)/iu.test(asked) ? slug[0] : undefined
}

/**
 * Bicycles: a wheel under 24" is a child's or a teen's size (grown-ups ride 26–29"); a folding bike, a BMX or a
 * stunt bike with small wheels is a grown-up's. (it6 12-24 ru-bike-week: «Велосипед 20», 2000 ₽, first in the answer
 * for «взрослый» - no «детский» in the title, only the wheel.)
 */
const BIKE = /(?<!\p{L})(велосипед\p{L}*|велик\p{L}*|bikes?|bicycles?|fahrrad\p{L}*|rower\p{L}*)(?!\p{L})/iu
const GROWN_SMALL_WHEEL = /(?<!\p{L})(складн\p{L}*|folding|bmx|трюков\p{L}*|klapp\p{L}*|самокат\p{L}*|электро\p{L}*|e-?bike)(?!\p{L})/iu
const SMALL = '(?:1[2-9]|2[0-2])(?:[.,]5)?'
const WHEEL_INCH = new RegExp(`(?<![\\d.,:/x×-])(${SMALL})\\s*(?:"|″|”|''|ʺ|-?\\s?дюйм\\p{L}*|inch\\p{L}*|in(?!\\p{L}))`, 'iu')
const FRAME_BEFORE = /(рам\p{L}*|frame|рост\p{L}*|размер\p{L}*)\s*[:\-]?\s*$/iu
// the size of the frame said after it («19" Frame», «рама 17"»: it12 12-27, five adult bikes "a child's size")
const FRAME_AFTER = /^\s*(?:"|″|”|''|ʺ|-?\s?дюйм\p{L}*|inch\p{L}*|in(?!\p{L}))?\s*(?:frame|рам\p{L}*)/iu
// a grown-up's wheel in the same title («26" wheels», «29er», «700c»): the small number is the frame
const GROWN_WHEEL = /(?<![\d.,])(?:2[4-9](?:[.,]5)?\s*(?:"|″|”|''|ʺ|-?\s?дюйм\p{L}*|inch\p{L}*|in(?!\p{L})|er(?!\p{L}))|700\s?c|650\s?b)/iu
const WHEEL_BARE = new RegExp(
  `(?<!\\p{L})(?:велосипед\\p{L}*|кол[её]с\\p{L}*|wheels?)\\s+(${SMALL})(?![\\d.,:/x×]|\\s*(?:скорост|ск(?!\\p{L})|sp(?:eed)?|gears?|передач|кг|kg|см|cm|мм|mm|л(?!\\p{L})|г(?!\\p{L})|года?|шт))|(?<![\\d.,:/x×-])(${SMALL})\\s*кол[её]с`,
  'iu',
)
/** The wheel size in a bicycle's title when it is a child's or a teen's ("20\"", «Велосипед 20», «колёса 16»), else undefined. */
export function childWheel(title: string): string | undefined {
  if (!BIKE.test(title) || GROWN_SMALL_WHEEL.test(title) || GROWN_WHEEL.test(title)) return undefined
  // a title that says a grown-up's and no child's: a bare small number is its frame («20inch Mens Adult Mountain Bike»)
  const grown = ADULT_SAID.test(title) && !CHILD_SAID.test(title)
  for (const m of title.matchAll(new RegExp(WHEEL_INCH.source, 'giu'))) {
    if (!grown && !FRAME_BEFORE.test(title.slice(0, m.index)) && !FRAME_AFTER.test(title.slice(m.index! + m[0].length))) return m[1]
  }
  if (grown) return undefined
  const b = WHEEL_BARE.exec(title)
  return b ? (b[1] ?? b[2]) : undefined
}
const ADULT_SAID = /(?<!\p{L})(взросл|adult|grown|мужск|женск|mens?(?!\p{L})|womens?|ladies)/iu
const CHILD_SAID = /(?<!\p{L})(детск|дет[еи]|ребен|ребён|сын|доч|подрост|внук|внуч|kids?|child|son|daughter|teen|junior)/iu

const JUNK =
  /\b(case only|box only|empty box|empty retail box|replacement|left only|right only|(?:left|right) (?:earbud|airpod|pod|side|ear)|earbud only|single earbud|nur (?:links|rechts)|(?:linke[rn]?|rechte[rn]?) (?:ohrhörer|seite|pod|kopfhörer)|(?:mit|nur) (?:linken|rechten) pod|1 ohrhörer|einzelner? ohrhörer|(?:kopfhörer|ohrhörer|earbud|pod)\s+(?:\S+\s+)?(?:links|rechts)|for parts|parts only|charging case only|ear ?tips|ear ?hooks?|cover|skin|sticker|decal|dummy|replica|fake|cleaning|cleaner|holder|lanyard|strap|protective|silicone|casetify|screen protector|tempered glass|ersatz\S*|leerkarton|nur (?:die )?box|hülle|schutzhülle)\b|чехол|^коробк|коробк\S*\s+(?:от|для|из-под)\s|пуст\S*\s+коробк|только\s+коробк|запчаст|муляж|(?<!\p{L})(?:левый|правый)(?!\p{L})|(?<![\p{L}\d])[lr]\s+наушник|наклейк|только кейс|кейс для|защитн|ремешок|держател|пленк|амбушюр|насадк|накладк|левый наушник|правый наушник|один наушник/iu

/** "Case for AirPods", "чехол для велосипеда", "катафот на велосипед": the product's name comes after "for". */
const forThe = (title: string, word: string) =>
  new RegExp(`(?<!\\p{L})(for|für|fur|compatible with|suitable for|fits?|kompatibel mit|pour|для|под)\\s+(?:\\S+\\s+){0,2}${word}`, 'iu').test(title) ||
  new RegExp(`(?<!\\p{L})(на|в|от|к|со?)\\s+(?:\\S+\\s+)?${word}`, 'iu').test(title)

/**
 * Russian titles: the thing named in another case, after other words, is a part of it ("Гайка передней оси
 * велосипеда", "Подсветка колес велосипеда"); a bike's own listing names it first ("Велосипед Aist", "Детский
 * велосипед Stels").
 */
function partOf(title: string, stem: string, askedForm?: string): boolean {
  if (!/[а-я]/.test(stem)) return false
  const words = title.split(/[^\p{L}\p{N}-]+/u).filter(Boolean)
  const at = words.findIndex((w) => w.startsWith(stem))
  if (at < 0) return false
  // (it6 12-24) the word as the person wrote it is the thing itself: «машина» is a feminine noun's own form, not the
  // genitive that «велосипеда» is («Встраиваемая посудомоечная машина узкая 45 см» was put aside as "a part")
  if (askedForm && words[at].toLowerCase() === askedForm) return false
  const form = words[at].slice(stem.length)
  return at >= 2 && /^(?:[а-я]{0,2})?(а|у|ом|е|ов|ам|ами|ах)$/.test(form) && !/^(ы|и)$/.test(form)
}

/** "AirPods Pro 2 Case", "Apple AirPods Pro 2nd Gen MagSafe Charging Case A2968": the case alone, not the earbuds. */
function caseAlone(title: string, words: string[]): boolean {
  const withCase = /(?<!\p{L})(with|mit|w\/|incl\.?|including|inkl\.?|\+|&|и|с|plus)\s+(?:[^\s,]+\s+){0,4}(?:case|кейс)/iu.test(title)
  if (withCase) return false
  if (/\bcharging case\b|\bladecase\b|\bcase a\d{4}\b/i.test(title)) return true
  const last = Math.max(...words.map((w) => title.lastIndexOf(w)))
  if (last < 0) return false
  const after = title.slice(last).replace(/^\S+\s*/, '')
  return /^(?:\(?\d\w*\)?\s+)?(?:gen\S*\s+)?(case|cover|hülle|чехол|кейс)(?!\p{L})/iu.test(after)
}

/** Short names shops write for a thing («Встраиваемая ПММ SPV6ZMX17E» = посудомоечная машина): the words they stand for count as there. */
const ALIASES: Array<[RegExp, RegExp, string[]]> = [
  [/посудомоечн\p{L}*\s+машин/u, /(?<!\p{L})пмм(?!\p{L})/u, ['машин']],
  [/стиральн\p{L}*\s+машин/u, /(?<!\p{L})(сма|стиралк\p{L}*)(?!\p{L})/u, ['машин']],
  [/телевизор/u, /(?<!\p{L})(тв|tv)(?!\p{L})/u, ['телевиз']],
]

/** A unit of size or capacity after a number in the request («45 см», «256 гб», «9 кг»). */
const SIZE_UNIT = /^(см|мм|м|дюйм\p{L}*|cm|mm|inch|in|гб|тб|gb|tb|л|l|кг|kg|вт|w)$/u
/** The why of a listing that may be the thing but whose title does not state the size asked. */
export const UNCONFIRMED = 'the size is not in the title'

/**
 * A place line that names no town: a district, a metro station or a street («р-н Красносельский», «м. Беляево»); the
 * board's town page holds it (run 13b 01-02: a St Petersburg stroller put aside as "in another town (р-н Красносельский)").
 */
export const namesNoTown = (place: string): boolean =>
  /^(?:р-н|район|мкр\.?|микрорайон|м\.|метро|ул\.|улица|пр-т|проспект|пер\.|остановка|округ)\s/iu.test(place) || (/(?<!\p{L})(?:р-н|район|округ)(?!\p{L})/u.test(place) && !place.includes(','))

/** Why a listing is not the thing asked for, or undefined when it is. */
export function notTheThing(l: Listing, q: BuyQuery): string | undefined {
  const title = l.title.toLowerCase().replace(/ё/g, 'е')
  const asked = q.text.toLowerCase().replace(/ё/g, 'е')
  const words = wordsOf(q.product)
  // "airpods" also matches "AirPod", "велосипед" (stem) matches "велосипеды"
  const has = (w: string) =>
    title.includes(w) || (/^[a-z]{5,}s$/.test(w) && title.includes(w.slice(0, -1))) || (SAME_THING[w] ?? []).some((x) => title.includes(x))
  const named = new Set(ALIASES.filter(([p, t]) => p.test(q.product.toLowerCase()) && t.test(title)).flatMap(([, , ws]) => ws))
  const missing = words.filter((w) => !named.has(w) && (/^\d+$/.test(w) ? !new RegExp(`(?<!\\d)${w}(?!\\d)`).test(title) : !has(w)))
  // (it6 12-24) a size asked («45 см») that the title does not state at all: maybe it, the page says - not put aside
  const unit = words.find((w) => SIZE_UNIT.test(w))
  let sizeNote: string | undefined
  if (missing.length && unit && missing.every((w) => /^\d+([.,]\d+)?$/.test(w) || SIZE_UNIT.test(w))) {
    const other = new RegExp(`\\d+(?:[.,]\\d+)?\\s*${unit}(?!\\p{L})`, 'u').exec(title)
    if (other) return `another size (${other[0]}), not the thing`
    sizeNote = `${UNCONFIRMED} (${words.filter((w) => /^\d+([.,]\d+)?$/.test(w) || SIZE_UNIT.test(w)).join(' ')}): check it on the page`
  } else if (missing.length) return `not the thing (no "${missing.join(', ')}" in the title)`
  // "взрослый велосипед" asked, «Детский велосипед» listed: the opposite of what was asked
  for (const w of [...softWordsOf(q.product), ...words]) {
    const opp = OPPOSITE.find(([a]) => a.test(w))
    const said = opp ? opp[1].exec(title) : null
    if (said && !title.includes(w)) return `not the thing ("${said[0]}" in the title)`
  }
  const wheel = childWheel(l.title)
  if (wheel && ADULT_SAID.test(`${q.text} ${q.product}`) && !CHILD_SAID.test(`${q.text} ${q.product}`) && !childWheel(asked))
    return `a child's or a teen's size (${wheel}" wheels; grown-ups ride 26–29"), not the thing`
  if (WANTED.test(title)) return 'someone wants to buy one (a "wanted" ad), not a sale'
  const copy = COPY.exec(title)
  if (copy && !COPY.test(asked)) return `a copy ("${copy[0].trim()}"), not the original`
  const code = EARPHONES.test(title) ? CLONE_CODE.exec(title) : null
  if (code && !CLONE_CODE.test(asked)) return `a copy ("${code[0]}" is what clone earphones are sold as), not the original`
  const junk = JUNK.exec(title)
  if (junk && !asked.includes(junk[0].toLowerCase().trim())) return `an accessory or part ("${junk[0].trim()}"), not the thing`
  const first = words.find((w) => !/^\d+$/.test(w))
  // the thing by another name too ("V-Brakes for MTB")
  if (first && [first, ...(SAME_THING[first] ?? [])].some((w) => forThe(title, w)) && !/(?<!\p{L})(for|для)\s/u.test(asked)) return 'an accessory for it, not the thing'
  // (run 12b 01-02: «Накидки для Фольксваген Мультивэн (2019 - 2025) минивэн / Volkswagen Multivan на задние сиденья»,
  // 2386 ₽, first among the nearest for a used minivan) a title that opens with what it is and «для»: the thing named
  // only after «для», however far, is what it is for
  const opener = /^(?:[\p{L}-]+[\s,]+){1,3}(?:для|for|für|pour)\s/iu.exec(title)
  if (first && opener && !/(?<!\p{L})(for|для)\s/u.test(asked)) {
    const names = [first, ...(SAME_THING[first] ?? [])]
    if (!names.some((n) => title.slice(0, opener[0].length).includes(n)) && names.some((n) => title.includes(n, opener[0].length))) return 'an accessory for it, not the thing'
  }
  const acc = first ? accessoryOf(title, first, asked) ?? (SAME_THING[first] ?? []).map((x) => accessoryOf(title, x, asked)).find(Boolean) : undefined
  if (acc) return `an accessory or part ("${acc}"), not the thing`
  const firstForm = first ? q.product.toLowerCase().replace(/ё/g, 'е').split(/[^\p{L}\p{N}]+/u).find((w) => w && stem(w) === first) : undefined
  if (first && partOf(title, first, firstForm)) return 'a part of it, not the thing'
  // the shop's own heading: Kufar files parts, accessories and "wanted" ads apart from the things themselves
  // (its top heading can be broad: Kufar files earphones under «Аксессуары для телефонов»; only the sub-heading says "parts")
  const [top = '', ...sub] = (l.filed ?? '').split(' / ')
  const filed = /спрос|запчаст|услуг|ремонт|wanted/i.exec(top) ?? /запчаст|аксессуар|accessor|parts/i.exec(sub.join(' '))
  if (filed && !/запчаст|аксессуар|част|деталь|part|accessor/i.test(asked)) return /спрос|wanted/i.test(filed[0]) ? 'someone wants to buy one (a "wanted" ad), not a sale' : `the shop files it under «${l.filed}», not the thing`
  const model = modelOf(l, asked)
  if (model) return `a model or souvenir ("${model}"), not the thing`
  // (run 12 01-02: «Металлическая машинка-минивэн … с инерционным механизмом», 875 ₽, for a minivan) a «машинка» is a toy
  // when a vehicle was asked for (not a washing or sewing «машинка»)
  if (VEHICLE.test(asked) && !/машинк/.test(asked) && /(?<!\p{L})машинк\p{L}*/u.test(title)) return 'a toy car («машинка»), not the thing'
  // a stroller asked for: not a wheelchair, a doll's one or a motorcycle's sidecar, all «коляска» too
  if (/коляск|stroller|pram|pushchair/iu.test(q.product)) {
    const other = /(?<!\p{L})(инвалидн\p{L}*|wheelchair|кукол|кукл\p{L}*|кукольн\p{L}*|dolls?|мотоцикл\p{L}*|sidecar)(?!\p{L})/iu.exec(title)
    if (other && !asked.includes(other[1].toLowerCase().slice(0, 5))) return `not a child's stroller («${other[1]}»)`
  }
  const service = NOT_GOODS.exec(title)
  if (service && !asked.includes(service[0].toLowerCase())) return `a service or a toy ("${service[0]}"), not the thing`
  // a listing in another town, when the person named theirs (Барахолка lists all of Belarus)
  const town = (q.city ? BY_CITIES[q.city]?.ru ?? RU_CITIES[q.city]?.ru : undefined) ?? (q.country === 'RU' ? ruTown(q.text)?.name : undefined)
  if (town && l.location && !namesNoTown(l.location) && !l.location.toLowerCase().includes(town.toLowerCase().slice(0, 4))) return `in another town (${l.location})`
  if (!/case|кейс|чехол/.test(asked) && caseAlone(title, words)) return 'the case alone, not the thing'
  if (l.price === undefined) return 'no price shown'
  if (q.maxPrice) {
    // (it7 12-25: "85 USD (over your 80)" for a limit of £80, about £67) another currency is compared roughly converted
    // (a daily watch's query carries only the request's words: the currency is read from them)
    const cur = q.currency ?? askedCurrency(`${q.text ?? ''} ${q.product}`, q.country)
    // a limit for "4 шины до 30 000" is for the four, unless it says "за штуку" / "each"
    const n = !titleIsLot(l.title) && !EACH.test(`${q.text ?? ''} ${q.product}`) ? quantityOf(`${q.product} ${q.text ?? ''}`) ?? 1 : 1
    const total = l.price * n + (l.shipping ?? 0)
    const conv = l.currency && l.currency !== cur && ROUGH_USD[l.currency] && ROUGH_USD[cur]
    const inAsked = conv ? Math.round(usd(total, l.currency) / ROUGH_USD[cur]) : total
    if (inAsked > q.maxPrice) return `${n > 1 ? `${n} × ${l.price} = ` : ''}${total} ${l.currency ?? ''} (${conv ? `about ${inAsked} ${cur}, ` : ''}over your ${q.maxPrice})`
  }
  return sizeNote
}

/** A model ("airpods pro 2", "iphone 15") rather than a kind of thing ("велосипед"): the usual price can be checked. */
export const isModel = (product: string) => /\d/.test(product) || (/[a-z]{3,}/i.test(product) && product.trim().split(/\s+/).length >= 2)

/**
 * The usual price of a model: the median of what price-comparison and new-goods shops ask. A listing at less than
 * a third of it is most likely a part, an accessory or not genuine, and is put aside with that reason.
 */
export function usualPrice(offers: Listing[], shops: Shop[]): { value: number; currency: string } | undefined {
  const kinds = new Map(shops.map((s) => [s.host, s.kind]))
  const ps = offers.filter((o) => kinds.get(o.site) !== 'used' && o.price && o.currency).sort((a, b) => usd(a.price!, a.currency) - usd(b.price!, b.currency))
  const mid = ps[Math.floor(ps.length / 2)]
  return ps.length >= 2 ? { value: mid.price!, currency: mid.currency! } : undefined
}

/** The middle price of four or more offers (in rough dollars, shown in its own currency). */
function middleOf(offers: Listing[]): { value: number; currency: string } | undefined {
  const ps = offers.filter((o) => o.price && o.currency && ROUGH_USD[o.currency]).sort((a, b) => usd(a.price!, a.currency) - usd(b.price!, b.currency))
  const mid = ps[Math.floor(ps.length / 2)]
  return ps.length >= 4 ? { value: mid.price!, currency: mid.currency! } : undefined
}

/**
 * Rough dollar values, only to tell "under a third of the usual price" across currencies (an error of a quarter
 * changes nothing there). Never shown as a price.
 */
export const ROUGH_USD: Record<string, number> = { USD: 1, EUR: 1.1, GBP: 1.27, PLN: 0.25, BYN: 0.31, RUB: 0.011 }
export const usd = (v: number, c?: string) => v * (ROUGH_USD[c ?? ''] ?? 1)

/** An error page instead of results (CloudFront 403, Amazon's "Tut uns Leid", "Доступ ограничен"). */
export function refusal(pageText: string, title: string): string | undefined {
  const t = `${title} ${pageText}`
  if (/request could not be satisfied|request blocked|access denied|403 (error|forbidden)|forbidden/i.test(t)) return 'the shop refused the visit (error 403)'
  if (/tut uns leid|sorry! something went wrong|technischer fehler/i.test(t)) return 'the shop showed an error page instead of results'
  if (/disable (the )?vpn|отключите vpn|(seems|looks like) there is no connection|похоже, нет соединения/i.test(t)) return 'the shop refused the visit (it asks to turn off the VPN)'
  if (/доступ ограничен|доступ к сайту ограничен|подозрительн\S* активност/i.test(t)) return 'the shop limited access ("доступ ограничен")'
  return undefined
}

const TRACKING = /^(utm_\w+|itmmeta|itmprp|hash|_skw|epid|_trkparms|_trksid|ref|ref_|spm|clid|yclid|gclid|fbclid|from|srsltid|sr|qid|keywords|crid|sprefix|context)$/i

/** The exact page link without the shop's tracking parts ("ebay.com/itm/277465348596"). */
export function cleanLink(url: string): string {
  try {
    const u = new URL(url)
    const ebay = /(^|\.)ebay\.[a-z.]+$/.test(u.hostname) && /^\/itm\/(?:[^/]+\/)?\d+/.exec(u.pathname)
    if (ebay) return `${u.origin}${ebay[0]}`
    for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k)
    u.hash = ''
    return u.href
  } catch {
    return url
  }
}

// (it8 ru-winter-tyres: a Wildberries card "Nordman ... БУ КОМПЛЕКТ 4ШТ" was labelled «новое» from the shop's default)
// a title that says the thing is used wins over the shop's default and over a reader's fixed "new"; "не б/у" does not
// count, and English "used" only as a condition ("can be used with" is not one).
const USED_RU = /(?<!\p{L})(?<!(?:не|без)\s)(?:б\s*[/.\\]\s*у\.?|бу|с пробегом|подержанн\p{L}*|бывш\p{L}* в (?:употреблении|использовании)|как нов\p{L}*)(?!\p{L})/iu
const USED_EN =
  /(?<!\p{L})(?<!(?:not|be|is|are|was|were|been|being|commonly|widely|often|mostly|most|never)\s)(?:used|pre-?owned|second[- ]hand|like new)(?!\p{L})(?!\s+(?:for|with|in|on|by|to|as|at)\b)/iu
export function titleSaysUsed(title: string): boolean {
  return USED_RU.test(title) || USED_EN.test(title)
}

export function toListings(raw: RawListing[], shop: Shop): Listing[] {
  return raw.map((r) => {
    const business = r.business ?? sellerOfUrl(r.link)
    const p = r.priceText ? parsePrice(r.priceText, shop.currency) : undefined
    const s = r.shippingText ? (r.shippingText === '0' ? { value: 0 } : parsePrice(r.shippingText, shop.currency)) : undefined
    // refurbished is neither new nor plainly used: the title says it, no label added
    const refurb = /восстановлен|refurb|renewed|überholt|odnowion|ricondizionat|reacondicionad/i.test(`${r.title} ${r.condition}`)
    const cond = refurb ? undefined : titleSaysUsed(r.title) ? 'used' : /^(new|brand new|neu|nowy|nowe|нов)/i.test(r.condition) ? 'new' : r.condition ? 'used' : shop.kind === 'new' ? 'new' : undefined
    return {
      site: shop.host,
      title: r.title,
      price: p?.value,
      currency: p?.currency,
      priceText: r.priceText,
      shipping: s?.value,
      condition: cond,
      location: r.location || undefined,
      seller: r.seller || undefined,
      date: r.date || undefined,
      filed: r.filed || undefined,
      ...(business === undefined ? {} : { business }),
      url: cleanLink(r.link),
    }
  })
}

/**
 * Who placed an ad, by its own address where the board files owners and dealers apart: Craigslist's "by owner" parts
 * end in o (cars+trucks /cto/, motorcycles /mco/, boats /boo/, furniture /fuo/), its dealers' in d.
 */
export function sellerOfUrl(url: string): boolean | undefined {
  const m = /^https?:\/\/[a-z]+\.craigslist\.org\/(?:[a-z]{3}\/)?(ct|mc|bo|fu|rv|pt|wt|hv)([od])\/d?\/?/i.exec(url)
  return m ? m[2].toLowerCase() === 'd' : undefined
}

/** The shop's search page for a purchase: its owners' page when private people are asked for ("by owner"). */
export function shopUrl(shop: Shop, q: Pick<BuyQuery, 'product' | 'city' | 'text'>): string {
  const city = shop.cityOf ? shop.cityOf(q.text) : q.city
  return shop.owners && OWNER_ASK.test(q.text) ? shop.owners(q.product, city) : shop.search(q.product, city)
}

export type ShopRead = { shop: Shop; url: string; listings: Listing[]; status: 'ok' | 'none' | 'blocked'; why?: string }
export type BuyResult = {
  query: BuyQuery
  reads: ShopRead[]
  offers: Listing[]
  /** The thing, but no price on the listing ("договорная", or given away): the seller is asked. */
  askPrice?: Listing[]
  /** Maybe the thing: the title does not state the size asked («45 см»); the person checks it on the page. */
  unconfirmed?: Listing[]
  rejected: Array<{ title: string; site: string; why: string }>
  checkedAt: number
}

/** Reads one shop's results page. */
export async function readShop(deps: BrowseDeps, shop: Shop, q: BuyQuery, url = shopUrl(shop, q)): Promise<ShopRead> {
  deps.trace.sent(shop.host, q.product, url)
  try {
    return await withSite(deps, url, { waitFor: shop.waitFor, waitMs: 15_000, refused: (title, text) => refusal(text, title) }, async (w) => {
      const own = shop.id === 'kufar' ? kufarExtract : shop.id === 'dns' ? dnsExtract : shop.id === 'craigslist' ? craigslistExtract : shop.id === 'youla' ? youlaExtract : undefined
      const fromJson = own ? await w.extract(own).catch(() => []) : []
      const page = await w.extract(listingsExtract)
      const raw = fromJson.length ? fromJson : page.items
      if (!raw.length) {
        const why = refusal(page.pageText, page.title)
        if (why) throw new Blocked(shop.host, why, 'refused', url)
        // (run 13 01-02: an Avito page without ads, and without its «ничего не найдено», was said as "no fitting ads"; a
        // later page of it showed the block) a page that does not say it found nothing is not read, not empty
        if (!page.noneSaid) throw new Blocked(shop.host, 'the results page showed no ads and did not say none were found (it may not have loaded)', 'refused', url)
        deps.trace.add('checked', 'no listings on the results page', shop.host, url)
        return { shop, url, listings: [], status: 'none' as const }
      }
      // the owners' own page: every ad on it is a private person's
      const owners = Boolean(shop.owners) && url === shop.owners!(q.product, shop.cityOf ? shop.cityOf(q.text) : q.city)
      const listings = toListings(owners ? raw.map((x) => ({ ...x, business: false })) : raw, shop)
      deps.trace.add('checked', `${listings.length} listings read`, shop.host, url)
      return { shop, url, listings, status: 'ok' as const }
    })
  } catch (e) {
    const why = e instanceof Blocked ? e.why : String((e as Error)?.message ?? e).slice(0, 140)
    deps.trace.add('blocked', why, shop.host, url)
    return { shop, url, listings: [], status: 'blocked', why }
  }
}

/** Every shop on the country's list, two at a time; the offers that are the thing, cheapest first. */
/** The listings that are the thing, and those put aside with why (a model's usual price checked as well). */
export function sortOut(reads: ShopRead[], q: BuyQuery, shops: Shop[]): { offers: Listing[]; askPrice: Listing[]; unconfirmed: Listing[]; rejected: BuyResult['rejected'] } {
  const offers: Listing[] = []
  const unconfirmed: Listing[] = []
  const askPrice: Listing[] = []
  const copies: Listing[] = []
  const rejected: BuyResult['rejected'] = []
  for (const r of reads) {
    for (const l of r.listings) {
      const why = notTheThing(l, q)
      if (why?.startsWith(UNCONFIRMED)) {
        if (l.price && !unconfirmed.some((o) => o.url === l.url)) unconfirmed.push(l)
        continue
      }
      if (why === 'no price shown') askPrice.push(l)
      if (why?.startsWith('a copy') && l.price) copies.push(l)
      if (why) rejected.push({ title: l.title, site: l.site, why })
      else if (!offers.some((o) => o.url === l.url)) offers.push(l)
    }
  }
  // a kind of thing (a bike): far below (a twentieth of) the typical asking price of the matching listings is a part or a toy
  if (!isModel(q.product) && offers.length >= 6) {
    const ps = offers.map((o) => usd(o.price!, o.currency)).sort((a, b) => a - b)
    const typical = ps[Math.floor(ps.length / 2)]
    for (let k = offers.length - 1; k >= 0; k--) {
      const o = offers[k]
      if (usd(o.price!, o.currency) < typical / 20) {
        rejected.push({ title: o.title, site: o.site, why: `${money(o.price!, o.currency)} is under a twentieth of the typical price here: most likely a part, an accessory or a toy` })
        offers.splice(k, 1)
      }
    }
  }
  // where copies flood a model (AirPods in Belarus: copies at 35-80 р., the real ones from 300 р.), an unmarked
  // listing at the copies' price is most likely one too: the line is 1.6 times what nine in ten copies ask at most
  if (isModel(q.product) && copies.length >= 3) {
    const cs = copies.map((o) => usd(o.price!, o.currency)).sort((a, b) => a - b)
    const top = cs[Math.min(cs.length - 1, Math.floor(cs.length * 0.9))]
    const shown = copies.find((o) => usd(o.price!, o.currency) === top)!
    for (let k = offers.length - 1; k >= 0; k--) {
      const o = offers[k]
      if (usd(o.price!, o.currency) <= top * 1.6) {
        rejected.push({ title: o.title, site: o.site, why: `${money(o.price!, o.currency)} is what the copies of it ask here (most copies up to ${money(shown.price!, shown.currency)}): most likely a copy` })
        offers.splice(k, 1)
      }
    }
  }
  // a model's usual price: far below it is a part or a fake
  // (12-24 it5) too few new-goods shops for a usual price: the middle of all the offers left (four or more) is used
  const usual = isModel(q.product) ? usualPrice(offers, shops) ?? middleOf(offers) : undefined
  if (usual) {
    for (let k = offers.length - 1; k >= 0; k--) {
      const o = offers[k]
      if (o.currency && ROUGH_USD[o.currency] && usd(o.price!, o.currency) < usd(usual.value, usual.currency) / 3) {
        rejected.push({ title: o.title, site: o.site, why: `${money(o.price!, o.currency)} is under a third of the usual ${money(usual.value, usual.currency)}: most likely a part, an accessory or not genuine` })
        offers.splice(k, 1)
      }
    }
  }
  // one currency per country list in practice; a shop in another currency is listed after
  const main = shops[0]?.currency
  // children's ones after, when the person named no age
  offers.sort((a, b) => Number(a.currency !== main) - Number(b.currency !== main) || Number(kidsOne(a, q)) - Number(kidsOne(b, q)) || a.price! + (a.shipping ?? 0) - (b.price! + (b.shipping ?? 0)))
  unconfirmed.sort((a, b) => a.price! + (a.shipping ?? 0) - (b.price! + (b.shipping ?? 0)))
  return { offers, askPrice, unconfirmed, rejected }
}

/** Every shop on the country's list, two at a time; the offers that are the thing, cheapest first. */
export async function searchShops(deps: BrowseDeps, q: BuyQuery, parallel = 2, shops: Shop[] = shopsFor(q.country).filter((s) => placeFits(s, q.text))): Promise<BuyResult> {
  const reads: ShopRead[] = []
  const queue = [...shops]
  await Promise.all(
    Array.from({ length: Math.min(parallel, queue.length) }, async () => {
      for (let s = queue.shift(); s; s = queue.shift()) {
        if (deps.signal?.aborted) return
        reads.push(await readShop(deps, s, q))
      }
    })
  )
  reads.sort((a, b) => shops.indexOf(a.shop) - shops.indexOf(b.shop))
  let sorted = sortOut(reads, q, shops)
  // a shop whose cheapest listings are all junk (eBay: empty boxes, cases, cleaning pens): its best-match page too
  const again = reads.filter((r) => r.status === 'ok' && r.shop.more && !sorted.offers.some((o) => o.site === r.shop.host))
  for (const r of again) {
    if (deps.signal?.aborted) break
    deps.trace.add('note', 'the cheapest listings are accessories, parts or not genuine; reading the best-match page too', r.shop.host)
    const second = await readShop(deps, r.shop, q, r.shop.more!(q.product, q.city))
    if (second.listings.length) Object.assign(r, { listings: [...r.listings, ...second.listings], url: second.url })
  }
  if (again.length) sorted = sortOut(reads, q, shops)
  for (const x of sorted.rejected.slice(0, 12)) deps.trace.add('rejected', `${x.title.slice(0, 80)}: ${x.why}`, x.site)
  return { query: q, reads, offers: sorted.offers, askPrice: sorted.askPrice, unconfirmed: sorted.unconfirmed, rejected: sorted.rejected, checkedAt: deps.now() }
}

const sign = (c?: string) => ({ EUR: '€', USD: '$', GBP: '£', PLN: 'zł', BYN: 'р.', RUB: '₽' } as Record<string, string>)[c ?? ''] ?? c ?? ''
export const money = (v: number, c?: string) => `${Number.isInteger(v) ? v : v.toFixed(2)} ${sign(c)}`.trim()

export function offerLine(o: Listing, lang: 'en' | 'ru', qty?: number): string {
  const ru = lang === 'ru'
  const lot = qty && qty > 1 && o.price !== undefined && !titleIsLot(o.title) ? ` (${qty} ${ru ? 'шт.' : 'pcs'} ≈ ${money(o.price * qty, o.currency)})` : ''
  const ship = o.shipping === undefined ? '' : o.shipping === 0 ? (ru ? ' + бесплатная доставка' : ' + free delivery') : ru ? ` + доставка ${money(o.shipping, o.currency)}` : ` + ${money(o.shipping, o.currency)} delivery`
  const cond = o.condition ? (o.condition === 'new' ? (ru ? 'новое' : 'new') : ru ? 'б/у' : 'used') : ''
  const extra = [cond, o.location, o.date].filter(Boolean).join(', ')
  return `**${money(o.price!, o.currency)}**${lot}${ship} — ${o.title}${extra ? ` (${extra})` : ''} — [${o.site}](${o.url})`
}

/** Once per answer: a shop not opened directly from the person's address can be, if they allow it. */
function directLine(reads: ShopRead[], lang: 'en' | 'ru'): string[] {
  const off = reads.filter((s) => s.status === 'blocked').map((s) => ({ site: s.shop.host, why: s.why ?? '', url: s.url }))
  return blockedLines(off, lang).slice(off.length)
}

export function buyAnswer(r: BuyResult, lang: 'en' | 'ru', show = 6): string {
  const ru = lang === 'ru'
  const q = r.query
  const qty = EACH.test(`${q.text ?? ''} ${q.product}`) ? undefined : quantityOf(`${q.product} ${q.text ?? ''}`)
  const time = new Date(r.checkedAt).toTimeString().slice(0, 5)
  const lines: string[] = [
    `**${q.product}${q.maxPrice ? (ru ? `, до ${q.maxPrice}` : `, max ${q.maxPrice}`) : ''}** — ${ru ? `проверено в ${time} на ${r.reads.length} сайтах` : `checked at ${time} on ${r.reads.length} sites`}`,
    '',
  ]
  // the person named no age: grown-ups' ones first, children's ones on their own line
  const grown = r.offers.filter((o) => !kidsOne(o, q))
  const kids = grown.length ? r.offers.filter((o) => kidsOne(o, q)) : []
  if (r.offers.length) {
    lines.push(ru ? 'Самые дешёвые:' : 'Cheapest:')
    ;(kids.length ? grown : r.offers).slice(0, show).forEach((o, i) => lines.push(`${i + 1}. ${offerLine(o, lang, qty)}`))
    if (kids.length) {
      lines.push('', ru ? 'Детские (возраст в запросе не назван):' : "Children's (no age was named):")
      kids.slice(0, 3).forEach((o) => lines.push(`- ${offerLine(o, lang, qty)}`))
    }
  } else lines.push(ru ? 'Подходящих объявлений на этих сайтах сейчас нет.' : 'No matching listings on these sites right now.')
  // (it6 12-24) a shop selling new goods shows no price when the thing is out of stock (21vek: «Apple AirPods Pro 2
  // MagSafe USB-C / MTJV3» - «Нет в наличии»): said on its own line below, not "ask the seller"
  const kindOf = new Map(r.reads.map((s) => [s.shop.host, s.shop.kind]))
  const sellers = (r.askPrice ?? []).filter((o) => kindOf.get(o.site) === 'used')
  if (sellers.length) {
    lines.push('', ru ? 'Без цены (договорная или отдают даром) — цену спросить у продавца:' : 'No price on the listing (ask the seller; some give it away):')
    sellers.slice(0, 3).forEach((o) => lines.push(`- ${o.title}${o.location ? ` (${o.location}${o.date ? `, ${o.date}` : ''})` : ''} — [${o.site}](${o.url})`))
  }
  if (r.unconfirmed?.length) {
    lines.push('', ru ? 'Размер в названии не указан — проверить на странице:' : 'The size is not in the title — check it on the page:')
    r.unconfirmed.slice(0, 3).forEach((o) => lines.push(`- ${offerLine(o, lang, qty)}`))
  }
  lines.push('', ru ? 'По сайтам:' : 'Site by site:')
  for (const s of r.reads) {
    const mine = r.offers.filter((o) => o.site === s.shop.host)
    if (s.status === 'blocked') lines.push(`- ${blockedLines([{ site: s.shop.host, why: s.why ?? '', url: s.url }], lang)[0]}`)
    else if (!mine.length) {
      const unpriced = s.shop.kind !== 'used' ? (r.askPrice ?? []).filter((o) => o.site === s.shop.host) : []
      const u = unpriced[0]
      lines.push(
        `- [${s.shop.host}](${s.url}): ${
          u
            ? ru
              ? `${s.listings.length} объявлений; сам товар есть — [«${u.title}»](${u.url}), но без цены (обычно это значит «нет в наличии»)`
              : `${s.listings.length} listings; the thing itself is there — [${u.title}](${u.url}), but with no price (usually: out of stock)`
            : s.listings.length
              ? ru
                ? `${s.listings.length} объявлений, подходящих нет`
                : `${s.listings.length} listings, none matching`
              : ru
                ? 'ничего не нашлось'
                : 'nothing found'
        }`
      )
    }
    else lines.push(`- [${s.shop.host}](${s.url}): ${ru ? `${mine.length} подходящих, дешевле всего ${money(mine[0].price!, mine[0].currency)}` : `${mine.length} matching, cheapest ${money(mine[0].price!, mine[0].currency)}`}`)
  }
  lines.push(...directLine(r.reads, lang))
  if (r.rejected.length) {
    const sample = r.rejected
      .slice(0, 2)
      .map((x) => `«${x.title.slice(0, 50)}» (${x.why})`)
      .join('; ')
    lines.push('', ru ? `Отсеял ${r.rejected.length}: ${sample}${r.rejected.length > 2 ? '…' : ''}` : `Left out ${r.rejected.length}: ${sample}${r.rejected.length > 2 ? '…' : ''}`)
  }
  return lines.join('\n')
}

export type Low = { at: number; price: number; currency: string; title: string; site: string; url: string }

/**
 * A buying task's report after each run, written by code: a price watch says the lowest price now, its link and the
 * change since the last run, then each shop's lowest; "keep looking" lists only the listings new since the last run.
 * Shops that could not be read are named with why.
 */
export function shopDigest(
  r: Pick<BuyResult, 'offers' | 'reads' | 'query'>,
  opts: { lang: 'en' | 'ru'; keep?: boolean; prev?: Low; isNew?: (o: Listing) => boolean; day?: number; days?: number }
): string {
  const ru = opts.lang === 'ru'
  const qty = EACH.test(`${r.query.text ?? ''} ${r.query.product}`) ? undefined : quantityOf(`${r.query.product} ${r.query.text ?? ''}`)
  const lines: string[] = []
  const head = opts.day && opts.days ? (ru ? `Проверка ${opts.day} из ${opts.days}` : `Check ${opts.day} of ${opts.days}`) : ru ? 'Проверка' : 'Check'
  lines.push(`**${head}: ${r.query.product}** — ${ru ? `${r.reads.length} сайтов` : `${r.reads.length} sites`}`)
  const low = r.offers[0]
  if (opts.keep) {
    const fresh = r.offers.filter((o) => opts.isNew?.(o) ?? true)
    if (fresh.length) {
      lines.push(ru ? `Новых объявлений: ${fresh.length}` : `New listings: ${fresh.length}`)
      fresh.slice(0, 8).forEach((o, i) => lines.push(`${i + 1}. ${offerLine(o, opts.lang, qty)}`))
    } else lines.push(ru ? 'Новых объявлений с прошлой проверки нет.' : 'No new listings since the last check.')
    if (low && !fresh.includes(low)) lines.push(ru ? `Дешевле всего по-прежнему: ${offerLine(low, opts.lang, qty)}` : `Still the cheapest: ${offerLine(low, opts.lang, qty)}`)
  } else if (low) {
    lines.push(`${ru ? 'Дешевле всего сейчас' : 'Lowest now'}: ${offerLine(low, opts.lang, qty)}`)
    const p = opts.prev
    if (p && p.currency === low.currency) {
      const d = Math.round((low.price! - p.price) * 100) / 100
      const was = money(p.price, p.currency)
      lines.push(
        d < 0
          ? ru ? `Дешевле, чем в прошлый раз, на ${money(-d, p.currency)} (было ${was} на ${p.site})` : `${money(-d, p.currency)} cheaper than last time (was ${was} on ${p.site})`
          : d > 0
            ? ru ? `Дороже, чем в прошлый раз, на ${money(d, p.currency)} (было ${was} на ${p.site})` : `${money(d, p.currency)} dearer than last time (was ${was} on ${p.site})`
            : ru ? `Цена не изменилась с прошлой проверки (${was})` : `Same price as last time (${was})`
      )
    }
  } else lines.push(ru ? 'Подходящих предложений сейчас нет.' : 'No matching offers right now.')
  for (const s of r.reads) {
    const mine = r.offers.filter((o) => o.site === s.shop.host)
    if (s.status === 'blocked') lines.push(`- ${blockedLines([{ site: s.shop.host, why: s.why ?? '', url: s.url }], opts.lang)[0]}`)
    else if (mine.length) lines.push(`- [${s.shop.host}](${s.url}): ${ru ? 'дешевле всего' : 'lowest'} ${money(mine[0].price!, mine[0].currency)} — [${ru ? 'объявление' : 'listing'}](${mine[0].url})`)
    else lines.push(`- [${s.shop.host}](${s.url}): ${ru ? 'подходящих нет' : 'none matching'}`)
  }
  lines.push(...directLine(r.reads, opts.lang))
  return lines.join('\n')
}
