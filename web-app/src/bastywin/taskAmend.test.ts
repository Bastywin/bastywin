import { describe, it, expect, vi } from 'vitest'
import { amendMessage, amendOf, askSystem, changedReply, followUpOf, loadOffer, markOfferUsed, offerReply, plainRepeat, saveOffer, taskTurn, taskTurnOf, taskTurnPrompt } from './taskAmend'
import { splitBastywinCards } from './sales/cardBlocks'

const TUTOR = 'Найди репетитора по математике в Казани'
const FLAT = 'find a used 2-bedroom flat to rent in Leeds under £900'

describe('a message in a task chat', () => {
  it('a question about the task or its results is a question', () => {
    expect(taskTurnOf({ kind: 'ask', request: '' }, TUTOR, 'кто дешевле всех?')).toEqual({ kind: 'ask' })
  })
  it('anything else, or no answer, is answered as always', () => {
    expect(taskTurnOf({ kind: 'other', request: '' }, TUTOR, 'спасибо')).toEqual({ kind: 'other' })
    expect(taskTurnOf(undefined, TUTOR, 'спасибо')).toEqual({ kind: 'other' })
    expect(taskTurnOf({ kind: 'maybe' }, TUTOR, 'спасибо')).toEqual({ kind: 'other' })
  })
  it('a change: the request the model wrote in full', () => {
    const r = 'Найди репетитора по математике в Казани, только онлайн, до 1500 рублей за час'
    expect(taskTurnOf({ kind: 'change', request: r }, TUTOR, 'только онлайн и до 1500 за час')).toEqual({ kind: 'change', request: r })
  })
  it('a change the model wrote without the task: the task with the message added, when it is one short condition', () => {
    expect(taskTurnOf({ kind: 'change', request: 'только онлайн' }, TUTOR, 'только онлайн и до 1500 за час')).toEqual({
      kind: 'change',
      request: 'Найди репетитора по математике в Казани, только онлайн и до 1500 за час',
    })
    // "used" dropped: the task as it was, with the message
    expect(taskTurnOf({ kind: 'change', request: 'find a 2-bedroom flat to rent in York under £900' }, FLAT, 'in York this time').request).toBe(
      'find a used 2-bedroom flat to rent in Leeds under £900, in York this time'
    )
    // a long message is no one condition: answered as always
    expect(taskTurnOf({ kind: 'change', request: 'x' }, TUTOR, 'а ещё '.repeat(30))).toEqual({ kind: 'other' })
  })
  it('how long to search is left out of the request', () => {
    const t = taskTurnOf({ kind: 'change', request: 'Найди репетитора по математике в Казани онлайн на 4 часа' }, TUTOR, 'онлайн')
    expect(t).toEqual({ kind: 'change', request: 'Найди репетитора по математике в Казани онлайн' })
  })
  it('«снова поищи» is the task as it was, without asking the model', async () => {
    const ask = vi.fn()
    expect(await taskTurn(TUTOR, 'снова поищи, может появились новые', ask)).toEqual({ kind: 'change', request: TUTOR })
    expect(ask).not.toHaveBeenCalled()
  })
  it('the model reads the rest; its failure is a plain answer', async () => {
    const ask = vi.fn().mockResolvedValueOnce({ kind: 'ask', request: '' }).mockRejectedValueOnce(new Error('engine down'))
    expect(await taskTurn(TUTOR, 'кто дешевле всех?', ask)).toEqual({ kind: 'ask' })
    expect(await taskTurn(TUTOR, 'только онлайн', ask)).toEqual({ kind: 'other' })
    expect((ask.mock.calls[0][0] as { user: string }).user).toBe(`TASK:\n${TUTOR}\n\nMESSAGE:\nкто дешевле всех?`)
  })
  it('an empty task or message is answered as always', async () => {
    const ask = vi.fn()
    expect(await taskTurn('', 'только онлайн', ask)).toEqual({ kind: 'other' })
    expect(await taskTurn(TUTOR, '  ', ask)).toEqual({ kind: 'other' })
    expect(ask).not.toHaveBeenCalled()
  })
  it('the prompt names the three kinds and asks for JSON', () => {
    const p = taskTurnPrompt(TUTOR, 'только онлайн')
    expect(p.system).toContain('"change"')
    expect(p.system).toContain('"ask"')
    expect(p.system).toContain('"other"')
    expect(p.schema).toMatchObject({ required: ['kind', 'request'] })
  })
})

