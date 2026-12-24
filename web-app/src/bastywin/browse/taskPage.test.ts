import { describe, expect, it } from 'vitest'
import { FixtureEngine, fixtureClock } from './__tests__/fixtureEngine'
import { Trace, stepLine } from './trace'
import type { BrowseDeps } from './engine'
import type { SnapField } from './types'
import { dateForms, readTaskPage, routeFields } from './taskPage'
import { taskBrowse } from './taskBrowse'
import { MemoryStore } from '../agents/leads/memoryStore'
import { newRun } from '../agents/leads/pipeline'

/** Small made-up pages (a piano tuner, a bus site, a human check): the reading every task does, offline. */
const SITE = [
  { match: (u: string) => u === 'https://tuning.example/', file: 'task-home.html' },
  { match: (u: string) => u === 'https://tuning.example/kontakty/', file: 'task-contacts.html' },
  { match: (u: string) => u === 'https://tuning.example/otzyvy/', file: 'task-reviews.html' },
  { match: (u: string) => u.startsWith('https://bus.example/'), file: 'task-route.html' },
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

  it('types the route and date into a ticket site form (shown to the person) and reads every departure', async () => {
    const engine = new FixtureEngine(SITE)
    const trace = new Trace()
    const p = await readTaskPage(deps(engine, trace), 'https://bus.example/ostrava-brno', { contacts: false, reviews: false, lang: 'ru', route: { from: 'Острава', to: 'Брно', date: '2026-12-25', lang: 'ru' } })
    expect(trace.steps.find((s) => s.kind === 'typed')?.text).toBe('Острава → Брно, 25.12.2026')
    expect(p.route?.entered).toBe(true)
    expect(p.route?.departures.map((d) => `${d.dep}-${d.arr} ${d.price} ${d.currency}`)).toEqual(['06:40-09:05 12 EUR', '10:15-12:40 9 EUR', '18:30-20:55 14 EUR'])
    expect(p.content).toContain('[Рейсы Острава → Брно на 25.12.2026')
  })

  it('a human check is never got around: the site is skipped as blocked, not read another way', async () => {
    const engine = new FixtureEngine(SITE)
    let fetched = 0
    const tb = taskBrowse({ deps: (trace) => deps(engine, trace), fetch: async () => (fetched++, { title: '', content: 'text' }) })
    await expect(tb.browse.open('https://check.example/page')).rejects.toThrow(/blocked: asks to confirm you are human/)
    expect(fetched).toBe(0)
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
    expect(leads.map((l) => l.name).sort()).toEqual(['bus.example: Острава → Брно 06:40–09:05', 'bus.example: Острава → Брно 10:15–12:40', 'bus.example: Острава → Брно 18:30–20:55'])
    expect(leads.every((l) => l.evidence === 'page')).toBe(true)
    expect(leads.find((l) => l.name.includes('10:15'))?.fit).toBe(80)
    // the piano tuner's page: its contacts link was followed; "/contacts" guessed later opens nothing new
    const tb2 = taskBrowse({ deps: (trace) => deps(engine, trace) })
    await tb2.browse.open('https://tuning.example/')
    const before = engine.opened.length
    const guessed = await tb2.browse.open('https://tuning.example/contacts')
    expect(engine.opened.length).toBe(before)
    expect(guessed.content).toContain('info@tuning.example')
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
})
