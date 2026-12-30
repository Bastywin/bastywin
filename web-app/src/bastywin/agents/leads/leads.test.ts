import { describe, expect, it } from 'vitest'
import { contactsIn, emails, forOffers, mergeContacts, phones, rankEmails, socials } from './contacts'
import { leadsCsv } from './csv'
import { MemoryStore } from './memoryStore'
import { LeadRunner, LIMITS, firmLike, isPost, listOfRivals, newRun, postKey, PERSON_WORDS, sellerPage, topAskers, urlKey, type Deps } from './pipeline'
import type { Prompt } from './prompts'
import type { Hit, Profile } from './types'
import { competitorText, onlyPeopleBuyers, servesPrivatePeople, staffSegment } from './places'

describe('contacts from page text', () => {
  it('finds e-mails, also written against spam, and skips image names and placeholders', () => {
    const t = 'Write to info@bakery.de or sales [at] bakery [dot] de, mailto:Boss@Bakery.de. logo@2x.png you@example.com имя собака почта.рф'
    expect(emails(t)).toEqual(expect.arrayContaining(['info@bakery.de', 'sales@bakery.de', 'boss@bakery.de']))
    expect(emails(t).some((e) => e.includes('png') || e.includes('example.com'))).toBe(false)
    expect(emails('Write to jane.doe@uchidenver.com or e@gmail.com or you@site.com; real: lou@lerougarou.com')).toEqual(['lou@lerougarou.com'])
    // a site builder's own mailbox (it15 12-30: a bridal salon's letter went to team@tilda.cc)
    expect(emails('Сайт создан на Tilda: team@tilda.cc. Пишите нам: salon@melanietula.ru')).toEqual(['salon@melanietula.ru'])
    expect(emails('Email: filler@godaddy.com Phone: 0113 240 8404, lettings@smartpropertiesleeds.co.uk')).toEqual(['lettings@smartpropertiesleeds.co.uk'])
  })

  it('reads no address out of prose with "at" and a full stop (it12: off@once.it from "off at once. It")', () => {
    expect(emails('They sort it off at once. It saves fuss at all. He studied that year at university. His firm grew.')).toEqual([])
    expect(emails('Mail: office at leedsfix.co.uk or jobs (at) leedsfix (dot) co (dot) uk')).toEqual(expect.arrayContaining(['office@leedsfix.co.uk', 'jobs@leedsfix.co.uk']))
  })

  it('takes phone numbers only next to a phone word or with +, not years or prices', () => {
    const t = 'Tel: (030) 123 45 67. Call +7 916 555-12-34. Founded 1998-2004. Price 1 250 000 rub. Mobile 0049 171 2345678'
    const p = phones(t)
    expect(p).toEqual(expect.arrayContaining(['0301234567', '+79165551234', '+491712345678']))
    expect(p.some((x) => x.includes('1998'))).toBe(false)
    expect(p.some((x) => x.includes('1250000'))).toBe(false)
  })

  it('finds social profiles but not share buttons', () => {
    const s = socials('https://www.linkedin.com/in/jane-doe-123/ https://facebook.com/sharer/sharer.php?u=x https://t.me/bakery_ru https://vk.com/bakery https://x.com/intent/tweet')
    expect(s.map((x) => x.type)).toEqual(['linkedin', 'telegram', 'vk'])
  })

  it('a contact read on the page beats the same one from a snippet; own-domain e-mails come first', () => {
    const a = contactsIn('mail info@acme.com', 's', 'snippet')
    const merged = mergeContacts(a, contactsIn('info@acme.com webdesigner@agency.io', 'p', 'page'))
    expect(merged.find((c) => c.value === 'info@acme.com')?.confidence).toBe('page')
    expect(rankEmails(merged.reverse(), 'acme.com')[0].value).toBe('info@acme.com')
  })

  it('drops a phone number a directory cut short (it8 12-25: +795091183)', () => {
    expect(phones('Телефон: +7 950 911-83-63, +7 950 911-83')).toEqual(['+79509118363'])
    expect(phones('тел. +7 (4872) 52-03-.. показать')).toEqual([])
    // a date by the phone is no phone (it14 12-30)
    expect(phones('Телефон: 08032025, +7 846 202-00-65')).toEqual(['+78462020065'])
    expect(phones('тел. 08.03.2025')).toEqual([])
    expect(phones('тел. 8 (846) 202-00-65')).toEqual(['88462020065'])
    expect(phones('Call +44 113 496 0000 or +1 212 555 0199')).toEqual(['+441134960000', '+12125550199'])
    // it12 12-27 Minsk: document numbers beside «тел.» were a centre's phones; a plain 375… number of its length stays
    expect(phones('тел. 3737695040925, тел. 021025061125, тел. 375173738133, тел. 8 017 373-77-35')).toEqual(['375173738133', '80173737735'])
  })

  it('puts mailboxes for job seekers and robots last, and never offers to them (it8 12-25: hr@abdev.ru)', () => {
    const list = contactsIn('hr@abdev.ru noreply@abdev.ru info@abdev.ru', 'p', 'page')
    expect(rankEmails(list, 'abdev.ru').map((c) => c.value)).toEqual(['info@abdev.ru', 'hr@abdev.ru', 'noreply@abdev.ru'])
    expect(list.filter(forOffers).map((c) => c.value)).toEqual(['info@abdev.ru'])
    expect(forOffers({ ...list[0], value: 'hrustalev@abdev.ru' })).toBe(true)
  })
})