describe('the shared follow-up helpers (moved from the phone conversation)', () => {
  it('a plain repeat, and a follow-up that keeps the task', () => {
    expect(plainRepeat('search again, maybe there are new ones')).toBe(true)
    expect(plainRepeat('search again, in York this time')).toBe(false)
    expect(followUpOf({ request: 'find a used 2-bedroom flat to rent in York under £900' }, FLAT)).toBe('find a used 2-bedroom flat to rent in York under £900')
    expect(followUpOf({ request: 'find a hotel' }, FLAT)).toBe('')
  })
})

describe('what the person reads', () => {
  it('the change, in the language they wrote in', () => {
    expect(changedReply('Найди репетитора онлайн', 'только онлайн')).toBe(
      'Изменил задачу: теперь ищу «Найди репетитора онлайн». Прежний поиск остановлен, найденное им осталось в его карточке выше.'
    )
    expect(changedReply('find a flat in York', 'in York this time')).toContain('Task changed: I\'m now looking for "find a flat in York".')
  })
  it('a question is answered from the task\'s facts only', () => {
    const s = askSystem('Task: "x". Status: running, 3 found so far.', 'кто дешевле?')
    expect(s).toContain('FACTS ABOUT THE TASK:\nTask: "x". Status: running, 3 found so far.')
    expect(s).toContain('Never invent results')
    expect(s.endsWith('Answer in Russian.')).toBe(true)
    expect(askSystem('facts', 'which is cheapest?')).not.toContain('Russian')
  })
})

describe('"Update the task with this" (offered, not done at once)', () => {
  it('the offer says the request in full and holds the button', () => {
    const id = saveOffer({ threadId: 't1', runId: 'r1', request: 'Найди репетитора онлайн' })
    const text = offerReply('Найди репетитора онлайн', 'только онлайн', id)
    expect(text.startsWith('Могу изменить задачу так: «Найди репетитора онлайн».')).toBe(true)
    expect(splitBastywinCards(text)).toEqual([
      { type: 'md', content: expect.stringContaining('начнётся новый') },
      { type: 'card', kind: 'amend', id },
    ])
    expect(offerReply('find a flat in York', 'in York this time', 'abcd')).toContain('I can change the task to: "find a flat in York".')
  })
  it('the offer is kept by its id, and once used it is marked so', () => {
    const id = saveOffer({ threadId: 't1', runId: 'r1', request: 'x y z' })
    expect(loadOffer(id)).toEqual({ threadId: 't1', runId: 'r1', request: 'x y z' })
    markOfferUsed(id)
    expect(loadOffer(id)?.used).toBe(true)
    expect(loadOffer('nothing-here')).toBeUndefined()
  })
  it('the message the button sends carries the change', () => {
    expect(amendMessage('Найди репетитора онлайн')).toBe('Обновить задачу: «Найди репетитора онлайн»')
    expect(amendMessage('find a flat')).toBe('Update the task: "find a flat"')
    expect(amendOf({ bastywinAmend: { runId: 'r1', request: ' find a flat ', offer: 'a1' } })).toEqual({ runId: 'r1', request: 'find a flat', offer: 'a1' })
    expect(amendOf({ bastywinAmend: { runId: 'r1', request: '  ' } })).toBeUndefined()
    expect(amendOf({})).toBeUndefined()
    expect(amendOf(undefined)).toBeUndefined()
  })
})
