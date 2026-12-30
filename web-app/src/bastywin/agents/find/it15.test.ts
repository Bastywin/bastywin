import { describe, expect, it } from 'vitest'
import { firmsDigest, listLink, offerDigest } from './digest'
import type { Profile } from '../leads/types'
import { limitEchoed } from './conditions'
import type { Lead } from '../leads/types'

// the it15 round (12-30): each case is what the round's answers got wrong
const lead = (name: string, price: string, url: string): Lead => ({
  key: name,
  runId: 'r',
  kind: 'business',
  name,
  what: '',
  location: '',
  fit: 80,
  why: '',
  url,
  contacts: [],
  people: [],
  sources: [],
  query: '',
  engine: '',
  foundAt: 0,
  facts: [{ label: 'цена', value: price }],
})

describe('it15 ru-bike-week: a Russian ad site’s list page is a list, not the ad', () => {
  it('barahla, vkupiprodai and farpost lists', () => {
    for (const url of [
      'https://nn.barahla.net/122.html',
      'https://nnov.vkupiprodai.ru/otdyh/nizhniynovgorod_sport/param1953',
      'https://www.farpost.ru/auto/wheel/tire/?sectionHeight=55&sectionWidth=205&wheelDiameter=16',
    ]) {
      const l = lead('складной городской электровелосипед', '5 500 Р.', url)
      expect(listLink(l, [l])).toBe(true)
    }
  })
  it('their ads stay ads', () => {
    for (const url of [
      'https://msk.barahla.net/kuplyu-prodam/velosipedy/27852376_prodam-skladnoy-gorodskoy-elektrovelosiped.html',
      'https://nnov.vkupiprodai.ru/otdyh/nizhniynovgorod_sport_velosiped_aist_skladnoy_9282085',
      'https://www.farpost.ru/ni/irkutsk/auto/wheel/tire/avtoshina-mazzini-snow-leopard-2-r16-205-55-94v-g18550224995.html',
    ]) {
      const l = lead('велосипед', '5 500 ₽', url)
      expect(listLink(l, [l])).toBe(false)
    }
  })
})

describe('it15 en-used-rav4: a price that is the asked limit and nowhere on the page is the request said back', () => {
  const limit = { max: 22000, cur: 'usd' }
  it('drops "$22,000" the page never shows', () => {
    expect(limitEchoed('$22,000', limit, '2020 Toyota RAV4 XLE · 41,200 mi · Call for price · Denver, CO')).toBe(true)
    expect(limitEchoed('22000', limit, 'Missy W: a good deal with low mileage')).toBe(true)
  })
  it('keeps a price the page shows, in any style, and any other price', () => {
    expect(limitEchoed('$22,000', limit, '2019 Toyota RAV4 LE — $22,000 · 38k mi')).toBe(false)
    expect(limitEchoed('$22,000', limit, '2019 RAV4 · 22 000 $')).toBe(false)
    expect(limitEchoed('$21,000', limit, 'nothing')).toBe(false)
    // "$122,000" on the page is not the limit
    expect(limitEchoed('$22,000', limit, 'Land Cruiser $122,000')).toBe(true)
    expect(limitEchoed('$22,000', undefined, '')).toBe(false)
    expect(limitEchoed('7 000 ₽', { max: 7000, cur: 'rub' }, 'Велосипед Stels, 7000 руб.')).toBe(false)
  })
})

describe('it15 ru-used-phone: a fact of digits and a dash says nothing', () => {
  it('«контакт: 6-1» is not shown', () => {
    const p = { must: ['iPhone 13'], resultKind: 'offer' } as unknown as Profile
    const l = { ...lead('iPhone 13 128 gb', '20000 ₽', 'https://stok.io/apple/ru/moscow/iphone/13/2021/128gb/123456789'), facts: [{ label: 'цена', value: '20000 ₽' }, { label: 'контакт', value: '6-1' }, { label: 'состояние', value: 'отличное' }], meets: ['iPhone 13'] }
    const text = offerDigest(p, [l], { ru: true, good: 50, queries: 1, pages: 1 })
    expect(text).toContain('iPhone 13 128 gb')
    expect(text).not.toContain('6-1')
    expect(text).toContain('отличное')
  })
})

describe('it15 ru-math-parent-minsk: no conditions asked, tutors on one list page', () => {
  it('says no "none confirms every condition" and marks the shared list link', () => {
    const p = { must: [], resultKind: 'person', item: 'репетитор по математике', areas: ['Минск'], fields: ['цена'] } as unknown as Profile
    const t = (name: string, price: string, url: string) => ({ ...lead(name, price, url), kind: 'person' as const, fit: 56, location: 'Минск' })
    const all = [
      t('Мария Николаевна', 'от 57 руб/час', 'https://minsk.repetit.ru/repetitor.aspx?id=283905'),
      t('Спицын Александр Александрович', '25 Br', 'https://zoon.by/minsk/p-repetitor/'),
      t('Павлова Татьяна Григорьевна', '47 Br', 'https://zoon.by/minsk/p-repetitor/'),
    ]
    const text = firmsDigest(p, all, { ru: true, good: 60, queries: 1, pages: 1 })
    expect(text).not.toContain('Ни один не подтверждает')
    expect(text).toMatch(/Спицын[^\n]*ссылка ведёт на список/)
    expect(text).not.toMatch(/Мария Николаевна[^\n]*ссылка ведёт на список/)
  })
})

describe('a trip day named by a word is a condition (12-30 phone run 8)', () => {
  it('«на эту пятницу» on Wednesday 30 December is 1 January, checked on every fare; a service «сегодня» is no date', async () => {
    const { asPlan } = await import('./prompts')
    const today = new Date(2026, 11, 30, 12)
    const brief = { description: 'Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле.', hours: 0.25, maxLeads: 0 }
    const plan = asPlan({ item: 'билеты на поезд', kinds: ['билеты на поезд'], must: ['поездом'], places: ['Москва', 'Казань'], resultKind: 'offer' }, brief, today)
    expect(plan.checks?.dates).toEqual({ from: '01-01', to: '01-01', text: '1 января' })
    expect(plan.must).toContain('1 января')
    const next = asPlan({ item: 'train tickets', kinds: ['train tickets'], must: [], places: [], resultKind: 'offer' }, { description: 'Find train tickets from London to Leeds next Saturday', hours: 1, maxLeads: 0 }, today)
    expect(next.checks?.dates?.text).toBe('January 9')
    const plumber = asPlan({ item: 'сантехник', kinds: ['сантехник'], must: [], places: ['Пермь'], resultKind: 'business' }, { description: 'Найди сантехника в Перми, который приедет сегодня', hours: 1, maxLeads: 0 }, today)
    expect(plumber.checks?.dates).toBeUndefined()
  })
})