describe('private buyers and seller pages', () => {
  it('sees private buyers in the profile words, and a page full of our product words as a seller', () => {
    expect(PERSON_WORDS.test('homeowners with high energy bills')).toBe(true)
    expect(PERSON_WORDS.test('частные клиенты в Москве')).toBe(true)
    expect(PERSON_WORDS.test('dental clinics with 3+ chairs')).toBe(false)
    const words = ['solar panels', 'solar installation']
    expect(sellerPage('Solar installation Austin. Our solar panels... solar panels, solar installation done right', words)).toBe(true)
    expect(sellerPage('Custom homes in Austin, solar panels optional', words)).toBe(false)
    expect(isPost('https://www.reddit.com/r/Austin/comments/abc/solar_worth_it/')).toBe(true)
    expect(isPost('https://www.city-data.com/forum/austin/3339285-solar-worth-anyone.html')).toBe(true)
    expect(isPost('https://diysolarforum.com/threads/help-with-the-electric-bill-in-austin.100364')).toBe(true)
    expect(isPost('https://512solar.com/about')).toBe(false)
  })
})

describe('a list of businesses like ours', () => {
  it('is skipped for a salon, never for a firm that sells to firms (12-23 test: ten salon lists read for a salon)', () => {
    const salon = { sellerKinds: ['салон красоты', 'маникюр'], rivalNames: ['массаж'] } as unknown as Profile
    expect(listOfRivals('Лучшие салоны красоты Казани 2026', salon)).toBe(true)
    expect(listOfRivals('Массажные салоны Казани: рейтинг', salon)).toBe(true)
    expect(listOfRivals('Топ-10 свадебных агентств Казани', salon)).toBe(false)
    const firm = { sellerKinds: ['retirement consulting'] } as unknown as Profile
    expect(listOfRivals('Top retirement consultants in Chicago', firm)).toBe(false)
  })

  it('a business directory page that names the trade lists rivals (it8 12-25: yell.ru "ТОП ателье Перми")', () => {
    const atelier = { offer: 'ремонт и пошив одежды', sellerKinds: ['ателье по ремонту одежды'], rivalNames: ['швейная мастерская'], buyerKind: 'person', areas: ['Пермь'], segments: ['жители Мотовилихи'] } as unknown as Profile
    const ask = 'У меня ателье по ремонту одежды в Перми, в Мотовилихе.'
    expect(listOfRivals('ТОП-20 ателье Перми — рейтинг', atelier, 'https://www.yell.ru/perm/top/atele/', ask)).toBe(true)
    // not a directory: a page may still be about something else that names the trade
    expect(listOfRivals('ТОП-20 ателье Перми — рейтинг', atelier, 'https://vk.com/wall-1_2', ask)).toBe(false)
    expect(listOfRivals('Управляющие компании Перми', atelier, 'https://www.yell.ru/perm/top/uk/', ask)).toBe(false)
  })
})

