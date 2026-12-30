import { describe, expect, it } from 'vitest'
import { MemoryStore } from '../agents/leads/memoryStore'
import { newRun } from '../agents/leads/pipeline'
import type { Prompt } from '../agents/leads/prompts'
import type { Lead } from '../agents/leads/types'
import { askedWriting, checkLetter, teamVoice, voiceNote, writeTaskMessages } from './taskMessages'
import { GENDERED, checkPost, foreignWords, offerTwice, postPrompt, senderAsOther, senderNames, wrongPerson } from './posts'

describe('messages a task asks for', () => {
  it('knows when messages or posts are asked for, and how many', () => {
    expect(askedWriting('найди 4 потенциальных клиента для моей студии и напиши каждому сообщение')).toEqual({ kind: 'message', count: 4 })
    expect(askedWriting('Найди клиентов и напиши им')).toEqual({ kind: 'message' })
    expect(askedWriting('составь пять писем владельцам студий йоги')).toEqual({ kind: 'email', count: 5 })
    expect(askedWriting('find yoga groups and write 3 posts for them')).toEqual({ kind: 'post', count: 3 })
    expect(askedWriting('Find 6 piano teachers and draft a message to each')).toEqual({ kind: 'message', count: 6 })
    expect(askedWriting('найди настройщика пианино в Брно')).toBeUndefined()
    expect(askedWriting('напиши, сколько стоит настройка')).toBeUndefined()
  })

  it('writes the asked number, best opened pages first, each from that page', async () => {
    const store = new MemoryStore()
    const run = newRun({ description: 'У меня студия звукозаписи. Найди клиентов и напиши 2 сообщения', hours: 0.5, maxLeads: 0 }, 0)
    await store.putRun(run)
    const mk = (key: string, fit: number, evidence: Lead['evidence']): Lead => ({
      key,
      runId: run.id,
      kind: 'business',
      name: key,
      what: 'школа музыки',
      location: 'Брно',
      fit,
      why: '',
      url: `https://${key}/`,
      contacts: [{ type: 'email', value: `info@${key}`, source: `https://${key}/`, confidence: 'page' }],
      people: [],
      sources: [`https://${key}/`],
      query: 'q',
      foundAt: 0,
      evidence,
      excerpt: `${key} snippet`,
    })
    for (const l of [mk('snippet.example', 90, 'snippet'), mk('opened.example', 70, 'page'), mk('second.example', 60, 'page')]) await store.putLead(l)
    const seen: string[] = []
    const llm = async (p: Prompt) => {
      const page = /THEIR TEXT \(([^)]*)\):\n([^\n]*)/.exec(p.user)
      seen.push(page?.[2] ?? '')
      return {
        subject: 'запись для учеников',
        title: '',
        body: `Добрый день. Прочитал на вашей странице про отчётные концерты учеников. Мы записываем такие концерты в студии и сводим запись за неделю, ученикам остаётся память, родителям файл. Если вам это интересно, могу рассказать, как это проходит у других школ. Удобно ли созвониться на этой неделе?`,
        hook: 'отчётные концерты учеников',
      }
    }
    const pages: Record<string, string> = { 'https://opened.example/': 'opened.example: отчётные концерты учеников каждый май', 'https://second.example/': 'second.example: отчётные концерты учеников и летний лагерь' }
    const lines: string[] = []
    const n = await writeTaskMessages({ llm, now: () => 0, page: (u) => pages[u] }, run, store, askedWriting(run.brief.description)!, (l) => lines.push(l))
    expect(n).toBe(2)
    const leads = await store.leads(run.id)
    expect(leads.filter((l) => l.message).map((l) => l.key).sort()).toEqual(['opened.example', 'second.example'])
    expect(seen.every((s) => s.includes('отчётные концерты'))).toBe(true)
    const m = leads.find((l) => l.key === 'opened.example')!.message!
    expect(m).toMatchObject({ channel: 'email', to: 'info@opened.example', hook: 'отчётные концерты учеников' })
    expect(m.body).not.toContain('{{signature}}')
    expect(lines.at(-1)).toBe('messages written: 2 of 2 asked')
  })

  it('a purchase or service search writes an inquiry from the page, in the person\'s language', async () => {
    const store = new MemoryStore()
    const run = newRun({ description: 'найди 1 настройщика пианино в Брно и напиши ему, свободен ли он 27 декабря', hours: 0.5, maxLeads: 0, mode: 'find' }, 0)
    await store.putRun(run)
    await store.putLead({ key: 'tuning.example', runId: run.id, kind: 'business', name: 'Камертон', what: 'настройка пианино', location: 'Брно', fit: 80, why: '', url: 'https://tuning.example/', contacts: [{ type: 'phone', value: '+420601234567', source: 'x', confidence: 'page' }], people: [], sources: [], query: 'q', foundAt: 0, evidence: 'page' })
    const prompts: Prompt[] = []
    const llm = async (p: Prompt) => {
      prompts.push(p)
      return { subject: 'настройка 27 декабря', body: 'Здравствуйте. На вашей странице написано, что мастер выезжает на дом в день обращения, а настройка пианино стоит 60 €. Свободен ли мастер 27 декабря в Брно, и сколько будет стоить настройка старого пианино?', hook: 'выезд мастера на дом в день обращения' }
    }
    await writeTaskMessages({ llm, now: () => 0, page: () => 'Выезд мастера на дом в день обращения. Настройка пианино — 60 €' }, run, store, askedWriting(run.brief.description)!, () => undefined)
    expect(prompts[0].system).toContain('Write in Russian')
    expect(prompts[0].user).toContain('THE REQUEST: найди 1 настройщика')
    expect(prompts[0].user).toContain('Выезд мастера на дом')
    const lead = (await store.leads(run.id))[0]
    expect(lead.message).toMatchObject({ channel: 'message', to: '+420601234567' })
  })
})

