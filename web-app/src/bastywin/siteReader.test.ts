import { beforeEach, describe, expect, it } from 'vitest'
import type { FetchedPage } from '@janhq/tauri-plugin-websearch-api'
import { forgetSiteCache, innerPages, linksIn, pageWords, readSite, withLinkedPages } from './siteReader'

const site: Record<string, FetchedPage> = {
  'https://rioja.com/': {
    url: 'https://rioja.com/',
    title: 'Rioja Denver',
    content: 'Mediterranean kitchen on Larimer Square since 2004. Chef Jennifer Jasinski.',
    truncated: false,
    links: [
      { url: 'https://rioja.com/menu', text: 'Menu' },
      { url: 'https://rioja.com/about-us', text: 'Our story' },
      { url: 'https://rioja.com/blog/2025/03/new-patio-opening', text: 'New patio opening' },
      { url: 'https://rioja.com/news', text: 'News' },
    ],
  },
  'https://rioja.com/about-us': { url: 'https://rioja.com/about-us', title: 'Our story', content: 'We opened in 2004 and hire 40 people.', truncated: false },
  'https://rioja.com/menu': { url: 'https://rioja.com/menu', title: 'Menu', content: 'Handmade pasta, lamb, seasonal desserts.', truncated: false },
}

let reads: string[] = []
const read = async (url: string) => {
  reads.push(url)
  const p = site[url]
  if (!p) throw new Error('reading the page over Tor: HTTP 404')
  return p
}

beforeEach(() => {
  forgetSiteCache()
  reads = []
})

describe('links in a message', () => {
  it('finds full links and bare domains, never e-mail addresses or file names', () => {
    expect(linksIn('Write to rioja.com, and see https://www.tavernetta.com/menu. Mail anna@milehigh.com, notes in plan.md')).toEqual([
      'https://rioja.com/',
      'https://www.tavernetta.com/menu',
    ])
    expect(linksIn('Напиши письмо для салона www.krasota-spb.ru/uslugi и для кафе.рф')).toEqual([
      'https://www.krasota-spb.ru/uslugi',
      'https://xn--80akn5b.xn--p1ai/',
    ])
    expect(linksIn('no links here, version 1.2.3, e.g. this')).toEqual([])
  })

  it('picks the About page, then services or menu, never a deep blog post', () => {
    expect(innerPages(site['https://rioja.com/'].links!, 2)).toEqual(['https://rioja.com/about-us', 'https://rioja.com/menu'])
  })
})

describe('reading a site', () => {
  it('keeps what the business says, not its menu', () => {
    const t = pageWords('* [303-296-3525]\n* [Menu]\n[ [panzano logo color] ]\n#### “Chi mangia bene, vive bene”: our motto\n* [Menu]\n*Featured Event: **Restaurant Week** at Panzano\n[Make A Reservation]\nSee our [View Menu] page')
    expect(t).toBe('“Chi mangia bene, vive bene”: our motto\n*Featured Event: Restaurant Week at Panzano\nSee our View Menu page')
  })

  it('reads the home page and two more, each under its own heading, and remembers it', async () => {
    const r = await readSite('https://rioja.com/', read, { pages: 3, maxChars: 3000 })
    expect(r.pages).toEqual(['https://rioja.com/', 'https://rioja.com/about-us', 'https://rioja.com/menu'])
    expect(r.text).toContain('=== Rioja Denver (https://rioja.com/) ===\nMediterranean kitchen')
    expect(r.text).toContain('hire 40 people')
    await readSite('https://rioja.com', read, { pages: 3, maxChars: 3000 })
    expect(reads).toHaveLength(3)
  })

  it('reports a page it could not open instead of failing', async () => {
    const r = await readSite('https://gone.example.com/', read)
    expect(r.error).toMatch(/404/)
    expect(r.text).toBe('')
  })
})

describe('links in a chat', () => {
  const msgs = (texts: string[]) =>
    texts.map((text, i) => ({ role: i % 2 ? 'assistant' : 'user', parts: [{ type: 'text', text }] }))

  it('reads a new link in the latest message and sends the same text for it on later turns', async () => {
    const turn1 = await withLinkedPages(msgs(['Write an email to rioja.com about our aprons']), { canRead: true, read })
    const block = (turn1[0].parts[1] as { text: string }).text
    expect(block).toContain('Larimer Square')
    expect(block).toContain('Do not fetch them again')
    const turn2 = await withLinkedPages(msgs(['Write an email to rioja.com about our aprons', 'Subject: ...', 'make it shorter']), { canRead: false, read })
    expect((turn2[0].parts[1] as { text: string }).text).toBe(block)
    expect(turn2[2].parts).toHaveLength(1)
    expect(reads).toHaveLength(3)
  })

  it('says so when web access is off', async () => {
    const out = await withLinkedPages(msgs(['Write to tavernetta.com']), { canRead: false, read })
    expect((out[0].parts[1] as { text: string }).text).toMatch(/web access is switched off/)
    expect(reads).toHaveLength(0)
  })
})
