import { describe, expect, it } from 'vitest'
import { FixtureEngine, fixtureClock } from './__tests__/fixtureEngine'
import { Trace, stepLine } from './trace'
import type { BrowseDeps } from './engine'
import type { SnapField } from './types'
import { carClassOf, clickDay, dateForms, dateInRow, datedRouteUrl, departuresExtract, formRows, readTaskPage, routeFields, routeWords, stationCities, type RawRow, ownLinks } from './taskPage'
import { taskBrowse } from './taskBrowse'
// @ts-expect-error jsdom ships no types here; only tests use it
import { JSDOM } from 'jsdom'
import { MemoryStore } from '../agents/leads/memoryStore'
import { newRun } from '../agents/leads/pipeline'

/** Small made-up pages (a piano tuner, a bus site, a human check): the reading every task does, offline. */
const SITE = [
  { match: (u: string) => u === 'https://tuning.example/', file: 'task-home.html' },
  { match: (u: string) => u === 'https://tuning.example/kontakty/', file: 'task-contacts.html' },
  { match: (u: string) => u === 'https://tuning.example/otzyvy/', file: 'task-reviews.html' },
  { match: (u: string) => u.startsWith('https://bus.example/'), file: 'task-route.html', submit: { url: 'https://bus.example/search?from=ostrava&to=brno', file: 'task-route-results.html' } },
  { match: (u: string) => u.startsWith('https://static.example/'), file: 'task-route.html' },
  { match: (u: string) => u.startsWith('https://check.example/'), file: 'task-captcha.html' },
]
const deps = (engine: FixtureEngine, trace = new Trace()): BrowseDeps => ({ engine, trace, interactive: false, routes: { first: async () => 'direct', afterTor: async () => false }, ...fixtureClock() })

