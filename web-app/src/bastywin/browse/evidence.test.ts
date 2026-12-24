import { describe, expect, it } from 'vitest'
import { MemoryStore } from '../agents/leads/memoryStore'
import type { Lead } from '../agents/leads/types'
import { numbersIn, OPENED_FIT, PageBook, SNIPPET_FIT, vouch, withEvidence } from './evidence'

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
  it('reads the numbers people write', () => {
    expect(numbersIn('1 299,90 р.')).toEqual([1299])
    expect(numbersIn('от 25,5 BYN до 1.250 €')).toEqual([25, 1250])
  })

  it('only a search snippet: ranked below every opened result, and said', () => {
    const v = vouch(lead({}), new PageBook())
    expect(v.evidence).toBe('snippet')
    expect(v.fit).toBe(SNIPPET_FIT)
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
    expect(v.fit).toBe(OPENED_FIT)
    expect(v.unverified).toEqual(['цена: 45 € — нет на открытой странице'])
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
