import { describe, expect, it } from 'vitest'
import { entryLink } from './links'

const links = [
  { url: 'https://denver.craigslist.org/search/suv', text: 'SUVs for sale' },
  { url: 'https://denver.craigslist.org/cto/d/denver-2025-toyota-rav4-hybrid-le-awd/7801.html', text: '2025 Toyota RAV4 Hybrid LE AWD (Natl) $16,950 4301 MORRISON RD DENVER CO 80219' },
  { url: 'https://denver.craigslist.org/cto/d/aurora-2019-toyota-rav4/7802.html', text: '2019 Toyota RAV4 XLE $21,600 Aurora' },
  { url: 'https://denver.craigslist.org/cto/d/denver-2019-toyota-rav4-le/7803.html', text: '2019 Toyota RAV4 LE $19,900 Denver' },
]
const list = 'https://denver.craigslist.org/search/cta?query=rav4'

describe("a list entry gets its own page from the page's links (it3: craigslist cars linked to the search page)", () => {
  it('the link whose words are the name, and its price when two fit', () => {
    expect(entryLink(links, '2025 Toyota RAV4 Hybrid LE AWD', '$16,950', list)).toContain('/7801.html')
    expect(entryLink(links, '2019 Toyota RAV4', '$19,900', list)).toContain('/7803.html')
  })
  it('none when two links fit alike, when the name is one word, or when no link names it', () => {
    expect(entryLink(links, '2019 Toyota RAV4', undefined, list)).toBeUndefined()
    expect(entryLink(links, 'Toyota', '$16,950', list)).toBeUndefined()
    expect(entryLink(links, 'Honda CR-V EX', '$18,000', list)).toBeUndefined()
    expect(entryLink(undefined, '2025 Toyota RAV4 Hybrid LE AWD', '$16,950', list)).toBeUndefined()
  })
})

describe('a card named by its description: the one with its price and place (it11 12-25, Gumtree)', () => {
  it('falls back to price and town, and only to one card', () => {
    const list = 'https://www.gumtree.com/for-sale/sports-leisure-travel/bicycles/uk/manchester/srpsearch+bikes'
    const links = [
      { url: 'https://www.gumtree.com/p/city-bikes/cheap-ladies-city-commuter-bike/15117263', text: '1/ 9 Cheap Ladies, city/commuter bike in used but fully working condition Collection only £45 Egerton, Manchester' },
      { url: 'https://www.gumtree.com/p/road-bikes/ks-cycling-road-bike/15110001', text: 'KS cycling road bike £40 Whalley Range, Manchester' },
      { url: 'https://www.gumtree.com/p/bmx/mongoose/15110002', text: 'Mongoose BMX £60 Broadheath, Manchester' },
    ]
    expect(entryLink(links, 'Ladies Reebok Paris Brand bicycle', '£45', list, 'Egerton')).toContain('/15117263')
    expect(entryLink(links, 'Mountain Bike', '£50', list, 'Old Trafford, Manchester')).toBeUndefined()
    const twice = [...links, { url: 'https://www.gumtree.com/p/x/y/15119999', text: 'Hybrid £45 Egerton, Manchester' }]
    expect(entryLink(twice, 'Ladies Reebok Paris Brand bicycle', '£45', list, 'Egerton')).toBeUndefined()
  })
})