describe('a page a task found, read in a site window', () => {
  it('reads the page, follows its contacts link, notes the contact form and reads the reviews', async () => {
    const engine = new FixtureEngine(SITE)
    const trace = new Trace()
    const p = await readTaskPage(deps(engine, trace), 'https://tuning.example/', { contacts: true, reviews: true, lang: 'ru' })
    expect(p.title).toContain('Камертон')
    expect(p.text).toContain('Настройка пианино — 60 €')
    expect(p.contactsPage).toBe('https://tuning.example/kontakty/')
    expect(p.contacts.some((c) => c.type === 'email' && c.value === 'info@tuning.example' && c.confidence === 'page')).toBe(true)
    expect(p.contacts.some((c) => c.type === 'phone' && c.value.replace(/\D/g, '') === '420601234567')).toBe(true)
    expect(p.address).toBe('ул. Масарикова, 12')
    expect(p.form).toBe('https://tuning.example/kontakty/')
    expect(p.reviews).toMatchObject({ rating: 4.7, count: 38, url: 'https://tuning.example/otzyvy/' })
    expect(p.reviews?.text).toContain('Мастер приехал вовремя')
    // what the pipeline reads: the page, then the contacts and reviews under their headings
    expect(p.content).toContain('[Контакты — https://tuning.example/kontakty/]')
    expect(p.content).toContain('E-mail: info@tuning.example')
    expect(p.content).toContain('Форма для сообщения: https://tuning.example/kontakty/')
    expect(p.content).toContain('Оценка 4.7 (38 отзывов)')
    expect(trace.steps.map((s) => stepLine(s, 'ru'))).toContain('Открыл — tuning.example: Настройка пианино — студия «Камертон»')
  })

  it('finds a route form by its labels, on any site, and the one in the same form', () => {
    const f = (o: Partial<SnapField>): SnapField => ({ id: 1, tag: 'input', type: 'text', name: '', label: '', value: '', ...o }) as SnapField
    const r = routeFields([f({ id: 1, label: 'Откуда' }), f({ id: 2, label: 'Куда' }), f({ id: 3, name: 'date', label: 'Дата поездки' }), f({ id: 4, label: 'Обратно', type: 'date' })])
    expect([r?.from.id, r?.to.id, r?.date?.id, r?.back?.id]).toEqual([1, 2, 3, 4])
    const en = routeFields([f({ id: 5, name: 'q', label: 'Search' }), f({ id: 6, name: 'origin', label: 'From' }), f({ id: 7, name: 'destination', label: 'To' }), f({ id: 8, type: 'date', name: 'departureDate' })])
    expect([en?.from.id, en?.to.id, en?.date?.id]).toEqual([6, 7, 8])
    // a hotel form (city, check-in) beside the bus form: the from/to pair of one form
    const two = routeFields([f({ id: 9, label: 'Город', form: 1 }), f({ id: 10, label: 'Заезд', type: 'date', form: 1 }), f({ id: 11, label: 'Откуда', form: 2 }), f({ id: 12, label: 'Куда', form: 2 }), f({ id: 13, label: 'Когда', form: 2 })])
    expect([two?.from.id, two?.to.id, two?.date?.id]).toEqual([11, 12, 13])
    expect(routeFields([f({ id: 1, label: 'Поиск по сайту' })])).toBeUndefined()
    expect(dateForms('2026-12-25').forms).toContain('25 декабря 2026')
  })

  it('types the route and date into a ticket site form (shown to the person); keeps only the rows the search gave for the route and day', async () => {
    const engine = new FixtureEngine(SITE)
    const trace = new Trace()
    const p = await readTaskPage(deps(engine, trace), 'https://bus.example/ostrava-brno', { contacts: false, reviews: false, lang: 'ru', route: { from: 'Острава', to: 'Брно', date: '2026-12-25', lang: 'ru', fromNames: ['Острава', 'Ostrava'], toNames: ['Брно', 'Brno'] } })
    expect(trace.steps.find((s) => s.kind === 'typed')?.text).toBe('Острава → Брно, 25.12.2026')
    expect(p.route?.entered).toBe(true)
    expect(p.final).toBe('https://bus.example/search?from=ostrava&to=brno')
    // the page's own "popular" rows (another route, March) are not results; Прага is another start; 26.12 another day;
    // the rows have no date of their own: the results header's 25.12.2026
    expect(p.route?.departures.map((d) => `${d.date} ${d.dep}-${d.arr} ${d.price} ${d.currency} | ${d.route}`)).toEqual([
      '2026-12-25 06:40-09:05 12 EUR | Острава ÚAN → Брно, Grand · RegioJet',
      '2026-12-25 10:15-12:40 9 EUR | Острава ÚAN → Брно, Zvonařka · FlixBus',
    ])
    expect(trace.steps.map((s) => s.text)).toContain('2 departures for Острава → Брно (left out: 1 for other places, 1 on other dates)')
    expect(p.content).toContain('25.12 · Острава ÚAN 06:40 → Брно, Grand 09:05')
    expect(p.content).not.toContain('на 25.12.2026')
  })

  it('a form that gives nothing new (only the page\'s own listings): nothing is kept, and that is said', async () => {
    const engine = new FixtureEngine(SITE)
    const trace = new Trace()
    const p = await readTaskPage(deps(engine, trace), 'https://static.example/', { contacts: false, reviews: false, lang: 'ru', route: { from: 'Острава', to: 'Брно', date: '2026-12-25', lang: 'ru' } })
    expect(p.route?.entered).toBe(false)
    expect(p.route?.departures).toEqual([])
    expect(trace.steps.some((s) => s.kind === 'note' && s.text === 'the form gave no results')).toBe(true)
  })

  it('tutu.ru: its form left the day out of the address; its own page for the asked day is read (12-30 runs 10-11)', async () => {
    const TUTU = [
      { match: (u: string) => u === 'https://www.tutu.ru/poezda/Moskva/Kazan/?date=02.01.2027', file: 'tutu-dated.html' },
      { match: (u: string) => u === 'https://www.tutu.ru/poezda/Moskva/Kazan/', file: 'tutu-nodate.html', submit: { url: 'https://www.tutu.ru/poezda/Moskva/Kazan/', file: 'tutu-nodate.html' } },
    ]
    const engine = new FixtureEngine(TUTU)
    const trace = new Trace()
    const p = await readTaskPage(deps(engine, trace), 'https://www.tutu.ru/poezda/Moskva/Kazan/', { contacts: false, reviews: false, lang: 'ru', route: { from: 'Москва', to: 'Казань', date: '2027-01-02', lang: 'ru' } })
    expect(trace.steps.some((s) => s.text === 'the form gave no results')).toBe(true)
    expect(engine.opened.map((o) => o.url)).toContain('https://www.tutu.ru/poezda/Moskva/Kazan/?date=02.01.2027')
    expect(p.final).toBe('https://www.tutu.ru/poezda/Moskva/Kazan/?date=02.01.2027')
    // a row with no day of its own is on the page for 02.01; the 3 January row is another day
    expect(p.route?.departures.map((d) => `${d.date} ${d.dep} ${d.price}`)).toEqual(['2027-01-02 00:20 1690', '2027-01-02 22:05 2380'])
    expect(trace.steps.map((s) => s.text)).toContain('2 departures for Москва → Казань on its page for 02.01.2027 (left out: 1 on other dates)')
    expect(p.content).toContain('02.01 · Отправление 2 января')
  })

  it("a calendar day by its short label, a whole day only (12-30 run 11: rasp.ru's «02 янв. сб» buttons)", () => {
    const page = (labels: string[]) => {
      const dom = new JSDOM(`<body>${labels.map((l) => `<button aria-label="${l}">${l.slice(0, 2)}</button>`).join('')}</body>`)
      const clicked: string[] = []
      dom.window.document.querySelectorAll('button').forEach((b: Element) => b.addEventListener('click', () => clicked.push(b.getAttribute('aria-label') ?? '')))
      return { doc: dom.window.document as Document, clicked, win: dom.window }
    }
    const d = dateForms('2027-01-02')
    const g = globalThis as unknown as { MouseEvent?: unknown }
    const had = g.MouseEvent
    const p = page(['12 янв. вт', '01 янв. пт', '02 янв. сб'])
    g.MouseEvent = p.win.MouseEvent
    try {
      expect(clickDay(p.doc, '', { forms: d.forms, short: d.short }).clicked).toBe('02 янв. сб')
      expect(p.clicked).toEqual(['02 янв. сб'])
      // «2 янв» is no part of «12 янв»; without the short forms nothing is clicked, as before
      expect(clickDay(page(['12 янв. вт']).doc, '', { forms: d.forms, short: d.short }).clicked).toBe('')
      expect(clickDay(page(['02 янв. сб']).doc, '', { forms: d.forms }).clicked).toBe('')
      // a full form inside another day (phone run 13: biletyplus.ru's «31 декабря, 4, 8, 12 января 2027»)
      expect(clickDay(page(['31 декабря, 4, 8, 12 января 2027']).doc, '', { forms: d.forms, short: d.short }).clicked).toBe('')
      expect(clickDay(page(['2 января 2027, сб']).doc, '', { forms: d.forms, short: d.short }).clicked).toBe('2 января 2027, сб')
    } finally {
      g.MouseEvent = had
    }
  })

  it('a route page for the asked day: only tutu.ru train pages, the asked start first, not the day it already shows', () => {
    const ask = { from: 'Москва', to: 'Казань', date: '2027-01-02' }
    expect(datedRouteUrl('https://www.tutu.ru/poezda/Moskva/Kazan/', ask)).toBe('https://www.tutu.ru/poezda/Moskva/Kazan/?date=02.01.2027')
    expect(datedRouteUrl('https://www.tutu.ru/poezda/Moskva/Kazan-2-Vosstanie-Pass/?date=01.01.2027', ask)).toBe('https://www.tutu.ru/poezda/Moskva/Kazan-2-Vosstanie-Pass/?date=02.01.2027')
    expect(datedRouteUrl('https://www.tutu.ru/poezda/Moskva/Kazan/?date=02.01.2027', ask)).toBeUndefined()
    expect(datedRouteUrl('https://www.tutu.ru/poezda/Kazan/Moskva/', ask)).toBeUndefined()
    // Moscow's stations are Moscow (run 11: the form sent Moscow → Kazan to /poezda/Kazanskiy_vokzal/Kazan/)
    expect(datedRouteUrl('https://www.tutu.ru/poezda/Kazanskiy_vokzal/vokzal_Kazan/', ask)).toBe('https://www.tutu.ru/poezda/Kazanskiy_vokzal/vokzal_Kazan/?date=02.01.2027')
    expect(datedRouteUrl('https://www.tutu.ru/poezda/Kazanskiy_vokzal/Kazan/', ask)).toBe('https://www.tutu.ru/poezda/Kazanskiy_vokzal/Kazan/?date=02.01.2027')
    expect(datedRouteUrl('https://www.tutu.ru/poezda/Kazan/Kazanskiy_vokzal/', ask)).toBeUndefined()
    expect(datedRouteUrl('https://www.tutu.ru/poezda/Moskovskiy_vokzal/Kazan/', ask)).toBeUndefined()
    expect(datedRouteUrl('https://www.tutu.ru/poezda/Kazanskiy_vokzal/', ask)).toBeUndefined()
    expect(datedRouteUrl('https://www.tutu.ru/poezda/rasp_d.php?nnst1=2000000', ask)).toBeUndefined()
    expect(datedRouteUrl('https://avia.tutu.ru/f/Moskva/Kazan/', ask)).toBeUndefined()
    expect(datedRouteUrl('https://www.tutu.ru/poezda/Moskva/Sankt-Peterburg/', { from: 'Москва', to: 'Санкт-Петербург', date: '2027-01-09' })).toBe('https://www.tutu.ru/poezda/Moskva/Sankt-Peterburg/?date=09.01.2027')
    expect(datedRouteUrl('https://www.tutu.ru/poezda/Nizhniy_Novgorod/Moskva/', { from: 'Нижний Новгород', to: 'Москва', date: '2027-01-09' })).toBe('https://www.tutu.ru/poezda/Nizhniy_Novgorod/Moskva/?date=09.01.2027')
  })

  it('a row: its own date (never the asked one), its own route words, the start named before the end', () => {
    expect(dateInRow('Sat, Mar 20 · 10:05 ORD → 14:20 DBV', '2026-12-26')).toBe('2027-03-20')
    expect(dateInRow('27 дек · 06:40 → 09:05', '2027-01-10')).toBe('2026-12-27')
    expect(dateInRow('вт, 29.12 · 07:10', '2026-12-26')).toBe('2026-12-29')
    expect(dateInRow('06:40 → 09:05 · 12.50 €', '2026-12-26')).toBeUndefined()
    expect(routeWords('Острава ÚAN 06:40 → Брно 09:05 · 2 ч 25 мин · 12 €')).toBe('Острава ÚAN → Брно')
    const row = (text: string): RawRow => ({ times: (text.match(/\d\d:\d\d/g) ?? []).slice(0, 2), price: /\$\d+|\d+ €/.exec(text)?.[0] ?? '', text, link: '' })
    const ask = { from: 'Дубровник', to: 'Милан', date: '2026-12-26', lang: 'ru' as const, fromNames: ['Дубровник', 'Dubrovnik', 'DBV'], toNames: ['Милан', 'Milan', 'MXP', 'BGY'] }
    const r = formRows(
      [
        row('Sat, Mar 20 · 10:05 ORD Chicago O\'Hare → 14:20 DBV Dubrovnik · $660'),
        row('26 Dec · 10:05 DBV Dubrovnik → 11:45 BGY Milan Bergamo · 49 €'),
        row('10:05 BGY Milan → 11:45 DBV Dubrovnik · 52 €'),
      ],
      [],
      ask,
      '',
      'fly.example',
      'https://fly.example/r'
    )
    expect(r.departures.map((d) => [d.date, d.route])).toEqual([['2026-12-26', 'DBV Dubrovnik → BGY Milan Bergamo']])
    expect([r.otherPlace, r.otherDate]).toEqual([2, 0])
  })

  it('a station named after another city is the city it is in (12-30 phone run 14: tutu.ru «Казанский вокзал» read as Kazan)', () => {
    const row = (text: string): RawRow => ({ times: (text.match(/\d\d:\d\d/g) ?? []).slice(0, 2), price: '', text, link: '' })
    const ask = { from: 'Москва', to: 'Казань', date: '2027-01-02', lang: 'ru' as const, fromNames: ['Москва', 'SVO', 'DME', 'VKO'], toNames: ['Казань'] }
    const r = formRows(
      [
        row('130Х 130Х 7,9 00:20 13 ч 7 м в пути 13:27 Казанский вокзал Казань Пасс 00:20 13 ч 7 м в пути 13:27 2 янв, сб Казанский вокзал Москва 2 янв, сб'),
        row('129Х 07:00 Казань Пасс 19:55 Казанский вокзал 2 янв, сб'),
      ],
      [],
      ask,
      '',
      'tutu.ru',
      'https://www.tutu.ru/poezda/Moskva/Kazan/?date=02.01.2027'
    )
    expect(r.departures.map((d) => [d.date, d.dep])).toEqual([['2027-01-02', '00:20']])
    expect(r.otherPlace).toBe(1)
    expect(stationCities('Санкт-Петербург Московский вокзал 23:55 → Москва Ленинградский вокзал')).toBe('Санкт-Петербург вокзал 23:55 → Москва Москва вокзал')
    // a train that goes on further: its name gets the asked end (12-30 phone run 15, raspisanija.ru)
    const through = formRows(
      [row('056М Москва — Екатеринбург · РЖД/ФПК Быстрее всех 13:15 Казанский вокзал 11 ч 12 мин 00:27 на следующий день Казань-Пасс. Плацкарт 1 763 ₽')],
      [],
      { ...ask, date: '2027-01-01' },
      'Москва — Казань, 1 января',
      'raspisanija.ru',
      'https://raspisanija.ru/train/moskva/kazan/'
    )
    expect(through.departures).toHaveLength(1)
    expect(through.departures[0].route).toMatch(/^056М Москва — Екатеринбург · .* → Казань-Пасс$/)
    // a fare table's classes are no part of the name; the class the price is for is said (12-31 phone run 26, onetwotrip.com)
    const fares = formRows(
      [{ ...row('1 янв 19:16 12 ч 34 мин 2 янв 07:50 Москва, Казанский вкз. Казань Пасс Сидячий 4 места от 1 925 ₽ Плацкарт 2 места от 3 471 ₽ СВ 7 мест от 16 021 ₽'), price: '1 925 ₽' }],
      [],
      { ...ask, date: '2027-01-01' },
      '',
      'onetwotrip.com',
      'https://www.onetwotrip.com/ru/poezda/moskva_kazan/'
    )
    expect(fares.departures.map((d) => [d.route, d.price])).toEqual([['Москва, Казанский вкз. Казань Пасс, сидячий', 1925]])
  })

  it('a fare table: its classes leave the name, the price says its class', () => {
    const text = 'Москва, Казанский вкз. Казань Пасс Плацкарт 150 мест от 2 210 ₽ Купе 131 место от 7 262 ₽ СВ 28 мест от 14 078 ₽'
    expect(routeWords(text)).toBe('Москва, Казанский вкз. Казань Пасс')
    expect(carClassOf(text, '2 210 ₽')).toBe('плацкарт')
    expect(carClassOf(text, '7 262 ₽')).toBe('купе')
    expect(carClassOf(text, '')).toBe('')
    expect(carClassOf('Москва — Казань 1 763 ₽', '1 763 ₽')).toBe('')
    expect(routeWords('Москва, Казанский вкз. Казань Пасс Купе 43 места от 12 025 ₽ СВ 9 мест от 24 200 ₽ Люкс 4 места от 69 506 ₽')).toBe('Москва, Казанский вкз. Казань Пасс')
  })

  it('a human check is never got around: the site is skipped as blocked, not read another way', async () => {
    const engine = new FixtureEngine(SITE)
    let fetched = 0
    const tb = taskBrowse({ deps: (trace) => deps(engine, trace), fetch: async () => (fetched++, { title: '', content: 'text' }) })
    // the plain read gave a script page; the window shows a check: nothing of the site is returned
    await expect(tb.browse.open('https://check.example/page')).rejects.toThrow(/blocked: asks to confirm you are human/)
    expect(fetched).toBe(1)
    // a site the window cannot reach at all is read as plain text instead, and that is said
    const page = await tb.browse.open('https://nowhere.example/')
    expect(page.content).toBe('text')
    expect(tb.book.get('https://nowhere.example/')?.via).toBe('http')
  })

  it('a task run: departures kept as results, no second window for a guessed contacts address', async () => {
    const engine = new FixtureEngine(SITE)
    const store = new MemoryStore()
    const lines: string[] = []
    const tb = taskBrowse({ deps: (trace) => deps(engine, trace), now: () => Date.UTC(2026, 11, 24, 9) })
    const run = newRun({ description: 'билет на автобус из Остравы в Брно 25 декабря', hours: 0.5, maxLeads: 0, mode: 'find' }, Date.UTC(2026, 11, 24, 9))
    run.profile = { offer: '', sellerWords: [], summary: '', buyerKind: 'both', segments: ['автобус'], roles: [], triggers: [], areas: ['Острава', 'Брно'], languages: [], keywords: [], exclude: [], item: 'билет на автобус', must: [], fields: ['цена'], resultKind: 'offer' }
    await store.putRun(run)
    const s = tb.store(store)
    await tb.browse.begin(run, s, new AbortController().signal, (l) => lines.push(l))
    expect(lines[0]).toMatch(/^trip: Острава → Брно, 2026-12-25 \(bus\)/)
    await tb.browse.open('https://bus.example/ostrava-brno')
    const leads = await s.leads(run.id)
    expect(leads.map((l) => l.name).sort()).toEqual(['bus.example: Острава ÚAN → Брно, Grand · RegioJet 06:40–09:05', 'bus.example: Острава ÚAN → Брно, Zvonařka · FlixBus 10:15–12:40'])
    expect(leads.every((l) => l.evidence === 'page')).toBe(true)
    const cheap = leads.find((l) => l.name.includes('10:15'))!
    expect(cheap.fit).toBe(80)
    // the row's own route and date in one fact, as Kiwi's fares have it
    expect(cheap.facts).toEqual([
      { label: 'цена', value: '9 €' },
      { label: 'рейс', value: 'Острава ÚAN → Брно, Zvonařka · FlixBus 25.12 10:15–12:40' },
    ])
    // the piano tuner's page: its contacts link was followed; "/contacts" guessed later opens nothing new
    const tb2 = taskBrowse({ deps: (trace) => deps(engine, trace) })
    await tb2.browse.open('https://tuning.example/')
    const before = engine.opened.length
    const guessed = await tb2.browse.open('https://tuning.example/contacts')
    expect(engine.opened.length).toBe(before)
    expect(guessed.content).toContain('info@tuning.example')
  })

  it('no one place to go to ("куда угодно", "any European city"): nothing typed into ticket forms as a place', async () => {
    const engine = new FixtureEngine(SITE)
    const store = new MemoryStore()
    const lines: string[] = []
    const tb = taskBrowse({ deps: (trace) => deps(engine, trace), now: () => Date.UTC(2026, 11, 24, 9) })
    const run = newRun({ description: 'билет на автобус из Остравы куда угодно 25 декабря', hours: 0.5, maxLeads: 0, mode: 'find' }, Date.UTC(2026, 11, 24, 9))
    run.profile = { offer: '', sellerWords: [], summary: '', buyerKind: 'both', segments: ['автобус'], roles: [], triggers: [], areas: ['Острава'], languages: [], keywords: [], exclude: [], item: 'билет на автобус', must: [], fields: ['цена'], resultKind: 'offer' }
    await store.putRun(run)
    const s = tb.store(store)
    await tb.browse.begin(run, s, new AbortController().signal, (l) => lines.push(l))
    expect(lines[0]).toMatch(/^trip: Острава → куда угодно, 2026-12-25 \(bus\): no one place to go to/)
    const page = await tb.browse.open('https://bus.example/ostrava-brno')
    expect(page.content).not.toContain('Рейсы, которые сайт показал')
    expect(engine.opened.map((o) => o.url)).not.toContain('https://bus.example/search?from=ostrava&to=brno')
    expect(await s.leads(run.id)).toEqual([])
  })

  it('a purchase in any task visits the shops: each offer kept with its price and link, cheapest first', async () => {
    const store = new MemoryStore()
    const asked: string[] = []
    const tb = taskBrowse({
      deps: (trace) => deps(new FixtureEngine([]), trace),
      llm: async () => ({ buying: true, product: 'цифровое пианино', maxPrice: null }),
      shops: async (_d, q) => {
        asked.push(`${q.product}|${q.country}`)
        return {
          query: q,
          reads: [],
          offers: [
            { site: 'shop.example', title: 'Цифровое пианино Alpha 88', price: 310, currency: 'EUR', url: 'https://shop.example/item/1' },
            { site: 'shop.example', title: 'Цифровое пианино Beta 61', price: 350, currency: 'EUR', url: 'https://shop.example/item/2' },
          ],
          rejected: [],
          checkedAt: 0,
        }
      },
    })
    const run = newRun({ description: 'хочу купить цифровое пианино подешевле', hours: 0.5, maxLeads: 0, mode: 'find' }, 0)
    run.profile = { offer: '', sellerWords: [], summary: '', buyerKind: 'both', segments: ['магазин'], roles: [], triggers: [], areas: [], languages: [], keywords: [], exclude: [], item: 'цифровое пианино', must: [], fields: ['цена'], resultKind: 'offer' }
    await store.putRun(run)
    const lines: string[] = []
    await tb.browse.begin(run, tb.store(store), new AbortController().signal, (l) => lines.push(l))
    expect(asked[0]).toMatch(/^цифровое пианино\|/)
    const leads = (await store.leads(run.id)).sort((a, b) => b.fit - a.fit)
    expect(leads.map((l) => [l.name, l.facts?.[0].value, l.url, l.evidence])).toEqual([
      ['Цифровое пианино Alpha 88', '310 €', 'https://shop.example/item/1', 'page'],
      ['Цифровое пианино Beta 61', '350 €', 'https://shop.example/item/2', 'page'],
    ])
    expect(lines.at(-1)).toMatch(/: 2 offers kept$/)
  })

  // owner 01-01 20:42 CET: a minivan rental in Minsk, from private people, never reached Kufar
  const boardTask = (description: string, resultKind: 'offer' | 'person' | 'business') => {
    const store = new MemoryStore()
    const asked: Array<{ product: string; country: string; city?: string; maxPrice?: number; names: string[]; ask: unknown }> = []
    const shops: string[] = []
    const tb = taskBrowse({
      deps: (trace) => deps(new FixtureEngine([]), trace),
      now: () => Date.UTC(2027, 0, 1, 18),
      llm: async (p) => (/classifieds/.test(p.system) ? { query: 'аренда минивэна в Минске', names: ['микроавтобус'] } : {}),
      shops: async (_d, q) => (shops.push(q.product), { query: q, reads: [], offers: [], rejected: [], checkedAt: 0 }),
      boards: async (_d, q) => {
        asked.push({ product: q.product, country: q.country, city: q.city, maxPrice: q.maxPrice, names: q.names, ask: q.ask })
        const kufar = { id: 'kufar', name: 'Kufar', host: 'kufar.by', country: 'BY' as const, kind: 'used' as const, currency: 'BYN', live: 'ok' as const, search: () => '' }
        return {
          query: q,
          reads: [{ shop: kufar, url: 'https://www.kufar.by/l/r~minsk?query=x', listings: [], status: 'ok' as const }],
          ads: [
            { site: 'kufar.by', title: 'Аренда минивэна 8 мест', price: 40, currency: 'BYN', filed: 'Пассажирские перевозки', business: true, location: 'Минск, Фрунзенский', url: 'https://www.kufar.by/item/1002623849' },
            { site: 'kufar.by', title: 'Минивэн напрокат, 7 мест', price: 90, currency: 'BYN', filed: 'Аренда и прокат', business: false, location: 'Минск, Центральный', url: 'https://www.kufar.by/item/5' },
          ],
          rejected: [],
          checkedAt: 0,
        }
      },
    })
    const run = newRun({ description, hours: 0.5, maxLeads: 0, mode: 'find' }, Date.UTC(2027, 0, 1, 18))
    run.profile = { offer: '', sellerWords: [], summary: '', buyerKind: 'both', segments: ['аренда минивэнов'], roles: [], triggers: [], areas: ['Минск'], languages: [], keywords: [], exclude: [], item: 'аренда минивэна', must: [], fields: ['цена'], resultKind }
    return { store, asked, shops, tb, run }
  }

  it('a rental, even with a price limit, reads the ad boards, not the shops: each ad kept with its price, who placed it and link', async () => {
    const { store, asked, shops, tb, run } = boardTask('аренда минивэна в Минске до 100 р в сутки, от частных лиц', 'offer')
    await store.putRun(run)
    const lines: string[] = []
    await tb.browse.begin(run, tb.store(store), new AbortController().signal, (l) => lines.push(l))
    expect(shops).toEqual([])
    expect(asked).toEqual([{ product: 'аренда минивэна', country: 'BY', city: 'minsk', maxPrice: 100, names: ['микроавтобус'], ask: { rent: true, privateOnly: true } }])
    const leads = (await store.leads(run.id)).sort((a, b) => b.fit - a.fit)
    expect(leads.map((l) => [l.name, l.facts?.[0]?.value, l.what, l.url])).toEqual([
      // private people were asked for: theirs first, the sole trader's after (and said so)
      ['Минивэн напрокат, 7 мест', '90 р.', 'kufar.by · Аренда и прокат · частное лицо', 'https://www.kufar.by/item/5'],
      ['Аренда минивэна 8 мест', '40 р.', 'kufar.by · Пассажирские перевозки · компания или ИП', 'https://www.kufar.by/item/1002623849'],
    ])
    expect(lines.at(-1)).toBe('boards of BY: 2 ads kept («аренда минивэна», also «микроавтобус»)')
  })

  it('private people\'s ads for a person (a tutor) read the boards too; a plain purchase still goes to the shops', async () => {
    const a = boardTask('репетитор по математике в Минске, объявления от частных лиц', 'person')
    await a.store.putRun(a.run)
    await a.tb.browse.begin(a.run, a.tb.store(a.store), new AbortController().signal, () => undefined)
    expect(a.asked).toHaveLength(1)
    const b = boardTask('хочу купить минивэн в Минске подешевле', 'offer')
    await b.store.putRun(b.run)
    await b.tb.browse.begin(b.run, b.tb.store(b.store), new AbortController().signal, () => undefined)
    expect(b.asked).toEqual([])
    expect(b.shops).toHaveLength(1)
  })

  it('a board ad meets only what its own words say; the rest is left to check and it is no good result; 8 good at most', async () => {
    const { markBoardAds } = await import('./taskBrowse')
    const ad = (name: string, fit = 80, seller?: 'private' | 'business') => ({ name, what: 'craigslist.org', fit, facts: [{ label: 'price', value: '$90' }], ...(seller ? { seller } : {}) })
    const p = { must: ['licensed', 'tankless water heaters'], resultKind: 'business' as const, checks: {} }
    const [a, b] = markBoardAds([ad('Licensed plumber - tankless water heaters installed'), ad('Handyman, plumbing, drywall')], p)
    expect([a.fit, a.meets, a.unknown]).toEqual([80, ['licensed', 'tankless water heaters'], undefined])
    expect([b.fit, b.meets, b.unknown]).toEqual([58, [], ['licensed', 'tankless water heaters']])
    // private people asked: the board's mark
    const [c, d] = markBoardAds([ad('Minivan for rent', 80, 'private'), ad('Minivan for rent', 58, 'business')], { must: ['from private people'], resultKind: 'person', checks: {} })
    expect([c.fit, c.meets]).toEqual([80, ['from private people']])
    expect([d.fit, d.unknown]).toEqual([58, ['from private people']])
    // offers: the store's gate checks them; only the count of good ones is limited
    const many = markBoardAds(Array.from({ length: 12 }, (_, i) => ad(`Minivan ${i}`, 85 - i)), { must: ['weekend'], resultKind: 'offer', checks: {} })
    expect(many.filter((x) => x.fit >= 60)).toHaveLength(8)
    expect(many[0].unknown).toBeUndefined()
  })

  it('a purchase\'s ads say who placed them where the board does (Craigslist by owner / dealer)', async () => {
    const { shopResults } = await import('./taskBrowse')
    const cl = { id: 'craigslist', name: 'Craigslist', host: 'craigslist.org', country: 'US' as const, kind: 'used' as const, currency: 'USD', live: 'ok' as const, search: () => '' }
    const offer = (title: string, url: string, business?: boolean) => ({ site: 'craigslist.org', title, price: 7500, currency: 'USD', condition: 'used' as const, url, ...(business === undefined ? {} : { business }) })
    const res = shopResults(
      {
        query: { product: 'used minivan', country: 'US', text: 'used minivan by owner in Denver' },
        reads: [{ shop: cl, url: 'https://denver.craigslist.org/search/sss?query=minivan', listings: [], status: 'ok' }],
        offers: [offer('2012 Honda Odyssey EX', 'https://denver.craigslist.org/cto/d/denver-honda/1.html', false), offer('2014 Toyota Sienna', 'https://denver.craigslist.org/ctd/d/aurora-sienna/2.html', true), offer('Mazda5', 'https://x.example/3')],
        rejected: [],
        checkedAt: 0,
      } as never,
      'en'
    )
    expect(res.map((l) => [l.seller, l.what])).toEqual([
      ['private', 'craigslist.org · used · a private person'],
      ['business', 'craigslist.org · used · a company or dealer'],
      [undefined, 'craigslist.org · used'],
    ])
  })

  // owner 01-01 22:29: "not an ad hoc question, a general question of looking through peer-to-peer marketplaces"
  it('any search for oneself reads the boards (a tutor, a vet, a thing to find); a business\'s suppliers or clients do not', async () => {
    for (const [description, kind] of [
      ['найди репетитора по математике в Минске', 'person'],
      ['найди ветеринара в Минске, чтобы приехал на дом', 'business'],
      ['найди коляску для двойни в Минске', 'offer'],
    ] as const) {
      const t = boardTask(description, kind)
      await t.store.putRun(t.run)
      await t.tb.browse.begin(t.run, t.tb.store(t.store), new AbortController().signal, () => undefined)
      expect(t.asked.map((a) => a.ask), description).toEqual([{ rent: false, privateOnly: false }])
    }
    for (const [description, kind] of [
      ['найди поставщика пластиковой тары оптом в Минске', 'business'],
      ['найди клиентов для моей пекарни в Минске', 'person'],
      ['Я репетитор по математике в Минске. Найди мне учеников.', 'person'],
      ['Я мастер на час в Минске: заменю смеситель, соберу мебель. Где найти заказчиков?', 'person'],
    ] as const) {
      const t = boardTask(description, kind)
      await t.store.putRun(t.run)
      await t.tb.browse.begin(t.run, t.tb.store(t.store), new AbortController().signal, () => undefined)
      expect(t.asked, description).toEqual([])
    }
  })
})

