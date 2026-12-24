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
