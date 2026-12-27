import { describe, it, expect } from 'vitest'
import { recall, recallBlock, sameWord, words } from './memory'
import { recentLines, type ChatLine } from './router'
import { RUN1 } from './__tests__/run1Conversation'

/** The 12-27 Forta live test's conversation (test accounts), up to the two questions it got wrong after 20 turns. */
const convo: ChatLine[] = RUN1
const upTo = (n: number, last: string): ChatLine[] => [...convo.slice(0, n), { role: 'user', text: last }]

describe('recall in a long conversation', () => {
  it('words ignore endings, short words and filler', () => {
    expect(words('Напомни коротко, что ты советовал про воду, если нет огня?')).toEqual(['напомни', 'коротко', 'советовал', 'про', 'воду', 'огня'])
    expect(sameWord('воду', 'воды')).toBe(true)
    expect(sameWord('rav4', 'rav')).toBe(true)
    expect(sameWord('cars', 'car')).toBe(true)
    expect(sameWord('огня', 'огород')).toBe(false)
    expect(sameWord('search', 'season')).toBe(false)
  })

  it('"what did you say about water without fire?" brings back the water answers, not the job reports', () => {
    const lines = upTo(22, 'Напомни коротко, что ты советовал про воду, если нет огня?')
    const recent = recentLines(lines)
    expect(recent.some((l) => /огня/.test(l.text) && l.role === 'assistant')).toBe(false)
    const got = recall(lines)
    expect(got.length).toBeGreaterThan(0)
    expect(got.some((l) => /Без огня можно использовать солнечную/.test(l.text))).toBe(true)
    expect(got.some((l) => /RAV|Казан/.test(l.text))).toBe(false)
  })

  it('"and the RAV4 search: which was the cheapest?" brings back that search and its report', () => {
    const got = recall(upTo(24, 'And the RAV4 search: which car did you find for the lowest price?'))
    expect(got.some((l) => /^Done: «Find a used Toyota RAV/.test(l.text))).toBe(true)
    expect(got.some((l) => /воды|Казан/.test(l.text))).toBe(false)
  })

  it('nothing is recalled for a new topic, or when everything is recent', () => {
    expect(recall(upTo(24, 'Как развести костёр под дождём?'))).toEqual([])
    expect(recall([{ role: 'user', text: 'привет' }, { role: 'assistant', text: 'Привет!' }, { role: 'user', text: 'про воду' }])).toEqual([])
    expect(recallBlock([])).toBe('')
  })
})
