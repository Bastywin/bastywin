import { describe, expect, it } from 'vitest'
import { leadsDigest } from './digest'
import type { Lead, Run } from './types'

const lead = (o: Partial<Lead>): Lead => ({ key: o.name ?? 'k', runId: 'r', kind: 'business', name: 'x', what: '', location: '', fit: 70, why: '', url: 'https://x', contacts: [], people: [], sources: [], query: '', foundAt: 0, ...o })
const run = (buyerKind: 'person' | 'business'): Run =>
  ({ id: 'r', brief: { description: '', mode: 'leads' }, profile: { buyerKind, segments: [], areas: ['Краснодар'], sellerKinds: ['репетитор'], offer: 'уроки математики' } }) as unknown as Run

describe('a leads search ends with a short answer (it6 12-24: a bare table, no word on what was found)', () => {
  it('counts each kind, names the best three by fit, the messages written, and what was not found', () => {
    const leads = [
      lead({ kind: 'group', name: 'Telegram: View @mami_Krasnodar', location: 'Краснодар', fit: 80, message: { channel: 'post', to: '', subject: '', body: 'x', hook: '' } }),
      lead({ kind: 'group', name: 'Подслушано Краснодар | ВКонтакте', location: 'Краснодар', fit: 85 }),
      lead({ kind: 'business', name: 'Детский сад № 7', location: 'Краснодар', why: 'партнёр: может присылать клиентов', fit: 60, message: { channel: 'email', to: '', subject: '', body: 'x', hook: '' } }),
    ]
    const text = leadsDigest(run('person'), leads, true)
    expect(text).toContain('сообществ для поста: 2')
    expect(text).toContain('партнёров, которые могут присылать клиентов: 1')
    expect(text).toContain('Сообщества: Подслушано Краснодар (Краснодар); mami_Krasnodar (Краснодар).')
    expect(text).toContain('Написано постов: 1, сообщений: 1')
    expect(text).toContain('Не нашлось: людей, которые сами ищут такую услугу.')
    expect(text).not.toContain('Telegram: View')
    expect(text).toContain('вступите в них и отвечайте на вопросы')
  })
  it('says so when nothing fits, and asks no people of a business search', () => {
    expect(leadsDigest(run('person'), [], false)).toBe('Nothing that fits was found.')
    const text = leadsDigest(run('business'), [lead({ name: 'Acme Ltd', location: 'Leeds' }), lead({ name: 'B', fit: 60 }), lead({ name: 'C', fit: 50 }), lead({ name: 'D', fit: 40 })], false)
    expect(text).toContain('Businesses: Acme Ltd (Leeds); B; C and 1 more.')
    expect(text).not.toContain('Not found')
  })
})