describe('a page\'s own links: one per address (it6 12-24)', () => {
  it('a shop card linking its page three times counts once, with the words of every link; 80 addresses are kept', () => {
    const cards = Array.from({ length: 100 }, (_, i) => [
      { href: `https://shop.by/item/${i}`, text: '' },
      { href: `https://shop.by/item/${i}`, text: 'Хит' },
      { href: `https://shop.by/item/${i}`, text: `Велосипед ${i}` },
    ]).flat()
    const links = ownLinks([{ href: 'https://other.by/x', text: 'elsewhere' }, ...cards], 'https://shop.by/search?q=x')
    expect(links).toHaveLength(80)
    expect(links[0]).toEqual({ url: 'https://shop.by/item/0', text: 'Хит · Велосипед 0' })
    expect(links.at(-1)!.url).toBe('https://shop.by/item/79')
    expect(links.some((l) => l.url.includes('other.by'))).toBe(false)
  })

  it('past 80 addresses the item-like ones go first: a list page\'s menu does not crowd out its ads (it10 en-bike-week)', () => {
    const menu = Array.from({ length: 90 }, (_, i) => ({ href: `https://www.gumtree.com/for-sale/cat${i}`, text: `Category ${String.fromCharCode(65 + (i % 26))}` }))
    const ads = Array.from({ length: 10 }, (_, i) => ({ href: `https://www.gumtree.com/p/bikes/road-bike-${i}/14${i}`, text: `Raleigh road bike £1${i}0` }))
    const links = ownLinks([...menu, ...ads], 'https://www.gumtree.com/for-sale/bikes/manchester')
    expect(links).toHaveLength(80)
    expect(ads.every((a) => links.some((l) => l.url === a.href))).toBe(true)          // every ad kept
    expect(links.slice(0, 70).every((l) => l.url.includes('/for-sale/cat'))).toBe(true)   // the page's order stays
    expect(links.at(-1)!.url).toBe(ads.at(-1)!.href)
    const few = ownLinks([...menu.slice(0, 5), ...ads.slice(0, 2)], 'https://www.gumtree.com/')
    expect(few.map((l) => l.url)).toEqual([...menu.slice(0, 5), ...ads.slice(0, 2)].map((l) => l.href))   // under the cap: as before
  })
})


