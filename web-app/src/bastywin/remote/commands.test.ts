import { describe, it, expect } from 'vitest'
import { durationOf, readCommand, say, PHONE_DRAFTS, draftText } from './commands'

describe('remote commands: the time a message asks for', () => {
  it.each([
    ['find a flat in Leeds for 2 hours', 2, 'find a flat in Leeds'],
    ['find cheap flights London to Rome, search for half an hour', 0.5, 'find cheap flights London to Rome, search'],
    ['look for suppliers of olive oil for a day', 24, 'look for suppliers of olive oil'],
    ['find tutors for 30 minutes', 0.5, 'find tutors'],
    ['find three bikes for two hours', 2, 'find three bikes'],
    ['найди квартиру в Казани на 2 часа', 2, 'найди квартиру в Казани'],
    ['найди репетитора по математике, ищи три часа', 3, 'найди репетитора по математике, ищи'],
    ['найди билеты Москва — Сочи на сутки', 24, 'найди билеты Москва — Сочи'],
    ['найди поставщиков муки на полчаса', 0.5, 'найди поставщиков муки'],
    ['найди шины 205/55 R16 на час', 1, 'найди шины 205/55 R16'],
    ['поищи 15 минут велосипед', 0.25, 'поищи велосипед'],
    // the client search from the phone (12-30): it ran a day
    ['Найди клиентов для моего маникюрного салона в Перми в районе Мотовилиха. Ищи 15 минут.', 0.25, 'Найди клиентов для моего маникюрного салона в Перми в районе Мотовилиха. Ищи.'],
  ])('%s', (text, hours, rest) => {
    const d = durationOf(text)
    expect(d.hours).toBe(hours)
    expect(d.rest).toBe(rest)
  })

  it('keeps counts and sizes that are no time', () => {
    expect(durationOf('найди 4 шины 205/55 R16').hours).toBeUndefined()
    expect(durationOf('find 2 bedroom flats in Leeds').hours).toBeUndefined()
  })

  it('stays between 15 minutes and a day', () => {
    expect(durationOf('find a car for 3 days').hours).toBe(24)
    expect(durationOf('find a car for 5 minutes').hours).toBe(0.25)
  })
})

describe('remote commands: what the message is', () => {
  it('reads short commands in both languages', () => {
    for (const s of ['status', 'Status?', 'статус', 'что там?', 'задачи']) expect(readCommand(s)?.kind).toBe('status')
    for (const s of ['stop', 'стоп', 'останови все', 'Stop all.']) expect(readCommand(s)?.kind).toBe('stop')
    for (const s of ['help', '?', 'помощь', 'что ты умеешь?', 'Привет! Что ты умеешь?', 'Hi, what can you do?']) expect(readCommand(s)?.kind).toBe('help')
    expect(readCommand('Привет, статус')?.kind).toBe('status')
    expect(readCommand('Привет! Найди шины')?.kind).toBe('task')
  })

  it('makes everything else a task, an hour by default', () => {
    expect(readCommand('найди самые дешёвые билеты Москва — Казань')).toEqual({ kind: 'task', text: 'найди самые дешёвые билеты Москва — Казань', hours: 1 })
    expect(readCommand('stop smoking clinics in Leeds')?.kind).toBe('task')
    expect(readCommand('   ')).toBeUndefined()
  })

  it('answers in the language of the message', () => {
    expect(say.started('найди шины', 1, true)).toContain('Ищу до 1 ч')
    expect(say.started('find tyres', 0.5, false)).toContain('up to 30 min')
    expect(say.oneAtATime('Найди билеты на поезд', true)).toContain('«Найди билеты на поезд» подождёт и продолжится сам')
    expect(say.oneAtATime('find train tickets', false)).toContain('"find train tickets" waits and goes on by itself')
  })
})

describe('messages to leads on the phone', () => {
  it('names who the message is for, where it goes, and puts the signature in', () => {
    const t = draftText(
      { leadName: 'Салон «Ноготок»', to: 'https://vk.com/nogotok', subject: '', body: 'Здравствуйте! Видела ваш пост про мастера.\n\n{{signature}}', problems: [] },
      'Анна, маникюр в Мотовилихе',
      true
    )
    expect(t).toBe('Сообщение для «Салон «Ноготок»» (https://vk.com/nogotok):\n\nЗдравствуйте! Видела ваш пост про мастера.\n\nАнна, маникюр в Мотовилихе')
  })
  it('shows the subject of an e-mail and the problems the check still saw', () => {
    const t = draftText({ leadName: 'Leeds Dental', to: 'info@leedsdental.co.uk', subject: 'Cleaning for your clinic', body: 'Hello,\n\n{{signature}}', problems: ['says one thing twice'] }, '', false)
    expect(t).toContain('Subject: Cleaning for your clinic')
    expect(t).toContain('Check: says one thing twice')
    expect(t).not.toContain('{{signature}}')
  })
  it('tells the phone where the messages go, without the app card', () => {
    expect(say.draftsStarted(PHONE_DRAFTS, true)).toMatch(/Первые 3 пришлю сюда/)
    expect(say.draftsStarted(PHONE_DRAFTS, false)).not.toMatch(/card/i)
  })
})

describe('a request cut for a phone line', () => {
  it('cuts at a word with "…", keeps a short one whole', async () => {
    const { shortText } = await import('./commands')
    expect(shortText('Найди клиентов для моего маникюрного салона в Перми в районе Мотовилиха. Ищи 15 минут.')).toBe('Найди клиентов для моего маникюрного салона в Перми в районе Мотовилиха. Ищи 15…')
    expect(shortText('стоп')).toBe('стоп')
  })
})
