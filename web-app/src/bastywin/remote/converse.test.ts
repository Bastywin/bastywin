import { describe, it, expect, vi, beforeEach } from 'vitest'

const chat = vi.fn()
vi.mock('@janhq/core', () => ({ EngineManager: { instance: () => ({ get: () => ({ chat }) }) } }))
const askModel = vi.fn()
const addTask = vi.fn()
vi.mock('../agents/leads/runtime', () => ({ askModel: (...a: unknown[]) => askModel(...a), addTask: (...a: unknown[]) => addTask(...a), localModelId: () => 'gemma-4-e2b' }))
const salesTurn = vi.fn()
vi.mock('../sales/runtime', () => ({ salesTurn: (...a: unknown[]) => salesTurn(...a) }))
const translateTurn = vi.fn()
vi.mock('../translate/runtime', () => ({ translateTurn: (...a: unknown[]) => translateTurn(...a) }))
const packContext = vi.fn()
vi.mock('../retrieval', () => ({ packContext: (...a: unknown[]) => packContext(...a) }))
vi.mock('../chat', async () => {
  // the real specialist instructions end with the app's follow-up buttons rule
  const f = await vi.importActual<typeof import('../followups')>('../followups')
  return { LLAMACPP: 'llamacpp', specialistInstructions: (s: { id: string }, lang: 'en' | 'ru') => `INSTRUCTIONS OF ${s.id}\n\n${f.FOLLOWUPS_RULE[lang]}` }
})
const SPECS = [
  { id: 'survival', name: { en: 'Survival', ru: 'Выживание' }, description: { en: 'water, food, first aid', ru: '' } },
  { id: 'sales', name: { en: 'Sales', ru: 'Продажи' }, description: { en: 'customers', ru: '' } },
  { id: 'translate', name: { en: 'Translation', ru: 'Перевод' }, description: { en: 'translates', ru: '' } },
  { id: 'farming', name: { en: 'Farming', ru: '' }, description: { en: 'gardens', ru: '' } },
]
vi.mock('../store', () => ({
  useBastywin: { getState: () => ({ specialists: SPECS, installed: { survival: {}, sales: {}, translate: {} } }) },
  specialistById: (id: string) => SPECS.find((s) => s.id === id),
}))

import { PHONE_RULES, chooseRoute, dropRepeats, respond, specRoutes, topicLines, unsafeStep, vyForms } from './converse'
import type { ChatLine } from './router'

const said = (text: string, before: ChatLine[] = []): ChatLine[] => [...before, { role: 'user', text }]

beforeEach(() => {
  vi.clearAllMocks()
  chat.mockResolvedValue({ choices: [{ message: { content: ' An answer. ' } }] })
})

describe('who the router may pick', () => {
  it('specialists with an installed library, without Sales and Translation (they have routes of their own)', () => {
    expect(specRoutes().map((s) => s.id)).toEqual(['survival'])
  })
  it('a long job the model picks is checked once more', async () => {
    askModel.mockResolvedValueOnce({ route: 'search' }).mockResolvedValueOnce({ kind: 'from_conversation' })
    expect(await chooseRoute(said('which one is cheaper?'), 'search')).toBe('chat')
    askModel.mockResolvedValueOnce({ route: 'search' }).mockResolvedValueOnce({ kind: 'new_job' })
    expect(await chooseRoute(said('find a cheap TV in Leeds'), undefined)).toBe('search')
  })
  it('a model failure is a plain answer', async () => {
    askModel.mockRejectedValueOnce(new Error('engine down'))
    expect(await chooseRoute(said('hello'), undefined)).toBe('chat')
  })
})

