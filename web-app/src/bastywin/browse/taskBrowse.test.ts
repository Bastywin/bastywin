import { describe, expect, it } from 'vitest'
import { FixtureEngine, fixtureClock } from './__tests__/fixtureEngine'
import { Trace } from './trace'
import type { BrowseDeps } from './engine'
import { hasContact, refusedWhy, shopResults, taskBrowse } from './taskBrowse'
import { MemoryStore } from '../agents/leads/memoryStore'
import { newRun, type Page } from '../agents/leads/pipeline'
import type { Lead } from '../agents/leads/types'
import { raspUrl } from './recipes/rasp'

/** The same small made-up pages as taskPage.test.ts; the plain reads are strings here. */
const SITE = [
  { match: (u: string) => u === 'https://tuning.example/', file: 'task-home.html' },
  { match: (u: string) => u === 'https://tuning.example/kontakty/', file: 'task-contacts.html' },
  { match: (u: string) => u === 'https://tuning.example/otzyvy/', file: 'task-reviews.html' },
  { match: (u: string) => u.startsWith('https://bus.example/'), file: 'task-route.html', submit: { url: 'https://bus.example/search?from=ostrava&to=brno', file: 'task-route-results.html' } },
  { match: (u: string) => u.startsWith('https://check.example/'), file: 'task-captcha.html' },
]
const deps = (engine: FixtureEngine, trace = new Trace()): BrowseDeps => ({ engine, trace, interactive: false, routes: { first: async () => 'direct', afterTor: async () => false }, ...fixtureClock() })
/** A page a plain read gives in full (well over the script-page length). */
const long = (s: string) => `${s}\n${'Настройка и ремонт пианино и роялей, выезд мастера на дом, работаем с 2004 года. '.repeat(10)}`
const at = Date.UTC(2026, 11, 24, 9)

/** A plain reader over a few addresses; anything else fails as a timeout would. */
function reader(pages: Record<string, Page | Error>) {
  const asked: string[] = []
  const fetch = async (url: string): Promise<Page> => {
    asked.push(url)
    const p = pages[url]
    if (!p) throw new Error('private fetch: timed out')
    if (p instanceof Error) throw p
    return p
  }
  return { fetch, asked }
}

const lead = (o: Partial<Lead>): Lead => ({ key: 'k', runId: 'r', kind: 'business', name: 'n', what: '', location: '', fit: 80, why: '', url: '', contacts: [], people: [], sources: [], query: 'q', foundAt: 0, ...o })

describe('a plain read first, a site window only when it is not enough (it2 12-24: windows halved the pages read)', () => {
  it('a page the plain read gives in full is not opened in a window, and still counts as the opened page', async () => {
    const engine = new FixtureEngine(SITE)
    const r = reader({ 'https://piano.example/uslugi': { title: 'Пианино', content: long('Настройка — 45 €. Телефон: +420 777 123 456') } })
    const tb = taskBrowse({ deps: (trace) => deps(engine, trace), fetch: r.fetch })
    const page = await tb.browse.open('https://piano.example/uslugi')
    expect(page.content).toContain('+420 777 123 456')
    expect(engine.opened).toEqual([])
    expect(tb.book.get('https://piano.example/uslugi')?.via).toBe('http')
    // a price the read page shows: "page" evidence, as for a window
    const store = tb.store(new MemoryStore())
    await store.putLead(lead({ runId: 'r', key: 'piano.example', url: 'https://piano.example/uslugi', sources: ['https://piano.example/uslugi'], facts: [{ label: 'цена', value: '45 €' }] }))
    expect((await store.getLead('r', 'piano.example'))?.evidence).toBe('page')
  })

  it('a window for a script page, a recipe host, a missing contact (once per site) and a ticket form (once per host)', async () => {
    const engine = new FixtureEngine(SITE)
    const r = reader({
      'https://app.example/': { title: 'App', content: 'Loading…' },
      'https://www.kufar.by/item/1': { title: 'Kufar', content: long('Велосипед, 300 р.') },
      'https://tuning.example/': { title: 'Камертон', content: long('Камертон — настройка пианино') },
      'https://tuning.example/uslugi/': { title: 'Услуги', content: long('Услуги и цены') },
    })
    const tb = taskBrowse({ deps: (trace) => deps(engine, trace), fetch: r.fetch })
    // a script page: the window is asked (no saved page here: the plain text is kept, and said)
    expect((await tb.browse.open('https://app.example/')).content).toBe('Loading…')
    expect(engine.opened.map((o) => o.url)).toContain('https://app.example/')
    // a host a recipe reads in a window
    await tb.browse.open('https://www.kufar.by/item/1')
    expect(engine.opened.map((o) => o.url)).toContain('https://www.kufar.by/item/1')
    // a page with no contact: the window follows the site's contacts link
    expect((await tb.browse.open('https://tuning.example/')).content).toContain('info@tuning.example')
    // another page of that site with no contact: no window, the contacts found are added
    const before = engine.opened.length
    expect((await tb.browse.open('https://tuning.example/uslugi/')).content).toContain('info@tuning.example')
    expect(engine.opened.length).toBe(before)
  })

  it('a ticket site in a trip task: its form filled in a window once; its other pages read plainly', async () => {
    const engine = new FixtureEngine(SITE)
    const r = reader({
      'https://bus.example/ostrava-brno': { title: 'Bus', content: long('Билеты на автобус Острава — Брно') },
      'https://bus.example/o-nas': { title: 'Bus', content: long('Билеты на автобус по всей Европе') },
    })
    const tb = taskBrowse({ deps: (trace) => deps(engine, trace), fetch: r.fetch, now: () => at })
    const store = new MemoryStore()
    const run = newRun({ description: 'билет на автобус из Остравы в Брно 25 декабря', hours: 0.5, maxLeads: 0, mode: 'find' }, at)
    run.profile = { offer: '', sellerWords: [], summary: '', buyerKind: 'both', segments: ['автобус'], roles: [], triggers: [], areas: ['Острава', 'Брно'], languages: [], keywords: [], exclude: [], item: 'билет на автобус', must: [], fields: ['цена'], resultKind: 'offer' }
    await store.putRun(run)
    const s = tb.store(store)
    await tb.browse.begin(run, s, new AbortController().signal, () => undefined)
    await tb.browse.open('https://bus.example/ostrava-brno')
    expect((await s.leads(run.id)).length).toBe(2)
    const before = engine.opened.length
    await tb.browse.open('https://bus.example/o-nas')
    expect(engine.opened.length).toBe(before)
    expect(r.asked).toEqual(['https://bus.example/ostrava-brno', 'https://bus.example/o-nas'])
  })
})

