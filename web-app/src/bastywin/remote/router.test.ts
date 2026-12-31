import { describe, it, expect } from 'vitest'
import { asRoute, cardIds, decideRoute, forPhone, withoutAppLabels, recentLines, routePrompt, ruleRoute, writesToLeads, type ChatLine } from './router'

const SPECS = [{ id: 'survival', about: 'the Survival specialist: water, food, first aid, heat, power' }]

describe('rules route only what cannot be misread', () => {
  it.each([
    ['translate into Spanish: we need water and blankets', 'translate'],
    ['Translate this: the meeting is moved to Thursday', 'translate'],
    ['Переведи на английский: где ближайшая аптека?', 'translate'],
    ['пожалуйста, переведи: спасибо за помощь', 'translate'],
    ['find customers for my bakery in Leeds', 'leads'],
    ['Find me new clients for my cleaning company', 'leads'],
    ['Найди клиентов для моей пекарни в Туле', 'leads'],
    ['найди мне заказчиков на ремонт квартир в Казани', 'leads'],
    ['find the cheapest flights London to Rome next weekend, search for 2 hours', 'search'],
    ['Найди квартиру в Казани до 30 000, ищи 3 часа', 'search'],
    ['поищи зимние шины 205/55 R16 на сутки', 'search'],
  ])('%s -> %s', (text, route) => {
    expect(ruleRoute(text)).toBe(route)
  })

  it.each([
    'How do I purify water without a filter?',
    'Как остановить кровотечение?',
    'thanks!',
    'and the second one?',
    'find the cheapest flights to Rome', // no time named: the model decides (search or a plain answer)
    'what is a good translation app?',
    'write a short post for my bakery',
  ])('leaves "%s" to the model', (text) => {
    expect(ruleRoute(text)).toBeUndefined()
  })
})

describe('the model picks from a closed list', () => {
  it('names every route, the specialists, the previous route and the last message', () => {
    const lines: ChatLine[] = [
      { role: 'user', text: 'How much water should I store?' },
      { role: 'assistant', text: 'About a gallon per person per day.' },
      { role: 'user', text: 'and for a dog?' },
    ]
    const p = routePrompt(lines, SPECS, 'spec:survival')
    expect(p.schema).toMatchObject({ properties: { route: { enum: ['chat', 'spec:survival', 'search', 'leads', 'translate'] } } })
    expect(p.system).toContain('- spec:survival: the Survival specialist')
    expect(p.user).toContain('The previous message went to: spec:survival')
    expect(p.user).toContain('Person: How much water should I store?')
    expect(p.user).toMatch(/LAST message from the person:\nand for a dog\?$/)
    expect(p.temperature).toBe(0)
  })

  it('anything off the list is a plain answer, never a background job', () => {
    expect(asRoute({ route: 'search' }, SPECS)).toBe('search')
    expect(asRoute({ route: 'spec:survival' }, SPECS)).toBe('spec:survival')
    expect(asRoute({ route: 'spec:farming' }, SPECS)).toBe('chat')
    expect(asRoute({ route: 'SEARCH!' }, SPECS)).toBe('chat')
    expect(asRoute(undefined, SPECS)).toBe('chat')
    expect(asRoute('leads', SPECS)).toBe('leads')
  })
})

describe('context', () => {
  it('keeps the newest turns within the budget, oldest first', () => {
    const lines: ChatLine[] = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `line ${i}` }))
    const r = recentLines(lines, 10)
    expect(r).toHaveLength(10)
    expect(r[0].text).toBe('line 20')
    expect(r[9].text).toBe('line 29')
  })

  it('cuts a very long line in the middle and stops at the character budget', () => {
    const long = 'a'.repeat(5000)
    const r = recentLines([{ role: 'user', text: 'old '.repeat(10) }, { role: 'assistant', text: long }, { role: 'user', text: 'new' }], 10, 1100)
    expect(r.map((l) => l.role)).toEqual(['assistant', 'user'])
    expect(r[0].text.length).toBeLessThan(1200)
    expect(r[0].text).toContain(' … ')
  })
})