describe('a ticket row read cell by cell (it6 12-24 ru-tickets-watch: "Москва — КазаньПобедаBoeing 737-800 Шереметьево1 Казань1 ч 40 мин")', () => {
  const row = (n: string, carrier: string, plane: string, dep: string, arr: string, price: string) =>
    `<a class="seg" href="https://rasp.yandex.ru/thread/${n}"><div class="t"><span>${n}</span><span>Москва — Казань</span></div>` +
    `<div class="c">${carrier}</div><div class="m">${plane}</div><div class="d">${dep}<div>Шереметьево</div></div>` +
    `<div class="a">${arr}<div>Казань</div></div><div class="p">от <b>1 694</b> ₽</div></a>`
  const doc = new DOMParser().parseFromString(
    `<html><body><div class="list">${row('DP 6843', 'Победа', 'Boeing 737-800', '07:05', '08:45', '1 694')}${row('SU 1282', 'Аэрофлот', 'Airbus A320', '15:35', '17:10', '4 537')}</div></body></html>`,
    'text/html',
  )

  it('keeps the cells apart and joins only formatting inside a word', () => {
    const { items } = departuresExtract(doc)
    expect(items).toHaveLength(2)
    expect(items[0].text).toBe('DP 6843 Москва — Казань Победа Boeing 737-800 07:05 Шереметьево 08:45 Казань от 1 694 ₽')
    expect(items[0].times).toEqual(['07:05', '08:45'])
    expect(items[0].price).toMatch(/1 694\s?₽/)
    expect(routeWords(items[0].text)).not.toMatch(/КазаньПобеда|Boeing 737-800Шереметьево/)
  })
})

