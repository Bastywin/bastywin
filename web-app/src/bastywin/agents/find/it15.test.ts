import { describe, expect, it } from 'vitest'
import { listLink } from './digest'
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
