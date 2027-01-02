import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { askedCurrency, buyAnswer, childWheel, cleanLink, kidsOne, dnsExtract, kufarExtract, listingsExtract, offerLine, quantityOf, readShop, notTheThing, parsePrice, refusal, searchShops, softWordsOf, sortOut, titleSaysUsed, toListings, wordsOf, type BuyQuery } from './shops'
import { SHOPS, shopsFor } from './shops.data'
import { homeCountry, shopCountry } from '../intent'
import { FixtureEngine, fixtureClock } from '../__tests__/fixtureEngine'
import { Trace } from '../trace'
import type { BrowseDeps } from '../engine'

/**
 * Real result pages read 2026-12-24: eBay and idealo over Tor, the error pages Amazon and OLX gave Tor, and the
 * Belarusian shops (Kufar, Onliner Барахолка, 21vek) through the RU server, which refuse Tor.
 */
const page = (name: string) => new DOMParser().parseFromString(readFileSync(join(__dirname, '..', 'fixtures', name), 'utf8'), 'text/html')
const shop = (id: string) => SHOPS.find((s) => s.id === id)!
const EBAY = 'https://www.ebay.com/sch/i.html?_nkw=airpods+pro+2&_sop=15'
const IDEALO = 'https://www.idealo.de/preisvergleich/MainSearchProductCategory.html?q=airpods+pro+2'
const q: BuyQuery = { product: 'airpods pro 2', country: 'EU', text: 'find the cheapest airpods pro 2' }

describe('shops: reading any results page', () => {
  it('reads eBay cards: title, price, delivery, condition, place, the exact item link', () => {
    const e = listingsExtract(page('ebay-airpods.html'), EBAY)
    expect(e.items.length).toBeGreaterThanOrEqual(20)
    const first = toListings(e.items, shop('ebay'))[0]
    expect(first).toMatchObject({ site: 'ebay.com', price: 1.99, currency: 'USD', shipping: 25.7, condition: 'used', location: 'United States', url: 'https://www.ebay.com/itm/277465348596' })
    expect(first.title).toMatch(/^Apple AirPods Pro 2nd Generation Empty Box Only/)
  })

  it('reads idealo product tiles with their lowest price and comparison link', () => {
    const d = listingsExtract(page('idealo-airpods.html'), IDEALO)
    expect(d.items.length).toBeGreaterThanOrEqual(15)
    const l = toListings(d.items, shop('idealo'))
    expect(l[0]).toMatchObject({ title: 'Apple AirPods Pro 2', price: 178.99, currency: 'EUR', url: 'https://www.idealo.de/preisvergleich/OffersOfProduct/202092559_-airpods-pro-2-apple.html' })
  })

  it('tells an error page from "no results"', () => {
    const o = listingsExtract(page('olx-cloudfront-403.html'))
    expect(o.items).toEqual([])
    expect(refusal(o.pageText, o.title)).toMatch(/403/)
    const a = listingsExtract(page('amazon-error.html'))
    expect(refusal(a.pageText, a.title)).toMatch(/error page/)
    expect(refusal('Nothing found for your search', 'Search')).toBeUndefined()
    // Ozon to a server's address (12-24, through our RU server): the same refusal, other words
    expect(refusal('Looks like there is no connection Disable VPN, restart your router, or connect to another network', 'Looks like there is no connection')).toMatch(/VPN/)
  })

  it('parses prices as shops write them', () => {
    expect(parsePrice('1 299,00 €', 'EUR')).toEqual({ value: 1299, currency: 'EUR' })
    expect(parsePrice('$1,299.99', 'USD')).toEqual({ value: 1299.99, currency: 'USD' })
    expect(parsePrice('1.299 €', 'EUR')).toEqual({ value: 1299, currency: 'EUR' })
    expect(parsePrice('178,99 €', 'EUR')).toEqual({ value: 178.99, currency: 'EUR' })
    expect(parsePrice('150 р.', 'BYN')).toEqual({ value: 150, currency: 'BYN' })
    expect(parsePrice('12 990 ₽', 'RUB')).toEqual({ value: 12990, currency: 'RUB' })
    expect(parsePrice('45 zł', 'PLN')).toEqual({ value: 45, currency: 'PLN' })
    // Onliner writes the Belarusian rouble as "ƃ", 21vek as "Ҕ" (their own font glyphs)
    expect(parsePrice('570,00 ƃ', '')).toEqual({ value: 570, currency: 'BYN' })
    expect(parsePrice('520,39 Ҕ', '')).toEqual({ value: 520.39, currency: 'BYN' })
    expect(cleanLink('https://www.ozon.ru/product/x-123/?utm_source=a&from=b&sku=1')).toBe('https://www.ozon.ru/product/x-123/?sku=1')
    expect(cleanLink('https://www.avito.ru/omsk/telefony/iphone_15_128_gb_8589511867?context=H4sIAAAA')).toBe('https://www.avito.ru/omsk/telefony/iphone_15_128_gb_8589511867')
  })

  it('puts aside what is not the thing: other models, boxes, cases, parts, over budget', () => {
    expect(wordsOf('Детский велосипед')).toEqual(['детск', 'велосип'])
    // it4 ru-bike-week: the condition and describing words are not asked of the title; the opposite still is
    expect(wordsOf('велосипед взрослый б/у')).toEqual(['велосип'])
    expect(softWordsOf('велосипед взрослый б/у')).toEqual(['взросл'])
    expect(wordsOf('горный велосипед бу')).toEqual(['велосип'])
    expect(wordsOf('used adult bike')).toEqual(['bike'])
    expect(wordsOf('Apple AirPods Pro 2 new')).toEqual(['apple', 'airpods', 'pro', '2'])
    expect(wordsOf('новый детский')).toEqual(['детск'])
    const bike: BuyQuery = { ...q, product: 'велосипед взрослый б/у', text: 'найди мне взрослый велосипед б/у до 15000 рублей' }
    const b = (title: string) => ({ site: 'x', title, price: 9000, currency: 'RUB', url: 'u' })
    expect(notTheThing(b('Взрослый велосипед Slash Stream 29'), bike)).toBeUndefined()
    expect(notTheThing(b('Велосипед горный Stels Navigator 26'), bike)).toBeUndefined()
    expect(notTheThing(b('Велосипед FIZARD 27,5 дюймов'), bike)).toBeUndefined()
    expect(notTheThing(b('Детский велосипед Stels Pilot 16'), bike)).toMatch(/детск/)
    expect(notTheThing(b('Самокат взрослый'), bike)).toMatch(/no "велосип"/)
    // an MTB is a bike (it12 12-27)
    const adultBike: BuyQuery = { ...q, product: 'adult bike', text: 'an adult bike, used is fine, in Manchester, under £80' }
    expect(notTheThing(b('Kona Lanai 26in Wheels Grey Hardtail Adult MTB V-Brakes Front Suspension'), adultBike)).toBeUndefined()
    expect(notTheThing(b('Shimano V-Brakes for MTB'), adultBike)).toBeDefined()
    expect(notTheThing(b('Adult Bike Helmet 58-61cm'), adultBike)).toBeDefined()
    const l = (title: string, price = 100) => ({ site: 'x', title, price, currency: 'EUR', url: 'u' })
    expect(notTheThing(l('Apple AirPods Pro 2 mit USB-C MagSafe Case'), q)).toBeUndefined()
    expect(notTheThing(l('Apple AirPods Pro 3'), q)).toMatch(/no "2"/)
    expect(notTheThing(l('AirPods Pro (2nd Generation) EMPTY BOX ONLY'), q)).toMatch(/accessory/)
    expect(notTheThing(l('Apple AirPods Pro 2 linker Ersatz-Ohrhörer'), q)).toMatch(/accessory/)
    expect(notTheThing(l('Apple AirPods Pro 2', 250), { ...q, maxPrice: 200 })).toMatch(/over your 200/)
    // real eBay.de titles read live on 12-24 (single earbuds, a case alone, a part): all put aside
    for (const t of [
      'Apple AirPods Pro (2. Generation) Kopfhörer Lightning RECHTS',
      'Apple AirPods Pro 2. Generation A3048 Kopfhörer NUR LINKS für USB-C #71',
      'AirPods pro 2. Generation nur mit linken pod',
      'Apple AirPods Pro (2. Generation) A2699 – Linker Ohrhörer – Original',
      'Apple AirPods Pro 2: 1 Ohrhörer + Lightning-Ladecase',
      'Apple AirPods Pro 2. Generation Ladecase A2700 Ligthning Case LEER #23',
      'Original Apple AirPods Pro 2 USB-C - Nur LADECASE - A2968 - Ersatzteil - GUT',
    ])
      expect(notTheThing(l(t), q), t).toBeDefined()
    // copies sold as "копия" / "1:1"
    expect(notTheThing(l('AirPods Pro 2 копия Premium'), q)).toMatch(/копия/)
    expect(notTheThing(l('Наушники AirPods Pro 2 1:1 люкс'), q)).toMatch(/1:1/)
    expect(notTheThing(l('Наушники Apple AirPods Pro 2 (оригинал)'), q)).toBeUndefined()
    expect(notTheThing(l('Apple AirPod Pro (2nd Gen)'), q)).toBeUndefined()
    expect(notTheThing(l('Apple AirPods Pro 2. Generation'), q)).toBeUndefined()
    expect(notTheThing(l('Велосипед детский Stels'), { product: 'детский велосипед', country: 'BY', text: '' })).toBeUndefined()
  })

  it('every country has its shop list', () => {
    expect(shopsFor('BY').map((s) => s.host)).toEqual(['kufar.by', 'baraholka.onliner.by', '21vek.by'])
    expect(shopsFor('RU').map((s) => s.host)).toEqual(['avito.ru', 'youla.ru', 'farpost.ru', 'ozon.ru', 'market.yandex.ru', 'wildberries.ru', 'dns-shop.ru'])
    expect(shop('kufar').search('велосипед', 'minsk')).toBe('https://www.kufar.by/l/r~minsk?query=%D0%B2%D0%B5%D0%BB%D0%BE%D1%81%D0%B8%D0%BF%D0%B5%D0%B4')
  })
})