describe('a class with no seats is no price (12-31 phone run 22: tutu.ru 130Х «Сидячий Мест нет ~ 1 659 ₽» was the Saturday answer)', () => {
  const row = (n: string, classes: string) =>
    `<div class="train"><div class="n">${n}</div><div class="t">00:20</div><div class="w">13 ч 7 м в пути</div><div class="t">13:27</div>` +
    `<div class="s">2 янв, сб Казанский вокзал Москва</div><div class="s">2 янв, сб Казань Пасс Казань</div>${classes}<button>Выбрать места</button></div>`
  const cls = (name: string, seats: string, price: string) => `<div class="cls"><span>${name}</span><span>${seats}</span><span>${price}</span></div>`
  const doc = new DOMParser().parseFromString(
    `<html><body><div class="list">` +
      row('130Х', cls('Сидячий', 'Мест нет', '~ 1 659 ₽') + cls('Плацкарт', 'Мест нет', '~ 2 734 ₽') + cls('Купе', '3 ниж, 3 верх', 'от 8 590 ₽')) +
      row('232М', cls('Плацкарт', '1 ниж', 'от 3 181 ₽') + cls('Купе', 'Мест нет', '~ 3 543 ₽')) +
      row('128М', cls('Сидячий', 'Мест нет', '~ 1 762 ₽') + cls('Плацкарт', 'Sold out', '2 900 ₽')) +
      `</div></body></html>`,
    'text/html',
  )
  it('takes the first price with seats, none when every class is gone', () => {
    const { items } = departuresExtract(doc)
    expect(items).toHaveLength(3)
    expect(items[0].price).toMatch(/^8 590\s?₽$/)
    expect(items[1].price).toMatch(/^3 181\s?₽$/)
    expect(items[2].price).toBe('')
  })
})

