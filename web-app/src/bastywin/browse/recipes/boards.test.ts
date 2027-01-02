import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { craigslistExtract, kufarExtract, listingsExtract, sellerOfUrl, shopUrl, toListings, youlaExtract, type ShopRead } from './shops'
import { ruTown, SHOPS } from './shops.data'
import { boardAsk, boardLanguage, boardResults, boardsFor, boardUrl, notTheAd, sortAds, thingNames, thingStems, type BoardQuery } from './boards'
import { boardsEmpty, shopsNotRead } from '../../agents/find/pipeline'

/**
 * Kufar's ads for «аренда минивэна» and «минивэн» in Minsk, read 2027-01-01 (titles, prices, headings, town and the
 * company mark only; no sellers' names or phones). Owner 01-01 20:42 CET: a minivan rental search in Minsk never
 * reached Kufar.
 */
const page = (name: string) => new DOMParser().parseFromString(readFileSync(join(__dirname, '..', 'fixtures', name), 'utf8'), 'text/html')
const kufar = SHOPS.find((s) => s.id === 'kufar')!
const listings = () => toListings(kufarExtract(page('kufar-arenda-miniven.html')), kufar)
const read = (): ShopRead => ({ shop: kufar, url: 'https://www.kufar.by/l/r~minsk?query=x', listings: listings(), status: 'ok' })
const rent: BoardQuery = {
  product: 'аренда минивэна',
  country: 'BY',
  city: 'minsk',
  text: 'Найди аренду минивэна в Минске от частных лиц, из рук в руки',
  names: ['микроавтобус', 'минивен'],
  ask: { rent: true, privateOnly: true },
}

describe('which requests read the ad boards', () => {
  it('a rental or private ads do; filming, a plumber to hire or a plain purchase do not', () => {
    expect(boardAsk('аренда минивэна в Минске')).toEqual({ rent: true, privateOnly: false })
    expect(boardAsk('минивэн напрокат на выходные')?.rent).toBe(true)
    expect(boardAsk('снять квартиру на сутки в Гомеле')?.rent).toBe(true)
    expect(boardAsk('minivan rental in Minsk from private people')).toEqual({ rent: true, privateOnly: true })
    expect(boardAsk('van hire in Warsaw')?.rent).toBe(true)
    expect(boardAsk('велосипед из рук в руки')).toEqual({ rent: false, privateOnly: true })
    expect(boardAsk('peer-to-peer ads for a stroller')?.privateOnly).toBe(true)
    expect(boardAsk('найди на куфаре детскую коляску')?.privateOnly).toBe(true)
    expect(boardAsk('снять видео для свадьбы')).toBeUndefined()
    expect(boardAsk('hire a plumber in Denver')).toBeUndefined()
    expect(boardAsk('купить зимние шины 205/55 R16')).toBeUndefined()
    expect(boardAsk('металлопрокат оптом')).toBeUndefined()
  })
})

