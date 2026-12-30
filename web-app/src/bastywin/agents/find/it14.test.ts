import { describe, expect, it } from 'vitest'
import { firmsDigest, listLink, oddFare, offerDigest, oneFirm } from './digest'
import { partName } from './conditions'
import type { Lead, Profile } from '../leads/types'

// the it14 round (12-30): each case is what the round's answers got wrong
const lead = (name: string, price: string, extra: Partial<Lead> = {}): Lead => ({
  key: name,
  runId: 'r',
  kind: 'business',
  name,
  what: '',
  location: '',
  fit: 80,
  why: '',
  url: `https://shop.example/${encodeURIComponent(name)}/123456`,
  contacts: [],
  people: [],
  sources: [],
  query: '',
  engine: '',
  foundAt: 0,
  facts: price ? [{ label: 'цена', value: price }] : [],
  ...extra,
})

describe('it14 ru-tickets-watch: a fare far under any seat is a misread figure', () => {
  const fares = ['1 694 ₽', '2 310 ₽', '3 120 ₽', '4 480 ₽', '5 200 ₽'].map((x, i) => lead(`Победа ${i}`, x))
  it('S7 «от 271 ₽» among fares from 1 694 ₽', () => {
    const s7 = lead('S7 Airlines, 11 ч 55 мин, 1 пересадка', 'от 271 ₽')
    expect(oddFare(s7, [s7, ...fares])).toBe(true)
  })
  it('a real cheap fare stays', () => {
    const ryanair = lead('Ryanair', '€9.99')
    const eu = ['€60', '€72', '€85', '€99', '€110'].map((x, i) => lead(`Fare ${i}`, x))
    expect(oddFare(ryanair, [ryanair, ...eu])).toBe(false)
    // and a cheap rouble fare above the floor
    const sale = lead('Победа распродажа', '899 ₽')
    expect(oddFare(sale, [sale, ...fares])).toBe(false)
  })
  it('not among the other dates of the digest', () => {
    const p = { must: ['Москва — Казань', '15 января'], checks: { trip: { from: 'Москва', to: 'Казань' }, dates: { text: '15 января' } } } as unknown as Profile
    const other = (name: string, price: string) => lead(name, price, { differs: ['15 января'], fit: 50 })
    const all = [other('S7 Airlines', 'от 271 ₽'), ...['1 694 ₽', '2 310 ₽', '3 120 ₽', '4 480 ₽', '5 200 ₽'].map((x, i) => other(`Победа ${i}`, x))]
    const text = offerDigest(p, all, { ru: true, good: 60, queries: 1, pages: 1 })
    expect(text).not.toMatch(/S7 Airlines[^\n]*271/)
  })
})

describe('it14 en-used-rav4', () => {
  it("carsforsale.com's town list is a list, not the car's ad", () => {
    const l = lead('2020 Toyota RAV4 TRD Off-Road', '$21,000', { url: 'https://www.carsforsale.com/cars-for-sale-in-denver-co-L106905' })
    expect(listLink(l, [l])).toBe(true)
    const car = lead('2020 Toyota RAV4', '$21,000', { url: 'https://www.carsforsale.com/vehicle/details/98765432' })
    expect(listLink(car, [car])).toBe(false)
  })
  it('brake calipers are a part, not a car', () => {
    const rav = 'a used Toyota RAV4, 2019 or newer, under $22,000, near Denver'
    expect(partName('Toyota RAV4 2020 front (left and right) brake calipers', rav)).toBeTruthy()
    expect(partName('Суппорт тормозной передний Toyota RAV4', 'Toyota RAV4 б/у')).toBeTruthy()
    expect(partName('2021 Toyota RAV4 XLE AWD', rav)).toBeUndefined()
    expect(partName('2020 Toyota RAV4 Hybrid XSE', rav)).toBeUndefined()
  })
})

describe('it14 en-olive-oil-suppliers: one firm under four brand names', () => {
  const phone = { type: 'phone' as const, value: '+34 96 552 35 11' }
  const brand = (name: string, fit: number) =>
    lead(name, '', { fit, location: 'Alcoy (Spain)', contacts: [phone], url: `https://ibericaol.com/brands/${name.toLowerCase().replace(/\s+/g, '-')}/`, facts: [{ label: 'contact details', value: '34965523511' }] })
  const heras = lead('Aceites de las Heras', '', { fit: 90, contacts: [{ type: 'email', value: 'info@aceitesdelasheras.com' }] })
  const all = [heras, brand('Maestro de Oliva', 60), brand('Señorita', 58), brand('Olive Line', 57), brand('Olive Fan', 55)]
  it('kept once, the other names after it', () => {
    const { kept, also } = oneFirm(all)
    expect(kept.map((l) => l.name)).toEqual(['Aceites de las Heras', 'Maestro de Oliva'])
    expect(also.get(kept[1])).toEqual(['Señorita', 'Olive Line', 'Olive Fan'])
  })
  it('the digest lists it once, its phone once', () => {
    const p = { must: ['cold-pressed', 'export', 'bulk'], resultKind: 'business', fields: ['contact details'] } as unknown as Profile
    const text = firmsDigest(p, all, { ru: false, good: 95, queries: 1, pages: 1 })
    expect(text.match(/ibericaol/g)?.length).toBe(1)
    expect(text).toContain('Maestro de Oliva (same contacts: Señorita, Olive Line, Olive Fan)')
    expect(text).not.toContain('34965523511')
  })
})
