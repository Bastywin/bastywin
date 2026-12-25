import { describe, expect, it } from 'vitest'
import { queryKey, uselessQuery } from './queries'
import type { Profile } from '../leads/types'

const base: Profile = {
  offer: '',
  sellerWords: [],
  summary: '',
  buyerKind: 'both',
  segments: [],
  roles: [],
  triggers: [],
  areas: [],
  languages: ['en'],
  keywords: [],
  exclude: [],
}
const trip: Profile = { ...base, item: 'flight', resultKind: 'offer', checks: { trip: { from: ['Dubrovnik', 'Tivat'], to: [] } } }

describe('searches worth making (owner 12-24: 84 searches, most the same one in other words)', () => {
  it('the same search with a word that changes nothing is one search', () => {
    const k = queryKey('flight Dubrovnik Tivat December 26-30 deals')
    expect(queryKey('flight Dubrovnik Tivat December 26-30 cheap')).toBe(k)
    expect(queryKey('cheap flights Dubrovnik Tivat December 26-30 comparison')).toBe(k)
    expect(queryKey('flight from Dubrovnik December 27')).not.toBe(queryKey('flight from Tivat December 27'))
    expect(queryKey('ремонт смесителя Воронеж недорого')).toBe(queryKey('ремонт смесителя Воронеж'))
  })

  it('an offer search never looks for sites about sites; two starts are never one route', () => {
    expect(uselessQuery('flight comparison sites Europe', trip)).toBeTruthy()
    expect(uselessQuery('flight search engine comparison', trip)).toBeTruthy()
    expect(uselessQuery('flight booking forums Dubrovnik Tivat advice', trip)).toBeTruthy()
    expect(uselessQuery('flight Dubrovnik Tivat', trip)).toBe('two starts as one route')
    expect(uselessQuery('flights from Dubrovnik December 27', trip)).toBeUndefined()
    expect(uselessQuery('Dubrovnik or Tivat flights December', trip)).toBeUndefined()
    expect(uselessQuery('Tivat airport departures December', trip)).toBeUndefined()
    // looking for a business, review sites and forums are good places
    expect(uselessQuery('plumber Denver review sites', { ...base, resultKind: 'business' })).toBeUndefined()
  })
})

describe('a topic on two boards at most (ru14: "ремонт сантехники Воронеж reddit / group / classifieds / группы")', () => {
  it('the board a search names is not its topic', async () => {
    const { topicKey } = await import('./queries')
    const t = topicKey('ремонт сантехники Воронеж reddit')
    for (const q of ['ремонт сантехники Воронеж group', 'ремонт сантехники Воронеж classifieds', 'ремонт сантехники Воронеж группы', 'ремонт сантехники Воронеж сообщество']) expect(topicKey(q)).toBe(t)
    expect(topicKey('сборка мебели Воронеж форум')).not.toBe(t)
  })
})

describe('no search from a block page (it2: "DDoS-Guard Samara")', () => {
  it('knows a block page\'s words', async () => {
    const { botPageQuery } = await import('./queries')
    for (const q of ['DDoS-Guard Samara', 'Just a moment... ', 'Attention Required! | Cloudflare', 'Vercel Security Checkpoint']) expect(botPageQuery(q)).toBe(true)
    expect(botPageQuery('маникюр на дому Самара')).toBe(false)
  })
})

