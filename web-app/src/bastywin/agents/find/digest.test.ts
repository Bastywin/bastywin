import { describe, expect, it } from 'vitest'
import { offerDigest } from './digest'
import type { Lead, Profile } from '../leads/types'

const p = { must: ['under 100 euro', 'December 26–30'] } as Profile
const lead = (name: string, price: string, fit: number, url: string, extra: Partial<Lead> = {}): Lead => ({
  key: name,
  runId: 'r',
  kind: 'business',
  name,
  what: '',
  location: '',
  fit,
  why: '',
  url,
  contacts: [],
  people: [],
  sources: [url],
  query: '',
  engine: '',
  foundAt: 0,
  facts: [
    { label: 'price', value: price },
    { label: 'departs', value: 'Sat 26 Dec 06:00' },
  ],
  ...extra,
})

describe('a purchase is answered with prices and links, by code (owner 12-24: concrete results)', () => {
  it('cheapest fitting offers first, other dates apart, nothing invented', () => {
    const text = offerDigest(
      p,
      [
        lead('Ryanair DBV → STN', '€36.99', 70, 'https://ryanair.example/stn'),
        lead('Ryanair DBV → KRK', '€29.79', 66, 'https://ryanair.example/krk'),
        lead('Croatia Airlines DBV → ZAG', '€58', 64, 'https://croatia.example/zag', { differs: ['December 26–30'] }),
      ],
      { ru: false, good: 60, queries: 12, pages: 40 }
    )
    const lines = text.split('\n')
    expect(lines[0]).toBe('Meet every condition (under 100 euro, December 26–30): 2. Cheapest first:')
    expect(lines[1]).toBe('1. Ryanair DBV → KRK — €29.79 · Sat 26 Dec 06:00 — https://ryanair.example/krk')
    expect(lines[2]).toContain('€36.99')
    expect(text).toContain('Prices for other dates:')
    expect(text).toContain('not December 26–30')
    expect(lines[lines.length - 1]).toBe('Searches: 12, pages read: 40.')
  })

  it('says first when nothing meets everything, then the closest and what they lack', () => {
    const text = offerDigest(p, [lead('kiwi.com fare', '€45', 50, 'https://kiwi.example/', { unknown: ['December 26–30'] })], { ru: true, good: 60, queries: 3, pages: 9 })
    expect(text.split('\n')[0]).toBe('Ничего не выполняет все условия (under 100 euro, December 26–30).')
    expect(text).toContain('не подтверждено: December 26–30')
    expect(text).toContain('https://kiwi.example/')
  })
})
