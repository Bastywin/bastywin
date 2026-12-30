import { describe, expect, it } from 'vitest'
import { asksGroupsOnly, brandWords, citiesOf, cleanProfile, isPlace, knownCity, namesPlace, partnerRoles, partnerSegments, privatePeopleProfile, searchPlaces, sellerOnly, vendorLead } from './places'
import { placeQueries, seedQueries } from './prompts'
import { errText, firmName } from './pipeline'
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

  it('knows the cities of the countries small businesses sell to, in Europe and beyond (owner 12-23)', () => {
    for (const [country, first] of [
      ['Netherlands', 'Amsterdam'], ['the Netherlands', 'Amsterdam'], ['Нидерланды', 'Amsterdam'], ['Austria', 'Wien'],
      ['Ireland', 'Dublin'], ['Poland', 'Warszawa'], ['Kenya', 'Nairobi'], ['Serbia', 'Beograd'], ['Казахстан', 'Алматы'],
      ['UAE', 'Dubai'], ['Грузия', 'Тбилиси'], ['Europe', 'Berlin'], ['Узбекистан', 'Ташкент'],
    ]) {
      expect(citiesOf(country)?.[0], country).toBe(first)
    }
    // the US state is not the country
    expect(citiesOf('Georgia')).toBeUndefined()
    expect(searchPlaces(profile({ areas: ['Germany', 'Netherlands'] }), { description: '' } as Brief).slice(0, 4)).toEqual(['Berlin', 'Amsterdam', 'Hamburg', 'Rotterdam'])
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

  it('a Russian salon is looked for the way people ask in Russian, and its people segment is no search (12-23 test)', () => {
    const salon = privatePeopleProfile(
      {
        offer: 'Услуги по уходу за лицом, маникюру и массажу.',
        sellerWords: [],
        sellerKinds: ['салон красоты', 'маникюр'],
        summary: '',
        buyerKind: 'both',
        segments: ['клиенты, ищущие услуги по уходу за лицом', 'свадебные агентства'],
        roles: [],
        triggers: [],
        areas: ['Казань'],
        languages: ['ru'],
        keywords: ['уход за лицом', 'маникюр'],
        exclude: [],
      } as Profile,
      true,
    )
    const ruBrief = { description: 'У меня косметический салон в Казани', area: 'Казань', hours: 1, maxLeads: 0 } as Brief
    const qs = seedQueries(salon, ruBrief)
    const texts = qs.map((q) => q.text)
    expect(texts).not.toContain('клиенты Казань')
    expect(texts).toContain('свадебные агентства Казань')
    expect(qs.filter((q) => q.angle === 'forum').map((q) => q.text).slice(0, 3)).toEqual([
      'посоветуйте салон красоты Казань',
      'ищу салон красоты Казань отзывы',
      'салон красоты Казань форум',
    ])
    expect(texts.some((t) => /reddit|recommend|looking for|facebook/i.test(t))).toBe(false)
    expect(placeQueries(salon, ['Набережные Челны']).map((q) => q.text)).toContain('посоветуйте салон красоты Набережные Челны')
  })

  it('knows one firm under different spellings', () => {
    expect(firmName('Parametric Portfolio Associates, LLC')).toBe(firmName('parametric portfolio associates'))
    expect(firmName('ООО «Ромашка»')).not.toBe('')
  })

  it('drops seller words the buyers also use (12-22: advisers skipped as competitors)', () => {
    const p = profile({ sellerWords: ['401kai', 'retirement plans', 'form 5500', 'executive contacts', 'plan sponsors'] })
    // "retirement plans" is in a buyer segment, "plan sponsors" in a keyword ("plan sponsor leads")
    expect(sellerOnly(p, ['401kai'])).toEqual(['401kai', 'form 5500', 'executive contacts'])
    expect(sellerOnly(p)).toEqual(['form 5500', 'executive contacts'])
    expect(cleanProfile(p, brief).sellerWords).toEqual(['401kai', 'form 5500', 'executive contacts'])
    // a uniform maker's seller words share nothing with restaurants: all kept
    const u = profile({ sellerWords: ['uniform supplier', 'workwear'], segments: ['restaurants', 'hotels'], roles: ['general manager'], keywords: ['staff clothing'], triggers: [] })
    expect(sellerOnly(u)).toEqual(['uniform supplier', 'workwear'])
  })

  it('tells software vendors from buyers (12-22: Zendesk, PensionPro kept as leads)', () => {
    const p = profile()
    expect(vendorLead('Zendesk AI-Powered Customer Service Platform', p)).toBe(true)
    expect(vendorLead('PensionPro Retirement plan administration software', p)).toBe(true)
    expect(vendorLead('Schwab Retirement Technologies Platform for recordkeeping', p)).toBe(true)
    expect(vendorLead('Cortburg Retirement Advisors full-service, boutique financial planning firm', p)).toBe(false)
    expect(vendorLead('Lincoln National Life Insurance Company Insurance company', p)).toBe(true)
    expect(vendorLead('Cigna Health and Life Insurance Company Life insurer', p)).toBe(true)
    expect(vendorLead('Smith Financial Group retirement planning, life insurance and annuities for families', p)).toBe(false)
    expect(vendorLead('WPAS, Inc. third party administration (TPA) firm', p)).toBe(false)
    expect(vendorLead('Retirement Solutions Group wealth management', p)).toBe(false)
    expect(vendorLead('ООО Ромашка платформа для бухгалтеров', p)).toBe(true)
    // when the buyers ARE software firms, a software firm is a buyer
    expect(vendorLead('Acme SaaS platform for clinics', profile({ segments: ['B2B software companies'], roles: ['CTO'] }))).toBe(false)
  })

  it('writes page-reader errors as words, not [object Object]', () => {
    expect(errText(new Error('timed out'))).toBe('timed out')
    expect(errText('blocked')).toBe('blocked')
    expect(errText({ message: 'HTTP 403' })).toBe('HTTP 403')
    expect(errText({ code: 7 })).toBe('{"code":7}')
  })
})