describe('one forum thread', () => {
  it('gives at most two leads, the surest askers first (12-23 test: five posters of one thread filled the top five)', () => {
    const people = [
      { name: 'Дарина', intent: 'problem' },
      { name: 'Альбина', intent: 'asks' },
      { name: 'Юлия' },
      { name: 'Сергей', intent: 'considering' },
      { name: 'вавмы', intent: 'problem' },
    ]
    expect(topAskers(people, 50).map((p) => p.name)).toEqual(['Альбина', 'Сергей'])
    expect(topAskers(people.slice(0, 1), 50)).toHaveLength(1)
    expect(LIMITS.askersPerThread).toBe(2)
  })
})

describe('the run', () => {
  /** A fake web: one directory, two businesses (one a competitor), a LinkedIn profile. */
  function fakeDeps(store = new MemoryStore()) {
    let t = 0
    const pages: Record<string, string> = {
      'https://dir.example.net/bakeries': 'Top bakeries in Berlin: 1. Brot & Co, brotundco.de, Berlin 2. Kuchenhaus (no site), Berlin',
      'https://brotundco.de/': 'Brot & Co bakery Berlin. Owner Anna Schmidt.',
      'https://brotundco.de/kontakt': 'Kontakt: info@brotundco.de Tel: 030 1234567',
      'https://ovenseller.de/': 'We sell ovens to bakeries.',
      'https://flourmill.de/': 'Flourmill: stone-ground flour delivered to bakeries.',
    }
    const results: Record<string, Hit[]> = {
      default: [
        { title: 'Top bakeries Berlin', url: 'https://dir.example.net/bakeries', snippet: 'list' },
        { title: 'Oven Seller', url: 'https://ovenseller.de/', snippet: 'ovens' },
        { title: 'Anna Schmidt - Owner - Brot & Co | LinkedIn', url: 'https://de.linkedin.com/in/anna-schmidt', snippet: 'Owner of Brot & Co, Berlin' },
        { title: 'Wikipedia: Bakery', url: 'https://en.wikipedia.org/wiki/Bakery', snippet: '' },
      ],
    }
    const asked: string[] = []
    const llm = async (p: Prompt): Promise<unknown> => {
      asked.push(p.system.slice(0, 30))
      if (p.system.startsWith('You are a sales research')) {
        const offer = p.user.includes('Flourmill: stone-ground') ? 'stone-ground flour for bakeries' : ''
        return { offer, summary: 'bakeries', buyerKind: 'business', segments: ['bakeries'], roles: ['bakery owner'], triggers: [], areas: ['Berlin'], languages: ['de'], keywords: [], exclude: [] }
      }
      if (p.system.startsWith('You plan web searches')) return { queries: [{ text: 'Bäckerei Berlin neu eröffnet', angle: 'trigger' }] }
      if (p.system.startsWith('For each web search result')) {
        const lines = p.user.split('\n').filter((l) => /^\d+\. /.test(l))
        return {
          kinds: lines.map((l) => (l.includes('LinkedIn') ? 'person' : l.includes('Oven') ? 'business' : 'noise')),
          types: lines.map(() => 1),
        }
      }
      if (p.system.startsWith('The page lists')) return { entries: [{ name: 'Brot & Co', website: 'brotundco.de', location: 'Berlin' }, { name: 'Kuchenhaus', website: '', location: 'Berlin' }] }
      if (p.system.startsWith('You read one web page')) {
        if (p.user.includes('ovenseller')) return { type: 0, competitor: true, single: true, kind: 'business', name: 'Oven Seller', what: '', location: '', people: [], whyNow: '' }
        if (p.user.includes('linkedin')) return { type: 1, competitor: false, single: true, kind: 'person', name: 'Anna Schmidt', what: 'bakery owner', location: 'Berlin', people: [], whyNow: '' }
        return { type: 1, competitor: false, single: true, kind: 'business', name: 'Brot & Co', what: 'bakery', location: 'Berlin', people: [{ name: 'Anna Schmidt', role: 'Owner' }], whyNow: '' }
      }
      throw new Error('unexpected prompt ' + p.system.slice(0, 40))
    }
    const sent: string[] = []
    const deps: Deps = {
      llm,
      search: async (q, engine) => {
        sent.push(`${engine}:${q}`)
        return engine === 'bing' ? results.default.slice(0, 2) : results.default
      },
      fetch: async (url) => {
        const k = Object.keys(pages).find((p) => urlKey(p) === urlKey(url))
        if (!k) throw new Error('404')
        return { title: '', content: pages[k] }
      },
      engines: ['duckduckgo', 'bing'],
      store,
      now: () => t,
      sleep: async (ms) => {
        t += ms
      },
    }
    return { deps, store, sent, asked, tick: (ms: number) => (t += ms) }
  }

  it('goes from brief to leads with contacts, skipping competitors and encyclopedias', async () => {
    const { deps, store, sent } = fakeDeps()
    const run = newRun({ description: 'We sell flour to bakeries', area: 'Berlin', hours: 1, maxLeads: 0 }, 0)
    await store.putRun(run)
    const r = new LeadRunner(deps, run.id)
    expect((await r.makeProfile()).status).toBe('review')
    await r.start()
    const ac = new AbortController()
    // stop after the lead limit
    const s = await store.getRun(run.id)
    s!.brief.maxLeads = 2
    await store.putRun(s!)
    const done = await r.loop(ac.signal)
    expect(done.status).toBe('done')
    const leads = await store.leads(run.id)
    const names = leads.map((l) => l.name).sort()
    expect(names).toEqual(['Anna Schmidt', 'Brot & Co'])
    const bakery = leads.find((l) => l.name === 'Brot & Co')!
    expect(bakery.contacts.map((c) => c.value)).toEqual(expect.arrayContaining(['info@brotundco.de', '0301234567']))
    expect(bakery.people[0].name).toBe('Anna Schmidt')
    const anna = leads.find((l) => l.kind === 'person')!
    expect(anna.contacts[0]).toMatchObject({ type: 'linkedin', confidence: 'snippet' })
    // every engine was asked the same words; the encyclopedia was never read
    expect(sent.filter((x) => x.startsWith('duckduckgo:')).length).toBe(sent.filter((x) => x.startsWith('bing:')).length)
    expect(store.events.some((e) => e.text.includes('wikipedia'))).toBe(false)
    expect(done.stats.byEngine.duckduckgo).toBeGreaterThan(0)
    const csv = leadsCsv(leads)
    expect(csv.startsWith('﻿Fit,Name')).toBe(true)
    expect(csv).toContain('info@brotundco.de')
  })

  it('looks up a name a list gave right after the search that found the list (12-23 full run: 150 names, none looked up)', async () => {
    const { deps, store, sent } = fakeDeps()
    const run = newRun({ description: 'We sell flour to bakeries', area: 'Berlin', hours: 1, maxLeads: 0 }, 0)
    await store.putRun(run)
    const r = new LeadRunner(deps, run.id)
    await r.makeProfile()
    await r.start()
    await r.loop(new AbortController().signal)
    const searches = [...new Set(sent.filter((x) => x.startsWith('duckduckgo:')).map((x) => x.slice('duckduckgo:'.length)))]
    expect(searches.length).toBeGreaterThan(3)
    expect(searches[1]).toBe('Kuchenhaus Berlin')
  })

  it('works out the business from its website when only a link was given', async () => {
    const { deps, store } = fakeDeps()
    const run = newRun({ description: '', website: 'flourmill.de', hours: 1, maxLeads: 0 }, 0)
    await store.putRun(run)
    const made = await new LeadRunner(deps, run.id).makeProfile()
    expect(made.status).toBe('review')
    expect(made.brief.description).toBe('stone-ground flour for bakeries')
    // a link that cannot be read gives nothing true to search for: no profile is made up
    const gone = newRun({ description: '', website: 'nosuchsite.example', hours: 1, maxLeads: 0 }, 0)
    await store.putRun(gone)
    await expect(new LeadRunner(deps, gone.id).makeProfile()).rejects.toThrow(/could not read/)
  })

  it('ends at the deadline and resumes where it stopped', async () => {
    const { deps, store, tick } = fakeDeps()
    const run = newRun({ description: 'flour', hours: 1, maxLeads: 0 }, 0)
    await store.putRun(run)
    const r = new LeadRunner(deps, run.id)
    await r.makeProfile()
    await r.start()
    const ac = new AbortController()
    ac.abort()
    expect((await r.loop(ac.signal)).status).toBe('running')
    tick(2 * 3600_000)
    const done = await new LeadRunner(deps, run.id).loop(new AbortController().signal)
    expect(done).toMatchObject({ status: 'done', note: 'time' })
  })

  it('waits while the person is chatting', async () => {
    const { deps, store } = fakeDeps()
    let busyChecks = 0
    deps.busy = () => ++busyChecks < 3
    const run = newRun({ description: 'flour', hours: 1, maxLeads: 1 }, 0)
    await store.putRun(run)
    const r = new LeadRunner(deps, run.id)
    await r.makeProfile()
    await r.start()
    await r.loop(new AbortController().signal)
    expect(busyChecks).toBeGreaterThanOrEqual(3)
    expect(LIMITS.minFit).toBeLessThan(LIMITS.contactSearchFit)
  })
})

