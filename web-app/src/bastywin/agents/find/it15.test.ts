import { describe, expect, it } from 'vitest'
import { listLink } from './digest'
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
