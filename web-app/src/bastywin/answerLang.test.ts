import { describe, expect, it } from 'vitest'
import { answerLanguageLine, questionLanguage } from './answerLang'

describe('answer language', () => {
  it('names English for an English question', () => {
    expect(questionLanguage('How do I keep food cold when the power is out for a week?')).toBe('English')
    expect(answerLanguageLine('How can I make river water safe to drink?')).toContain('English')
  })
  it('names Russian for a Russian question, even with an English word in it', () => {
    expect(questionLanguage('Как очистить воду из реки фильтром Sawyer?')).toBe('Russian')
  })
  it('does not guess for other languages', () => {
    expect(questionLanguage('¿Cómo hago potable el agua del río?')).toBeUndefined()
    expect(answerLanguageLine('Wie mache ich Flusswasser trinkbar?')).toContain('language of the question')
  })
})