describe('a business that serves private people (task test set: a Kazan salon\'s "buyers" were salon owners)', () => {
  const salon = (segments: string[]) => ({
    offer: 'уход за лицом, маникюр, массаж',
    sellerWords: ['косметолог'],
    sellerKinds: ['салон красоты', 'маникюр'],
    summary: 'салон в Казани',
    buyerKind: 'both',
    segments,
    roles: ['владелец салона'],
    triggers: [],
    areas: ['Казань'],
    languages: ['ru'],
    keywords: ['маникюр'],
    exclude: [],
  })
  const runWith = async (answers: unknown[], description = 'У меня косметический салон в Казани: уход за лицом, маникюр, массаж. Нужно найти клиентов.') => {
    const store = new MemoryStore()
    const asked: string[] = []
    const deps: Deps = {
      llm: async (p: Prompt) => {
        asked.push(p.system)
        return answers.shift()
      },
      search: async () => [],
      fetch: async () => ({ title: '', content: '' }),
      engines: ['duckduckgo'],
      store,
      now: () => 0,
      sleep: async () => undefined,
    }
    const run = newRun({ description, hours: 1, maxLeads: 0 }, 0)
    await store.putRun(run)
    return { made: await new LeadRunner(deps, run.id).makeProfile(), asked }
  }

  it('asks again, naming the rivals, and takes the clients it then names', async () => {
    const { made, asked } = await runWith([salon(['владельцы салонов красоты']), salon(['свадебные агентства', 'фитнес-клубы'])])
    expect(asked[1]).toContain('владельцы салонов красоты')
    expect(made.profile!.segments).toEqual(expect.arrayContaining(['свадебные агентства', 'фитнес-клубы']))
    expect(made.profile!.segments).not.toContain('владельцы салонов красоты')
  })

  it('adds those who send clients when only private people are named', async () => {
    const { made } = await runWith([salon(['клиенты, ищущие услуги по уходу за лицом'])])
    expect(made.profile!.segments[0]).toBe('клиенты, ищущие услуги по уходу за лицом')
    expect(made.profile!.segments).toContain('гостиницы')
    expect(made.profile!.roles).toContain('HR-менеджер')
  })

  it('a job title beside private people does not hide that the salon serves private people (12-22 overnight soak)', async () => {
    const answer = { ...salon(['менеджер по маркетингу', 'клиенты, ищущие услуги по уходу за лицом']), roles: ['владелец салона', 'менеджер по маркетингу'], exclude: ['косметический салон', 'массаж'] }
    const { made } = await runWith([answer])
    expect(made.profile!.segments).not.toContain('менеджер по маркетингу')
    expect(made.profile!.segments[0]).toBe('клиенты, ищущие услуги по уходу за лицом')
    expect(made.profile!.segments).toContain('гостиницы')
    expect(made.profile!.roles).not.toContain('владелец салона')
    expect(made.profile!.rivalNames).toEqual(['косметический салон', 'массаж'])
  })

  it('a salon whose profile names only job titles looks for private people and those who send clients (12-23 test)', async () => {
    const answer = { ...salon(['менеджеры по маркетингу']), offer: 'Услуги по уходу за лицом, маникюру и массажу.', roles: ['владелец салона', 'маркетолог'] }
    const { made } = await runWith([answer])
    expect(made.profile!.segments[0]).toBe('клиенты, ищущие услуги по уходу за лицом, маникюру и массажу')
    expect(made.profile!.segments).toContain('свадебные и event-агентства')
    expect(made.profile!.segments).not.toContain('менеджеры по маркетингу')
    expect(made.profile!.roles).toEqual(['HR-менеджер', 'менеджер по персоналу', 'организатор свадеб'])
  })

  it("a dental clinic whose profile names only its own staff looks for patients and those who send them (12-23 test)", async () => {
    const dental = {
      ...salon(['practice owner', 'office manager']),
      offer: 'Family dental care.',
      sellerWords: ['dentist'],
      sellerKinds: ['dental clinic', 'orthodontist office', 'family dentist'],
      roles: ['practice owner', 'office manager'],
      areas: ['Austin'],
      languages: ['en'],
      keywords: ['dentist'],
      exclude: ['healthcare', 'medical services'],
    }
    const { made } = await runWith([dental], 'I run a family dental clinic in Austin, Texas. Find me new clients.')
    expect(made.profile!.segments[0]).toBe('people looking for family dental care')
    expect(made.profile!.segments).toContain('employers: staff health benefits')
    expect(made.profile!.segments).not.toContain('wedding and event agencies')
    expect(made.profile!.roles).toEqual(['HR manager', 'benefits manager', 'school principal'])
  })

  it('a salon is searched the same way whatever mix the model names (12-23 test: clinic owners, vague wishes)', async () => {
    const answer = { ...salon(['менеджеры по работе с клиентами', 'владельцы частных клиник', 'организации, ищущие партнерские услуги', 'свадебные агентства']), offer: 'Услуги по уходу за лицом, маникюру и массажу.' }
    const { made } = await runWith([answer])
    expect(made.profile!.segments.slice(0, 2)).toEqual(['клиенты, ищущие услуги по уходу за лицом, маникюру и массажу', 'свадебные агентства'])
    expect(made.profile!.segments).toContain('гостиницы')
    for (const gone of ['менеджеры по работе с клиентами', 'владельцы частных клиник', 'организации, ищущие партнерские услуги']) expect(made.profile!.segments).not.toContain(gone)
    expect(new Set(made.profile!.segments).size).toBe(made.profile!.segments.length)
  })

  it('a wholesaler or a firm that sells to firms is no business that serves private people', () => {
    const base = { ...salon(['салоны красоты']), sellerWords: [], keywords: [] } as unknown as Profile
    expect(servesPrivatePeople({ ...base, sellerKinds: ['поставщик профессиональной косметики'], offer: 'косметика оптом для салонов' })).toBe(false)
    expect(servesPrivatePeople({ ...base, sellerKinds: ['beauty supply distributor'], offer: 'salon products wholesale' })).toBe(false)
    expect(servesPrivatePeople({ ...base, buyerKind: 'business' })).toBe(false)
    expect(servesPrivatePeople({ ...base, segments: ['retirement plan administrators', 'financial advisors'], sellerKinds: ['retirement plan software', 'financial technology'], offer: '401(k) prospecting data' })).toBe(false)
    expect(servesPrivatePeople(base)).toBe(true)
    expect(servesPrivatePeople({ ...base, sellerKinds: ['dental clinic'], offer: 'family dental care', segments: ['private person', 'business'] })).toBe(true)
  })

  it('job titles, or buyers that are businesses: which profiles serve private people', () => {
    expect(staffSegment('менеджер по маркетингу')).toBe(true)
    expect(staffSegment('менеджеры по работе с клиентами')).toBe(true)
    expect(staffSegment('marketing manager')).toBe(true)
    expect(staffSegment('practice owner')).toBe(true)
    expect(staffSegment('владелец салона')).toBe(true)
    expect(staffSegment('свадебные агентства')).toBe(false)
    expect(staffSegment('financial advisors')).toBe(false)
    const p = (segments: string[]) => ({ ...salon(segments), sellerWords: [], keywords: [] }) as unknown as Profile
    expect(onlyPeopleBuyers(p(['менеджер по маркетингу', 'клиенты, ищущие маникюр']))).toBe(true)
    // job titles alone: a salon serves private people (12-23 test), a firm that sells to firms does not
    expect(onlyPeopleBuyers(p(['менеджеры по маркетингу']))).toBe(true)
    expect(onlyPeopleBuyers({ ...p(['HR managers', 'finance directors']), sellerKinds: ['retirement plan software'] })).toBe(false)
    expect(onlyPeopleBuyers(p(['свадебные агентства', 'клиенты, ищущие маникюр']))).toBe(false)
    const advisers = { ...p(['retirement plan administrators', 'financial advisors', 'human resources managers']), sellerKinds: ['retirement plan software'] }
    expect(onlyPeopleBuyers(advisers)).toBe(false)
  })

  it('a business named for what the salon does is a rival; one that only mentions it is not', () => {
    expect(competitorText('Массажный салон Playboy', ['косметический салон', 'массаж'])).toBe(true)
    expect(competitorText('Сеть салонов традиционного тайского массажа и SPA', ['массаж'])).toBe(true)
    expect(competitorText('Свадебное агентство «Лаванда»', ['косметический салон', 'массаж'])).toBe(false)
    expect(competitorText('Гостиница Ногай', ['косметический салон', 'массаж'])).toBe(false)
  })

  it('those who send clients are chosen by trade (it3: a tutor got wedding agencies and hotels; a handyman got developers)', async () => {
    // it4: the model also put "школы" among the rivals to leave out, and every school list was skipped as rivals
    const tutor = { ...salon(['клиенты, ищущие обучение английскому языку для школьников и взрослых', 'школьники']), offer: 'Репетитор английского языка', sellerWords: ['репетитор'], sellerKinds: ['репетитор английского'], keywords: ['английский для школьников'], exclude: ['школы', 'университеты', 'языковые курсы'] }
    const { made } = await runWith([tutor], 'Я репетитор английского в Краснодаре, ищу учеников')
    expect(made.profile!.segments).toEqual(expect.arrayContaining(['школы', 'детские центры и кружки']))
    expect(made.profile!.rivalNames).toEqual(['университеты', 'языковые курсы'])
    expect(listOfRivals('Школы Краснодара — 2ГИС', made.profile!)).toBe(false)
    expect(listOfRivals('Языковые курсы в Краснодаре', made.profile!)).toBe(true)
    expect(made.profile!.segments).not.toContain('свадебные и event-агентства')
    expect(made.profile!.segments).not.toContain('гостиницы')
    const handy = {
      ...salon(['физические лица, нуждающиеся в срочном ремонте', 'частные владельцы жилья']),
      offer: 'Ремонт сантехники и мелкий бытовой ремонт',
      sellerWords: ['сантехник'],
      sellerKinds: ['мастер на час', 'услуги ремонта', 'сантехнические работы'],
      roles: ['владелец квартиры', 'домохозяйка'],
      keywords: ['починка крана', 'замена смесителя'],
    }
    const h = await runWith([handy], 'Я мастер на час в Воронеже: заменю смеситель, починю кран, соберу мебель. Где найти заказчиков?')
    expect(h.made.profile!.segments[0]).toBe('клиенты, ищущие ремонт сантехники и мелкий бытовой ремонт')
    expect(h.made.profile!.segments).toEqual(expect.arrayContaining(['управляющие компании и ТСЖ', 'агентства недвижимости']))
    expect(h.made.profile!.roles).toContain('риелтор')
  })

  it('looks for those who send clients when the model names rivals twice', async () => {
    const { made } = await runWith([salon(['владельцы салонов красоты']), salon(['салоны красоты Казани'])])
    expect(made.profile!.segments).toContain('свадебные и event-агентства')
    expect(made.profile!.roles).not.toContain('владелец салона')
  })
})

describe('a link copied out of HTML is the same page (it6 12-24: one drom list read twice, once with "&amp;")', () => {
  it('keys "&amp;" as "&"', () => {
    const plain = 'https://baza.drom.ru/wheel/tire/?condition=used&sectionHeight=55&sectionWidth=205'
    expect(urlKey(plain.replace(/&/g, '&amp;'))).toBe(urlKey(plain))
  })
})

describe('a firm by its name (it8 12-25: letting agents listed as people looking for a handyman)', () => {
  it('knows company forms in both alphabets, not people', () => {
    expect(firmLike('AMALIDA Properties Ltd')).toBe(true)
    expect(firmLike('Smart Group')).toBe(true)
    expect(firmLike('ООО «УК Уют»')).toBe(true)
    expect(firmLike('Sarah from Headingley')).toBe(false)
    expect(firmLike('u/leeds_dad')).toBe(false)
    expect(firmLike('Анна Петрова')).toBe(false)
  })
})