describe('the request as a search (it4: "…до 7000 рублей. Поищи для меня в течение недели" searched every day; "б/у" searched as "б")', () => {
  it('drops what the agent is to do and for how long, keeps the thing and its conditions', async () => {
    const { requestQuery } = await import('./prompts')
    expect(requestQuery('Ищу велосипед очень дёшево: взрослый, можно б/у, в Нижнем Новгороде, до 7000 рублей. Поищи для меня в течение недели.')).toBe(
      'велосипед очень дёшево: взрослый, можно б/у, в Нижнем Новгороде, до 7000 рублей'
    )
    expect(requestQuery('Find me a used road bike in Denver under $400 and keep looking for a week')).toBe('a used road bike in Denver under $400')
    expect(requestQuery('Найди зимние шины 205/55 R16 в Казани, следи в течение 3 дней')).toBe('зимние шины 205/55 R16 в Казани')
    // a day in the request is a condition, not a watch
    expect(requestQuery('Find me tickets from Dubrovnik on days December 26th through December 30th under 100 euro')).toBe('tickets from Dubrovnik on days December 26th through December 30th under 100 euro')
  })

  it('a used thing stays used in a search built from the plan', async () => {
    const { seedQueries } = await import('./prompts')
    const p: Profile = { ...base, languages: ['ru'], item: 'велосипед', resultKind: 'offer', areas: ['Нижний Новгород'], keywords: ['б/у велосипеды', 'велосипед недорого'], must: ['б/у', 'до 7000 рублей'] }
    const qs = seedQueries(p, { description: 'Ищу велосипед, можно б/у, в Нижнем Новгороде, до 7000 рублей', hours: 1, maxLeads: 0 }).map((q) => q.text)
    expect(qs).not.toContain('б Нижний Новгород')
    expect(qs).toContain('б/у велосипеды Нижний Новгород')
  })

  it('a thing on sale is searched with its size, not among the services around it (it8 tyres 12-25)', async () => {
    const { seedQueries } = await import('./prompts')
    const { requestChecks } = await import('./conditions')
    const description = 'Нужны зимние шины 205/55 R16, комплект из 4 штук, можно б/у, в Новосибирске. Где дешевле всего?'
    const p: Profile = { ...base, languages: ['ru'], item: 'зимние шины', resultKind: 'offer', areas: ['Новосибирск'], segments: ['б/у шиномонтаж', 'магазин шин', 'avto-сервис'], keywords: ['б/у шины 205/55 R16'], checks: requestChecks(description, []) }
    const qs = seedQueries(p, { description, hours: 1, maxLeads: 0 }).map((q) => q.text)
    expect(qs).toContain('купить зимние шины 205/55 R16 Новосибирск')
    expect(qs).toContain('магазин шин Новосибирск')
    expect(qs.some((q) => /шиномонтаж|сервис/.test(q))).toBe(false)
    // a request for the service keeps it
    const fit = 'Где сделать шиномонтаж зимних шин в Новосибирске недорого?'
    expect(seedQueries({ ...p, checks: requestChecks(fit, []) }, { description: fit, hours: 1, maxLeads: 0 }).map((q) => q.text)).toContain('б/у шиномонтаж Новосибирск')
  })
})

describe('a block page is no page (it4: every 2gis.ru page came back as "DDoS-Guard" and was read as a list)', () => {
  it('knows a block page by its title, or by its words when it has nothing else', async () => {
    const { blockPage } = await import('./queries')
    expect(blockPage({ title: 'DDoS-Guard', content: 'Checking your browser before accessing 2gis.ru' })).toBe('DDoS-Guard')
    expect(blockPage({ title: 'Just a moment...', content: '' })).toBeTruthy()
    expect(blockPage({ title: '2ГИС', content: 'Проверка браузера. Подождите несколько секунд, вы будете перенаправлены. DDoS-Guard' })).toBeTruthy()
    expect(blockPage({ title: 'Ателье «Нить» — ремонт одежды в Перми', content: 'Ремонт одежды, подгонка по фигуре. '.repeat(40) })).toBeUndefined()
    // a sign-in wall in place of the list (it8 12-25: baza.drom.ru)
    expect(blockPage({ title: 'Вход на сайт или регистрация', content: 'Все города Автомобили Шины Вход с паролем Регистрация Телефон / Логин' })).toMatch(/sign-in/)
    expect(blockPage({ title: 'Sign in – Google Accounts', content: 'Email or phone. Forgot email?' })).toMatch(/sign-in/)
    expect(blockPage({ title: 'Входные двери в Перми — каталог', content: 'Двери '.repeat(50) })).toBeUndefined()
    // an article about a bot check is a page
    expect(blockPage({ title: 'Cloudflare raises prices for small sites', content: 'Cloudflare said on Tuesday that its plans will cost more. '.repeat(30) })).toBeUndefined()
  })
})