const TUTOR = 'Я репетитор по английскому для детей в Ростове-на-Дону. Хочу найти клиентов через местные группы: найди группы ВКонтакте и чаты в Telegram для родителей школьников и напиши пост для каждой, без навязчивой рекламы.'
const ATELIER = 'У меня ателье по ремонту одежды в Перми, в Мотовилихе. Хочу найти клиентов в своём районе: найди местные группы и чаты района во ВКонтакте и Telegram, где можно рассказать об ателье, и напиши пост для каждой.'
const CLEANING = 'У нас небольшая клининговая компания в Казани, три человека: генеральная уборка квартир, уборка после ремонта, мойка окон. Найди заказчиков и подготовь им письма.'

describe('posts and letters say only what the person gave (it4 12-24: «ателье «Иголка»», «Я Ольга», «Алина / Чистый дом Казань»)', () => {
  it("the sender's own words, without what the agent is asked to do", async () => {
    const { senderText } = await import('./taskMessages')
    expect(senderText(TUTOR)).toBe('Я репетитор по английскому для детей в Ростове-на-Дону.')
    expect(senderText(ATELIER)).toBe('У меня ателье по ремонту одежды в Перми, в Мотовилихе.')
    expect(senderText(CLEANING)).toBe('У нас небольшая клининговая компания в Казани, три человека: генеральная уборка квартир, уборка после ремонта, мойка окон.')
  })

  it('finds invented names, and not the ones given', async () => {
    const { inventedNames } = await import('./taskMessages')
    const known = `${ATELIER}\nПодслушано Мотовилиха`
    expect(inventedNames('Если нужно срочно, в ателье «Иголка» это делается за день. Я Наталья, и я занимаюсь ремонтом одежды.', known).sort()).toEqual(['«Иголка»', 'Наталья'])
    expect(inventedNames('Я Ольга, и я помогаю в изучении английского языка детям.', TUTOR)).toEqual(['Ольга'])
    const altera = 'Altera — агентство недвижимости в Казани. Продажа и аренда квартир. info@alteraestate.ru'
    expect(inventedNames('Здравствуйте, Алина. Мы делаем уборку после ремонта.\n\nС уважением,\nАлина\nЧистый дом Казань', CLEANING, altera).sort()).toEqual(['Алина', 'Чистый дом Казань'])
    // given names, a post's own last line, placeholders, "Я помогаю" are fine
    expect(inventedNames('Здравствуйте, Андрей. Видел, что вы продаёте квартиры после ремонта.', CLEANING, 'Андрей Петров, директор агентства')).toEqual([])
    expect(inventedNames('Я помогаю школьникам с английским.\nПишите в личные сообщения', TUTOR)).toEqual([])
    expect(inventedNames('Меня зовут [имя], телефон [телефон]. Об этом писали в «Подслушано Мотовилиха».', known)).toEqual([])
  })

  it('a post opens with a tip from the trade, names no gender, has no greeting for a title (it6 12-24)', async () => {
    const { checkPost } = await import('./taskMessages')
    const g = { name: 'Барахолка Ростов-на-Дону', location: 'Ростов-на-Дону' } as Lead
    const sender = 'Я репетитор по английскому для детей в Ростове-на-Дону.'
    const heating = 'Как правило, в осенне-зимний период важно следить за отоплением и утеплением окон, чтобы избежать лишних затрат. Я репетитор по английскому языку для детей в Ростове-на-Дону. Я помогаю детям осваивать английский язык в игровой и интересной форме, без зубрёжки и скучных правил. Если появятся вопросы по подготовке к школьным контрольным, буду рад помочь.'
    const p = checkPost({ title: 'Добро пожаловать в группу', body: heating }, sender, g).join(' | ')
    expect(p).toContain("not about the sender's trade")
    expect(p).toContain('the title is a greeting')
    expect(p).toContain("sender's gender")
    const good = 'Совет родителям: десять минут английских мультфильмов в день помогают ребёнку привыкнуть к звучанию языка, а новые слова лучше повторять вслух вечером. Я репетитор по английскому для детей в Ростове-на-Дону, занимаюсь с младшими и средними школьниками, на занятиях много разговора и игр. Если хотите попробовать, с удовольствием помогу подобрать удобное время.'
    expect(checkPost({ title: 'Английский дома: простой совет', body: good }, sender, g)).toEqual([])
  })

  it('a post is to the members, not a reply', async () => {
    const { checkPost } = await import('./taskMessages')
    const g = { name: 'Подслушано Ростов-на-Дону', location: 'Ростов-на-Дону' } as Lead
    const body = 'Вы упомянули новости о ремонте уличного освещения на улице Бориса Слюсаря. ' + 'Я помогаю детям с английским языком, занятия проходят в игре и без зубрёжки. '.repeat(4)
    expect(checkPost({ title: 'Английский для детей', body }, 'Я репетитор по английскому', g).join(' ')).toContain('reply')
  })

  it('asked for posts, every group one can post in gets one, schools none; an invented name is rewritten, then dropped', async () => {
    const store = new MemoryStore()
    const run = newRun({ description: TUTOR, hours: 0.5, maxLeads: 0 }, 0)
    await store.putRun(run)
    const lead = (key: string, kind: Lead['kind'], fit: number, url: string, evidence: Lead['evidence']): Lead => ({ key, runId: run.id, kind, name: key, what: '', location: 'Ростов-на-Дону', fit, why: '', url, contacts: [], people: [], sources: [url], query: 'q', foundAt: 0, evidence })
    for (const l of [
      lead('Школа №86', 'business', 67, 'https://school86.example/', 'page'),
      lead('Детский сад Капитошка', 'business', 67, 'https://kapitoshka.example/', 'page'),
      lead('МамаЧат | Ростов-на-Дону', 'group', 59, 'https://t.me/mamachat_rnd', 'opened'),
      lead('Подслушано Ростов-на-Дону', 'group', 59, 'https://t.me/s/rostov0/', 'opened'),
      lead('Мамы Ростова На Дону', 'group', 59, 'https://t.me/rostovnadonu_mama', 'opened'),
      lead('Telegram: Launch @rostov_bot', 'group', 59, 'https://t.me/rostov_bot', 'opened'),
    ])
      await store.putLead(l)
    // the model writes the tip only; who the sender is comes from the request (it14 12-30)
    const clean = 'Совет родителям: десять минут английских мультфильмов в день помогают ребёнку привыкнуть к звучанию языка. Смотрите вместе и повторяйте за героями пару фраз, чтобы английские слова звучали дома, а не только на уроке. Так ребёнок быстрее начинает понимать речь на слух.'
    const clean2 = 'Новые английские слова ребёнок лучше запомнит, если вечером называть ими предметы на кухне, по пять слов в день. Повторяйте их на следующий день в игре: кто первым назовёт чашку или ложку по-английски. Через неделю таких слов наберётся тридцать, и все они будут знакомыми.'
    const prompts: Prompt[] = []
    const llm = async (p: Prompt) => {
      prompts.push(p)
      const group = /THE GROUP: ([^\n(,]+)/.exec(p.user)?.[1]?.trim() ?? ''
      const rewrite = p.user.includes('YOUR FIRST VERSION')
      if (group.startsWith('Мамы')) return { title: 'Английский для детей', body: `${clean} Я Ольга.` }
      if (group.startsWith('МамаЧат') && !rewrite) return { title: 'Английский для детей', body: `Я Ольга. ${clean}` }
      // told the tips other groups got, it gives another (it12 12-27)
      if (p.user.includes('Posts for other groups')) return { title: 'Английский для детей', body: clean2 }
      return { title: 'Английский для детей', body: clean }
    }
    const lines: string[] = []
    const n = await writeTaskMessages({ llm, now: () => 0 }, run, store, askedWriting(TUTOR)!, (l) => lines.push(l))
    const leads = await store.leads(run.id)
    const msg = (k: string) => leads.find((l) => l.key === k)?.message
    expect(n).toBe(2)
    expect(msg('МамаЧат | Ростов-на-Дону')).toMatchObject({ channel: 'post', to: 'https://t.me/mamachat_rnd', subject: 'Английский для детей' })
    expect(msg('МамаЧат | Ростов-на-Дону')!.body).not.toContain('Ольга')
    expect(msg('Подслушано Ростов-на-Дону')?.channel).toBe('post')
    // the way to reach the sender is written by code (it6: "связаться со мной по адресу [имя]")
    expect(msg('Подслушано Ростов-на-Дону')!.body).toMatch(/\n\nПишите в личные сообщения или звоните: \[телефон\]\.$/)
    expect(msg('Подслушано Ростов-на-Дону')!.problems, JSON.stringify(msg('Подслушано Ростов-на-Дону'))).toBeUndefined()
    expect(msg('Мамы Ростова На Дону')).toBeUndefined()
    expect(msg('Школа №86')).toBeUndefined()
    expect(msg('Telegram: Launch @rostov_bot')).toBeUndefined()
    expect(lines, lines.join(' | ')).toContain('post to Мамы Ростова На Дону not kept: it kept inventing names')
    const first = prompts[0]
    expect(first.system).toContain('You write the useful part of a post for a local online group')
    expect(first.user).toContain('ABOUT THE SENDER: Я репетитор по английскому для детей в Ростове-на-Дону.')
    // who the sender is: their own words, once, before the way to reach them
    expect(msg('Подслушано Ростов-на-Дону')!.body).toContain('\n\nЯ репетитор по английскому для детей в Ростове-на-Дону.\n\nПишите')
    expect(first.user).not.toContain('найди группы')
  })

  it('one organisation gets one message; a business group gets no post (it6 12-24: three letters to Этажи, a post to a wedding salon)', async () => {
    const { orgKey } = await import('./taskMessages')
    const k = (n: string) => orgKey(n, ['Казань'])
    expect(k('Этажи | Недвижимость')).toBe(k('ООО "ЭТАЖИ - Казань"'))
    expect(k('Этажи')).toBe(k('ООО "ЭТАЖИ - Казань"'))
    expect(k('Школа №3 Ростов-на-Дону')).not.toBe(k('Школа №86'))
    expect(k('SKYROOM')).not.toBe(k('Этажи'))
  })

  it('a team writes «мы», a letter is no reply, a partner letter ends with the ask (it6 12-24, Kazan cleaning)', async () => {
    const { checkLetter, shortName } = await import('./taskMessages')
    const team = 'У нас небольшая клининговая компания в Казани, три человека: генеральная уборка квартир, уборка после ремонта, мойка окон.'
    const etazhi = 'Здравствуйте.\n\nЯ увидел в вашем описании, что вы занимаетесь продажей недвижимости. Вы упомянули, что у вас есть услуги по продаже квартир.\n\nБыло бы интересно узнать, как вы обычно работаете с клиентами, когда им требуется помощь с уборкой после ремонта?'
    const p = checkLetter(etazhi, team, true, true).join(' | ')
    expect(p).toContain('the sender is a team')
    expect(p).toContain('reads like a reply')
    expect(p).toContain('ends without the ask')
    const good = 'Здравствуйте.\n\nВидим, что вы продаёте квартиры после ремонта. Мы небольшая команда: уборка после ремонта и мойка окон, чистая квартира на показе выглядит лучше.\n\nМожно ли рекомендовать нас вашим покупателям после сделки, или сделать одну пробную уборку перед показом?'
    expect(checkLetter(good, team, true, true)).toEqual([])
    expect(checkLetter('Я увидел ваш сайт. Обсудим?', 'Я мастер на час в Воронеже', false, true).join(' ')).toContain("sender's gender")
    // «я» left out (it8 12-25 bakery): still the sender's gender
    const baker = 'Я пеку торты на заказ в Туле'
    expect(checkLetter('Здравствуйте.\n\nОбратила внимание, что вы делаете свадьбы под ключ. Интересно?', baker, false, true).join(' ')).toContain("sender's gender")
    expect(checkLetter('Видел, что вы указали адрес. Подойдёт?', baker, false, true).join(' ')).toContain("sender's gender")
    // the words it used are quoted for the writer (it11 12-25: «Обратил внимание» kept three rounds)
    expect(checkLetter('Здравствуйте,\n\nОбратил внимание, что вы делаете свадьбы. Интересно?', baker, false, true).join(' ')).toContain('«Обратил»')
    expect(checkLetter('На вашем сайте я увидел меню. Интересно?', baker, false, true).join(' ')).toContain('«я увидел»')
    expect(checkLetter('Буду рада помочь вашим парам. Подойдёт?', baker, false, true).join(' ')).toContain("sender's gender")
    expect(checkLetter('Понравился ваш подход к свадьбам. Хотелось бы предложить торты. Будем рады обсудить?', baker, false, true)).toEqual([])
    expect(checkLetter('Клиент заметил разницу сразу. Подойдёт?', baker, false, true)).toEqual([])
    expect(checkLetter('Заметили, что вы делаете ремонт. Обсудим?', team, false, true)).toEqual([])
    expect(checkLetter('Заметила, что вы делаете ремонт. Обсудим?', team, false, true).join(' ')).toContain('«мы»')
    expect(shortName('Этажи | Недвижимость')).toBe('Этажи')
    expect(shortName('Telegram: View @kazan2')).toBe('kazan2')
    expect(shortName('ООО "ЭТАЖИ - Казань"')).toBe('ООО "ЭТАЖИ - Казань"')
    expect(shortName('Ростов-на-Дону Барахолка - ВКонтакте')).toBe('Ростов-на-Дону Барахолка')
  })

  it("a partner's letter says why it helps them and what is asked, and the sender is not named", async () => {
    const store = new MemoryStore()
    const run = newRun({ description: CLEANING, hours: 0.5, maxLeads: 0 }, 0)
    await store.putRun(run)
    await store.putLead({ key: 'altera', runId: run.id, kind: 'business', name: 'Altera', what: 'агентство недвижимости', location: 'Казань', fit: 67, why: 'партнёр: может присылать клиентов · агентства недвижимости · Казань', url: 'https://alteraestate.example/', contacts: [{ type: 'email', value: 'info@alteraestate.example', source: 'x', confidence: 'page' }], people: [], sources: [], query: 'q', foundAt: 0, evidence: 'page' })
    const prompts: Prompt[] = []
    const llm = async (p: Prompt) => {
      prompts.push(p)
      return {
        subject: 'уборка перед показом',
        title: '',
        body: 'Здравствуйте. На вашем сайте много квартир после ремонта, которые вы готовите к показу. Мы небольшая клининговая команда из трёх человек: уборка после ремонта и мойка окон. Чистая квартира на показе выглядит лучше, а вашим покупателям после сделки часто нужна генеральная уборка. Если вам удобно, мы могли бы сделать одну пробную уборку перед ближайшим показом. Обсудим?\n\n{{signature}}',
        hook: 'квартиры после ремонта к показу',
      }
    }
    await writeTaskMessages({ llm, now: () => 0, page: () => 'Altera: продажа квартир после ремонта, подготовка к показу.' }, run, store, askedWriting(CLEANING)!, () => undefined)
    expect(prompts[0].user).toContain('Sells: У нас небольшая клининговая компания в Казани')
    expect(prompts[0].user).not.toContain('Найди заказчиков')
    expect(prompts[0].user).toContain('рекомендовали отправителя своим клиентам')
    expect(prompts[0].user).toContain('не придумывайте их')
    const m = (await store.leads(run.id))[0].message!
    expect(m).toMatchObject({ channel: 'email', to: 'info@alteraestate.example', subject: 'уборка перед показом' })
    expect(m.body).not.toContain('{{signature}}')
  })
})

describe('a post says each thing once, in Russian (it9 12-25)', () => {
  it('flags a sentence said twice and «буду … помочь»', async () => {
    const { checkPost } = await import('./taskMessages')
    const g = { name: 'Барахолка Пермь', location: 'Пермь' } as Lead
    const sender = 'У меня ателье по ремонту одежды в Перми, в Мотовилихе.'
    const twice = 'При ремонте одежды полезно сначала проверить швы: так дыра не разойдётся дальше, а ремонт выйдет дешевле и аккуратнее. Я занимаюсь ремонтом одежды в ателье в Мотовилихе. Подгоняю брюки, меняю молнии, штопаю трикотаж. Я занимаюсь ремонтом одежды в ательере. Буду с удовольствием помочь с любыми вопросами по одежде.'
    const p = checkPost({ title: 'Ремонт одежды: совет', body: twice }, sender, g).join(' | ')
    expect(p).toContain('says the same thing twice')
    expect(p).toContain('«буду … помочь»')
  })
})

describe('a letter says what is sold, and «Имя, обратил внимание» shows a gender (it9 12-25 bakery)', () => {
  it('flags a letter that never names the offer', async () => {
    const { checkLetter, namesOffer } = await import('./taskMessages')
    const sender = 'Пеку торты и капкейки дома в Туле, на заказ к дням рождения и праздникам.'
    const wedisson = 'Здравствуйте, WEDISSON. Обратила внимание, что вы делаете акцент на удобстве клиента. Я сама помогаю людям составлять чек-листы для подготовки. Могу ли я прислать вам пример такого списка?'
    expect(namesOffer(wedisson, 'Выпечка тортов и капкейков на заказ.')).toBe(false)
    expect(namesOffer('Я пеку торты на заказ в Туле.', 'Выпечка тортов и капкейков на заказ.')).toBe(true)
    expect(namesOffer('As a local handyman I fix taps and do small repairs.', 'Small home repair services')).toBe(true)
    const p = checkLetter(wedisson, sender, true, true, 'Выпечка тортов и капкейков на заказ.').join(' | ')
    expect(p).toContain('never says what the sender offers')
    expect(checkLetter('Сергей, обратил внимание, что у вас ресторан. Я пеку торты на заказ. Порекомендуете ли вы меня гостям?', sender, true, true).join(' | ')).toContain("sender's gender")
  })
})

describe('the offer said once, a team as «мы» (it10 12-25: Kazan cleaning posts, Leeds handyman letters)', () => {
  const CLEAN = 'Услуги профессиональной уборки квартир, после ремонта и мойки окон.'
  it('flags the offer named twice in other words', () => {
    const post =
      'При подготовке к уборке после ремонта важно сначала убрать строительный мусор. Мы занимаемся генеральной и послестроительной уборкой квартир, а также мойкой окон.\n\nЯ представляю небольшую клининговую компанию в Казани. У нас три человека, которые специализируются на генеральной уборке, уборке после ремонта и мойке окон.'
    expect(offerTwice(post, CLEAN)).toMatch(/специализируются/)
    const letter =
      'Hi Furniture Village,\nI help clients in Leeds with flat-pack furniture and small home repairs.\nIf you ever have a client who needs that kind of support, I can be a resource for them. I do small home repairs and assembly services.\nWould you be open to me being recommended to your clients?'
    expect(checkLetter(letter, "I'm a handyman in Leeds", true, false, 'Small home repairs and assembly services.').join(' ')).toMatch(/offers twice/)
    expect(offerTwice('Мы делаем генеральную уборку квартир и моем окна. Пишите, ответим быстро.', CLEAN)).toBeUndefined()
  })
  it('a team writes «мы»', () => {
    const sender = 'У нас небольшая клининговая компания в Казани, три человека'
    expect(teamVoice('Я представляю небольшую клининговую компанию в Казани.', sender)).toHaveLength(1)
    expect(teamVoice('С удовольствием помогу с любыми вопросами.', sender)).toHaveLength(1)
    expect(teamVoice('Мы небольшая клининговая компания. С удовольствием поможем.', sender)).toHaveLength(0)
    expect(teamVoice('С удовольствием помогу.', 'Пеку торты дома в Туле')).toHaveLength(0)
  })
})

describe('a partner letter asks the right way, gives no advice, says no gender (it10 12-25 Tula bakery)', () => {
  const sender = 'Пеку торты и капкейки дома в Туле, на заказ к дням рождения и праздникам'
  const offer = 'Выпечка тортов и капкейков на заказ'
  it('flags each', () => {
    const backward = 'Здравствуйте. Вижу ваши сценарии для детских дней рождения. Пеку торты и капкейки на заказ.\n\nВы бы хотели, чтобы я порекомендовал Квесторию своим знакомым?'
    expect(checkLetter(backward, sender, true, true, offer).join(' ')).toMatch(/wrong way round/)
    const advice = 'Здравствуйте. Пеку торты на заказ. Возможно, стоит подумать о том, чтобы предложить готовые концепции для корпоративов.\n\nПорекомендуете меня своим клиентам?'
    expect(checkLetter(advice, sender, true, true, offer).join(' ')).toMatch(/advises them/)
    const ready = 'Здравствуйте. Пеку торты и капкейки на заказ, я готов помочь вашим клиентам.\n\nПорекомендуете меня своим клиентам?'
    expect(checkLetter(ready, sender, true, true, offer).join(' ')).toMatch(/gender/)
    const good = 'Здравствуйте. Вижу, что вы устраиваете детские праздники в Туле. Пеку торты и капкейки на заказ к дням рождения.\n\nПорекомендуете меня своим клиентам, когда им понадобится торт?'
    expect(checkLetter(good, sender, true, true, offer)).toEqual([])
  })
})

describe('the sender\'s voice is said before writing (it10 12-25: «обратила», «я готов» kept after three rounds)', () => {
  it('a team, one person of unknown gender, a given gender', () => {
    expect(voiceNote('У нас небольшая клининговая компания в Казани, три человека', true)).toMatch(/команда/)
    expect(voiceNote('Пеку торты и капкейки дома в Туле', true)).toMatch(/без рода/)
    expect(voiceNote('Я мама двоих детей, шью на заказ', true)).toBe('')
    expect(voiceNote("I'm a handyman in Leeds", false)).toBe('')
  })
})

describe('a Russian post or letter with English words or «я сам» (it11 12-25 atelier: «ремонту и alterations одежды»)', () => {
  it('flags both, keeps names with a capital and the messengers', () => {
    const sender = 'У меня ателье по ремонту одежды в Перми, в Мотовилихе'
    const g = { name: 'Подслушано Мотовилиха', location: 'Пермь, Мотовилиха' } as Lead
    const body =
      'Если брюки стали длинными, их легко подшить за один день, а молнию на куртке можно заменить за час. Я сам занимаюсь ремонтом одежды в Мотовилихе: подшиваю, меняю молнии, делаю alterations по фигуре. Если нужно что-то подогнать, напишите в личные сообщения или в WhatsApp.'
    const p = checkPost({ title: 'Подшить брюки за день', body }, sender, g).join(' | ')
    expect(p).toMatch(/English words.*alterations/)
    expect(p).toMatch(/gender/)
    expect(foreignWords('Ребёнку можно включить мультфильмы на YouTube, а записаться удобно через whatsapp или telegram — это просто и удобно для всех родителей.', '')).toEqual([])
    const letter = 'Здравствуйте. Вижу, что вы продаёте ткани в Мотовилихе. Мы делаем alterations и ремонт одежды рядом с вами.\n\nПорекомендуете нас своим покупателям?'
    expect(checkLetter(letter, 'У нас ателье в Перми, мы шьём и чиним', true, true).join(' ')).toMatch(/English words/)
  })
})

describe('the sender writes the post, and each group gets its own tip (it12 12-27 ru-tutor-parent-posts)', () => {
  const sender = 'Английский для детей 7–14 лет в Ростове-на-Дону, занятия онлайн и у меня дома. Занимаюсь через игры и разговор, без зубрёжки; первое занятие — знакомство. Ольга'
  const g = { name: 'МамаЧат | Ростов-на-Дону', location: 'Ростов-на-Дону' } as Lead
  it('flags «Ольга занимается…» and the name twice, keeps «Я Ольга,»', () => {
    const third =
      'Когда ребенок занят, попробуйте игровые элементы в онлайн-занятиях. Я занимаюсь английским для детей 7–14 лет онлайн и работаю через разговор и игры, без зубрежки. Ольга занимается преподаванием через игры и разговор, первое занятие посвящено знакомству.'
    expect(senderAsOther(third, sender)).toMatch(/^Ольга занимается/)
    expect(checkPost({ title: 'Игры на занятиях английским', body: third }, sender, g).join(' | ')).toContain('writes of the sender as someone else')
    const twice = 'Игры помогают запоминать английские слова без зубрёжки. Ольга, онлайн и у себя дома. Пишите, Ольга.'
    expect(senderAsOther(twice, sender)).toBe('Ольга … Ольга')
    const good =
      'Английские слова лучше запоминаются в игре: назовите вместе с ребёнком предметы на кухне по-английски. Я Ольга, занимаюсь английским с детьми 7–14 лет онлайн и у себя дома, через игры и разговор, без зубрёжки.'
    expect(senderAsOther(good, sender)).toBeUndefined()
    expect(senderAsOther('Olga teaches English to kids online. I help with homework too.', 'English for kids. Olga')).toMatch(/^Olga teaches/)
    expect(senderAsOther('Ростов-на-Дону живёт своей жизнью, а дети учат английский.', sender)).toBeUndefined()
  })
  it('gives the writer the tips other groups got, and flags the same tip again', () => {
    const first = 'Если ребенок устал от учебников, предложите ему игру со словами: назовите предметы в комнате по-английски. Я Ольга, занимаюсь английским с детьми.'
    const p = postPrompt(sender, g, 'Russian', [first])
    expect(p.user).toContain('Posts for other groups already open with these tips')
    expect(p.user).toContain('предложите ему игру со словами')
    expect(postPrompt(sender, g, 'Russian').user).not.toContain('Posts for other groups')
    const again = 'Если ребенок устал от учебников, предложите ему игру со словами по-английски. Я Ольга, занимаюсь английским онлайн и у себя дома, через игры и разговор.'
    expect(checkPost({ title: 'Игра со словами', body: again }, sender, g, '', [first]).join(' | ')).toContain('opens with the tip the post for another group gave')
  })
})

describe("the person's name, not the business's or the places (it12 12-27 ru-atelier-district-posts: «Наталья говорит, что мы можем…»)", () => {
  const sender = 'Ателье по ремонту одежды в Мотовилихе, Пермь: подшить брюки, заменить молнию, ушить платье. мелкий ремонт делаем за день, работаем у остановки. Наталья, Ателье «Иголка»'
  const g = { name: 'Подслушано Мотовилиха', location: 'Пермь, Мотовилиха' } as Lead
  it('finds Наталья, flags her in the third person, keeps «Ателье «Иголка» делает»', () => {
    expect(senderNames(sender)).toEqual(['Наталья'])
    expect(senderNames('Я Ольга, репетитор английского в Ростове-на-Дону')).toEqual(['Ольга'])
    expect(senderAsOther('Брюки можно подшить за день. Наталья из ателье предлагает услуги по подшиванию.', sender)).toMatch(/^Наталья из ателье предлагает/)
    expect(senderAsOther('Брюки можно подшить за день. Наталья говорит, что мы можем решить это быстро.', sender)).toMatch(/^Наталья говорит/)
    expect(senderAsOther('Брюки можно подшить за день, а молнию заменить за час. Ателье «Иголка» в Мотовилихе делает мелкий ремонт за день, мы работаем у остановки. В Мотовилихе это удобно.', sender)).toBeUndefined()
    const we = 'Если брюки стали длинными, их можно подшить за день, а молнию на куртке заменить за час. Мы ателье «Иголка» в Мотовилихе: подшиваем брюки, меняем молнии, ушиваем платья, мелкий ремонт делаем за день, работаем у остановки. Заходите или пишите, с удовольствием поможем.'
    expect(checkPost({ title: 'Подшить брюки за день', body: we }, sender, g)).toEqual([])
  })
})

describe('letters as they will be sent (it12 12-27 ru-cleaning-messages)', () => {
  it('flags «Порекомендуют ли вы», not plural «готовы»', () => {
    expect(wrongPerson('Порекомендуют ли вы нас своим клиентам или попробуют один раз сами?')).toBe('Порекомендуют ли вы')
    expect(wrongPerson('Порекомендуете ли вы нас своим клиентам?')).toBeUndefined()
    expect(checkLetter('Здравствуйте.\n\nВидим, что вы продаёте новостройки. Мы делаем уборку после ремонта.\n\nПорекомендуют ли вы нас своим клиентам?', 'У нас клининговая компания, мы убираем квартиры', true, true).join(' ')).toContain('is not Russian')
    expect(GENDERED.test('Наши специалисты готовы помочь с любыми задачами')).toBe(false)
    expect(GENDERED.test('Я готова помочь')).toBe(true)
    expect(GENDERED.test('буду рад помочь')).toBe(true)
  })
})

describe('a partner letter on their work and in the right words (it12 12-27 ru-bakery-messages)', () => {
  it('flags a privacy-policy opening', () => {
    const letter = 'Вижу, что на вашем сайте есть раздел о политике конфиденциальности. Я пеку торты и капкейки на заказ в Туле. Порекомендуете ли вы меня своим клиентам?'
    expect(checkLetter(letter, 'Пеку торты и капкейки дома в Туле', true, true).join(' ')).toContain('privacy policy')
  })
})

describe("a sender's unknown gender still shown after the rewrites is put right by code (12-30 phone run 11)", () => {
  it('puts the usual phrases in the present tense, a sentence head keeps its capital, the check then passes', async () => {
    const { ungendered } = await import('./letters')
    const body =
      'Дарья Мус, я заметила, что вы организуете свадьбы под ключ. Учитывая, что вы часто работаете с невестами, я подумала о том, что вам может пригодиться маникюр. ' +
      'Я могу помочь вам или просто быть полезной в поиске. Обратила внимание на ваш пост. Я хотела бы предложить скидку. Я нашла вашу страницу во ВКонтакте.'
    const out = ungendered(body)
    expect(out).toBe(
      'Дарья Мус, вижу, что вы организуете свадьбы под ключ. Учитывая, что вы часто работаете с невестами, думаю, что вам может пригодиться маникюр. ' +
        'Я могу помочь вам или просто помочь в поиске. Обращаю внимание на ваш пост. Хочу предложить скидку. Нахожу вашу страницу во ВКонтакте.'
    )
    expect(checkLetter(out, 'маникюрный салон', false, true).some((x) => /gender/.test(x))).toBe(false)
    expect(checkLetter(body, 'маникюрный салон', false, true).some((x) => /gender/.test(x))).toBe(true)
    // words it does not know, and words that only look alike, stay
    expect(ungendered('Я долго искала мастера. Заметка о вашем салоне.')).toBe('Я долго искала мастера. Заметка о вашем салоне.')
  })
})