describe('Kufar ads for a minivan rental', () => {
  it('reads who placed each ad', () => {
    const l = listings()
    expect(l.length).toBe(80)
    expect(l.find((x) => x.title.startsWith('Аренда минивэна 6 пассажирских'))?.business).toBe(true)
    expect(l.find((x) => x.title.startsWith('Минивэн 6 мест'))?.business).toBe(false)
  })

  it('keeps the minivans and minibuses for rent in Minsk; sales, cargo vans, limousines and other cars are put aside', () => {
    const { ads, rejected } = sortAds([read()], rent)
    const titles = ads.map((a) => a.title)
    expect(titles).toEqual(expect.arrayContaining([expect.stringMatching(/^Аренда минивэна 6 пассажирских/), expect.stringMatching(/^Аренда микроавтобуса 7\+1 мест/), expect.stringMatching(/^Аренда Микроавтобусов , Прокат/)]))
    expect(ads.length).toBeGreaterThanOrEqual(10)
    const why = (t: RegExp) => rejected.find((r) => t.test(r.title))?.why
    expect(why(/^Прокат грузового микроавтобуса/)).toMatch(/cargo/)
    expect(why(/^Лимузин с КАРАОКЕ/)).toMatch(/not the thing/)
    expect(why(/^Опель Зафира 2011г 7 мест минивэн/)).toMatch(/not for rent/)
    expect(why(/^Продам Мазда мпв/)).toMatch(/for sale/)
    expect(why(/^масштабная модель/)).toBeTruthy()
    // every kept one is a rental of the thing
    for (const a of ads) expect(a.title.toLowerCase()).toMatch(/минив|микроавтоб|бус|7\+1|8 мест|перевоз|трансфер/)
    for (const a of ads) expect(`${a.title} ${a.filed}`.toLowerCase()).toMatch(/аренд|прокат|перевоз|трансфер|с водител|сутк/)
  })

  it('each ad is a result with its board, heading, who placed it, price and own link', () => {
    const { ads, rejected } = sortAds([read()], rent)
    const kept = boardResults({ query: rent, reads: [read()], ads, rejected, checkedAt: 0 }, 'ru')
    const caravelle = kept.find((k) => k.name.startsWith('Аренда микроавтобуса 7+1 мест'))!
    expect(caravelle.url).toMatch(/^https:\/\/www\.kufar\.by\/item\/\d+$/)
    expect(caravelle.what).toBe('kufar.by · Аренда и прокат · компания или ИП')
    expect(caravelle.facts).toEqual([{ label: 'цена', value: '250 р.' }])
    expect(caravelle.key).toBe(`board:${caravelle.url}`)
    // private people asked for, the board lists only companies' rentals: still shown, but no good result (it does not
    // meet «от частных лиц»: 27 of them ended a search with a limit of 25 in 2 minutes, real-app run 3)
    expect(caravelle.fit).toBeLessThan(60)
    expect(caravelle.fit).toBeGreaterThanOrEqual(40)
    const plain = boardResults({ query: { ...rent, ask: { rent: true, privateOnly: false } }, reads: [read()], ads, rejected, checkedAt: 0 }, 'ru')
    expect(plain.find((k) => k.key === caravelle.key)!.fit).toBeGreaterThanOrEqual(60)
  })

  it('private people first when they were asked for', () => {
    const sale: BoardQuery = { ...rent, product: 'минивэн', names: [], text: 'минивэн из рук в руки в Минске', ask: { rent: false, privateOnly: true } }
    const { ads } = sortAds([read()], sale)
    const firstCompany = ads.findIndex((a) => a.business === true)
    expect(firstCompany).toBeGreaterThan(0)
    expect(ads.slice(0, firstCompany).every((a) => a.business === false)).toBe(true)
    const kept = boardResults({ query: sale, reads: [], ads, rejected: [], checkedAt: 0 }, 'ru')
    expect(kept[0].what).toMatch(/частное лицо$/)
    // a scale model or a toy is no minivan for sale either
    expect(ads.some((a) => /модель|машинка/i.test(a.title))).toBe(false)
  })

  it('a price limit and another town', () => {
    const cheap: BoardQuery = { ...rent, maxPrice: 100, currency: 'BYN' }
    const { rejected } = sortAds([read()], cheap)
    expect(rejected.find((r) => r.title.startsWith('Аренда микроавтобуса 7+1 мест'))?.why).toMatch(/over your 100/)
    const gomel = notTheAd({ site: 'kufar.by', title: 'Аренда минивэна с водителем', filed: 'Пассажирские перевозки', location: 'Гомельская область, Гомель', url: 'https://www.kufar.by/item/1' }, rent)
    expect(gomel).toMatch(/another town/)
  })
})