describe("a beauty master's partners (it6 12-24: a home manicurist got 'компании: подарки и льготы сотрудникам' and a metrology firm)", () => {
  it('are those whose clients get ready for a day out, never employers', () => {
    const seg = partnerSegments(true, false, 'маникюр на дому, мастер маникюра')
    expect(seg).toContain('фотостудии')
    expect(seg.join(' ')).not.toMatch(/сотрудник/)
    expect(partnerRoles(true, false, 'мастер маникюра').join(' ')).not.toMatch(/HR/)
    expect(partnerSegments(false, false, 'lash extensions and brows')).toContain('photo studios')
    // a tutor's and a salon's stay their own
    expect(partnerSegments(true, false, 'репетитор по английскому')).toContain('школы')
    expect(partnerSegments(true, false, 'салон красоты')).toContain('компании: подарки и льготы сотрудникам')
  })
})

describe('the trade the request names for itself (it8 12-25: a handyman searched as a firm that sells to firms)', () => {
  it('is read off its own sentence when it serves private people', async () => {
    const { peopleTrade } = await import('./places')
    expect(peopleTrade("I'm a handyman in Leeds, UK: small repairs, flat-pack furniture assembly")).toBe('handyman')
    expect(peopleTrade('Я мастер маникюра, принимаю на дому в Самаре')).toBe('мастер маникюра')
    expect(peopleTrade('У нас небольшая клининговая компания в Казани, три человека')).toBe('небольшая клининговая компания')
    expect(peopleTrade('We are a wholesale supplier of nail polish in Texas')).toBeUndefined()
    expect(peopleTrade('Find buyers for our retirement plan software')).toBeUndefined()
  })
})