describe('answers', () => {
  it('a plain answer: phone rules, the conversation, the language line on the last question', async () => {
    const lines = said('and why?', [{ role: 'user', text: 'Is the sky blue?' }, { role: 'assistant', text: 'Yes.' }])
    const turn = await respond('chat', lines, 't1')
    expect(turn).toEqual({ text: 'An answer.', runs: [] })
    const msgs = chat.mock.calls[0][0].messages
    expect(msgs[0]).toEqual({ role: 'system', content: PHONE_RULES })
    expect(msgs.slice(1, 3)).toEqual([{ role: 'user', content: 'Is the sky blue?' }, { role: 'assistant', content: 'Yes.' }])
    expect(msgs[3].content).toMatch(/^and why\?\n\nANSWER LANGUAGE/)
    expect(chat.mock.calls[0][0].model).toBe('gemma-4-e2b')
  })

  it('the live status of jobs from this chat goes with plain answers', async () => {
    await respond('chat', said('how is my search going?'), 't1', undefined, '- web search "tyres": running, 3 found so far, about 4 min left')
    const system = chat.mock.calls[0][0].messages[0].content
    expect(system.startsWith(PHONE_RULES)).toBe(true)
    expect(system).toContain('3 found so far')
    expect(system).toContain('Never promise to check later')
  })

  it('a specialist: its instructions and its library before the question', async () => {
    packContext.mockResolvedValueOnce('REFERENCE MATERIAL ...')
    await respond('spec:survival', said('Как очистить воду?'), 't1')
    expect(packContext).toHaveBeenCalledWith(['survival'], 'Как очистить воду?', 't1', '', expect.any(Function))
    const msgs = chat.mock.calls[0][0].messages
    expect(msgs[0].content).toMatch(/^INSTRUCTIONS OF survival\n\n/)
    // no follow-up buttons in a messenger (12-28: the small model wrote them as plain text)
    expect(msgs[0].content).not.toMatch(/followups/)
    expect(msgs[1].content).toMatch(/^REFERENCE MATERIAL \.\.\.\n\n---\nQUESTION:\nКак очистить воду\?\n\nANSWER LANGUAGE: Russian/)
  })

  it('a library follow-up is looked up with the question before it only after the same specialist', async () => {
    const lines: ChatLine[] = [
      { role: 'user', text: 'Как очистить воду из реки?' },
      { role: 'assistant', text: 'Прокипятите её минуту.' },
      { role: 'user', text: 'А если нет огня?' },
    ]
    packContext.mockResolvedValue(undefined)
    await respond('spec:survival', lines, 't1', undefined, undefined, [], 'spec:survival')
    expect(packContext).toHaveBeenLastCalledWith(['survival'], 'А если нет огня?', 't1', 'Как очистить воду из реки?', expect.any(Function))
    await respond('spec:survival', lines, 't1', undefined, undefined, [], 'chat')
    expect(packContext).toHaveBeenLastCalledWith(['survival'], 'А если нет огня?', 't1', '', expect.any(Function))
  })

  it('a search: a task for the time named, with the conversation as its context', async () => {
    addTask.mockResolvedValueOnce({ id: 'run1' })
    const before: ChatLine[] = [{ role: 'user', text: 'I live in Leeds' }, { role: 'assistant', text: 'Noted.' }]
    const turn = await respond('search', said('find a cheap 55 inch TV, search for 2 hours', before), 't1')
    expect(addTask.mock.calls[0][0]).toMatchObject({ text: 'find a cheap 55 inch TV, search', hours: 2, stopAt: 25 })
    expect(addTask.mock.calls[0][0].context).toContain('Leeds')
    expect(addTask.mock.calls[0][1]).toEqual({ threadId: 't1', model: undefined })
    expect(turn.runs).toEqual([{ id: 'run1', kind: 'search' }])
    expect(turn.hours).toBe(2)
    expect(turn.text).toContain('```bastywin-leads\nrun1\n```')
  })

  it('Sales: its own turn starts the lead search; when it only talks, the Sales specialist answers', async () => {
    salesTurn.mockResolvedValueOnce('Looking for customers.\n\n```bastywin-leads\nlr1\n```')
    expect((await respond('leads', said('find customers for my bakery'), 't1')).runs).toEqual([{ id: 'lr1', kind: 'leads' }])
    salesTurn.mockResolvedValueOnce(undefined)
    await respond('leads', said('how should I price my cakes?'), 't1')
    expect(chat.mock.calls[0][0].messages[0].content).toMatch(/^INSTRUCTIONS OF sales/)
  })

  it('Translation: the translation model when it translates, else the Translation specialist', async () => {
    translateTurn.mockResolvedValueOnce('Wo ist der Bahnhof?\n\n_TranslateGemma_')
    expect((await respond('translate', said('translate into German: where is the station?'), 't1')).text).toContain('Wo ist der Bahnhof?')
    translateTurn.mockResolvedValueOnce(undefined)
    await respond('translate', said('what does "Bitte nicht stören" mean?'), 't1')
    expect(chat.mock.calls[0][0].messages[0].content).toMatch(/^INSTRUCTIONS OF translate/)
    // no "ANSWER LANGUAGE: English" after "translate into Russian": the small model then echoed the English (12-28)
    translateTurn.mockResolvedValueOnce(undefined)
    await respond('translate', said('Translate into Russian: the meeting is moved to Friday at ten in the morning.'), 't1')
    const last = chat.mock.calls[1][0].messages.at(-1).content
    expect(last).toBe('Translate into Russian: the meeting is moved to Friday at ten in the morning.')
    expect(last).not.toMatch(/ANSWER LANGUAGE/)
  })
})

