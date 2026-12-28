import { describe, expect, it } from 'vitest'
import { localSourcesLine } from './sourcesLine'

describe('a library answer\'s "Sources:" line in the answer\'s language (12-28 Survival demo)', () => {
  it('turns it Russian under a Russian answer', () => {
    const ru = '1. **Кипячение**: убивает большинство микроорганизмов.\n\nSources: Treating Water, Disinfecting suspect water'
    expect(localSourcesLine(ru)).toBe('1. **Кипячение**: убивает большинство микроорганизмов.\n\nИсточники: Treating Water, Disinfecting suspect water')
    expect(localSourcesLine('Ответ.\n**Sources:** Water')).toBe('Ответ.\n**Источники:** Water')
  })
  it('leaves an English answer and a text without the line as they are', () => {
    const en = 'Boil the water for one minute.\n\nSources: Treating Water'
    expect(localSourcesLine(en)).toBe(en)
    expect(localSourcesLine('Просто ответ без источников.')).toBe('Просто ответ без источников.')
  })
})
