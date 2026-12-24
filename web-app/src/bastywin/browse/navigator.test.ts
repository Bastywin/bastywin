import { describe, expect, it } from 'vitest'
import { addressIn, contactsAnswer, searchFields, siteContacts } from './navigator'
import { FixtureEngine, fixtureClock } from './__tests__/fixtureEngine'
import { Trace } from './trace'
import type { BrowseDeps } from './engine'
import type { SnapField } from './types'

/** Contacts pages read 2026-12-24 (belavia.by, 21vek.by) through the RU server. */
const deps = (engine: FixtureEngine): BrowseDeps => ({ engine, trace: new Trace(), interactive: false, routes: { first: async () => 'direct', afterTor: async () => false }, ...fixtureClock() })

describe('navigator: a site without a recipe', () => {
  it('finds the contacts page from the home page and reads phones, e-mails, messengers and the address', async () => {
    const engine = new FixtureEngine([
      { match: (u) => u === 'https://belavia.by/', file: 'belavia-home.html' },
      { match: (u) => u === 'https://belavia.by/kontakty/', file: 'belavia-contacts.html' },
    ])
    const r = await siteContacts(deps(engine), 'https://belavia.by/')
    expect(r.page).toBe('https://belavia.by/kontakty/')
    const has = (type: string, value: string) => r.contacts.some((c) => c.type === type && c.value === value)
    expect(has('email', 'support@belavia.by')).toBe(true)
    expect(has('email', 'info@belavia.by')).toBe(true)
    expect(has('phone', '+375172202555')).toBe(true)
    expect(has('telegram', 'https://t.me/belavia_official')).toBe(true)
    expect(r.address).toBe('улица Немига, 14А')
    // no glued numbers ("+375172202555106") and no product numbers from other links
    expect(r.contacts.filter((c) => c.type === 'phone').every((c) => c.value.replace(/\D/g, '').length <= 13)).toBe(true)
    const text = contactsAnswer(r, 'ru')
    expect(text).toMatch(/^\*\*belavia\.by\*\* — контакты со страницы \[https:\/\/belavia\.by\/kontakty\/\]/)
    // the airline's own e-mails before its agents abroad
    expect(text.indexOf('support@belavia.by')).toBeLessThan(text.indexOf('@mail.ru') === -1 ? Infinity : text.indexOf('@mail.ru'))
    expect(text).toContain('- Адрес: улица Немига, 14А')
  })

  it('reads a contacts page given directly, and notes the reviews page', async () => {
    const engine = new FixtureEngine([{ match: (u) => u.startsWith('https://www.21vek.by/services/contacts.html'), file: '21vek-contacts.html' }])
    const r = await siteContacts(deps(engine), 'https://www.21vek.by/services/contacts.html')
    const phones = r.contacts.filter((c) => c.type === 'phone').map((c) => c.value)
    expect(phones).toEqual(['+375293021021', '+375173021021', '+375333021021', '+375255021021'])
    expect(r.contacts.some((c) => c.type === 'email' && c.value === 'info@21vek.by')).toBe(true)
    expect(r.reviews).toBe('https://www.21vek.by/services/reviews.html')
    expect(contactsAnswer(r, 'en')).toContain('- Reviews: [https://www.21vek.by/services/reviews.html]')
  })

  it('knows a search box and a street address', () => {
    const f = (o: Partial<SnapField>): SnapField => ({ id: 1, tag: 'input', type: 'text', name: '', label: '', value: '', ...o }) as SnapField
    expect(searchFields([f({ id: 1, name: 'email', label: 'E-mail' }), f({ id: 2, name: 'q', label: 'Поиск по сайту' })]).map((x) => x.id)).toEqual([2])
    expect(addressIn('Наш адрес: г. Минск, ул. Притыцкого, 156, офис 3')).toBe('г. Минск, ул. Притыцкого, 156, офис 3')
    expect(addressIn('помещения площадью от 50 до 80 м2')).toBeUndefined()
  })
})