describe('a row name without buttons, fare leftovers or cut words (12-25, it8 ru-tickets-watch)', () => {
  it('cleans the Yandex row text', () => {
    const name = routeWords('DP 6843 Москва — Казань Победа Boeing 737-800 Шереметьево 07:05 Казань 08:45 э коном от 3 499 ₽ Купить')
    expect(name).toBe('DP 6843 Москва — Казань Победа Boeing 737-800 Шереметьево Казань')
  })
  it('never cuts inside a word and keeps short words that are words', () => {
    const long = routeWords('Острава ÚAN → Брно, автобус RegioJet с остановками в Простеёве, Оломоуце, Вишкове и Славкове у Брна 06:40')
    expect(long.length).toBeLessThanOrEqual(80)
    expect(long.endsWith(long.split(' ').pop()!)).toBe(true)
    expect('Острава ÚAN → Брно, автобус RegioJet с остановками в Простеёве, Оломоуце, Вишкове и Славкове у Брна').toContain(long)
    expect(routeWords('Москва — Казань с пересадкой 07:05')).toBe('Москва — Казань с пересадкой')
    // tutu.ru's row (12-30 phone run 15: read out as «130Х 130Х 7,9 7 м в пути Казанский вокзал Казань Пасс 7 м в пути , пт Казанский»)
    expect(routeWords('130Х 130Х 7,9 00:20 13 ч 7 м в пути 13:27 Казанский вокзал Казань Пасс 00:20 13 ч 7 м в пути 13:27 1 янв, пт Казанский вокзал Москва 1 янв, пт')).toBe('130Х Казанский вокзал Казань Пасс')
    // its «leaves in 6 h 9 min» (12-31 phone run 25: named «130Х Казанский вокзал Через Казань Пасс»)
    expect(routeWords('130Х 130Х 7,9 00:20 13 ч 7 м в пути 13:27 Казанский вокзал Через 6 ч 9 м Казань Пасс 00:20 13 ч 7 м в пути 13:27 1 янв, пт Казанский вокзал Москва Через 6 ч 9 м 1 янв, пт Казань Пасс Казань Маршрут 11')).toBe('130Х Казанский вокзал Казань Пасс')
    expect(routeWords('Москва — Уфа через Казань 07:05')).toBe('Москва — Уфа через Казань')
    expect(routeWords('ICE 512 Berlin → Hamburg departs in 2 h 5 min 07:05')).toBe('ICE 512 Berlin → Hamburg')
    expect(routeWords('Санкт-Петербург — Казань-2 23:10')).toBe('Санкт-Петербург — Казань-2')
    expect(routeWords('056М Москва — Казань 13:15')).toBe('056М Москва — Казань')
  })
})
