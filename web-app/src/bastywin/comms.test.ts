import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  own: undefined as { id: string; local: boolean } | undefined,
  all: [] as Array<{ key: string; id: string; provider: string; local: boolean }>,
  invoke: vi.fn(),
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: h.invoke }))
vi.mock('ai', () => ({ streamText: vi.fn() }))
vi.mock('@/lib/model-factory', () => ({ ModelFactory: { createModel: vi.fn() } }))
vi.mock('@/hooks/useModelProvider', () => ({ useModelProvider: { getState: () => ({ getProviderByName: () => ({}) }) } }))
vi.mock('./chat', () => ({
  LLAMACPP: 'llamacpp',
  modelForSpecialist: () => h.own,
  availableChatModels: () => h.all,
}))
vi.mock('./store', () => ({
  useBastywin: { getState: () => ({ catalog: { models: [{ id: 'small', rank: 1 }, { id: 'big', rank: 3 }] } }) },
}))

import {
  cleanDraft, comms, errorKey, localModelFor, presetFor, replyDraft, replyPrompt, replySubject,
  type FullMessage,
} from './comms'

const msg: FullMessage = {
  uid: 5,
  from_name: 'Борис',
  from_address: 'boris@example.org',
  reply_to: 'Борис <boris@example.org>',
  to: ['me@example.com'],
  cc: [],
  subject: 'Встреча в пятницу',
  date: 1_797_847_200,
  message_id: '<m5@example.org>',
  references: ['<m1@example.org>'],
  text: 'Привет!\nУдобно ли в пятницу в 15:00?',
}

describe('communications', () => {
  beforeEach(() => {
    h.own = undefined
    h.all = []
    h.invoke.mockReset()
  })

  it('picks the mail service from the address', () => {
    expect(presetFor('anna@gmail.com')?.id).toBe('gmail')
    expect(presetFor('Anna@Ya.ru')?.id).toBe('yandex')
    expect(presetFor('anna@bk.ru')?.id).toBe('mailru')
    expect(presetFor('anna@company.com')).toBeUndefined()
    expect(presetFor('no-at-sign')).toBeUndefined()
  })

  it('a reply goes to the sender, keeps the thread and quotes the original', () => {
    const d = replyDraft(msg, 'Да, удобно.', 'ru')
    expect(d.to).toEqual(['Борис <boris@example.org>'])
    expect(d.subject).toBe('Re: Встреча в пятницу')
    expect(d.in_reply_to).toBe('<m5@example.org>')
    expect(d.references).toEqual(['<m1@example.org>', '<m5@example.org>'])
    expect(d.body.startsWith('Да, удобно.\n\n')).toBe(true)
    expect(d.body).toContain('> Удобно ли в пятницу в 15:00?')
    expect(replySubject('RE: x')).toBe('RE: x')
    expect(replySubject('Ответ: x')).toBe('Ответ: x')
  })

  it('mail is only ever given to a local model', () => {
    h.own = { id: 'gpt-x', local: false }
    h.all = [
      { key: 'openai::gpt-x', id: 'gpt-x', provider: 'openai', local: false },
      { key: 'small', id: 'small', provider: 'llamacpp', local: true },
      { key: 'big', id: 'big', provider: 'llamacpp', local: true },
    ]
    expect(localModelFor('writer')?.id).toBe('big')
    h.all = [{ key: 'openai::gpt-x', id: 'gpt-x', provider: 'openai', local: false }]
    expect(localModelFor('writer')).toBeUndefined()
    h.own = { id: 'small', local: true }
    expect(localModelFor('writer')?.id).toBe('small')
  })

  it('the prompt carries the e-mail, the instruction and the signature, and forbids inventing facts', () => {
    const { system, user } = replyPrompt({ message: msg, instruction: 'согласиться', myName: 'Анна', lang: 'ru' })
    expect(system).toContain('Анна')
    expect(system).toContain('Не выдумывай')
    expect(user).toContain('Удобно ли в пятницу')
    expect(user).toContain('согласиться')
  })

  it('cleans what a model sometimes adds around the reply', () => {
    expect(cleanDraft('<think>hmm</think>\nДобрый день!')).toBe('Добрый день!')
    expect(cleanDraft('Subject: Re: x\n\nHello Boris,')).toBe('Hello Boris,')
  })

  it('explains known failures and falls back for unknown ones', () => {
    expect(errorKey({ code: 'auth', detail: 'NO [AUTHENTICATIONFAILED]' })).toEqual({
      key: 'bastywin:comms.err.auth',
      detail: 'NO [AUTHENTICATIONFAILED]',
    })
    expect(errorKey(new Error('boom')).key).toBe('bastywin:comms.err.other')
  })

  it('calls the engine commands with the names the Rust side registers', async () => {
    h.invoke.mockResolvedValue(undefined)
    await comms.inbox('a1')
    await comms.message('a1', 9)
    await comms.send('a1', { to: ['x@y.z'], subject: 's', body: 'b' })
    expect(h.invoke.mock.calls.map((c) => c[0])).toEqual(['comms_email_inbox', 'comms_email_message', 'comms_email_send'])
    expect(h.invoke.mock.calls[1][1]).toEqual({ id: 'a1', uid: 9 })
  })
})
