import { describe, expect, it } from 'vitest'
import { namesTarget, translateTarget, translateTargetLine } from './target'

describe('translation target (12-28: a Russian text in an English app came back unchanged)', () => {
  it('a named language wins: no line', () => {
    expect(namesTarget('Translate into Spanish: Hi Maria!')).toBe(true)
    expect(namesTarget('Переведи на английский: Здравствуйте!')).toBe(true)
    expect(namesTarget('как это сказать по-немецки?')).toBe(true)
    expect(translateTargetLine('Translate into Spanish: Hi Maria! The meeting has moved to Friday.', 'en')).toBe('')
  })
  it('text in another language goes into the app language', () => {
    expect(translateTarget('Привет, Мария! Встречу перенесли на пятницу, на десять утра.', 'en')).toBe('English')
    expect(translateTarget('Hi Maria! The meeting has moved to Friday at 10 am.', 'ru')).toBe('Russian')
    expect(translateTarget('Hallo Maria, das Treffen ist am Freitag um zehn Uhr.', 'ru')).toBe('Russian')
  })
  it('text already in the app language goes into the other one', () => {
    expect(translateTarget('Здравствуйте! Встречу перенесли на пятницу.', 'ru')).toBe('English')
    expect(translateTarget('Hi Maria! The meeting has moved to Friday.', 'en')).toBe('Russian')
  })
  it('the line names the language and forbids an unchanged answer', () => {
    const line = translateTargetLine('Привет, Мария! Встречу перенесли на пятницу.', 'en')
    expect(line).toContain('into English')
    expect(line).toMatch(/never answer with the text unchanged/i)
    expect(translateTargetLine('   ', 'en')).toBe('')
  })
})