const BIKE: BuyQuery = { product: 'велосипед', country: 'BY', city: 'minsk', text: 'ищу велосипед очень дёшево в Минске' }

describe('shops: Belarus', () => {
  it('reads Kufar from its page data: price, district, the shop heading, the exact listing link', () => {
    const k = toListings(kufarExtract(page('kufar-velosiped.html')), shop('kufar'))
    expect(k).toHaveLength(43)
    expect(k[0]).toMatchObject({ site: 'kufar.by', title: "Велосипед Sparto Space 29 рама 21'' возможно оплата частями", price: 699, currency: 'BYN', location: 'Минск, Фрунзенский', filed: 'Велоспорт / Велосипеды', url: 'https://www.kufar.by/item/1085337466' })
  })

  it('reads Барахолка and 21vek price tags (ƃ, Ҕ, and kopecks in their own tag)', () => {
    const b = toListings(listingsExtract(page('baraholka-velosiped.html'), 'https://baraholka.onliner.by/search.php?q=x').items, shop('baraholka'))
    expect(b.find((x) => x.title === 'Велосипед складной')).toMatchObject({ price: 150, currency: 'BYN', location: 'Минск', url: 'https://baraholka.onliner.by/viewtopic.php?t=26211291' })
    const v = toListings(listingsExtract(page('21vek-velosiped.html'), 'https://www.21vek.by/search/?term=x').items, shop('21vek'))
    expect(v.length).toBeGreaterThanOrEqual(40)
    // the page shows "520 ,39 Ҕ" with the kopecks in their own tag; "от 25 Ҕ/мес" instalments are not the price
    expect(v[0]).toMatchObject({ title: 'Велосипед Arena Breeze 26 2025 (13.5, графитовый)', price: 520.39, currency: 'BYN', condition: 'new' })
    expect(v.every((x) => x.price! >= 100)).toBe(true)
  })

  it('puts aside parts, accessories, services, toys and "wanted" ads (real Kufar titles, cheapest first)', () => {
    const k = toListings(kufarExtract(page('kufar-velosiped-cheapest.html')), shop('kufar'))
    const r = sortOut([{ shop: shop('kufar'), url: '', listings: k, status: 'ok' }], BIKE, [shop('kufar')])
    expect(r.offers.map((o) => o.title)).toEqual([])
    const why = (t: string) => r.rejected.find((x) => x.title === t)?.why
    expect(why('Шланг от велосипеда')).toMatch(/accessory/)
    expect(why('Сиденье в детский велосипед')).toMatch(/accessory/)
    expect(why('Подсветка колес велосипеда на спицы')).toMatch(/part/)
    expect(why('Ремонт велосипедов')).toMatch(/service|услуг/)
    expect(why('игрушка велосипед можно в дар при др покупках')).toMatch(/toy/)
    expect(why('велосипед')).toMatch(/wanted/)
    // free or "договорная": the thing, but the seller is asked the price
    expect(r.askPrice.map((o) => o.title)).toEqual(expect.arrayContaining(['Велосипед. Отдаю до нового года', 'велосипед Зубренок']))
    const l = (title: string, location?: string) => ({ site: 'x', title, price: 300, currency: 'BYN', url: 'u', location })
    expect(notTheThing(l('Велосипед Arena Rocky 28 2025 (20, графитовый матовый, разобранный, в коробке)'), BIKE)).toBeUndefined()
    expect(notTheThing(l('Коробка от велосипеда'), BIKE)).toMatch(/accessory/)
    expect(notTheThing(l('Велосипед в стиле ретро', 'Брест'), BIKE)).toMatch(/another town/)
  })

  it('a whole search: the Belarusian shops refuse Tor, the person lets them open directly, the cheapest bikes come with links', async () => {
    const engine = new FixtureEngine(
      [
        { match: (u) => u.includes('kufar.by/l/r~minsk'), file: 'kufar-velosiped.html' },
        { match: (u) => u.includes('baraholka.onliner.by/search.php'), file: 'baraholka-velosiped.html' },
        { match: (u) => u.includes('21vek.by/search'), file: '21vek-velosiped.html' },
      ],
      ['kufar.by', 'onliner.by', '21vek.by']
    )
    const trace = new Trace()
    const asked: string[] = []
    const deps: BrowseDeps = { engine, trace, interactive: true, routes: { first: async () => 'tor', afterTor: async (site) => (asked.push(site), true) }, ...fixtureClock() }
    const r = await searchShops(deps, BIKE, 2)
    expect(asked.sort()).toEqual(['21vek.by', 'baraholka.onliner.by', 'kufar.by'])
    expect(r.reads.map((x) => x.status)).toEqual(['ok', 'ok', 'ok'])
    // no age named: grown-ups' bikes first, the children's ones (the cheapest here) on their own line
    expect(r.offers[0].title).not.toMatch(/детск|трехколес|беговел/i)
    expect(r.offers.find((o) => o.title === 'трехколесный велосипед Qplay')).toMatchObject({ site: 'kufar.by', price: 50 })
    expect(r.offers.every((o) => /велос/i.test(o.title) && /^https:\/\/(www\.kufar\.by\/item|baraholka\.onliner\.by\/viewtopic|www\.21vek\.by\/)/.test(o.url))).toBe(true)
    expect(r.offers.some((o) => o.site === 'baraholka.onliner.by' && o.price === 150)).toBe(true)
    const text = buyAnswer(r, 'ru')
    expect(text).toContain('[kufar.by](https://www.kufar.by/item/')
    expect(text).toMatch(/Детские \(возраст в запросе не назван\):\n- \*\*50 р\.\*\* — трехколесный велосипед Qplay/)
    expect(text.split('Детские')[0]).not.toMatch(/трехколес/)
    expect(text).toMatch(/Без цены.*\n- Шоссейный велосипед Cannondale/)
    expect(trace.steps.filter((s) => s.kind === 'typed').map((s) => s.site)).toEqual(expect.arrayContaining(['kufar.by', 'baraholka.onliner.by', '21vek.by']))
  })
})

