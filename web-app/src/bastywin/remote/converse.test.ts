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

import { PHONE_RULES, chooseRoute, respond, specRoutes } from './converse'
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
