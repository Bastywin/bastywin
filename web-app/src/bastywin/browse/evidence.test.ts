import { describe, expect, it } from 'vitest'
import { MemoryStore } from '../agents/leads/memoryStore'
import type { Lead } from '../agents/leads/types'
import { capFit, groupHandle, numbersIn, OPENED_FIT, PageBook, SNIPPET_FIT, vouch, withEvidence } from './evidence'

const lead = (o: Partial<Lead>): Lead => ({
  key: 'tuning.example',
  runId: 'r1',
  kind: 'business',
  name: 'Камертон',
  what: 'настройка пианино',
  location: 'Брно',
  fit: 82,
  why: '',
  url: 'https://tuning.example/',
  contacts: [],
  people: [],
  sources: ['https://tuning.example/'],
  query: 'q',
  foundAt: 0,
  ...o,
})

describe('a result rests on what its opened page shows', () => {
  it('a capped fit keeps the order: the better of two unopened results stays better, never above its own fit (it10 ru-atelier-district-posts)', () => {
    expect(capFit(85, SNIPPET_FIT)).toBe(SNIPPET_FIT)
    expect(capFit(95, SNIPPET_FIT)).toBe(SNIPPET_FIT)
    expect(capFit(85, SNIPPET_FIT)).toBeGreaterThan(capFit(75, SNIPPET_FIT))       // district +10 vs town -10 survive
    expect(capFit(75, SNIPPET_FIT)).toBeGreaterThan(capFit(65, SNIPPET_FIT))
    expect(capFit(20, SNIPPET_FIT)).toBe(20)                                          // never raised
    expect(capFit(85, OPENED_FIT)).toBe(OPENED_FIT)
    expect(capFit(60, OPENED_FIT)).toBeLessThan(OPENED_FIT)
    for (let f = 0; f < 100; f++) expect(capFit(f + 1, SNIPPET_FIT)).toBeGreaterThanOrEqual(capFit(f, SNIPPET_FIT))
  })

  it('reads the numbers people write', () => {
    expect(numbersIn('1 299,90 р.')).toEqual([1299])
    expect(numbersIn('от 25,5 BYN до 1.250 €')).toEqual([25, 1250])
  })

  it('only a search snippet: ranked below every opened result, and said', () => {
    const v = vouch(lead({}), new PageBook())
    expect(v.evidence).toBe('snippet')
    expect(v.fit).toBe(capFit(82, SNIPPET_FIT))
    expect(v.fit).toBeLessThanOrEqual(SNIPPET_FIT)
    expect(v.unverified?.[0]).toMatch(/^страница не открыта/)
  })

  it('an opened page that shows the phone or the price: evidence from the page', () => {
    const book = new PageBook()
    book.put({ url: 'https://tuning.example/', final: 'https://tuning.example/', text: 'Настройка пианино — 1 299 €\n[Контакты]\nТелефон: +420 601 234 567', via: 'window' })
    const phone = vouch(lead({ contacts: [{ type: 'phone', value: '+420601234567', source: 'https://tuning.example/', confidence: 'page' }] }), book)
    expect(phone).toMatchObject({ evidence: 'page', fit: 82 })
    const price = vouch(lead({ facts: [{ label: 'цена', value: '1299 €' }] }), book)
    expect(price.evidence).toBe('page')
    expect(price.unverified).toBeUndefined()
  })

  it('a price the opened page does not show is marked; a page with no price, contact or date is not a good result', () => {
    const book = new PageBook()
    book.put({ url: 'https://tuning.example/', final: 'https://tuning.example/', text: 'Настраиваем пианино с 2009 года.', via: 'window' })
    const v = vouch(lead({ facts: [{ label: 'цена', value: '45 €' }] }), book)
    expect(v.evidence).toBe('opened')
    expect(v.fit).toBe(capFit(82, OPENED_FIT))
    expect(v.fit).toBeLessThanOrEqual(OPENED_FIT)
    expect(v.fit).toBeGreaterThan(capFit(82, SNIPPET_FIT))                       // an opened page still above a snippet
    expect(v.unverified).toEqual(['цена: 45 € — нет на открытой странице'])
  })

  it('a group: its opened page naming it (handle or name) is the evidence; a page that does not, or only a snippet, is not', () => {
    expect(groupHandle('https://t.me/kazan_podslushano')).toBe('kazan_podslushano')
    expect(groupHandle('https://t.me/s/mamachat_rnd')).toBe('mamachat_rnd')
    expect(groupHandle('https://www.facebook.com/groups/brnoexpats/')).toBe('brnoexpats')
    expect(groupHandle('https://vk.com/club12345')).toBe('club12345')
    expect(groupHandle('https://t.me/joinchat/AbCdEf')).toBeUndefined()
    const g = (o: Partial<Lead>) => lead({ kind: 'group', key: 't.me/kazan_podslushano', name: 'Подслушано Казань', url: 'https://t.me/kazan_podslushano', sources: ['https://t.me/kazan_podslushano'], fit: 85, ...o })
    const book = new PageBook()
    book.put({ url: 'https://t.me/kazan_podslushano', final: 'https://t.me/kazan_podslushano', text: 'Подслушано Казань\n48 312 subscribers\n@kazan_podslushano', via: 'http' })
    expect(vouch(g({}), book)).toMatchObject({ evidence: 'page', fit: 85 })
    // the name alone also counts; a page that names neither stays capped
    book.put({ url: 'https://t.me/mamachat_rnd', final: 'https://t.me/mamachat_rnd', text: 'МамаЧат Ростов — чат мам Ростова-на-Дону', via: 'http' })
    expect(vouch(g({ name: 'МамаЧат Ростов', url: 'https://t.me/mamachat_rnd', sources: [] }), book).evidence).toBe('page')
    book.put({ url: 'https://t.me/other_chat', final: 'https://t.me/other_chat', text: 'Telegram: Contact', via: 'http' })
    expect(vouch(g({ name: 'Чат Самары', url: 'https://t.me/other_chat', sources: [] }), book)).toMatchObject({ evidence: 'opened', fit: OPENED_FIT })
    expect(vouch(g({ url: 'https://t.me/not_opened', sources: [] }), book)).toMatchObject({ evidence: 'snippet', fit: SNIPPET_FIT })
    // a business is not vouched for by its name on its page
    expect(vouch(lead({ name: 'Камертон' }), book).evidence).toBe('snippet')
  })

  it('the run store marks every result as it is stored; what an earlier session opened still stands', async () => {
    const inner = new MemoryStore()
    const book = new PageBook()
    book.put({ url: 'https://tuning.example/', final: 'https://tuning.example/', text: 'Телефон: +420 601 234 567', via: 'window' })
    const store = withEvidence(inner, book)
    await store.putLead(lead({ contacts: [{ type: 'phone', value: '+420601234567', source: 'x', confidence: 'page' }] }))
    await store.putLead(lead({ key: 'other.example', url: 'https://other.example/', sources: ['https://other.example/'] }))
    await store.putLead(lead({ key: 'trip:kiwi|1', url: 'https://www.kiwi.com/x', sources: ['https://www.kiwi.com/x'] }))
    const all = await store.leads('r1')
    expect(Object.fromEntries(all.map((l) => [l.key, l.evidence]))).toEqual({ 'tuning.example': 'page', 'other.example': 'snippet', 'trip:kiwi|1': 'page' })
    // the next day (a new run of the app: the pages are not in memory) the result seen again keeps its evidence
    const later = withEvidence(inner, new PageBook())
    await later.putLead(lead({ fit: 90 }))
    expect((await inner.getLead('r1', 'tuning.example'))?.evidence).toBe('page')
    expect((await inner.getLead('r1', 'tuning.example'))?.fit).toBe(90)
  })
})

describe('a board\'s ad (real-app run 01-01: Kufar rentals marked «страница не открыта», fit 39-41)', () => {
  it('is read off the board\'s own results page, like a shop\'s offer: no snippet cap', () => {
    const v = vouch(lead({ key: 'board:https://www.kufar.by/item/1066063568', fit: 85, facts: [{ label: 'цена', value: '250 р.' }] }), new PageBook())
    expect(v.evidence).toBe('page')
    expect(v.fit).toBe(85)
    expect(v.unverified).toBeUndefined()
  })
})