describe('Kufar\'s heading of kinds (real-app run 01-01)', () => {
  const ad = (title: string, filed: string) => ({ site: 'kufar.by', title, filed, location: 'Минск, Фрунзенский', business: true, url: 'https://www.kufar.by/item/1' })
  it('a title naming another kind on the heading\'s list is that kind; one naming none is kept after those naming the thing', () => {
    expect(notTheAd(ad('Доставка сотрудников на работу. Аренда автобуса 20 мест', 'Пассажирские перевозки / Трансфер / Микроавтобус,Автобус,Минивэн,Легковой'), rent)).toMatch(/^автобус, not the thing/)
    expect(notTheAd(ad('Аренда большого автобуса с водителем в Минске до 50 мест', 'Пассажирские перевозки / Трансфер / Автобус,Микроавтобус,Минивэн'), rent)).toMatch(/^автобус, not the thing/)
    expect(notTheAd(ad('Прокат легкового авто', 'Пассажирские перевозки / Прочее / Микроавтобус,Минивэн,Легковой'), rent)).toMatch(/^легковой, not the thing/)
    const minibus = ad('Пассажирские перевозки на микроавтобусе. Заказ автобуса на 15-20 мест', 'Пассажирские перевозки / Трансфер / Автобус,Микроавтобус,Минивэн')
    expect(notTheAd(minibus, rent)).toBeUndefined()
    const anyCar = ad('Аренда авто с водителем - Минск и вся Беларусь', 'Пассажирские перевозки / Авто под заказ / Автобус,Микроавтобус,Минивэн,Легковой')
    expect(notTheAd(anyCar, rent)).toBeUndefined()
    const { ads } = sortAds([{ ...read(), listings: [{ ...anyCar, price: 50, currency: 'BYN' }, { ...minibus, url: 'https://www.kufar.by/item/2', price: 60, currency: 'BYN' }] }], rent)
    expect(ads.map((a) => a.title[0])).toEqual(['П', 'А'])
    const kept = boardResults({ query: { ...rent, ask: { rent: true, privateOnly: false } }, reads: [], ads, rejected: [], checkedAt: 0 }, 'ru')
    expect(kept[0].fit).toBeGreaterThan(kept[1].fit)
    expect(kept.map((k) => k.seller)).toEqual(['business', 'business'])
  })
})