describe('groups asked for, no partners (it9 12-25: an atelier\'s district groups search spent 8 of 19 searches on shops)', () => {
  it('keeps the clients and their groups, drops the businesses', () => {
    const atelier = profile({ offer: 'ремонт одежды', buyerKind: 'people', segments: ['клиенты, ищущие ремонт одежды по индивидуальным заказам', 'маленькие магазины одежды', 'свадебные салоны', 'театры и танцевальные студии'], areas: ['Пермь'] })
    const ask = 'У меня ателье по ремонту одежды в Перми, в Мотовилихе. Хочу найти клиентов в своём районе: найди местные группы и чаты района во ВКонтакте и Telegram, где можно рассказать об ателье, и напиши пост для каждой.'
    expect(cleanProfile(atelier, { ...brief, description: ask }).segments).toEqual(['клиенты, ищущие ремонт одежды по индивидуальным заказам'])
    const tutor = profile({ offer: 'английский', buyerKind: 'people', segments: ['клиенты, ищущие занятия английским для школьников', 'школы', 'детские сады', 'родительские сообщества района'], areas: ['Ростов-на-Дону'] })
    const ask2 = 'Я репетитор по английскому для детей в Ростове-на-Дону. Хочу найти клиентов через местные группы: найди группы ВКонтакте и чаты в Telegram для родителей школьников и напиши пост для каждой, без навязчивой рекламы.'
    expect(cleanProfile(tutor, { ...brief, description: ask2 }).segments).toEqual(['клиенты, ищущие занятия английским для школьников', 'родительские сообщества района'])
    // the businesses added for a private-people trade are left out too
    expect(asksGroupsOnly(ask2)).toBe(true)
    const people = privatePeopleProfile({ ...tutor, segments: ['клиенты, ищущие занятия английским для школьников', 'родительские сообщества района'] }, true, ask2)
    expect(people.segments).toEqual(['клиенты, ищущие занятия английским для школьников', 'родительские сообщества района'])
    expect(people.roles).toEqual([])
    expect(privatePeopleProfile(tutor, true, '').segments.length).toBeGreaterThan(2)
    // a tutor of school pupils: the added partner kinds carry no kindergartens (it9 12-25)
    const pupils = privatePeopleProfile(tutor, true, 'Я репетитор по английскому в Краснодаре: школьники 5–11 классов и взрослые. Нужны новые ученики — найди клиентов.')
    expect(pupils.segments.some((s) => /детск\S* сад/i.test(s))).toBe(false)
    expect(privatePeopleProfile(tutor, true, 'Английский для малышей и школьников в Краснодаре').segments.length).toBeGreaterThan(1)
    // partners asked too: they stay
    expect(cleanProfile(atelier, { ...brief, description: `${ask} И найди партнёров, которые могут присылать клиентов.` }).segments).toContain('свадебные салоны')
  })
})

describe('a school pupils\' service has no preschool partners (it14 12-30 ru-math-tutor-minsk)', () => {
  it('knows a place for small children and a service for school pupils', async () => {
    const { preschoolPlace, schoolPupilsOnly } = await import('./places')
    expect(schoolPupilsOnly('Я репетитор по математике в Минске. Найди мне учеников.')).toBe(true)
    expect(schoolPupilsOnly('Занятия для малышей 3-5 лет и школьников')).toBe(false)
    expect(preschoolPlace('Дошкольный центр развития ребёнка № 91 г. Минска')).toBe(true)
    expect(preschoolPlace('Детский центр развития «БЭБИУМ»')).toBe(true)
    expect(preschoolPlace('Центр раннего развития «Умка»')).toBe(true)
    expect(preschoolPlace('Средняя школа № 226 г. Минска')).toBe(false)
    expect(preschoolPlace('Центр дополнительного образования «Перемена»')).toBe(false)
  })
})

describe('another town that shares the district name (it15 12-30 ru-nails-clients)', () => {
  it('names the other city in the title, never the asked town', () => {
    const title = 'Маникюр Педикюр Красноярск Кировский район — Обсуждаемые темы | OK.RU'
    expect(knownCity(title)).toBe('Красноярск')
    expect(namesPlace(title, 'Самара')).toBe(false)
    expect(knownCity('Подслушано Кировский район Самара')).toBe('Самара')
    expect(namesPlace('Подслушано Кировский район Самары', 'Самара')).toBe(true)
  })
})
