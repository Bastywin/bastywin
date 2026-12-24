import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buyAnswer, cleanLink, listingsExtract, notTheThing, parsePrice, refusal, searchShops, toListings, wordsOf, type BuyQuery } from './shops'
import { SHOPS, shopsFor } from './shops.data'
import { FixtureEngine, fixtureClock } from '../__tests__/fixtureEngine'
import { Trace } from '../trace'
import type { BrowseDeps } from '../engine'

/** Real result pages read 2026-12-24 over Tor (eBay, idealo), and the error pages Amazon and OLX gave Tor. */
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
  })

  it('parses prices as shops write them', () => {
    expect(parsePrice('1 299,00 €', 'EUR')).toEqual({ value: 1299, currency: 'EUR' })
    expect(parsePrice('$1,299.99', 'USD')).toEqual({ value: 1299.99, currency: 'USD' })
    expect(parsePrice('1.299 €', 'EUR')).toEqual({ value: 1299, currency: 'EUR' })
    expect(parsePrice('178,99 €', 'EUR')).toEqual({ value: 178.99, currency: 'EUR' })
    expect(parsePrice('150 р.', 'BYN')).toEqual({ value: 150, currency: 'BYN' })
    expect(parsePrice('12 990 ₽', 'RUB')).toEqual({ value: 12990, currency: 'RUB' })
    expect(parsePrice('45 zł', 'PLN')).toEqual({ value: 45, currency: 'PLN' })
    expect(cleanLink('https://www.ozon.ru/product/x-123/?utm_source=a&from=b&sku=1')).toBe('https://www.ozon.ru/product/x-123/?sku=1')
  })

  it('puts aside what is not the thing: other models, boxes, cases, parts, over budget', () => {
    expect(wordsOf('Детский велосипед')).toEqual(['детск', 'велосип'])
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
    expect(notTheThing(l('Apple AirPod Pro (2nd Gen)'), q)).toBeUndefined()
    expect(notTheThing(l('Apple AirPods Pro 2. Generation'), q)).toBeUndefined()
    expect(notTheThing(l('Велосипед детский Stels'), { product: 'детский велосипед', country: 'BY', text: '' })).toBeUndefined()
  })

  it('every country has its shop list', () => {
    expect(shopsFor('BY').map((s) => s.host)).toEqual(['kufar.by', 'baraholka.onliner.by', 'catalog.onliner.by', '21vek.by'])
    expect(shopsFor('RU').map((s) => s.host)).toEqual(['avito.ru', 'ozon.ru', 'market.yandex.ru', 'wildberries.ru', 'dns-shop.ru'])
    expect(shop('kufar').search('велосипед', 'minsk')).toBe('https://www.kufar.by/l/r~minsk?query=%D0%B2%D0%B5%D0%BB%D0%BE%D1%81%D0%B8%D0%BF%D0%B5%D0%B4&sort=prc.a')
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
    expect(text).toMatch(/amazon\.com: could not be read — the shop showed an error page/)
    expect(text).toMatch(/ebay\.com.*listings, none matching/)
    expect(trace.steps.filter((s) => s.kind === 'typed').map((s) => s.site)).toEqual(expect.arrayContaining(['idealo.de', 'ebay.com', 'amazon.com', 'olx.pl']))
  })
})