describe('board helpers', () => {
  it('the thing stems: the query without the rental words, its names and known other names', () => {
    const s = thingStems({ product: 'аренда минивэна', names: ['микроавтобус'] })
    expect(s).toContain('минивэ')
    expect(s).toContain('микроавтоб')
    expect(s).toContain('бус')
    expect(s.some((x) => x.startsWith('аренд'))).toBe(false)
  })

  it('a broader word from the model is no other name of the thing; an extra-long van is cargo (real-app run 3)', () => {
    // run 4's names: «минивэн», «микроавтобус», «трансфер», «минивэны», «аренда авто»
    const q = { ...rent, names: ['микроавтобус', 'авто', 'автомобиль', 'трансфер', 'минивэны', 'аренда авто'] }
    expect(thingStems(q).some((x) => x.startsWith('авто') || x.startsWith('трансф'))).toBe(false)
    expect(notTheAd({ site: 'kufar.by', title: 'Аренда авто с водителем - Минск и вся Беларусь', filed: 'Пассажирские перевозки / Авто под заказ / Легковой', location: 'Минск', url: 'https://www.kufar.by/item/8' }, q)).toMatch(/not the thing|легковой/)
    const ad = (title: string) => ({ site: 'kufar.by', title, filed: 'Аренда и прокат', location: 'Минск, Центральный', url: 'https://www.kufar.by/item/9' })
    expect(notTheAd(ad('Аренда авто в Минске. Прокат авто в Минске.'), q)).toMatch(/not the thing/)
    expect(notTheAd(ad('Взять бус в аренду экстралонг. Категории В. Бесплатные дороги. 4.7м. 2015г.в.'), q)).toMatch(/cargo/)
    expect(notTheAd(ad('Аренда микроавтобуса 7+1 мест Минск VW Caravelle'), q)).toBeUndefined()
    // a car asked for: «авто» is its own word
    expect(notTheAd(ad('Аренда авто в Минске. Прокат авто в Минске.'), { ...rent, product: 'аренда авто', names: ['автомобиль'] })).toBeUndefined()
  })

  it('the boards of each country', () => {
    expect(boardsFor('BY').map((s) => s.id)).toEqual(['kufar', 'baraholka'])
    // owner 01-02 06:18 CET: «does this include avito and others similar in Russia?»: Avito and Юла; Фарпост where a
    // Far East town is named
    expect(boardsFor('RU').map((s) => s.id)).toEqual(['avito', 'youla'])
    expect(boardsFor('RU', 'сниму квартиру во Владивостоке').map((s) => s.id)).toEqual(['avito', 'youla', 'farpost'])
    // owner 01-01 22:29: peer-to-peer boards in general, not only Kufar
    expect(boardsFor('US').map((s) => s.id)).toEqual(['craigslist'])
    expect(boardsFor('GB').map((s) => s.id)).toEqual(['gumtree'])
    // the EU list: the country the request names, else the one the computer is in; none for elsewhere
    expect(boardsFor('EU', 'wynajem busa Kraków', 'UTC').map((s) => s.id)).toEqual(['olx-pl'])
    expect(boardsFor('EU', 'Kinderwagen gebraucht in München', 'UTC').map((s) => s.id)).toEqual(['kleinanzeigen'])
    expect(boardsFor('EU', 'a used pram', 'Europe/Berlin').map((s) => s.id)).toEqual(['kleinanzeigen'])
    expect(boardsFor('EU', 'a used pram', 'Europe/Podgorica')).toEqual([])
  })

  it('each board is searched in its own language, town and part', () => {
    expect(boardLanguage('BY', boardsFor('BY'))).toBe('Russian')
    expect(boardLanguage('EU', boardsFor('EU', 'Berlin', 'UTC'))).toBe('German')
    expect(boardLanguage('EU', boardsFor('EU', 'Warszawa', 'UTC'))).toBe('Polish')
    expect(boardLanguage('US', boardsFor('US'))).toBe('English')
    const cl = SHOPS.find((s) => s.id === 'craigslist')!
    const q = { product: 'minivan rental', city: undefined, text: 'rent a minivan in Denver this weekend, by owner' }
    expect(boardUrl(cl, q)).toBe('https://www.craigslist.org/search/area/denver?cat=sss&query=minivan+rental')
    // by owner asked: Craigslist's owners' page
    expect(boardUrl(cl, { ...q, ask: { rent: true, privateOnly: true } })).toBe('https://www.craigslist.org/search/area/denver?cat=sss&purveyor=owner&query=minivan+rental')
    // someone to do a job: the services part
    expect(boardUrl(cl, { ...q, product: 'house cleaning', text: 'find a house cleaner in Seattle', service: true })).toBe('https://www.craigslist.org/search/area/seattle?cat=bbb&query=house+cleaning')
    expect(boardUrl(cl, { ...q, text: 'a used pram' })).toMatch(/^https:\/\/www\.craigslist\.org\/search\/sss\?query=/)
    const gt = SHOPS.find((s) => s.id === 'gumtree')!
    expect(boardUrl(gt, { product: 'pram', text: 'a second-hand pram in Manchester' })).toBe('https://www.gumtree.com/search?q=pram&search_location=Manchester')
    const ka = SHOPS.find((s) => s.id === 'kleinanzeigen')!
    expect(boardUrl(ka, { product: 'Kinderwagen gebraucht', text: 'x' })).toBe('https://www.kleinanzeigen.de/s-kinderwagen-gebraucht/k0')
    // Kufar keeps the town in its address
    expect(boardUrl(kufar, { product: 'аренда минивэна', city: 'minsk', text: 'x' })).toBe('https://www.kufar.by/l/r~minsk?query=%D0%B0%D1%80%D0%B5%D0%BD%D0%B4%D0%B0%20%D0%BC%D0%B8%D0%BD%D0%B8%D0%B2%D1%8D%D0%BD%D0%B0')
  })

  it('the names the ads are matched by leave out broader words (the log says these)', () => {
    expect(thingNames({ product: 'аренда минивэна', names: ['минивэн', 'микроавтобус', 'трансфер', 'минивэны', 'аренда авто'] })).toEqual(['минивэн', 'микроавтобус', 'минивэны'])
    // a car asked for: «авто» is its own word
    expect(thingNames({ product: 'аренда авто', names: ['автомобиль', 'машина'] })).toEqual(['автомобиль', 'машина'])
  })

  // run 11 (01-01): the generic reader found no Craigslist result; its script draws them as cards
  it('Craigslist\'s cards and its plain list are read', () => {
    const card = (pid: number, title: string, price: string, where: string) =>
      `<div data-pid="${pid}" class="cl-search-result cl-search-view-mode-gallery" title="${title}"><div class="gallery-card"><div class="cl-gallery"><a class="main" href="https://www.craigslist.org/view/d/x/${pid}"><img alt="${title} 1"></a></div>` +
      `<a href="https://www.craigslist.org/view/d/x/${pid}" class="cl-app-anchor cl-search-anchor text-only posting-title"><span class="label">${title}</span></a>` +
      `<div class="meta-line"><div class="meta"><span class="result-posted-date">12/31</span><span class="separator"></span>134k mi<span class="separator"></span><span class="result-location">${where}</span></div></div><span class="priceinfo">${price}</span></div></div>`
    const doc = new DOMParser().parseFromString(`<body><div class="results">${card(1, '2008 Honda Odyssey', '$3,000', 'Centennial')}${card(2, '2015 Chrysler Town and Country', '$5,700', 'Brighton')}</div><ol class="cl-static-search-results"><li class="cl-static-search-result" title="x"><a href="https://www.craigslist.org/view/d/x/9"><div class="title">other</div></a></li></ol></body>`, 'text/html')
    expect(craigslistExtract(doc).map((x) => [x.title, x.priceText, x.location, x.link])).toEqual([
      ['2008 Honda Odyssey', '$3,000', 'Centennial', 'https://www.craigslist.org/view/d/x/1'],
      ['2015 Chrysler Town and Country', '$5,700', 'Brighton', 'https://www.craigslist.org/view/d/x/2'],
    ])
    // without its script: the plain list
    const plain = new DOMParser().parseFromString('<body><ol class="cl-static-search-results"><li class="cl-static-search-result" title="2008 Honda Odyssey"><a href="https://www.craigslist.org/view/d/littleton-2008-honda-odyssey/cF2"><div class="title">2008 Honda Odyssey</div><div class="details"><div class="price">$3,000</div><div class="location"> Centennial </div></div></a></li></ol></body>', 'text/html')
    expect(craigslistExtract(plain).map((x) => [x.title, x.priceText, x.location])).toEqual([['2008 Honda Odyssey', '$3,000', 'Centennial']])
    // a purchase "by owner": the owners' page
    const cl = SHOPS.find((s) => s.id === 'craigslist')!
    expect(shopUrl(cl, { product: 'used minivan', text: 'a used minivan for sale by owner in Denver' })).toBe('https://www.craigslist.org/search/area/denver?cat=sss&purveyor=owner&query=used+minivan')
    expect(shopUrl(cl, { product: 'used minivan', text: 'a used minivan in Denver' })).toBe('https://www.craigslist.org/search/area/denver?cat=sss&query=used+minivan')
  })

  it('Russian towns: Avito and Юла take the town from the request, Фарпост its own Far East pages', () => {
    const shop = (id: string) => SHOPS.find((s) => s.id === id)!
    const q = (text: string) => ({ product: 'минивэн', text })
    expect(boardUrl(shop('avito'), q('купить минивэн в Самаре'))).toBe('https://www.avito.ru/samara?q=%D0%BC%D0%B8%D0%BD%D0%B8%D0%B2%D1%8D%D0%BD')
    expect(boardUrl(shop('youla'), q('купить минивэн в Самаре'))).toBe('https://youla.ru/samara?q=%D0%BC%D0%B8%D0%BD%D0%B8%D0%B2%D1%8D%D0%BD')
    // (AVITO_CITY had «nn» for the tutors' «nnov»: Nizhny Novgorod got all of Russia)
    expect(boardUrl(shop('avito'), q('минивэн в Нижнем Новгороде'))).toMatch(/^https:\/\/www\.avito\.ru\/nizhniy_novgorod\?/)
    expect(boardUrl(shop('avito'), q('минивэн от частных лиц'))).toMatch(/^https:\/\/www\.avito\.ru\/rossiya\?/)
    expect(boardUrl(shop('youla'), q('минивэн от частных лиц'))).toMatch(/^https:\/\/youla\.ru\/all\?/)
    expect(boardUrl(shop('farpost'), q('аренда минивэна в Хабаровске'))).toBe('https://www.farpost.ru/khabarovsk/?query=%D0%BC%D0%B8%D0%BD%D0%B8%D0%B2%D1%8D%D0%BD')
    expect(boardUrl(shop('avito'), q('аренда минивэна в Хабаровске'))).toMatch(/\/habarovsk\?/)
    // two towns share the name on Avito and Юла: all of Russia there, Фарпост's own page
    expect(boardUrl(shop('avito'), q('велосипед в Благовещенске'))).toMatch(/\/rossiya\?/)
    expect(boardUrl(shop('farpost'), q('велосипед в Благовещенске'))).toMatch(/farpost\.ru\/blagoveshchensk\//)
    // words that are not towns
    expect(ruTown('купить Москвич 412')).toBeUndefined()
    expect(ruTown('ростовая кукла напрокат')).toBeUndefined()
    expect(ruTown('казан для плова')).toBeUndefined()
    expect(ruTown('отличная находка')).toBeUndefined()
    expect(ruTown('снять квартиру в Санкт-Петербурге')?.slug).toBe('sankt-peterburg')
    expect(ruTown('в Ростове-на-Дону')?.slug).toBe('rostov-na-donu')
    expect(ruTown('in Kazan, under 50000 rub')?.slug).toBe('kazan')
  })

  it('Юла: the drawn cards, the first row too, not the ad cards', () => {
    const card = (id: string, title: string, price: string) =>
      `<div data-test-component="ProductOrAdCard"><div><span><a href="/moskva/auto/s-probegom/${id}?source_view=search" title="${title}"><figure data-test-component="ProductCard"><div data-test-component="Badges"><span>Москва</span></div><p data-test-block="ProductPrice"><span data-test-component="Price"><span>${price}</span>&nbsp;<span><span>₽</span><i>руб.</i></span></span></p><span data-test-block="ProductName">${title}</span></figure></a></span></div></div>`
    const doc = new DOMParser().parseFromString(`<body><div class="row1">${card('citroen-berlingo-2002-1', 'Citroen Berlingo, 2002', '95 000')}</div><div class="rows">${card('kia-carnival-2021-2', 'Kia Carnival, 2021', '3 600 000')}<div data-test-component="ProductOrAdCard"><div data-test-component="html-ad">Реклама 1 080 000 ₽</div></div></div></body>`, 'text/html')
    const raw = youlaExtract(doc)
    expect(raw.map((x) => [x.title, x.priceText, x.location, x.link])).toEqual([
      ['Citroen Berlingo, 2002', '95 000 ₽', 'Москва', 'https://youla.ru/moskva/auto/s-probegom/citroen-berlingo-2002-1?source_view=search'],
      ['Kia Carnival, 2021', '3 600 000 ₽', 'Москва', 'https://youla.ru/moskva/auto/s-probegom/kia-carnival-2021-2?source_view=search'],
    ])
    const youla = SHOPS.find((s) => s.id === 'youla')!
    const l = toListings(raw, youla)
    expect(l.map((x) => [x.price, x.currency])).toEqual([[95000, 'RUB'], [3600000, 'RUB']])
    expect(l[0].url).toMatch(/^https:\/\/youla\.ru\/moskva\/auto\//)
  })

  it('Фарпост: the general reader takes its rows; a price per day is the price', () => {
    const row = (id: number, title: string, price: string) =>
      `<div class="bull-item"><div class="bull-item__cell"><div class="price-block"><div class="price-block__price">${price}</div></div><div class="bull-item__description"><a class="bulletinLink bull-item__self-link" href="/vladivostok/service/auto/rent/x-${id}.html">${title}</a><div class="bull-item__annotation-row">Без водителя</div></div></div></div>`
    const html = `<body><div class="bull-list">${row(1, 'Аренда минивэна Honda Freed 7 мест, 4WD, без водителя', 'от 1 500<i>₽</i>/сутки')}${row(2, 'Прокат аренда минивэн (микроавтобус) посуточно', 'от 3 500<i>₽</i>/сутки')}${row(3, 'Аренда Honda Stepwgn от 3000 р в сутки', 'от 3 000<i>₽</i>/сутки')}</div></body>`
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const fp = SHOPS.find((s) => s.id === 'farpost')!
    const l = toListings(listingsExtract(doc, 'https://www.farpost.ru/vladivostok/?query=x').items, fp)
    expect(l.map((x) => [x.title.slice(0, 22), x.price])).toEqual([['Аренда минивэна Honda ', 1500], ['Прокат аренда минивэн ', 3500], ['Аренда Honda Stepwgn о', 3000]])
    expect(l[0].url).toBe('https://www.farpost.ru/vladivostok/service/auto/rent/x-1.html')
  })

  it('a district, a metro station or a street is no other town', () => {
    const q: BoardQuery = { ...rent, country: 'RU', city: undefined, text: 'аренда минивэна в Самаре', product: 'аренда минивэна' }
    const ad = (location: string) => ({ site: 'avito.ru', title: 'Аренда минивэна посуточно', location, url: 'https://www.avito.ru/samara/x_1' })
    expect(notTheAd(ad('р-н Октябрьский'), q)).toBeUndefined()
    expect(notTheAd(ad('Самара, р-н Кировский'), q)).toBeUndefined()
    expect(notTheAd(ad('Тольятти, р-н Автозаводский'), q)).toMatch(/another town/)
  })

  it('Craigslist files owners and dealers apart by address', () => {
    expect(sellerOfUrl('https://denver.craigslist.org/cto/d/denver-2019-toyota-rav4-xle/7801234567.html')).toBe(false)
    expect(sellerOfUrl('https://denver.craigslist.org/ctd/d/aurora-2020-toyota-rav4/7801234568.html')).toBe(true)
    expect(sellerOfUrl('https://sfbay.craigslist.org/sfc/fuo/d/san-francisco-oak-table/7809999999.html')).toBe(false)
    expect(sellerOfUrl('https://denver.craigslist.org/bbb/d/denver-house-cleaning/7800000000.html')).toBeUndefined()
    expect(sellerOfUrl('https://www.kufar.by/item/5')).toBeUndefined()
  })

  it('a minivan rental by its model (Craigslist titles name the model)', () => {
    const us: BoardQuery = { product: 'minivan rental', country: 'US', text: 'rent a minivan in Denver', names: [], ask: { rent: true, privateOnly: false } }
    const ad = (title: string) => ({ site: 'craigslist.org', title, price: 60, currency: 'USD', url: 'https://www.craigslist.org/view/d/x/1' })
    expect(notTheAd(ad('Toyota Sienna for rent, weekends'), us)).toBeUndefined()
    expect(notTheAd(ad('Rent my 2019 Honda Odyssey - 8 seats'), us)).toBeUndefined()
    expect(notTheAd(ad('Tent for rent'), us)).toMatch(/not the thing/)
  })

  it('German and Polish rentals and wanted ads are read as such', () => {
    expect(boardAsk('Transporter mieten in Berlin am Wochenende')).toEqual({ rent: true, privateOnly: false })
    expect(boardAsk('wypożyczalnia busów Kraków, od osoby prywatnej')?.rent).toBe(true)
    const de: BoardQuery = { product: 'Transporter mieten', country: 'EU', text: 'Transporter mieten in Berlin', names: [], ask: { rent: true, privateOnly: false } }
    const ad = (title: string) => ({ site: 'kleinanzeigen.de', title, price: 50, currency: 'EUR', url: 'https://www.kleinanzeigen.de/s-anzeige/x/1' })
    expect(notTheAd(ad('Suche Transporter zum Mieten'), de)).toMatch(/wanted|спрос/i)
    expect(notTheAd(ad('Verkaufe Transporter VW T5'), de)).toBeDefined()
    expect(notTheAd(ad('VW T6 Transporter zu vermieten, 9 Sitze'), de)).toBeUndefined()
  })

  it('the boards read with no such ad are named in the answer too (real-app run 9: Craigslist\'s silence)', () => {
    const line = 'boards of US: 0 ads kept («rent minivan», also «minivan»); nothing fitting on: craigslist.org; not read: gumtree.com: refused'
    expect(boardsEmpty(line)).toEqual(['craigslist.org'])
    expect(shopsNotRead(line)).toEqual(['gumtree.com'])
    expect(boardsEmpty('boards of BY: 17 ads kept («аренда минивэна»)')).toEqual([])
    expect(boardsEmpty('shops of US: 0 offers kept; nothing fitting on: craigslist.org, amazon.com')).toEqual(['craigslist.org', 'amazon.com'])
    expect(shopsNotRead('shops of US: 0 offers kept; nothing fitting on: craigslist.org, amazon.com')).toEqual([])
  })

  it('the sites the boards could not read are named in the answer', () => {
    expect(shopsNotRead('boards of BY: 0 ads kept («аренда минивэна»); not read: kufar.by: refused; baraholka.onliner.by: timeout')).toEqual(['kufar.by', 'baraholka.onliner.by'])
  })
})