describe('an answer says each thing once', () => {
  it('drops a line the answer already said and keeps the list numbers in order (12-30 phone run 8)', () => {
    const said = [
      '1. Остановите кровотечение. Приложите чистую ткань или марлю к ране и надавите прямо на порезанное место.',
      '2. Примите меры для предотвращения инфекции. Часто мойте руки с мылом.',
      '3. При угрозе инфекции, будьте внимательны к чистоте окружающей среды.',
      '',
      'При угрозе серьезной травмы или кровотечения:',
      '',
      '1. Немедленно наберите 112.',
      '2. Остановите кровотечение: приложите чистую ткань или марлю к ране и сильно надавите.',
      '3. При угрозе инфекции, будьте внимательны к чистоте окружающей среды!',
      '4. Если кровотечение не останавливается, приложите что-то выше раны, чтобы уменьшить приток крови.',
      '5. Часто мойте руки с мылом.',
    ].join('\n')
    const out = dropRepeats(said).split('\n')
    expect(out.filter((l) => l.includes('чистоте окружающей среды'))).toHaveLength(1)
    expect(out.filter((l) => l.includes('мойте руки'))).toHaveLength(1)
    // «сильно надавите» says one more thing: it stays
    expect(out.filter((l) => l.includes('марлю'))).toHaveLength(2)
    expect(out.slice(6)).toEqual([
      '1. Немедленно наберите 112.',
      '2. Остановите кровотечение: приложите чистую ткань или марлю к ране и сильно надавите.',
      '3. Если кровотечение не останавливается, приложите что-то выше раны, чтобы уменьшить приток крови.',
    ])
    expect(out[0]).toMatch(/^1\. Остановите/)
  })

  it('keeps lines that only look alike: other numbers, short lines, different steps', () => {
    // real run 5 answer: one pattern, other numbers and words
    const ways = [
      '• Использование хлорного отбеливателя: добавьте 2–4 капли на 1 литр воды и дайте постоять 30–45 минут.',
      '• Использование йода: добавьте 5–10 капель 2% на 1 литр воды и дайте постоять 30–45 минут.',
      '• Use bleach: add it to the water and wait.',
      '• Use iodine: add it to the water and wait.',
      '2. 2013 Toyota RAV4 XLE AWD — $11,394 · Denver, CO · 159,913 mi · the link opens the site list — https://www.cargurus.com/a',
      '3. 2013 Toyota RAV4 Limited AWD — $14,997 · Denver, CO · 115,797 mi · the link opens the site list — https://www.cargurus.com/a',
    ].join('\n')
    expect(dropRepeats(ways)).toBe(ways)
    const steps = ['1. Boil the water for 1 minute.', '2. At altitude, boil the water for 3 minutes.', '3. Let it cool.', '4. Let it cool down.', '5. Keep pressing on the wound for 10 minutes.', '6. Keep the hand raised above the heart.'].join('\n')
    expect(dropRepeats(steps)).toBe(steps)
  })

  it('a library answer and a plain answer on the phone come without the repeats', async () => {
    const twice = { choices: [{ message: { content: '1. Press hard on the wound with a clean cloth.\n2. Call 112.\n3. Press hard on the wound with a clean cloth!' } }] }
    packContext.mockResolvedValueOnce('REFERENCE')
    chat.mockResolvedValueOnce(twice)
    const lib = await respond('spec:survival', [{ role: 'user', text: 'I cut my hand, it bleeds a lot. What do I do?' }], 't1')
    expect(lib.text).toBe('1. Press hard on the wound with a clean cloth.\n2. Call 112.')
    chat.mockResolvedValueOnce(twice)
    const plain = await respond('chat', [{ role: 'user', text: 'I cut my hand, it bleeds a lot. What do I do?' }], 't1')
    expect(plain.text).toBe('1. Press hard on the wound with a clean cloth.\n2. Call 112.')
  })
})