describe('answers for the phone', () => {
  const answer = 'Started a 1-hour search.\n\n```bastywin-leads\nr123\n```\n\n```followups\n- more\n```'
  it('drops the app-only cards and buttons', () => {
    expect(forPhone(answer)).toBe('Started a 1-hour search.')
    // the app's chat keeps the cards, without the label the model wrote back (12-31 MP3 test: «TRANSLATION TARGET: English The meeting…»)
    expect(withoutAppLabels('TRANSLATION TARGET: English\nThe meeting is postponed to Monday at ten in the morning.')).toBe('The meeting is postponed to Monday at ten in the morning.')
    expect(withoutAppLabels('Started.\n\n```bastywin-leads\nrun1\n```')).toBe('Started.\n\n```bastywin-leads\nrun1\n```')
    expect(forPhone('## Water\nI can:\n\n*   **boil** it\n- filter it\n  * use tablets\n\n2 * 3 = 6')).toBe('Water\nI can:\n\n• boil it\n• filter it\n• use tablets\n\n2 * 3 = 6')
    // written without the fence, or left open (12-28 real-app test)
    expect(forPhone('Keep water.\n\nSources: The 24-hour experiment\n\nfollowups\nКак сохранить воду?\nЧто делать?')).toBe('Keep water.\n\nSources: The 24-hour experiment')
    expect(forPhone('Keep water.\n```followups\n- more\n- less')).toBe('Keep water.')
    expect(forPhone('Храните воду в тени.\n\nSources: Water storage')).toBe('Храните воду в тени.\n\nИсточники: Water storage')
  })
  it('reads the job ids from the cards', () => {
    expect(cardIds(answer, 'leads')).toEqual(['r123'])
    expect(cardIds(answer, 'drafts')).toEqual([])
  })
})

describe('those who would sell or buy what the person makes are clients (route eval 12-30)', () => {
  it('reads "my" as the person\'s own product', () => {
    expect(ruleRoute('find shops that would sell my honey')).toBe('leads')
    expect(ruleRoute('Найди магазины, которые будут продавать мой мёд')).toBe('leads')
    expect(ruleRoute('найди кафе, которые возьмут наши торты на реализацию')).toBe('leads')
    expect(ruleRoute('find shops that sell honey')).toBeUndefined()
    expect(ruleRoute('найди магазины, которые продают мёд')).toBeUndefined()
  })
})

describe('writing to the leads a client search of this chat found', () => {
  it('reads a request to write to them', () => {
    // 12-30 phone run 7: went to a plain answer, which wrote «Меня зовут [Ваше имя]…» to nobody in particular
    for (const s of ['Напиши короткое сообщение первому из найденных клиентов.', 'напиши им всем сообщения', 'Составь пост для найденных групп', 'write to the top 5', 'Draft a message to the first lead', 'now write emails to all of them', 'send the first one a short hello', 'message the top 3 clients', 'Отправь первому из найденных привет'])
      expect(writesToLeads(s)).toBe(true)
    for (const s of ['Напиши письмо арендодателю, что я задержу оплату', 'write a poem about winter', 'Как написать резюме?', 'Translate: I will be home after six', 'send me the first one again', 'пошли мне первый вариант ещё раз', 'text my mom that I am late'])
      expect(writesToLeads(s)).toBe(false)
  })
  it('routes it to the leads only when a lead search ran in the chat', async () => {
    const lines: ChatLine[] = [{ role: 'user', text: 'Напиши короткое сообщение первому из найденных клиентов.' }]
    const ask = async () => ({ route: 'chat' })
    expect(await decideRoute(lines, [], 'leads', ask, '', true)).toBe('leads')
    expect(await decideRoute(lines, [], 'leads', ask, '', false)).toBe('chat')
  })
})