describe('shops: a model flooded with copies (AirPods Pro 2 in Belarus, 12-24)', () => {
  it('puts aside the copies, the single earbuds, the case alone and "wanted" ads; the real ones are left, with their links', async () => {
    const engine = new FixtureEngine([
      { match: (u) => u.includes('kufar.by/l?query=airpods'), file: 'kufar-airpods.html' },
      { match: (u) => u.includes('baraholka.onliner.by/search.php'), file: 'baraholka-airpods.html' },
      { match: (u) => u.includes('21vek.by/search'), file: '21vek-airpods.html' },
    ])
    const deps: BrowseDeps = { engine, trace: new Trace(), interactive: false, routes: { first: async () => 'direct', afterTor: async () => false }, ...fixtureClock() }
    const r = await searchShops(deps, { product: 'airpods pro 2', country: 'BY', text: 'следи 3 дня за ценой на AirPods Pro 2 и скажи где дешевле' }, 2)
    expect(r.offers.map((o) => o.price)).toEqual([190, 200, 240, 299.99, 300, 379, 570])
    expect(r.offers.find((o) => o.site === 'baraholka.onliner.by')?.url).toBe('https://baraholka.onliner.by/viewtopic.php?t=25957928')
    const why = (t: string) => r.rejected.find((x) => x.title === t)?.why
    expect(why('Apple AirPods Pro 2 Copy IOS26 чип Blutrum')).toMatch(/copy/)
    expect(why('Беспроводные наушники Apple AirPods Pro 2 / Белый / Люкс копия')).toMatch(/copy/)
    expect(why('Apple Airpods Pro 2 Левый')).toMatch(/part/)
    expect(why('Airpods Pro 2 кейс. Lightning')).toMatch(/case alone/)
    expect(why('Куплю Apple AirPods Pro 2-3 (с разъемом USB Type-C)')).toMatch(/wanted/)
    // no word says "copy", the price does: copies here ask up to about 80 р.
    expect(why('Беспроводные наушники Bingo VT-i11 AirPods Pro 2 (белый)')).toMatch(/^a copy \("vt-i11"|copies of it ask/)
    expect(r.rejected.filter((x) => x.title === 'AirPods Pro 2').every((x) => /copies of it ask/.test(x.why))).toBe(true)
    // earphones filed under Kufar's broad «Аксессуары для телефонов» are still earphones
    expect(r.offers.some((o) => o.title.includes('с разъемом USB Type-C') && o.price === 379)).toBe(true)
  })
})

describe('shops: Russia (pages saved 12-24 over Tor)', () => {
  it('DNS: the price from the card when its price tag did not arrive', () => {
    const d = toListings(dnsExtract(page('dns-iphone15.html')), shop('dns'))
    expect(d.length).toBeGreaterThanOrEqual(8)
    expect(d[0]).toMatchObject({ title: '6.1" Смартфон Apple iPhone 15 128 ГБ черный', price: 62999, currency: 'RUB', condition: 'new', url: 'https://www.dns-shop.ru/product/00eb38374882ed20/61-smartfon-apple-iphone-15-128-gb-cernyj/' })
  })

  it('Wildberries: the product link drawn over the card, not its cart link', () => {
    const w = toListings(listingsExtract(page('wb-iphone15-cheapest.html'), 'https://www.wildberries.ru/catalog/0/search.aspx?search=iphone%2015').items, shop('wb'))
    expect(w.length).toBeGreaterThanOrEqual(20)
    expect(w.find((x) => x.price === 35676)).toMatchObject({ url: 'https://www.wildberries.ru/catalog/1642036955/detail.aspx' })
    expect(w.every((x) => !/\/lk\//.test(x.url))).toBe(true)
    // "восстановленный" (refurbished) is not called new
    expect(w.find((x) => x.price === 35676)?.condition).toBeUndefined()
  })

  it('Ozon refuses Tor ("disable the VPN"): the person is asked about opening it directly, not told "nothing found"', async () => {
    const engine = new FixtureEngine([{ match: (u) => u.includes('ozon.ru/search'), file: 'ozon-vpn-refused.html' }])
    const asked: string[] = []
    const deps: BrowseDeps = { engine, trace: new Trace(), interactive: true, routes: { first: async () => 'tor', afterTor: async (site) => (asked.push(site), false) }, ...fixtureClock() }
    const r = await readShop(deps, shop('ozon'), { product: 'iphone 15', country: 'RU', text: 'где дешевле iphone 15' })
    expect(asked).toEqual(['ozon.ru'])
    expect(r).toMatchObject({ status: 'blocked', why: expect.stringMatching(/turn off the VPN.*not opened directly/) })
  })
})

describe('run 13 01-02: a used stroller in St Petersburg', () => {
  const strollerQ: BuyQuery = { product: 'детская коляска', country: 'RU', maxPrice: 15000, currency: 'RUB', text: 'Ищу б/у детскую коляску в Санкт-Петербурге до 15 000 рублей, от частных лиц' }
  const l = (title: string, price = 9000) => ({ site: 'youla.ru', title, price, currency: 'RUB', url: 'u' })
  it('a stroller is a child\'s: «детская» is not asked of the title; wheelchairs and dolls\' strollers are put aside', () => {
    expect(notTheThing(l('Коляска-трансформер MOMMER black 2 в 1'), strollerQ)).toBeUndefined()
    expect(notTheThing(l('Коляска Tutis Zippy 3 в 1'), strollerQ)).toBeUndefined()
    expect(notTheThing(l('Коляска инвалидная детская'), strollerQ)).toMatch(/not a child's stroller/)
    expect(notTheThing(l('Коляска для кукол с люлькой', 900), strollerQ)).toMatch(/not a child's stroller/)
    // run 13b: a St Petersburg district is no other town; another town is
    const spb = (location: string) => ({ ...l('Коляска для двойни Valco Baby в идеале'), location })
    expect(notTheThing(spb('р-н Красносельский'), strollerQ)).toBeUndefined()
    expect(notTheThing(spb('Колпино'), strollerQ)).toMatch(/another town/)
    // a bike for a child: sellers do say «детский»
    expect(wordsOf('детский велосипед')).toContain('детск')
  })
  it('a results page without ads is "none" only when it says so; else the site was not read', async () => {
    const youla = SHOPS.find((s) => s.id === 'youla')!
    const run = async (file: string) => {
      const engine = new FixtureEngine([{ match: (u) => u.includes('youla.ru'), file }])
      const deps: BrowseDeps = { engine, trace: new Trace(), interactive: true, routes: { first: async () => 'tor', afterTor: async () => false }, ...fixtureClock() }
      return readShop(deps, youla, { ...strollerQ, product: 'детская коляска' })
    }
    expect(await run('board-none-found.html')).toMatchObject({ status: 'none' })
    expect(await run('board-no-ads.html')).toMatchObject({ status: 'blocked', why: expect.stringMatching(/did not say none were found/) })
  })
})

describe('shops: a whole search over the saved pages', () => {
  it('visits every shop, answers with the cheapest real offers and links, and says which shops refused', async () => {
    const engine = new FixtureEngine([
      { match: (u) => u.includes('ebay.com/sch') && u.includes('_sop=15'), file: 'ebay-airpods.html' },
      { match: (u) => u.includes('idealo.de'), file: 'idealo-airpods.html' },
      { match: (u) => u.includes('amazon.com'), file: 'amazon-error.html' },
      { match: (u) => u.includes('olx.pl'), file: 'olx-cloudfront-403.html' },
    ])
    const trace = new Trace()
    const deps: BrowseDeps = { engine, trace, interactive: false, routes: { first: async () => 'tor', afterTor: async () => false }, ...fixtureClock() }
    const r = await searchShops(deps, q, 2, [shop('idealo'), shop('ebay'), shop('amazon'), shop('olx-pl')])
    expect(r.offers[0]).toMatchObject({ site: 'idealo.de', price: 178.99, title: expect.stringMatching(/AirPods Pro 2/) })
    expect(r.offers.every((o) => !/box only|ersatz/i.test(o.title))).toBe(true)
    expect(r.reads.find((x) => x.shop.id === 'amazon')).toMatchObject({ status: 'blocked', why: expect.stringMatching(/error page/) })
    expect(r.reads.find((x) => x.shop.id === 'olx-pl')).toMatchObject({ status: 'blocked', why: expect.stringMatching(/403/) })
    // eBay's cheapest are all boxes: the best-match page was tried as well (no saved copy: it did not open)
    expect(engine.opened.some((o) => o.url.includes('_sop=12'))).toBe(true)
    const text = buyAnswer(r, 'en')
    expect(text).toContain('**178.99 €** — Apple AirPods Pro 2 — [idealo.de](https://www.idealo.de/preisvergleich/OffersOfProduct/202092559_-airpods-pro-2-apple.html)')
    // each shop that did not open with the page tried, to open by hand; once, that it can be opened directly
    expect(text).toMatch(/- ⚠ amazon\.com could not be read \(the shop showed an error page.*\): https:\/\/www\.amazon\.com\/s\?k=/)
    expect(text).not.toContain('not opened directly (your choice)')
    expect(text.split('Bastywin can open it directly from your address if you allow it').length).toBe(2)
    expect(text).toMatch(/ebay\.com.*listings, none matching/)
    expect(trace.steps.filter((s) => s.kind === 'typed').map((s) => s.site)).toEqual(expect.arrayContaining(['idealo.de', 'ebay.com', 'amazon.com', 'olx.pl']))
  })
})

describe('shops: copies that never say "copy" (it5 12-24)', () => {
  const AIR: BuyQuery = { product: 'airpods pro 2', country: 'BY', text: 'следи 3 дня за ценой на AirPods Pro 2 и скажи где дешевле' }
  const l = (title: string, price = 300, site = 'kufar.by') => ({ site, title, price, currency: 'BYN', url: `https://${site}/${title.length}-${price}` })

  it('their sales words and the model codes clone earphones are sold under', () => {
    expect(notTheThing(l('Airpods Pro 2 Type-c Premium (На новейшем чипе). Гарантия. Доставка', 90), AIR)).toMatch(/^a copy/)
    expect(notTheThing(l('Беспроводные наушники Bingo VT-i13 AirPods Pro 2 ANC', 100, '21vek.by'), AIR)).toMatch(/^a copy \("vt-i13"/)
    expect(notTheThing(l('Наушники i12 TWS белые'), { ...AIR, product: 'наушники', text: 'наушники дешево' })).toMatch(/^a copy/)
    expect(notTheThing(l('AirPods Pro 2 premium качество'), AIR)).toMatch(/^a copy/)
    // the originals name their chip, and other things have i7 in their names
    expect(notTheThing(l('Apple AirPods Pro 2 с чипом H2, USB-C', 620), AIR)).toBeUndefined()
    expect(notTheThing(l('Наушники Apple AirPods Pro 2 (2-го поколения) MagSafe USB-C', 650), AIR)).toBeUndefined()
    expect(notTheThing(l('Ноутбук Lenovo Intel Core i7 16 ГБ', 1500), { product: 'ноутбук', country: 'BY', text: 'ноутбук до 2000' })).toBeUndefined()
  })

  it('a price under a third of the middle of the offers is put aside even when only a used-goods site was read', () => {
    const k = [l('Apple AirPods Pro 2', 90), l('AirPods Pro 2 оригинал', 600), l('Apple AirPods Pro 2 USB-C', 620), l('AirPods Pro 2 новые', 650), l('AirPods Pro 2 Apple', 700)]
    const r = sortOut([{ shop: shop('kufar'), url: '', listings: k, status: 'ok' }], AIR, [shop('kufar')])
    expect(r.offers.map((o) => o.price)).toEqual([600, 620, 650, 700])
    expect(r.rejected.find((x) => x.title === 'Apple AirPods Pro 2')?.why).toMatch(/under a third of the usual 620/)
  })

  it("a named age keeps the children's ones in price order", () => {
    const k = [l('Детский велосипед Stels', 80), l('Велосипед Aist горный', 250), l('Велосипед складной', 150), l('Велосипед Stark', 300), l('Велосипед Forward', 320), l('Велосипед Author', 350)]
    const kid = sortOut([{ shop: shop('kufar'), url: '', listings: k, status: 'ok' }], { ...BIKE, city: undefined, text: 'велосипед для сына 7 лет' }, [shop('kufar')])
    expect(kid.offers[0].title).toBe('Детский велосипед Stels')
    const any = sortOut([{ shop: shop('kufar'), url: '', listings: k, status: 'ok' }], { ...BIKE, city: undefined }, [shop('kufar')])
    expect(any.offers.map((o) => o.title).at(-1)).toBe('Детский велосипед Stels')
  })
})

describe('shops: the thing itself out of stock at a shop of new goods (it6 12-24, 21vek)', () => {
  it('is named on that shop\'s line, not "none matching", and not under "ask the seller"', () => {
    const AIR: BuyQuery = { product: 'airpods pro 2', country: 'BY', text: 'следи за ценой на AirPods Pro 2' }
    const orig = { site: '21vek.by', title: 'Беспроводные наушники Apple AirPods Pro 2 MagSafe USB-C / MTJV3', url: 'https://www.21vek.by/headphones/mtjv3_apple.html' }
    const caseFor = { site: '21vek.by', title: 'Чехол для наушников Bingo Silicone для Apple AirPods Pro 2', price: 9.59, currency: 'BYN', url: 'https://www.21vek.by/x' }
    const used = { site: 'kufar.by', title: 'Apple AirPods Pro 2', price: 300, currency: 'BYN', url: 'https://www.kufar.by/item/1' }
    expect(notTheThing(orig, AIR)).toBe('no price shown')
    const r = { query: AIR, checkedAt: Date.UTC(2026, 11, 24, 22), offers: [used], askPrice: [orig], rejected: [{ title: caseFor.title, site: '21vek.by', why: 'an accessory' }],
      reads: [{ shop: shop('kufar'), url: 'https://www.kufar.by/l?query=airpods', listings: [used], status: 'ok' as const }, { shop: shop('21vek'), url: 'https://www.21vek.by/search/?term=airpods', listings: [orig, caseFor], status: 'ok' as const }] }
    const text = buyAnswer(r, 'ru')
    expect(text).toContain('- [21vek.by](https://www.21vek.by/search/?term=airpods): 2 объявлений; сам товар есть — [«Беспроводные наушники Apple AirPods Pro 2 MagSafe USB-C / MTJV3»](https://www.21vek.by/headphones/mtjv3_apple.html), но без цены (обычно это значит «нет в наличии»)')
    expect(text).not.toContain('цену спросить у продавца')
  })
})

describe('shops: a feminine noun, a short name and a size the title does not state (it6 12-24, ru-buy-dishwasher)', () => {
  const DISH: BuyQuery = { product: 'посудомоечная машина Bosch 45 см', country: 'RU', text: 'Хочу купить посудомоечную машину Bosch шириной 45 см в Казани, подешевле, с доставкой' }
  const l = (title: string, price = 40000) => ({ site: 'wildberries.ru', title, price, currency: 'RUB', url: `https://www.wildberries.ru/catalog/${title.length}${price}/detail.aspx` })

  it('the dishwashers themselves are the thing («машина» is the word as asked, not a genitive)', () => {
    for (const t of ['BOSCH/Встраиваемая посудомоечная машина узкая 45 см, SPV4HMX10E', 'BOSCH/Посудомоечная машина встраиваемая 45 см SPV2HMX42E', 'BOSCH/Посудомоечная машина узкая 45 см, 10 комплектов, SPS2HKI42E'])
      expect(notTheThing(l(t), DISH)).toBeUndefined()
    // a part is still a part
    expect(notTheThing({ site: 'x', title: 'Гайка передней оси велосипеда', price: 5, currency: 'BYN', url: 'u' }, BIKE)).toMatch(/part/)
  })

  it('«ПММ» stands for the machine; a title without the size is "check on the page", another size is not it', () => {
    expect(notTheThing(l('BOSCH/Встраиваемая ПММ SPV6ZMX17E, 10 компл, 42 дБ, A'), DISH)).toMatch(/^the size is not in the title \(45 см\)/)
    expect(notTheThing(l('BOSCH/Отдельностоящая посудомоечная машина SPS4HMW64Q'), DISH)).toMatch(/^the size is not in the title/)
    expect(notTheThing(l('BOSCH/Посудомоечная машина 60 см SMV4HVX00E'), DISH)).toMatch(/^another size \(60 см\)/)
    // an accessory without the size is still an accessory
    expect(notTheThing(l('Корзина для посудомоечной машины Bosch', 900), DISH)).toMatch(/accessory/)
  })

  it('sorted: the 45 cm ones offered, the unstated ones apart, cheapest first, and shown with their own heading', () => {
    const k = [l('BOSCH/Посудомоечная машина встраиваемая 45 см SPV2HMX42E', 39000), l('BOSCH/Отдельностоящая посудомоечная машина SPS4HMW64Q', 35000), l('BOSCH/Встраиваемая ПММ SPV6ZMX17E, 10 компл, 42 дБ, A', 33000), l('BOSCH/Посудомоечная машина 60 см SMV4HVX00E', 30000)]
    const wb = shopsFor('RU').find((x) => x.host.includes('wildberries')) ?? shop('kufar')
    const r = sortOut([{ shop: wb, url: '', listings: k, status: 'ok' }], DISH, [wb])
    expect(r.offers.map((o) => o.price)).toEqual([39000])
    expect(r.unconfirmed.map((o) => o.price)).toEqual([33000, 35000])
    expect(r.rejected.map((x) => x.why)).toEqual([expect.stringMatching(/another size/)])
    const text = buyAnswer({ query: DISH, reads: [{ shop: wb, url: 'https://www.wildberries.ru/catalog/0/search.aspx', listings: k, status: 'ok' }], ...r, checkedAt: Date.UTC(2026, 11, 24, 22) }, 'ru')
    expect(text).toMatch(/Размер в названии не указан — проверить на странице:\n- \*\*33000 ₽\*\* — BOSCH\/Встраиваемая ПММ/)
  })
})

describe('models and children\'s wheels (it6 12-24 ru-bike-week: a 1:8 toy model at 508 ₽ kept at fit 85; «Велосипед 20» first for «взрослый»)', () => {
  const ASK = 'Ищу велосипед очень дёшево: взрослый, можно б/у, в Нижнем Новгороде, до 7000 рублей. Поищи для меня в течение недели.'
  const adult: BuyQuery = { product: 'велосипед взрослый б/у', country: 'RU', text: ASK, maxPrice: 7000 }
  const any: BuyQuery = { product: 'велосипед', country: 'RU', text: 'найди дешёвый велосипед' }
  const kid: BuyQuery = { product: 'детский велосипед', country: 'RU', text: 'велосипед для сына 6 лет' }
  const b = (title: string, url = 'https://www.wildberries.ru/catalog/1/detail.aspx', price = 2000) => ({ site: 'x', title, price, currency: 'RUB', url })

  it('a scale model, a miniature or a souvenir is not the thing, by its title or its shop link', () => {
    expect(notTheThing(b('Горный велосипед Downhill 1:8, оранжевый', 'https://market.yandex.ru/card/miniatyurnyy-gornyy-velosiped-18-iz-splava-s-amortizatorami/123', 508), adult)).toMatch(/model or souvenir \("1:8"\)/)
    expect(notTheThing(b('Горный велосипед Downhill, оранжевый', 'https://market.yandex.ru/card/miniatyurnyy-gornyy-velosiped-iz-splava/123', 508), adult)).toMatch(/model or souvenir \("miniatyur"\)/)
    expect(notTheThing(b('Брелок велосипед металлический'), any)).toMatch(/model or souvenir/)
    expect(notTheThing(b('Велосипед миниатюрный сувенир'), any)).toMatch(/model or souvenir/)
    expect(notTheThing(b('Велосипед Stels Navigator 26" 21 скорость', 'https://www.avito.ru/nizhniy_novgorod/velosipedy/stels_navigator_1'), adult)).toBeUndefined()
    // a model asked for is the thing
    expect(notTheThing(b('Горный велосипед Downhill 1:8'), { ...any, product: 'велосипед 1:8', text: 'хочу масштабную модель: велосипед 1:8' })).toBeUndefined()
  })

  it('a bicycle wheel under 24" is a child\'s or a teen\'s size; frame sizes, gears, folding bikes and BMX are not', () => {
    expect(childWheel('Велосипед 20')).toBe('20')
    expect(childWheel('Велосипед Stels Pilot 250 20"')).toBe('20')
    expect(childWheel('Велосипед 16 дюймов')).toBe('16')
    expect(childWheel('Велосипед, колёса 18')).toBe('18')
    expect(childWheel('Велосипед горный 26" 21 скорость')).toBeUndefined()
    expect(childWheel('Велосипед 21 скорость')).toBeUndefined()
    expect(childWheel('Велосипед Stels Navigator 29, рама 20"')).toBeUndefined()
    expect(childWheel('Велосипед складной 20"')).toBeUndefined()
    expect(childWheel('Велосипед BMX 20"')).toBeUndefined()
    expect(childWheel('Велосипед 2020 года')).toBeUndefined()
    // it12 12-27 en-bike-week: frame sizes said after the number, a grown-up's wheel in the title, an adult's title
    expect(childWheel('Adult/Teen Mountain Bike 19" Frame 26" Wheels Full Suspension, Blue/Yellow #W12')).toBeUndefined()
    expect(childWheel('Adult Trax Mountain Bike - 16" Frame - 26" wheels - Full suspension - Pink - VG')).toBeUndefined()
    expect(childWheel('Claud Butler Ravana 20inch Mens Adult Mountain Bike Shimano Gears')).toBeUndefined()
    expect(childWheel('Team Saracen Vibe Unisex Adult Bike green 26" wheels 18 gears')).toBeUndefined()
    expect(childWheel('Apollo EXO 28” Adult/Teen Bike – 15” Frame – Burgundy – Used')).toBeUndefined()
    expect(childWheel('Kids Bike 20" Frog')).toBe('20')
    expect(childWheel('Teen bike 20"')).toBe('20')
    expect(childWheel('Велосипед 24"')).toBeUndefined()
    expect(childWheel('Самокат 20"')).toBeUndefined()
  })

  it('«взрослый» asked: a child\'s wheel is put aside; no age asked: listed after; a child asked: kept', () => {
    expect(notTheThing(b('Велосипед 20'), adult)).toMatch(/child's or a teen's size \(20" wheels/)
    expect(notTheThing(b('Велосипед Stels Navigator 26"'), adult)).toBeUndefined()
    expect(notTheThing(b('Велосипед 20'), any)).toBeUndefined()
    expect(kidsOne(b('Велосипед 20'), any)).toBe(true)
    expect(kidsOne(b('Велосипед Stels Navigator 26"'), any)).toBe(false)
    expect(notTheThing(b('Детский велосипед 20'), kid)).toBeUndefined()
  })
})

describe('a British purchase (it7 12-25 en-bike-week: «an adult bike, used is fine, in Manchester, under £80»)', () => {
  const ASK = 'Find me an adult bike, used is fine, in Manchester, under £80'
  const q: BuyQuery = { product: 'adult bike', country: 'GB', text: ASK, maxPrice: 80, currency: 'GBP' }
  const l = (title: string, price = 60, currency = 'GBP') => ({ site: 'ebay.co.uk', title, price, currency, url: 'https://www.ebay.co.uk/itm/1' })

  it('Manchester or a price in pounds gets the British shop list and pounds', () => {
    expect(shopCountry(ASK)).toBe('GB')
    expect(shopCountry('a used bike under £50')).toBe('GB')
    expect(shopCountry('a used bike in Berlin under 50 €')).toBe('EU')
    // a Russian town beyond the tutors' six, on a computer in Minsk: Russia's lists
    expect(shopCountry('купить велосипед в Самаре', 'BY')).toBe('RU')
    expect(shopCountry('купить велосипед в Минске', 'RU')).toBe('BY')
    expect(shopCountry('купить Москвич 412', 'BY')).toBe('BY')
    // a German or Polish place: the EU list (its boards are gated by it)
    expect(shopCountry('Kinderwagen gebraucht in München')).toBe('EU')
    expect(shopCountry('wynajem busa Kraków')).toBe('EU')
    expect(homeCountry('Europe/London')).toBe('GB')
    expect(homeCountry('Europe/Berlin')).toBe('EU')
    expect(shopsFor('GB').map((s) => s.host)).toEqual(['ebay.co.uk', 'amazon.co.uk', 'gumtree.com'])
    expect(askedCurrency(ASK, 'GB')).toBe('GBP')
    expect(askedCurrency('велосипед до 7000 рублей', 'RU')).toBe('RUB')
    expect(askedCurrency('a bike under 80', 'US')).toBe('USD')
  })

  it('a price in another currency is compared roughly converted, and says so', () => {
    expect(notTheThing(l('Adult bike Raleigh 26"', 85, 'USD'), q)).toBeUndefined()            // about £74
    expect(notTheThing(l('Adult bike Raleigh 26"', 120, 'USD'), q)).toMatch(/120 USD \(about 94 GBP, over your 80\)/)
    expect(notTheThing(l('Adult bike Raleigh 26"', 85), q)).toMatch(/85 GBP \(over your 80\)/)
    // a daily watch's query has no currency: it is read from the request's words
    const daily: BuyQuery = { product: 'adult bike', country: 'GB', text: ASK, maxPrice: 80 }
    expect(notTheThing(l('Adult bike Raleigh 26"', 85, 'USD'), daily)).toBeUndefined()
    expect(notTheThing(l('Adult bike Raleigh 26"', 120, 'USD'), daily)).toMatch(/about 94 GBP/)
  })

  it('a bicycle is a bike; a helmet or a lock named after the bike is an accessory', () => {
    expect(notTheThing(l('Vintage Adult Schwinn Frontier Bicycle 26"'), q)).toBeUndefined()
    expect(notTheThing(l('Adult sized 7 speed city bicycle'), q)).toBeUndefined()
    expect(notTheThing(l('Retrospec Remi Adult Bike Helmet'), q)).toMatch(/accessory or part \("helmet"\)/)
    expect(notTheThing(l('NTA 8776 certified e-Bike Helmet'), q)).toMatch(/accessory/)
    expect(notTheThing(l('Kryptonite bike lock'), q)).toMatch(/accessory or part \("lock"\)/)
    expect(notTheThing(l('Vintage bicycle helmet, size M'), q)).toMatch(/accessory or part \("helmet"\)/)
    expect(notTheThing(l('Adult bike with lock and lights'), q)).toBeUndefined()
    expect(notTheThing(l('Adult bike 26 inch wheels'), q)).toBeUndefined()
    expect(notTheThing(l('Electric bike battery included', 70), q)).toBeUndefined()
    expect(notTheThing(l('Bike Helmet'), { ...q, product: 'bike helmet', text: 'a bike helmet under £80' })).toBeUndefined()
  })

  it('Russian: the accessory first, or the bike only as a describing word', () => {
    const ru: BuyQuery = { product: 'велосипед', country: 'RU', text: 'велосипед дешево' }
    const r = (title: string) => ({ site: 'avito.ru', title, price: 3000, currency: 'RUB', url: 'u' })
    expect(notTheThing(r('Шлем велосипедный детский'), ru)).toMatch(/accessory/)
    expect(notTheThing(r('Велосипедный шлем'), ru)).toMatch(/accessory/)
    expect(notTheThing(r('Велосипед Stels 26, фонарь в подарок'), ru)).toBeUndefined()
    expect(notTheThing(r('Велик горный Forward'), ru)).toBeUndefined()
  })
})

describe('a title that says used', () => {
  it('wins over the shop default and a fixed "new" (it8 ru-winter-tyres, WB "БУ КОМПЛЕКТ 4ШТ")', () => {
    const raw = (title: string, condition = '') => ({ title, priceText: '12 000 ₽', shippingText: '', link: 'https://x/1', condition, location: '', date: '', seller: '' })
    const wb = { ...shop('dns'), kind: 'new' as const }
    const [a, b, c, d] = toListings([raw('Шины Nordman 7 205/55 R16 БУ КОМПЛЕКТ 4ШТ'), raw('Шины Nordman 7 205/55 R16 комплект'), raw('Шины Nordman 205/55 R16 б/у', 'new'), raw('Резина с пробегом один сезон')], wb)
    expect([a.condition, b.condition, c.condition, d.condition]).toEqual(['used', 'new', 'used', 'used'])
  })
  it('does not count denials or "used" as a verb', () => {
    expect(titleSaysUsed('Шины новые, не б/у, 205/55 R16')).toBe(false)
    expect(titleSaysUsed('Charger can be used with iPhone 15')).toBe(false)
    expect(titleSaysUsed('Cable used for fast charging')).toBe(false)
    expect(titleSaysUsed('Bubble wrap бумага')).toBe(false)
    expect(titleSaysUsed('iPhone 13 128GB - Used - Good')).toBe(true)
    expect(titleSaysUsed('Pre-owned Trek bike')).toBe(true)
    expect(titleSaysUsed('Велосипед Stels, б.у., как новый')).toBe(true)
  })
})

describe('the item town on eBay cards (it8, a pickup in Manchester)', () => {
  const card = 'Located in United States</span>'
  const read = (html: string) => toListings(listingsExtract(new DOMParser().parseFromString(html, 'text/html'), EBAY).items, shop('ebay'))[0]
  const raw = readFileSync(join(__dirname, '..', 'fixtures', 'ebay-airpods.html'), 'utf8')
  it('takes "Located in: Stockport" without the label', () => {
    expect(read(raw.replace(card, 'Located in: Stockport, United Kingdom</span>')).location).toBe('Stockport, United Kingdom')
  })
  it('prefers the collection town over the country', () => {
    const html = raw.replace(card, 'Located in United Kingdom</span></div><div class="s-card__attribute-row"><span class="su-styled-text secondary large">Collection in Bolton</span>')
    expect(read(html).location).toBe('Bolton')
  })
  it('keeps "from United States" and ignores "Collection in person"', () => {
    expect(read(raw.replace(card, 'from United States</span>')).location).toBe('from United States')
    const html = raw.replace(card, 'Located in United Kingdom</span></div><div class="s-card__attribute-row"><span class="su-styled-text secondary large">Collection in person</span>')
    expect(read(html).location).toBe('United Kingdom')
  })
})

describe('a count is how many to buy, not a word of the thing (it8 ru-winter-tyres)', () => {
  const tyres: BuyQuery = { product: 'зимние шины 205/55 R16 комплект 4 шт', country: 'RU', text: 'найди зимние шины 205/55 R16 комплект из 4 штук' }
  const card = (title: string, price = 6500) => ({ site: 'wildberries.ru', title, price, currency: 'RUB', url: 'https://www.wildberries.ru/catalog/1/detail.aspx' })
  it('leaves the count out of the title words', () => {
    const w = wordsOf(tyres.product)
    expect(w).toEqual(expect.arrayContaining(['205', '55', 'r16']))
    expect(w.some((x) => /^(компле|4|шт)/.test(x))).toBe(false)
    expect(wordsOf('кроссовки nike пара')).not.toContain('пар')
    expect(wordsOf('набор инструментов')).toContain('набор')
  })
  it('keeps single tyres', () => {
    expect(notTheThing(card('Шины зимние Triangle PL01 205/55 R16 94R'), tyres) ?? '').not.toMatch(/not the thing/)
    expect(notTheThing(card('Sailun Ice Blazer WST3 205/55 R16 шины зимние'), tyres) ?? '').not.toMatch(/not the thing/)
  })
  it('reads the count', () => {
    expect([quantityOf('комплект из 4 штук'), quantityOf('set of 4 tyres'), quantityOf('2 шт'), quantityOf('a pair of speakers'), quantityOf('iPhone 13 128GB'), quantityOf('1 шт')]).toEqual([4, 4, 2, 2, undefined, undefined])
  })
  it('shows a piece for the count, a set as it is', () => {
    expect(offerLine(card('Шины зимние Triangle PL01 205/55 R16'), 'ru', 4)).toMatch(/4 шт\. ≈ 26/)
    expect(offerLine(card('Nordman 7 205/55 R16 комплект 4 шт', 26000), 'ru', 4)).not.toMatch(/≈/)
  })
  it('compares the limit with the count, unless the person said each', () => {
    const q = { ...tyres, maxPrice: 30000 }
    expect(notTheThing(card('Шины зимние Triangle PL01 205/55 R16', 9000), q)).toMatch(/4 × 9000 = 36000/)
    expect(notTheThing(card('Шины зимние Triangle PL01 205/55 R16', 7000), q) ?? '').not.toMatch(/over your/)
    expect(notTheThing(card('Шины зимние Triangle PL01 205/55 R16', 9000), { ...q, text: 'зимние шины 205/55 R16, 4 шт, до 30 000 за штуку' }) ?? '').not.toMatch(/over your/)
  })
})

describe('run 12 01-02: a used minivan in Moscow on Юла and Яндекс Маркет', () => {
  const q: BuyQuery = { product: 'минивэн', country: 'RU', city: 'msk', maxPrice: 1000000, currency: 'RUB', text: 'Найди б/у минивэн в Москве до 1 000 000 рублей, от частных лиц' }
  const l = (title: string, price: number, site = 'youla.ru') => ({ site, title, price, currency: 'RUB', url: 'u', location: 'Москва' })
  it('minivan models are minivans; toy cars are not', () => {
    for (const t of ['Mazda MPV, 2003', 'Kia Carnival, 2021', 'Volkswagen Caravelle, 2013', 'Mitsubishi Xpander, 2023', 'Honda Stepwgn, 2010']) expect(notTheThing(l(t, 500000), q)).toBeUndefined()
    // a compact van is not a minivan on Avito («Компактвэн»)
    expect(notTheThing(l('Citroen Berlingo, 2002', 95000), q)).toMatch(/not the thing/)
    expect(notTheThing(l('Kia Sorento, 2012', 500000), q)).toMatch(/not the thing/)
    expect(notTheThing(l('Инерционная игрушечная машина минивэн белого цвета 12,5 см', 599, 'market.yandex.ru'), q)).toMatch(/toy/)
    expect(notTheThing(l('Металлическая машинка-минивэн чёрного цвета с открывающимися дверями', 875, 'market.yandex.ru'), q)).toMatch(/toy car/)
    // run 12b: seat covers for a minivan, the minivan named far after «для»
    expect(notTheThing(l('Накидки для Фольксваген Мультивэн (2019 - 2025) минивэн / Volkswagen Multivan на задние сиденья MONACO', 2386, 'market.yandex.ru'), q)).toMatch(/accessory/)
    expect(notTheThing(l('Накидки для Ниссан Серена (1999 - 2005) минивэн / Nissan Serena на задние сиденья', 2386, 'market.yandex.ru'), q)).toMatch(/accessory/)
    // the thing first, then «для»: the thing
    expect(notTheThing(l('Минивэн для большой семьи Toyota Sienna 2008', 900000, 'avito.ru'), q)).toBeUndefined()
  })
  it('a «машинка» is a toy only when a vehicle was asked for', () => {
    const wash: BuyQuery = { product: 'стиральная машина', country: 'RU', text: 'стиральная машина б/у в Москве' }
    expect(notTheThing(l('Стиральная машина-машинка Малютка', 3000), wash)).toBeUndefined()
  })
})

describe('a minivan by its model (run 11b 01-01: «2007 Mazda 5» was "not the thing")', () => {
  const cl = SHOPS.find((x) => x.id === 'craigslist')!
  const q: BuyQuery = { product: 'used minivan', country: 'US', text: 'a used minivan by owner in Denver', currency: 'USD' }
  const ad = (title: string, priceText = '$5,000') => toListings([{ title, priceText, shippingText: '', link: 'https://www.craigslist.org/view/d/x/1', condition: 'used', location: 'Denver', date: '', seller: '' }], cl)[0]
  it('its model names it; another thing does not', () => {
    for (const t of ['2007 Mazda 5', '2011 Toyota Sienna LE', '2014 Honda Odyssey EX-L', '2016 Dodge Grand Caravan SXT', '2008 Chrysler Town & Country', '2018 Chrysler Pacifica Touring']) expect(notTheThing(ad(t), q), t).toBeUndefined()
    expect(notTheThing(ad('Napier Outdoors SUV tent'), q)).toMatch(/not the thing/)
    expect(notTheThing(ad('Samsung Galaxy S21'), q)).toMatch(/not the thing/)
    expect(notTheThing(ad('Sedona Arizona vacation rental'), q)).toMatch(/not the thing/)
  })
})