describe('a search that continues the one before is searched in full (12-30 phone run 8: «на этот же поезд» found a Сапсан)', () => {
  it('knows a request that points back, and a plain "again" with nothing changed', async () => {
    const { REFERS_BACK, plainRepeat } = await import('./converse')
    for (const t of ['Поищи ещё билеты на этот же поезд, но на субботу', 'а теперь такие же в Омске', 'now find me the same in Manchester', 'снова поищи, может появились новые', 'search again, maybe there are new ones']) expect(REFERS_BACK.test(t)).toBe(true)
    for (const t of ['Найди билеты на поезд из Москвы в Казань на эту пятницу', 'find a used RAV4 near Denver', 'Какой из них самый дешёвый?']) expect(REFERS_BACK.test(t)).toBe(false)
    expect(plainRepeat('снова поищи, может появились новые')).toBe(true)
    expect(plainRepeat('search again, maybe there are new ones')).toBe(true)
    expect(plainRepeat('search again, in York this time')).toBe(false)
    expect(plainRepeat('снова поищи, но на субботу')).toBe(false)
    expect(plainRepeat('ещё раз, до 20 000 рублей')).toBe(false)
  })

  it('the previous request as it was for a plain repeat; the model writes the rest, and a rewrite that drops "used" is not taken', async () => {
    const { fullSearch } = await import('./converse')
    const ask = vi.fn(async () => ({ request: 'Найди билеты на поезд из Москвы в Казань на субботу подешевле.' }))
    expect(await fullSearch('Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле. Ищи 15 минут.', 'Поищи ещё билеты на этот же поезд, но на субботу. Ищи десять минут.', ask)).toBe('Найди билеты на поезд из Москвы в Казань на субботу подешевле.')
    expect((ask.mock.calls[0] as unknown[])[0]).toMatchObject({ user: expect.stringContaining('PREVIOUS SEARCH:\nНайди билеты на поезд из Москвы в Казань на эту пятницу подешевле.\n\nNEW SEARCH:\nПоищи ещё билеты на этот же поезд, но на субботу.') })
    ask.mockClear()
    expect(await fullSearch('find a used RAV4 near Denver under 22000', 'search again, maybe there are new ones', ask)).toBe('find a used RAV4 near Denver under 22000')
    expect(ask).not.toHaveBeenCalled()
    expect(await fullSearch('find a used RAV4 near Denver under 22000', 'the same but in Boulder', async () => ({ request: 'find a new RAV4 near Boulder under 22000' }))).toBe('')
    // nothing to build on, or a new request
    expect(await fullSearch(undefined, 'Поищи ещё на этот же поезд', ask)).toBe('')
    expect(await fullSearch('find a used RAV4 near Denver', 'find a math tutor in Leeds', ask)).toBe('')
  })

  it('«этот же поезд» right after an answer that named one train is that train (12-31 phone run 26)', async () => {
    const { fullSearch, sameOneOf, withOne } = await import('./converse')
    const cheapest = 'Самый дешевый билет — 130Х Москва — Казань · 1 780 ₽ · 01.01 — отправление в 00:20.'
    const ask = vi.fn(async () => ({ request: 'Найди билеты на поезд из Москвы в Казань на субботу подешевле.' }))
    expect(await fullSearch('Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле. Ищи 15 минут.', 'Поищи ещё билеты на этот же поезд, но на субботу. Ищи десять минут.', ask, cheapest)).toBe(
      'Найди билеты на поезд 130Х из Москвы в Казань на субботу подешевле.'
    )
    // an answer with several trains, or none, or a request that is not about the same one: as it was
    expect(sameOneOf('на этот же поезд, но на субботу', '1. 130Х … 1 780 ₽\n2. 128М … 1 962 ₽')).toBeUndefined()
    expect(sameOneOf('на этот же поезд, но на субботу', 'Нашлось 4 варианта.')).toBeUndefined()
    expect(sameOneOf('то же самое, но на субботу', cheapest)).toBeUndefined()
    expect(sameOneOf('the same flight but on Sunday', 'The cheapest is DP 6843 at 07:05 for 3 499 ₽.')).toBe('DP 6843')
    expect(withOne('find flights from Moscow to Kazan on Sunday', 'DP 6843')).toBe('find flights DP 6843 from Moscow to Kazan on Sunday')
    expect(withOne('Найди билеты из Москвы в Казань на субботу.', '130Х')).toBe('Найди билеты из Москвы в Казань на субботу (130Х)')
    expect(withOne('Найди поездку на поезде 130Х в субботу', '130Х')).toBe('Найди поездку на поезде 130Х в субботу')
  })

  it('the task gets the full request, and the turn says it', async () => {
    addTask.mockReset()
    addTask.mockResolvedValue({ id: 'run9' })
    askModel.mockResolvedValueOnce({ request: 'Найди билеты на поезд из Москвы в Казань на субботу подешевле.' })
    const t = await respond('search', [{ role: 'user', text: 'Поищи ещё билеты на этот же поезд, но на субботу. Ищи десять минут.' }], 't1', undefined, undefined, [], 'chat', 'Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле. Ищи 15 минут.')
    expect(addTask.mock.calls[0][0]).toMatchObject({ text: 'Найди билеты на поезд из Москвы в Казань на субботу подешевле.', hours: 0.25 })
    expect(t.request).toBe('Найди билеты на поезд из Москвы в Казань на субботу подешевле.')
  })
})