describe('a host that refused is skipped for the rest of the run, and said once (it2: expedia "Access Denied" 4 times)', () => {
  it('reads why a plain read was refused, and what a contact is', () => {
    expect(refusedWhy('private fetch failed with HTTP 403')).toBe('HTTP 403')
    expect(refusedWhy('private fetch failed with HTTP 429')).toBe('HTTP 429, too many requests')
    expect(refusedWhy('<title>Access Denied</title>')).toBe('Access Denied')
    expect(refusedWhy('private fetch: timed out')).toBeUndefined()
    expect(hasContact('Тел.: +375 (29) 123-45-67')).toBe(true)
    expect(hasContact('пишите: info@tuning.example')).toBe(true)
    expect(hasContact('Открыто 2026-12-24 10:00, цена 1 299 руб.')).toBe(false)
  })

  it('a human check, a 403 or an "Access Denied" page: one log line, no second try in the run, never read around', async () => {
    const engine = new FixtureEngine(SITE)
    const r = reader({
      'https://check.example/a': new Error('private fetch failed with HTTP 403'),
      'https://deny.example/a': new Error('private fetch failed with HTTP 403'),
      'https://denied.example/a': { title: 'Access Denied', content: "You don't have permission to access this server." },
    })
    const tb = taskBrowse({ deps: (trace) => deps(engine, trace), fetch: r.fetch })
    const lines: string[] = []
    const run = newRun({ description: 'настройщик пианино в Брно', hours: 0.5, maxLeads: 0, mode: 'find' }, at)
    const store = new MemoryStore()
    await tb.browse.begin(run, tb.store(store), new AbortController().signal, (l) => lines.push(l))
    // refused plain read -> the window -> a human check: skipped
    await expect(tb.browse.open('https://check.example/a')).rejects.toThrow(/blocked: asks to confirm you are human/)
    // refused plain read, the window cannot open it: the refusal stands
    await expect(tb.browse.open('https://deny.example/a')).rejects.toThrow('blocked: HTTP 403')
    await expect(tb.browse.open('https://denied.example/a')).rejects.toThrow('blocked: Access Denied')
    const opened = engine.opened.length
    const asked = r.asked.length
    for (const u of ['https://check.example/b', 'https://deny.example/b', 'https://denied.example/b']) await expect(tb.browse.open(u)).rejects.toThrow(/skipped for this run/)
    expect([engine.opened.length, r.asked.length]).toEqual([opened, asked])
    expect(lines.filter((l) => l.startsWith('blocked: '))).toEqual([
      expect.stringMatching(/^blocked: check\.example \(asks to confirm you are human .*\), skipped for this run$/),
      'blocked: deny.example (HTTP 403), skipped for this run',
      'blocked: denied.example (Access Denied), skipped for this run',
    ])
    // a new run asks again
    await tb.browse.begin(newRun({ description: 'настройщик пианино', hours: 0.5, maxLeads: 0, mode: 'find' }, at), tb.store(store), new AbortController().signal, () => undefined)
    await expect(tb.browse.open('https://deny.example/a')).rejects.toThrow('blocked: HTTP 403')
    expect(r.asked.length).toBe(asked + 1)
  })
})

