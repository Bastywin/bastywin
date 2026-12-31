import { describe, expect, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import type { Lead, Run } from '../agents/leads/types'
import type { Prompt } from '../agents/leads/prompts'
import { groupKey, isGroup, membersIn } from '../agents/leads/pipeline'
import { paramsB } from '../specialistPick'
import { splitBastywinCards } from './cardBlocks'
import { MemoryDraftStore } from './draftStore'
import { actionPrompt, asAction, asDetails, convoText, mergeCard, ruleAction } from './router'
import type { DraftJob } from './types'
import { channelFor, checkDraft, DraftRunner, dropSignOff, noneToWrite, writtenToSender, languageOf, leadsToWrite, repeated, SIGNATURE, withSignature, writePrompt } from './writer'
import { crc32, makeXlsx, toCsv } from './xlsx'

const lead = (over: Partial<Lead>): Lead => ({
  key: 'k',
  runId: 'r1',
  kind: 'business',
  name: 'Rougarou',
  what: 'Cajun restaurant',
  location: 'Denver, CO',
  fit: 80,
  why: 'restaurants · Denver',
  url: 'https://www.lerougarou.com/',
  contacts: [{ type: 'email', value: 'lou@lerougarou.com', source: 'https://www.lerougarou.com/', confidence: 'page' }],
  people: [{ name: 'Lou', role: 'owner' }],
  sources: [],
  query: 'q',
  foundAt: 1,
  excerpt: 'Rougarou is a Cajun kitchen in Denver. We are opening a second dining room on Larimer Street this spring and hiring 12 servers.',
  ...over,
})

describe('which message each lead gets', () => {
  it('picks the channel from the lead: e-mail, contact form, LinkedIn note, thread reply, group post', () => {
    expect(channelFor(lead({}))).toBe('email')
    expect(channelFor(lead({ contacts: [] }))).toBe('message')
    expect(channelFor(lead({ kind: 'person', url: 'https://www.linkedin.com/in/jane' }))).toBe('linkedin')
    expect(channelFor(lead({ kind: 'person', url: 'https://www.reddit.com/r/Austin/comments/abc/solar/' }))).toBe('reply')
    expect(channelFor(lead({ kind: 'group', url: 'https://www.reddit.com/r/Austin/' }))).toBe('post')
    // "only e-mails": businesses only; "posts": groups only
    expect(channelFor(lead({ kind: 'group' }), 'email')).toBeUndefined()
    expect(channelFor(lead({ kind: 'group' }), 'post')).toBe('post')
  })

  it('writes to the best leads first, within the kinds and count asked for', () => {
    const ls = [lead({ key: 'a', fit: 60 }), lead({ key: 'b', fit: 90 }), lead({ key: 'c', fit: 75, kind: 'group' })]
    expect(leadsToWrite(ls, { channel: 'auto', count: 2, kinds: [] }).map((l) => l.key)).toEqual(['b', 'c'])
    expect(leadsToWrite(ls, { channel: 'auto', count: 0, kinds: ['group'] }).map((l) => l.key)).toEqual(['c'])
  })

  it('writes in the lead\'s own language unless another was asked for', () => {
    expect(languageOf('Мы открываем второй ресторан на Тверской и ищем поставщика')).toBe('Russian')
    expect(languageOf('Wir eröffnen ein neues Restaurant und suchen für die Küche')).toBe('German')
    expect(languageOf('We are opening a second dining room and hiring servers')).toBe('English')
    expect(languageOf('Wir eröffnen', 'Spanish')).toBe('Spanish')
    // a page's scripts are no words of it (it15 12-30: read as English, a Russian letter got an English ask)
    const page = 'Агентство недвижимости "Альтера", Казань, улица Вишневского, 59 — услуги, специалисты, режим работы и отзывы клиентов ",""),fpm_attr){fpm_attr[prop]=fpm_randomString(10);var regex=new RegExp("fpm-"+prop,"g"),fpm_modul_text=fpm_modul_text.replace(regex,fpm_attr[prop])}document.head.insertAdjacentHTML("beforeend",fpm_modul_text); for (var i=0;i<this.length;i++) if (this[i] && the.value) return'
    expect(languageOf(page, '', 'Russian')).toBe('Russian')
    expect(languageOf('We clean flats after a renovation, and the price is fixed for the whole job', '', 'Russian')).toBe('English')
    // a VK page with the site's English menus around a Russian group (12-30 phone run 8): the sender's Russian
    // (the group's name first, as writePost reads it: 28% Cyrillic)
    const vk = 'Подслушано Пермь | Overheard Perm | № 4963460462 ПП/OP - это самый молодежный паблик Пермского края. 2026 | ВКонтакте Follow the community Posts Members Photos Show all Links Contacts This is the best public of the region, join us and you will see what is going on in the city. Log in Sign up Show more'
    expect(languageOf(vk, '', 'Russian')).toBe('Russian')
    expect(languageOf(vk)).toBe('English')
    // the page alone, all English: English
    expect(languageOf(vk.slice(vk.indexOf('Follow')), '', 'Russian')).toBe('English')
  })
})

describe('the message checks', () => {
  const good = {
    subject: 'your larimer street dining room',
    title: '',
    body:
      'Hi Lou,\n\nI read that Rougarou is opening a second dining room on Larimer Street this spring and hiring twelve servers. ' +
      'New teams often start in mismatched aprons for the first weeks, which guests notice more than you would think. ' +
      'We make work uniforms for Denver kitchens and can match what your current team wears, in small runs, within ten days. ' +
      'Would it help if I sent two sample aprons before the new room opens?\n\n' +
      SIGNATURE,
    hook: 'opening a second dining room on Larimer Street',
  }

  it('passes a specific, helpful, short message', () => {
    expect(checkDraft(good, lead({}), 'email')).toEqual([])
  })

  it('names what is wrong: hype, exclamation marks, placeholders, an invented opening, length', () => {
    const bad = {
      ...good,
      body: 'I hope this email finds you well! Our revolutionary uniforms are a game-changer for [Restaurant Name].',
      hook: 'award for best brunch in Colorado',
    }
    const p = checkDraft(bad, lead({}), 'email').join(' | ')
    expect(p).toMatch(/finds you well/)
    expect(p).toMatch(/hype/)
    expect(p).toMatch(/exclamation/)
    expect(p).toMatch(/placeholder/)
    expect(p).toMatch(/not in their text/)
    expect(p).toMatch(/too short/)
  })

  it('puts the signature in, or leaves the line out when there is none', () => {
    expect(withSignature(`Hello\n\n${SIGNATURE}`, 'Anna, Denver Workwear')).toBe('Hello\n\nAnna, Denver Workwear')
    expect(withSignature(`Hello\n\n${SIGNATURE}`, '')).toBe('Hello')
  })

  it('gives the model only this lead\'s facts and the sender\'s, and asks for a post when it is a group', () => {
    const p = writePrompt({ description: 'Work uniforms for restaurants' }, undefined, lead({ kind: 'group', name: 'r/Denver', members: '400K members' }), 'post', 'English', {
      channel: 'auto',
      count: 0,
      kinds: [],
    })
    expect(p.user).toContain('a group to post in: r/Denver (400K members)')
    expect(p.user).toContain('Larimer Street')
    expect(p.system).toMatch(/welcome there/)
  })
})

describe('the drafts job', () => {
  it('writes one message per lead, rewrites a bad one once, and finishes when the search has ended', async () => {
    const store = new MemoryDraftStore()
    const job: DraftJob = {
      id: 'j1', threadId: 't', runId: 'r1', createdAt: 0, status: 'writing', card: { description: 'uniforms' },
      settings: { channel: 'auto', count: 0, kinds: [] }, signature: 'Anna', written: 0,
    }
    await store.putJob(job)
    const leads = [lead({ key: 'a' }), lead({ key: 'b', name: 'Uchi', fit: 70 })]
    let calls = 0
    const llm = async (p: Prompt) => {
      calls++
      // the first answer for Uchi is bad (hype), its rewrite is good
      if (p.user.includes('Recipient: a business: Uchi') && !p.user.includes('YOUR FIRST VERSION')) {
        return { subject: 'hello', title: '', body: 'Our revolutionary uniforms!', hook: 'x' }
      }
      return {
        subject: 'your new dining room',
        title: '',
        body:
          'I read that you are opening a second dining room on Larimer Street this spring and hiring twelve servers. ' +
          'New teams often start in mismatched aprons, which guests notice. We make work uniforms for Denver kitchens ' +
          'and can match what your team wears now, in small runs. Would two sample aprons before opening help?',
        hook: 'opening a second dining room on Larimer Street',
      }
    }
    const run = { id: 'r1', status: 'done' } as Run
    const out = await new DraftRunner(
      { llm, store, run: async () => run, leads: async () => leads, now: () => 5, sleep: async () => undefined },
      'j1'
    ).loop(new AbortController().signal)
    const drafts = await store.drafts('j1')
    expect(out?.status).toBe('done')
    expect(drafts.map((d) => d.leadKey).sort()).toEqual(['a', 'b'])
    expect(calls).toBe(3)
    expect(drafts.every((d) => d.body.endsWith(SIGNATURE) && d.to === 'lou@lerougarou.com' && !d.problems)).toBe(true)
  })
})

describe('a group gets a post to its members (it7 12-25: the chat\'s drafts replied to a flamingo story on the group page)', () => {
  it('writes the post from the card, rewrites one that reads like a reply, adds how to reach the sender', async () => {
    const store = new MemoryDraftStore()
    const card = { description: 'Ателье по ремонту одежды в Мотовилихе, Пермь: подшить брюки, заменить молнию', sender: 'Наталья', company: 'Ателье «Иголка»', difference: 'мелкий ремонт делаем за день, работаем у остановки' }
    const job: DraftJob = { id: 'j2', threadId: 't', runId: 'r1', createdAt: 0, status: 'writing', card, settings: { channel: 'post', count: 1, kinds: ['group'] }, signature: 'Наталья', written: 0 }
    await store.putJob(job)
    const group = lead({ key: 'g', kind: 'group', name: 'ПОДСЛУШАНО ПЕРМЬ', url: 'https://t.me/podsluhano_perm', contacts: [], people: [], what: 'новости Перми', excerpt: 'Волонтеры обнаружили молодого фламинго' })
    const prompts: Prompt[] = []
    const llm = async (p: Prompt) => {
      prompts.push(p)
      if (!p.user.includes('YOUR FIRST VERSION')) return { title: 'Про фламинго', body: 'Вы упомянули, что волонтеры обнаружили фламинго. Я занимаюсь ремонтом одежды в Мотовилихе и могу подшить брюки. Пишите, если нужно что-то починить, с удовольствием помогу, мелкий ремонт делаем за день.' }
      // the model writes the tip only; who the sender is comes from the card (it14 12-30)
      return {
        title: 'Как продлить жизнь брюкам',
        body:
          'Если брюки стали длинными, не подворачивайте их: край быстро протирается. Подшить брюки или заменить молнию лучше сразу, ' +
          'пока ткань целая: так вещь прослужит ещё не один сезон. На примерку возьмите обувь, с которой будете носить брюки.',
      }
    }
    await new DraftRunner({ llm, store, run: async () => ({ id: 'r1', status: 'done' }) as Run, leads: async () => [group], now: () => 5, sleep: async () => undefined }, 'j2').loop(new AbortController().signal)
    const [d] = await store.drafts('j2')
    expect(prompts[0].system).toContain('post for a local online group')
    expect(prompts[0].system).not.toContain('Open with something specific from THEIR TEXT')
    expect(prompts).toHaveLength(2)
    expect(d).toMatchObject({ channel: 'post', to: 'https://t.me/podsluhano_perm', subject: 'Как продлить жизнь брюкам' })
    expect(d.body).not.toMatch(/вы упомянули|фламинго/i)
    expect(d.body).toMatch(/Пишите в личные сообщения/)
    expect(d.body).toContain('\n\nМеня зовут Наталья, Ателье «Иголка». Ателье по ремонту одежды в Мотовилихе, Пермь: подшить брюки, заменить молнию. Мелкий ремонт делаем за день, работаем у остановки.\n\n')
    expect(d.problems).toBeUndefined()
  })

  it('says why nothing was written when the kinds asked for left every lead out (12-31 phone run 16)', async () => {
    const store = new MemoryDraftStore()
    const job: DraftJob = { id: 'j4', threadId: 't', runId: 'r1', createdAt: 0, status: 'writing', card: { description: 'Маникюрный салон в Перми' }, settings: { channel: 'auto', count: 1, kinds: ['person'] }, signature: '', written: 0 }
    await store.putJob(job)
    const group = lead({ key: 'g', kind: 'group', name: 'Подслушано Пермь', url: 'https://t.me/podslushano_perm', contacts: [], people: [] })
    const llm = async () => ({ title: 'x', body: 'x' })
    const out = await new DraftRunner({ llm, store, run: async () => ({ id: 'r1', status: 'done' }) as Run, leads: async () => [group], now: () => 5, sleep: async () => undefined }, 'j4').loop(new AbortController().signal)
    expect(out).toMatchObject({ status: 'done', written: 0 })
    expect(out?.note).toBe('вы просили писать только людям, а среди найденных (1) таких нет. Скажите «напиши всем найденным», чтобы писать остальным.')
    expect(noneToWrite({ channel: 'email', count: 0, kinds: ['business'] }, 4, false)).toBe(
      'you asked to write only to companies by e-mail, and none of the 4 found fit. Say "write to all of them" to write to the others.',
    )
    expect(noneToWrite({ channel: 'auto', count: 1, kinds: [] }, 4, true)).toBeUndefined()
  })

  it('a first write cut off twice gets a steadier retry, then one without the group page text (12-30 phone run 13)', async () => {
    const store = new MemoryDraftStore()
    const card = { description: 'Ателье по ремонту одежды в Мотовилихе, Пермь', sender: 'Наталья', company: 'Ателье «Иголка»' }
    const job: DraftJob = { id: 'j3', threadId: 't', runId: 'r1', createdAt: 0, status: 'writing', card, settings: { channel: 'post', count: 1, kinds: ['group'] }, signature: 'Наталья', written: 0 }
    await store.putJob(job)
    const group = lead({ key: 'g', kind: 'group', name: 'Подслушано Пермь', url: 'https://t.me/podslushano_perm', contacts: [], people: [], what: 'новости Перми', excerpt: 'Волонтеры обнаружили молодого фламинго' })
    const prompts: Prompt[] = []
    const llm = async (p: Prompt) => {
      prompts.push(p)
      if (p.user.includes('фламинго')) throw new SyntaxError('JSON Parse error: Unexpected EOF')
      return {
        title: 'Как продлить жизнь брюкам',
        body: 'Если брюки стали длинными, не подворачивайте их: край быстро протирается. Подшить брюки лучше сразу, пока ткань целая: так вещь прослужит ещё не один сезон.',
      }
    }
    await new DraftRunner({ llm, store, run: async () => ({ id: 'r1', status: 'done' }) as Run, leads: async () => [group], now: () => 5, sleep: async () => undefined }, 'j3').loop(new AbortController().signal)
    const [d] = await store.drafts('j3')
    expect(prompts[1].maxTokens).toBeGreaterThan(prompts[0].maxTokens)
    expect(prompts[1].temperature).toBe(0.2)
    // the bare try and any rewrite after it go without the page text that broke the answer
    expect(prompts.length).toBeGreaterThanOrEqual(3)
    expect(prompts.slice(2).filter((p) => p.user.includes('фламинго'))).toEqual([])
    expect(d).toMatchObject({ channel: 'post', subject: 'Как продлить жизнь брюкам' })
    expect(d.body).toContain('Подшить брюки')
  })
})

describe('«напиши первому»: a lead that cannot be written to is not the one message asked for (12-30 phone run 9)', () => {
  it('records why, and writes to the next lead', async () => {
    const store = new MemoryDraftStore()
    const card = { description: 'Маникюрный салон в Мотовилихе, Пермь: маникюр, покрытие гель-лаком' }
    const job: DraftJob = { id: 'j3', threadId: 't', runId: 'r1', createdAt: 0, status: 'writing', card, settings: { channel: 'auto', count: 1, kinds: [] }, signature: '', written: 0 }
    await store.putJob(job)
    const first = lead({ key: 'g1', kind: 'group', fit: 80, name: 'Подслушано Пермь', url: 'https://vk.com/overheardperm59', contacts: [], people: [], what: 'новости Перми', excerpt: 'Пермь новости' })
    const second = lead({ key: 'g2', kind: 'group', fit: 70, name: 'Мамы Перми', url: 'https://t.me/mama_permi', contacts: [], people: [], what: 'чат мам Перми', excerpt: 'Пермь мамы' })
    const llm = async (p: Prompt) =>
      p.user.includes('Подслушано')
        ? { title: '', body: '' }
        : { title: 'Как сохранить маникюр дольше', body: 'Чтобы покрытие гель-лаком держалось дольше, мойте посуду в перчатках и не используйте ногти как инструмент. Наносите масло для кутикулы каждый вечер: кожа вокруг ногтей не сохнет, и маникюр выглядит аккуратно до следующего визита.' }
    await new DraftRunner({ llm, store, run: async () => ({ id: 'r1', status: 'done' }) as Run, leads: async () => [first, second], now: () => 5, sleep: async () => undefined }, 'j3').loop(new AbortController().signal)
    const drafts = await store.drafts('j3')
    expect(drafts.map((d) => [d.leadKey, Boolean(d.body)])).toEqual([['g1', false], ['g2', true]])
    expect(drafts[0].problems).toEqual(['skipped: no text'])
    expect(await store.getJob('j3')).toMatchObject({ status: 'done', written: 1 })
  })
})

describe('a person not on a thread, a business written to as if it wrote (it7 12-25)', () => {
  it('writes to a person by their own contact unless they asked in a thread', () => {
    expect(channelFor(lead({ kind: 'person', url: 'https://www.citystroy-kazan.ru/', contacts: [{ type: 'phone', value: '+78432537424', source: '', confidence: 'page' }] }))).toBe('message')
    expect(channelFor(lead({ kind: 'person', url: 'https://www.reddit.com/r/Leeds/comments/17hjv35/recommended_handyman/', contacts: [] }))).toBe('reply')
    expect(channelFor(lead({ kind: 'person', url: 'https://example.com/me' }))).toBe('email')
    expect(channelFor(lead({ kind: 'person', url: 'https://tula.ruspravochnik.com/company/vserossiyskiy-turoperator', contacts: [] }))).toBe('message')
    expect(channelFor(lead({ kind: 'person', url: 'https://www.facebook.com/groups/leedsmums/posts/123456/', contacts: [] }))).toBe('reply')
  })
  it('asks to rewrite "вы упомянули" to a business', () => {
    const d = { subject: 'уборка после ремонта', title: '', body: 'Здравствуйте. Вы упомянули, что у вас гарантия 24 месяца на работы. Мы убираем квартиры после ремонта. Подойдёт ли вам?', hook: 'гарантия 24 месяца' }
    const p = checkDraft(d, lead({ excerpt: 'Ремонт под ключ, гарантия 24 месяца' }), 'email', '')
    expect(p.some((x) => x.includes('wrote nothing to the sender'))).toBe(true)
  })
})

describe('the Sales router', () => {
  it('reads the end of the chat, cards as one line, newest kept', () => {
    const text = convoText(
      [
        { role: 'user', text: 'I sell uniforms' },
        { role: 'assistant', text: 'Starting.\n\n```bastywin-leads\nabc123\n```' },
        { role: 'user', text: 'now write emails to the top 10' },
      ],
      1000
    )
    expect(text).toContain('[lead search card]')
    expect(text.endsWith('Person: now write emails to the top 10')).toBe(true)
    expect(actionPrompt([{ role: 'user', text: 'давай' }], 'No lead search yet').user).toContain('давай')
    // a message to one business the person describes is answered in the chat, not a job for found leads
    expect(actionPrompt([], '').system).toContain('A message to one business or person the person names or describes themselves is answer')
  })

  it('keeps what was said before when a later turn is silent, and never trusts odd values', () => {
    const known = { description: 'uniforms for restaurants', area: 'Denver' }
    expect(mergeCard(known, { area: '', sender: 'Anna' })).toEqual({ description: 'uniforms for restaurants', area: 'Denver', sender: 'Anna' })
    const d = asDetails({ description: '', website: '0', hours: 500 }, known, { count: '10', channel: 'fax', kinds: ['group', 'robot'], language: 'none' })
    expect(d.card.description).toBe('uniforms for restaurants')
    expect(d.hours).toBe(72)
    // a quarter of an hour stays (12-30 phone test: «Ищи пятнадцать минут» became a day's search)
    expect(asDetails({ hours: 0.25 }, known).hours).toBe(0.25)
    expect(asDetails({ hours: 'x' }, known).hours).toBe(0)
    expect(d.card.website).toBeUndefined()
    expect(d.write).toMatchObject({ channel: 'auto', count: 10, kinds: ['group'], language: undefined })
    // a kind of lead or a way to write only when the request names it (12-31 phone run 16: «клиентов» read as people,
    // every group found left out)
    const ask = 'Напиши короткое сообщение первому из найденных клиентов.'
    expect(asDetails({}, known, { count: 1, kinds: ['person'], channel: 'email' }, ask).write).toMatchObject({ count: 1, kinds: [], channel: 'auto' })
    expect(asDetails({}, known, { kinds: ['group'], channel: 'post' }, 'Напиши пост во все найденные группы').write).toMatchObject({ kinds: ['group'], channel: 'post' })
    expect(asDetails({}, known, { kinds: ['business'], channel: 'email' }, 'email the top 10 companies').write).toMatchObject({ kinds: ['business'], channel: 'email' })
    expect(asDetails({}, known, { kinds: ['person'] }, 'Напиши только людям, не группам').write.kinds).toEqual(['person'])
    expect(asDetails({}, known, { channel: 'post' }, 'Постарайся написать коротко').write.channel).toBe('auto')
    // a language only when the request names it
    expect(asDetails({}, known, { language: 'Russian', language_words: '' }, 'напиши им сообщения').write.language).toBeUndefined()
    expect(asDetails({}, known, { language: 'Spanish', language_words: 'по-испански' }, 'напиши им по-испански').write.language).toBe('Spanish')
    expect(asDetails({}, known, { language: 'English', language_words: 'напиши им сообщения' }, 'напиши им сообщения').write.language).toBeUndefined()
    expect(asDetails({}, known, { language: 'English', language_words: 'English' }, 'now write emails to the top 10').write.language).toBeUndefined()
    expect(asDetails({}, known, { language: 'Spanish', language_words: 'Spanish' }, 'write to all of them in Spanish!').write.language).toBe('Spanish')
    // the quoted words must name the language (phone run 10 12-30: «короткое сообщение» gave English)
    const first = 'Напиши короткое сообщение первому из найденных клиентов.'
    expect(asDetails({}, known, { language: 'English', language_words: 'короткое сообщение' }, first).write.language).toBeUndefined()
    expect(asDetails({}, known, { language: 'English', language_words: 'на английском' }, 'Напиши им на английском').write.language).toBe('English')
    // a sender or firm the chat never wrote is the model's (phone run 10: sender «Person»)
    const chat = 'Найди клиентов для моего маникюрного салона в Перми в районе Мотовилиха.\n' + first
    expect(asDetails({ description: 'маникюрный салон', sender: 'Person', company: 'Салон Мотовилиха' }, known, undefined, first, chat).card).toMatchObject({ description: 'маникюрный салон', company: 'Салон Мотовилиха' })
    expect(asDetails({ description: 'маникюрный салон', sender: 'Person' }, known, undefined, first, chat).card.sender).toBeUndefined()
    expect(asDetails({ sender: 'Наталья' }, known, undefined, first, 'Меня зовут Наталья, ателье').card.sender).toBe('Наталья')
    // a placeholder kept from before goes too (phone run 11: a letter signed «Person»)
    expect(mergeCard({ description: 'маникюрный салон', sender: 'Person' }, {}).sender).toBeUndefined()
    expect(mergeCard({ description: 'маникюрный салон', sender: 'Наталья' }, {}).sender).toBe('Наталья')
    // a website only as the person wrote it, kept from before too (phone run 11: a found group's t.me link)
    expect(asDetails({ website: 'https://t.me/podsluhano_perm' }, known, undefined, first, chat).card.website).toBeUndefined()
    expect(asDetails({}, { description: 'маникюрный салон', website: 'https://t.me/podsluhano_perm' }, undefined, first, chat).card.website).toBeUndefined()
    expect(asDetails({ website: 'https://www.nails-perm.ru/' }, known, undefined, first, chat + '\nМой сайт nails-perm.ru').card.website).toBe('https://www.nails-perm.ru/')
    expect(asDetails({}, { description: 'x', website: 'https://nails-perm.ru' }, undefined, first, 'сайт: https://nails-perm.ru').card.website).toBe('https://nails-perm.ru')
    expect(asAction({ action: 'write_messages', request: 'write them emails' }).action).toBe('write_messages')
    // a plain request to write to the leads found, by code; a question about it goes to the model (phone run 12)
    expect(ruleAction('Напиши короткое сообщение первому из найденных клиентов.')).toEqual({ action: 'write_messages', request: 'Напиши короткое сообщение первому из найденных клиентов.' })
    expect(ruleAction('now write emails to the top 10')?.action).toBe('write_messages')
    expect(ruleAction('Как написать сообщение найденным клиентам?')).toBeUndefined()
    expect(ruleAction('Should I write to all of them?')).toBeUndefined()
    expect(ruleAction('Найди клиентов для салона')).toBeUndefined()
    expect(ruleAction('Я продаю униформу для отелей')).toBeUndefined()
    // a job needs the words that ask for it
    expect(asAction({ action: 'find_leads', request: '' }).action).toBe('answer')
    expect(asAction({ action: 'delete everything', request: 'x' }).action).toBe('answer')
  })
})

describe('cards in answers', () => {
  it('splits an answer into text and cards', () => {
    const segs = splitBastywinCards('Starting.\n\n```bastywin-leads\nr1abc\n```\n\nAnd:\n```bastywin-drafts\nd99xyz\n```')
    expect(segs).toEqual([
      { type: 'md', content: 'Starting.\n\n' },
      { type: 'card', kind: 'leads', id: 'r1abc' },
      { type: 'md', content: '\n\nAnd:\n' },
      { type: 'card', kind: 'drafts', id: 'd99xyz' },
    ])
  })
})

describe('exports', () => {
  it('makes a real zip for the Excel file and CSV that Excel reads', () => {
    expect(crc32(new TextEncoder().encode('123456789')).toString(16)).toBe('cbf43926')
    const x = makeXlsx([{ name: 'Leads', rows: [['Name', 'Message'], ['Ру́сский & <b>', 'line1\nline2']] }])
    expect([...x.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04])
    const text = new TextDecoder().decode(x)
    expect(text).toContain('Ру́сский &amp; &lt;b&gt;')
    expect(text).toContain('xl/worksheets/sheet1.xml')
    expect(toCsv([['a"b', 'c']])).toBe('\uFEFF"a""b","c"\r\n')
    if (process.env.XLSX_OUT) writeFileSync(process.env.XLSX_OUT, x)
  })
})

describe('groups and models', () => {
  it('knows a group page and keeps one key per group', () => {
    expect(isGroup('https://www.reddit.com/r/Austin/')).toBe(true)
    expect(isGroup('https://www.reddit.com/r/Austin/comments/abc/solar/')).toBe(false)
    expect(isGroup('https://www.facebook.com/groups/austinhomeowners/posts/123')).toBe(true)
    expect(isGroup('https://t.me/denver_restaurants')).toBe(true)
    expect(isGroup('https://www.lerougarou.com/')).toBe(false)
    expect(groupKey('https://old.reddit.com/r/Austin/top')).toBe(groupKey('https://www.reddit.com/r/austin/'))
    expect(membersIn('Austin Homeowners. 12K members · 10 posts a day')).toBe('12K members')
    expect(membersIn('Чат рестораторов, 3 400 участников')).toBe('3 400 участников')
  })

  it('reads the model size from its name', () => {
    expect(paramsB('gemma-4-e4b-abliterated')).toBe(4)
    expect(paramsB('qwen3-30b-a3b')).toBe(30)
    expect(paramsB('Llama-3.1-8B-Instruct')).toBe(8)
    expect(paramsB('mystery-model')).toBe(0)
  })
})

describe('a draft that says one thing twice (it8 12-25 bakery)', () => {
  it('finds the second saying, and leaves different sentences alone', () => {
    const mix = 'Видим, что вы указали адрес и телефоны. Я пеку торты и капкейки на заказ для праздников. Моя работа — это выпечка на заказ. Если у вас бывают клиенты, которым нужна сладость к событию, можно попробовать. Я занимаюсь выпечкой на заказ.'
    expect(repeated(mix)).toBe('Я занимаюсь выпечкой на заказ.')
    const good = 'Здравствуйте.\n\nВидим, что вы продаёте квартиры после ремонта. Мы небольшая команда: уборка после ремонта и мойка окон, чистая квартира на показе выглядит лучше.\n\nМожно ли рекомендовать нас вашим покупателям после сделки, или сделать одну пробную уборку перед показом?'
    expect(repeated(good)).toBeUndefined()
    expect(repeated('Мы хотели бы узнать, как мы можем быть полезны вашим клиентам после ремонта. Это может быть полезно для них.')).toBeUndefined()
    expect(repeated('We fix taps, doors and shelves in Leeds. Most jobs take an hour. Would a fixed price for small jobs help your tenants?')).toBeUndefined()
  })
})

describe("the model's own sign-off goes, the signature is put on once (it12 12-27 ru-cleaning-messages)", () => {
  it('drops «С уважением, Алина, Чистый дом Казань» and a bare name block', () => {
    const names = ['Алина', 'Чистый дом Казань', 'Алина']
    expect(dropSignOff('Здравствуйте.\n\nУдобно ли вам?\n\nС уважением,\nАлина, Чистый дом Казань\n\n{{signature}}', names)).toBe('Здравствуйте.\n\nУдобно ли вам?')
    expect(dropSignOff('Здравствуйте.\n\nУдобно ли вам?\n\nАлина,\nЧистый дом Казань\n\n{{signature}}', names)).toBe('Здравствуйте.\n\nУдобно ли вам?')
    expect(dropSignOff('Hello.\n\nWould a short call work?\n\nBest regards, Alina', [])).toBe('Hello.\n\nWould a short call work?')
    expect(dropSignOff('Здравствуйте.\n\nАлина из Чистый дом Казань посоветовала написать. Удобно ли вам?', names)).toBe('Здравствуйте.\n\nАлина из Чистый дом Казань посоветовала написать. Удобно ли вам?')
  })
})

describe('a card letter written to the sender (it12 12-27 ru-bakery-messages: «Марина, я увидел, что вы печете торты…»)', () => {
  it('is caught by the greeting with the sender\'s own name', () => {
    expect(writtenToSender('Марина, я увидел, что вы печете торты за два дня.', 'Марина')).toBe('Марина')
    expect(writtenToSender('Здравствуйте, Марина! Видим, что вы печёте торты.', 'Марина')).toBe('Марина')
    expect(writtenToSender('Здравствуйте, Александр. На вашем сайте указано…', 'Марина')).toBeUndefined()
    expect(writtenToSender('Марина печёт торты', '')).toBeUndefined()
  })
})

describe('a card letter that advises the recipient (it12 12-27 handyman: "you might want to review … to ensure compliance")', () => {
  it('is told to say what the sender does instead', () => {
    const d = { subject: 'licensing help', title: '', body: 'Hi Lets Live Leeds,\n\nI noticed the 9th February is the deadline for selective licensing.\n\nI can suggest that you might want to review the specific requirements of that scheme to ensure compliance.\n\nI do small home repairs in Leeds. Do you have any small jobs right now?', hook: 'selective licensing' }
    const p = checkDraft(d, lead({ excerpt: 'selective licensing deadline 9th February' }), 'email', '')
    expect(p.join(' ')).toContain('advises them')
  })
})

describe('a post in the sender\'s language unless another is asked (12-30 phone run 11: «Мамы Перми» got an English post)', () => {
  const card = { description: 'Маникюрный салон в Мотовилихе, Пермь: маникюр, покрытие гель-лаком' }
  const group = lead({ key: 'g', kind: 'group', fit: 80, name: 'Мамы Перми', url: 'https://t.me/mama_permi', contacts: [], people: [], what: '', excerpt: 'Telegram: View @mama_permi. You can view and join @mama_permi right away. If you have Telegram, you can contact the channel right away. Download Telegram' })
  it("writes a Telegram channel's post in Russian for a Russian sender, though its page is the site's English", async () => {
    const store = new MemoryDraftStore()
    const job: DraftJob = { id: 'jt', threadId: 't', runId: 'r1', createdAt: 0, status: 'writing', card, settings: { channel: 'auto', count: 1, kinds: [] }, signature: '', written: 0 }
    await store.putJob(job)
    const prompts: Prompt[] = []
    const llm = async (p: Prompt) => {
      prompts.push(p)
      return /Write in Russian/.test(p.system)
        ? { title: 'Как сохранить покрытие дольше', body: 'Чтобы гель-лак держался дольше, надевайте перчатки, когда моете посуду или убираетесь с бытовой химией. Вода и моющие средства размягчают покрытие по краям, и оно начинает отслаиваться уже через неделю.' }
        : { title: 'Keep your manicure longer', body: 'Wear gloves when you wash the dishes: water and detergents soften the coating at the edges and it starts to peel after a week.' }
    }
    await new DraftRunner({ llm, store, run: async () => ({ id: 'r1', status: 'done' }) as Run, leads: async () => [group], now: () => 5, sleep: async () => undefined }, 'jt').loop(new AbortController().signal)
    const [d] = await store.drafts('jt')
    expect(prompts[0].system).toContain('Write in Russian')
    expect(d.body).toContain('гель-лак')
    expect(d.problems?.some((x) => /skipped/.test(x))).not.toBe(true)
  })
  it('keeps an English post the person asked for', async () => {
    const store = new MemoryDraftStore()
    const job: DraftJob = { id: 'je', threadId: 't', runId: 'r1', createdAt: 0, status: 'writing', card, settings: { channel: 'auto', count: 1, kinds: [], language: 'English' }, signature: '', written: 0 }
    await store.putJob(job)
    const llm = async () => ({ title: 'Keep your manicure longer', body: 'Wear rubber gloves when you wash the dishes or clean with household chemicals: water and detergents soften the gel coating at its edges, and it starts to peel within a week. Dry your hands well after washing them.' })
    await new DraftRunner({ llm, store, run: async () => ({ id: 'r1', status: 'done' }) as Run, leads: async () => [group], now: () => 5, sleep: async () => undefined }, 'je').loop(new AbortController().signal)
    const [d] = await store.drafts('je')
    expect(d.body).toContain('rubber gloves')
  })
})
