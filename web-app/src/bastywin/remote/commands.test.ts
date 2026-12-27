import { describe, it, expect } from 'vitest'
import { durationOf, readCommand, say } from './commands'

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
  })
})
