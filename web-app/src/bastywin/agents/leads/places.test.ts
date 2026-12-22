import { describe, expect, it } from 'vitest'
import { brandWords, citiesOf, cleanProfile, isPlace, searchPlaces } from './places'
import { placeQueries, seedQueries } from './prompts'
import { firmName } from './pipeline'
import type { Brief, Profile } from './types'

const profile = (over: Partial<Profile> = {}): Profile => ({
  offer: 'AI that finds and contacts 401(k) plan sponsors',
  sellerWords: [],
  summary: '',
  buyerKind: 'business',
  segments: ['Financial advisors specializing in retirement plans', 'Retirement plan administrators'],
  roles: ['retirement plan advisor'],
  triggers: ['losing plans to bigger firms', 'want more 401kAI leads'],
  areas: ['Financial services technology', 'United States', 'Retirement industry software'],
  languages: ['en'],
  keywords: ['401kAI', '401(k) prospecting', 'plan sponsor leads'],
  exclude: [],
  ...over,
})
const brief: Brief = { description: '', website: 'https://rixtrema.net', hours: 24, maxLeads: 0 }

describe('where and what the lead search looks for (search v2, owner 12-22)', () => {
  it('keeps places, drops industries the model put among them', () => {
    expect(isPlace('United States')).toBe(true)
    expect(isPlace('Denver, CO')).toBe(true)
    expect(isPlace('Екатеринбург')).toBe(true)
    expect(isPlace('Financial services technology')).toBe(false)
    expect(isPlace('HR Technology')).toBe(false)
    expect(isPlace('Benefits Consulting')).toBe(false)
  })

  it('never searches for the business itself: its site name and product names leave the profile', () => {
    expect(brandWords(brief, profile())).toEqual(expect.arrayContaining(['rixtrema', '401kai']))
    const p = cleanProfile(profile(), brief)
    expect(p.areas).toEqual(['United States'])
    expect(p.keywords).toEqual(['401(k) prospecting', 'plan sponsor leads'])
    expect(p.triggers).toEqual(['losing plans to bigger firms'])
  })

  it('goes through a whole country city by city: three in the first searches, the next ones later', () => {
    const p = cleanProfile(profile(), brief)
    const places = searchPlaces(p, brief)
    expect(places.slice(0, 3)).toEqual(['New York, NY', 'Los Angeles, CA', 'Chicago, IL'])
    expect(places.length).toBe(citiesOf('United States')!.length)
    const seeds = seedQueries(p, brief).map((q) => q.text)
    expect(seeds).toContain('Financial advisors specializing in retirement plans Chicago, IL')
    expect(seeds).toContain('site:linkedin.com/in "retirement plan advisor" New York, NY')
    expect(seeds.some((s) => /financial services technology|401kai/i.test(s))).toBe(false)
    const later = placeQueries(p, places.slice(3, 5)).map((q) => q.text)
    expect(later).toEqual([
      'Financial advisors specializing in retirement plans Houston, TX',
      'Retirement plan administrators Houston, TX',
      'site:linkedin.com/in "retirement plan advisor" Houston, TX',
      'Financial advisors specializing in retirement plans Phoenix, AZ',
      'Retirement plan administrators Phoenix, AZ',
      'site:linkedin.com/in "retirement plan advisor" Phoenix, AZ',
    ])
  })

  it('a city the person named stays the only place', () => {
    expect(searchPlaces(profile({ areas: ['Denver, CO'] }), { ...brief, area: 'Denver, CO' })).toEqual(['Denver, CO'])
  })

  it('private buyers are looked for by their need, never the product name', () => {
    const p = cleanProfile(profile({ buyerKind: 'both' }), brief)
    const forum = seedQueries(p, brief).filter((q) => q.angle === 'forum').map((q) => q.text)
    expect(forum.length).toBeGreaterThan(0)
    expect(forum.some((s) => /401kai/i.test(s))).toBe(false)
    expect(forum[0]).toMatch(/^recommend 401\(k\) prospecting/)
  })

  it('knows one firm under different spellings', () => {
    expect(firmName('Parametric Portfolio Associates, LLC')).toBe(firmName('parametric portfolio associates'))
    expect(firmName('ООО «Ромашка»')).not.toBe('')
  })
})