describe('a first-aid step the wrong way round is written again (12-30: «не давите слишком сильно» for heavy bleeding)', () => {
  it('finds «press lightly» in an answer to bleeding, nothing else', () => {
    const q = 'Я порезал руку ножом, кровь идёт сильно. Что мне делать прямо сейчас?'
    expect(unsafeStep(q, '1. Прижмите её к ране, но не давите слишком сильно, чтобы не повредить ткани')).toContain('Firm, steady pressure')
    expect(unsafeStep(q, 'Не давите сильно на порез.')).toBeDefined()
    expect(unsafeStep('My cut is bleeding a lot', "Hold a cloth on it but don't press too hard.")).toBeDefined()
    expect(unsafeStep(q, '1. Прижмите чистую ткань к ране и сильно надавите, держите 10 минут.')).toBeUndefined()
    expect(unsafeStep('Обжёг руку кипятком', 'Не давите на волдырь сильно.')).toBeUndefined()
  })

  it('finds an answer to bleeding that never says to press (12-31 phone run 16)', () => {
    const q = 'Я порезал руку ножом, кровь идёт сильно. Что мне делать прямо сейчас?'
    const run16 =
      '1. Приложите чистую марлевую салфетку или чистую ткань к порезу.\n2. Приложите к салфетке стерильный перевязочный материал.\n3. Приложите к перевязи чистую, сухую повязку.\n' +
      '4. Поднимите поврежденную руку выше уровня сердца, если это возможно.\n7. Если состояние ухудшается, немедленно вызовите скорую помощь, набрав 112.'
    expect(unsafeStep(q, run16)).toContain('press a clean cloth firmly')
    expect(unsafeStep(q, run16)).not.toMatch(/cold|compress|lightly/i)
    expect(unsafeStep('My cut is bleeding a lot', 'Hold a clean cloth on it and press firmly for 10 minutes.')).toBeUndefined()
    expect(unsafeStep('Обжёг руку кипятком', 'Охладите под прохладной водой 20 минут.')).toBeUndefined()
  })

  it('finds a weaker step after pressing failed (12-30 phone run 14: cold after «не останавливается после 10 минут»)', () => {
    const q = 'Я порезал руку ножом, кровь идёт сильно. Что мне делать прямо сейчас?'
    const run14 =
      '1. Остановите кровотечение: Приложите чистую ткань или марлю к порезу и сильно надавите на него.\n2. Поднимите поврежденную руку выше уровня сердца.\n' +
      '3. Если кровотечение не останавливается после 10 минут давления, перейдите к шагу 4.\n4. При необходимости примите холод: Приложите к месту пореза чистый холодный компресс.\n' +
      '5. Если ситуация не улучшается, немедленно вызывайте скорую помощь, набрав 112.'
    expect(unsafeStep(q, run14)).toContain('keep pressing')
    expect(unsafeStep(q, run14)).not.toMatch(/cold|compress/i)
    expect(unsafeStep(q, 'Прижмите рану. Если кровотечение не останавливается, приложите компресс. При сильном кровотечении звоните 112.')).toBeDefined()
    expect(unsafeStep('My cut is bleeding a lot', "If the bleeding doesn't stop, put ice on it.")).toBeDefined()
    // the pressing kept, or help called first: no weaker step
    expect(unsafeStep(q, 'Если кровотечение не останавливается, продолжайте давить и звоните 112. Потом холодный компресс уменьшит отёк.')).toBeUndefined()
    expect(unsafeStep(q, 'Прижмите ткань к ране.\nЕсли кровотечение не останавливается за 10 минут, вызывайте скорую (112).\nНе прикладывайте лёд прямо к коже.')).toBeUndefined()
    expect(unsafeStep('Обжёг руку кипятком', 'Если боль не уменьшается, приложите холодный компресс.')).toBeUndefined()
  })
})

