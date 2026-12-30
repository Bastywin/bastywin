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

describe('a district request names the district groups first (it11 12-25 nails: «Кировский район» VK groups after psamara)', () => {
  it('puts the district groups before the whole town, an authority channel last among them', () => {
    const r = { id: 'r', brief: { description: 'Я мастер маникюра, принимаю на дому в Самаре, в Кировском районе.', mode: 'leads' }, profile: { buyerKind: 'person', segments: [], areas: ['Самара'], sellerKinds: ['мастер маникюра'], offer: 'маникюр' } } as unknown as Run
    const text = leadsDigest(r, [
      lead({ kind: 'group', name: 'psamara', location: 'Самара', fit: 75 }),
      lead({ kind: 'group', name: 'Мамы Самары', location: 'Самара', fit: 75 }),
      lead({ kind: 'group', name: 'admkir63', location: 'Самара, Кировский', fit: 65, why: 'официальный канал власти: чужую рекламу там обычно не публикуют' }),
      lead({ kind: 'group', name: 'Подслушано Кировский район Самара', location: 'Самара, Кировский', fit: 44 }),
    ], true)
    expect(text).toContain('Сообщества: Подслушано Кировский район Самара (Самара, Кировский); psamara (Самара); Мамы Самары (Самара) и ещё 1.')
  })
})

describe('people found by a job title are people at firms, not people looking (it15 12-30 en-handyman-messages)', () => {
  it('puts LinkedIn property managers under "At firms" and keeps askers under "Looking"', () => {
    const r = { id: 'r', brief: { description: "I'm a handyman in Leeds", mode: 'leads' }, profile: { buyerKind: 'both', segments: [], areas: ['Leeds'], sellerKinds: ['handyman'], offer: 'small repairs' } } as unknown as Run
    const text = leadsDigest(r, [
      lead({ kind: 'person', name: 'Sarah Dunwell', location: 'Leeds', fit: 41, why: 'property managers and HOAs · Leeds' }),
      lead({ kind: 'person', name: 'Ellie Harvey', location: 'Leeds', fit: 39, why: 'property manager · Leeds' }),
      lead({ kind: 'person', name: 'Tom from Headingley', location: 'Leeds', fit: 60, why: 'people looking for small home repair and assembly services' }),
    ], false)
    expect(text).toContain('people looking: 1')
    expect(text).toContain('Looking: Tom from Headingley (Leeds).')
    expect(text).toContain('people at firms to write to: 2')
    expect(text).toContain('At firms: Sarah Dunwell (Leeds); Ellie Harvey (Leeds).')
    const ru = leadsDigest(r, [lead({ kind: 'person', name: 'mashalovegrisha', fit: 65, why: 'клиенты, ищущие обучение английскому языку для школьников' })], true)
    expect(ru).toContain('Ищут: mashalovegrisha.')
  })
})

describe('the summary names first the lead the messages start with (12-30 phone run 8)', () => {
  it('same fit: the one found first, as sales/writer.ts leadsToWrite orders them', () => {
    const text = leadsDigest(run('person'), [
      lead({ kind: 'group', name: 'Подслушано Пермь | ВКонтакте', location: 'Пермь', fit: 60, foundAt: 200 }),
      lead({ kind: 'group', name: 'mama_permi', location: 'Пермь', fit: 60, foundAt: 100 }),
      lead({ kind: 'group', name: 'Мотовилиха live', location: 'Пермь', fit: 72, foundAt: 300 }),
    ], true)
    expect(text).toContain('Сообщества: Мотовилиха live (Пермь); mama_permi (Пермь); Подслушано Пермь (Пермь).')
  })
})


describe('two groups under one name (12-30 phone run 10: «ПОДСЛУШАНО ПЕРМЬ (Пермь); Подслушано Пермь (Пермь)»)', () => {
  it('names the site of each', () => {
    const text = leadsDigest(run('person'), [
      lead({ kind: 'group', name: 'ПОДСЛУШАНО ПЕРМЬ', location: 'Пермь', fit: 85, url: 'https://t.me/podsluhano_perm' }),
      lead({ kind: 'group', name: 'Подслушано Пермь', location: 'Пермь', fit: 80, url: 'https://vk.com/overheardperm59' }),
      lead({ kind: 'group', name: 'Мамы Перми', location: 'Пермь', fit: 70, url: 'https://t.me/mama_permi' }),
    ], true)
    expect(text).toContain('Сообщества: ПОДСЛУШАНО ПЕРМЬ (Пермь, Telegram); Подслушано Пермь (Пермь, ВКонтакте); Мамы Перми (Пермь).')
  })
})