describe('a trip inside Russia and its neighbours: Yandex Schedules read by address (it3: every Russian ticket form gave nothing)', () => {
  it('a train task keeps each trip with its price, day and link, marked by its page; Kiwi is not asked for a train', async () => {
    const engine = new FixtureEngine([{ match: (u) => u.startsWith('https://rasp.yandex.ru/search/train/'), file: 'rasp-train-minsk-grodno.html' }])
    const llm = async () => ({ from: [{ name: 'Минск', city: 'Minsk', country: 'Belarus' }], to: { name: 'Гродно', city: 'Grodno', country: 'Belarus', kind: 'place' } })
    const tb = taskBrowse({ deps: (trace) => deps(engine, trace), llm, now: () => at })
    const store = new MemoryStore()
    const run = newRun({ description: 'билет на поезд из Минска в Гродно 27 декабря', hours: 0.5, maxLeads: 0, mode: 'find' }, at)
    run.profile = { offer: '', sellerWords: [], summary: '', buyerKind: 'both', segments: ['поезд'], roles: [], triggers: [], areas: ['Минск', 'Гродно'], languages: [], keywords: [], exclude: [], item: 'билет на поезд', must: [], fields: ['цена'], resultKind: 'offer' }
    await store.putRun(run)
    const s = tb.store(store)
    const lines: string[] = []
    await tb.browse.begin(run, s, new AbortController().signal, (l) => lines.push(l))
    expect(lines).toContain('rasp.yandex.ru: 4 trips kept')
    expect(engine.opened.map((o) => o.url)).toEqual([raspUrl('train', 'Минск', 'Гродно', '2026-12-27')])
    const leads = await s.leads(run.id)
    expect(leads).toHaveLength(4)
    expect(leads.every((l) => l.evidence === 'page' && l.key.startsWith('trip:rasp|train|'))).toBe(true)
    expect(leads.find((l) => l.name.startsWith('633Б'))?.facts?.slice(0, 2)).toEqual([
      { label: 'цена', value: '417 ₽' },
      { label: 'отправление', value: '27.12 23:27, Минск-Пасс.' },
    ])
  })
})

describe('the request\'s own day, not one in its context (phone runs 9-10 12-30: «на субботу» was searched on Friday)', () => {
  it('reads the trip from the request; the chat before it does not change the day', async () => {
    const engine = new FixtureEngine([{ match: (u) => u.startsWith('https://rasp.yandex.ru/search/train/'), file: 'rasp-train-minsk-grodno.html' }])
    const llm = async () => ({ from: [{ name: 'Минск', city: 'Minsk', country: 'Belarus' }], to: { name: 'Гродно', city: 'Grodno', country: 'Belarus', kind: 'place' } })
    const tb = taskBrowse({ deps: (trace) => deps(engine, trace), llm, now: () => at })
    const store = new MemoryStore()
    const run = newRun({ description: 'билет на поезд из Минска в Гродно 27 декабря', context: 'Найди билет на поезд из Минска в Гродно на 25 декабря', hours: 0.5, maxLeads: 0, mode: 'find' }, at)
    run.profile = { offer: '', sellerWords: [], summary: '', buyerKind: 'both', segments: ['поезд'], roles: [], triggers: [], areas: ['Минск', 'Гродно'], languages: [], keywords: [], exclude: [], item: 'билет на поезд', must: [], fields: ['цена'], resultKind: 'offer' }
    await store.putRun(run)
    await tb.browse.begin(run, tb.store(store), new AbortController().signal, () => undefined)
    expect(engine.opened.map((o) => o.url)).toEqual([raspUrl('train', 'Минск', 'Гродно', '2026-12-27')])
  })
})

describe('shop offers as task results (it6 12-24)', () => {
  it('a listing whose title does not state the size asked comes after the sure ones, and says so', () => {
    const q = { product: 'посудомоечная машина Bosch 45 см', country: 'RU', text: 'посудомоечная машина Bosch 45 см' }
    const sure = { site: 'wildberries.ru', title: 'BOSCH/Посудомоечная машина узкая 45 см SPV2HMX42E', price: 39000, currency: 'RUB', url: 'https://www.wildberries.ru/catalog/1/detail.aspx' }
    const maybe = { site: 'wildberries.ru', title: 'BOSCH/Встраиваемая ПММ SPV6ZMX17E', price: 33000, currency: 'RUB', url: 'https://www.wildberries.ru/catalog/2/detail.aspx' }
    const res = shopResults({ query: q, reads: [], offers: [sure], unconfirmed: [maybe], rejected: [], checkedAt: 0 }, 'ru')
    expect(res.map((x) => x.url)).toEqual([sure.url, maybe.url])
    expect(res[1].fit).toBeLessThan(res[0].fit)
    expect(res[1].why).toBe('размер в названии не указан — проверить на странице')
    expect(res[0].why).toBe('')
  })
})