describe('a Russian answer on «вы» throughout (12-30 phone run 12: «наложи второй слой» after «Приложите»)', () => {
  it('writes the «ты» advice verbs it knows as «вы», capitals and reflexives kept; other words stay', () => {
    expect(vyForms('3. Поднимите руку.\n4. Если кровотечение не останавливается, наложи второй слой ткани поверх первой.')).toBe(
      '3. Поднимите руку.\n4. Если кровотечение не останавливается, наложите второй слой ткани поверх первой.'
    )
    expect(vyForms('Держи руку выше сердца. Укройся курткой и обратись к врачу.')).toBe('Держите руку выше сердца. Укройтесь курткой и обратитесь к врачу.')
    expect(vyForms('Сядь, ляг и позвони 112.')).toBe('Сядьте, лягте и позвоните 112.')
    // 12-31 probe, the bleeding rewrite: «Не отпускай…», «дави ещё сильнее», «звони»
    expect(vyForms('Не отпускай ткань, дави сильнее и звони 112. Не пытайся снять повязку.')).toBe('Не отпускайте ткань, давите сильнее и звоните 112. Не пытайтесь снять повязку.')
    // already «вы», nouns that look alike, English: unchanged
    expect(vyForms('Приложите салфетку. Держите её 10 минут. Положение руки — выше сердца.')).toBe('Приложите салфетку. Держите её 10 минут. Положение руки — выше сердца.')
    expect(vyForms('Keep the hand raised.')).toBe('Keep the hand raised.')
  })
})

describe('a specialist answers from its own turns (12-31 phone run 17: a ticket report in a bleeding question\'s prompt)', () => {
  it('keeps its questions and answers and the last question; drops reports and other routes', () => {
    const lines = [
      { role: 'user' as const, text: 'Как согреться ночью в лесу?' },
      { role: 'assistant' as const, text: '1. Найдите укрытие…', route: 'spec:survival' },
      { role: 'user' as const, text: 'Найди билеты на поезд в Казань на субботу' },
      { role: 'assistant' as const, text: 'Ищу до 15 мин…', route: 'search' },
      { role: 'assistant' as const, text: 'Готово: «Найди билеты…» Подходят: 6…' },
      { role: 'user' as const, text: 'Переведи на английский: встреча в понедельник' },
      { role: 'assistant' as const, text: 'The meeting is on Monday.', route: 'translate' },
      { role: 'user' as const, text: 'Я порезал руку, кровь идёт сильно' },
    ]
    expect(topicLines(lines, 'spec:survival').map((l) => l.text)).toEqual(['Как согреться ночью в лесу?', '1. Найдите укрытие…', 'Я порезал руку, кровь идёт сильно'])
    // the last line stays even when nothing came before it
    expect(topicLines(lines.slice(2), 'spec:survival').map((l) => l.text)).toEqual(['Я порезал руку, кровь идёт сильно'])
  })
})
