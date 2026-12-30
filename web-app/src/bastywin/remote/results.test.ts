import { describe, expect, it } from 'vitest'
import { cheapestCaveat, cheapestHint } from './results'
import { forPhone, type ChatLine } from './router'

const rav4: ChatLine = {
  role: 'assistant',
  text:
    'Done: «Find a used Toyota RAV4 under 15000 dollars in Denver»\n\nMeet every condition: 4.\n' +
    '1. 2014 Toyota RAV4 XLE — $7,694 · 98,000 mi — https://example.com/a\n' +
    '2. 2012 Toyota RAV4 Base — $6,199 · 131,000 mi — https://example.com/b\n' +
    '3. 2016 Toyota RAV4 LE — $11,950 — https://example.com/c',
}
const tickets: ChatLine = {
  role: 'assistant',
  text: 'Готово: «Найди билеты на поезд из Москвы в Казань»\n\n1. Ласточка 08:05 — от 2 450 ₽ — https://rzd.example/1\n2. Поезд 024Г 22:10 — от 1 980 ₽ — https://rzd.example/2',
}

describe('the cheapest of the results, checked by code', () => {
  it('names the lowest price, not the first entry (12-27 live test: $7,694 named over $6,199)', () => {
    const h = cheapestHint([{ role: 'user', text: 'Find a used RAV4' }, rav4, { role: 'user', text: 'Which of them is the cheapest RAV4?' }], 'Which of them is the cheapest RAV4?')
    expect(h).toContain('entry 2: 2012 Toyota RAV4 Base — $6,199')
  })
  it('takes the report the question is about', () => {
    const lines = [rav4, tickets]
    expect(cheapestHint(lines, 'Какой из найденных билетов самый дешёвый?')).toContain('024Г 22:10 — от 1 980 ₽')
    expect(cheapestHint(lines, 'And which RAV4 was the cheapest?')).toContain('$6,199')
  })
  it('stays out of other questions and of lists without prices', () => {
    expect(cheapestHint([rav4], 'Which one has the fewest miles?')).toBe('')
    expect(cheapestHint([{ role: 'assistant', text: 'Done: «x»\n\n1. A — https://a\n2. B — https://b' }], 'which is the cheapest?')).toBe('')
  })
})

describe('phone text', () => {
  it('drops single *italic* marks, keeps a lone star', () => {
    expect(forPhone('This is *really* important. 5 * 3 = 15, *note')).toBe('This is really important. 5 * 3 = 15, *note')
    expect(forPhone('* first\n* second')).toBe('• first\n• second')
  })
})

describe('the warning on the cheapest entry', () => {
  const report = {
    role: 'assistant' as const,
    text: 'Готово: «Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле. Ищи 15 минут.»\n\nНичего не выполняет все условия.\nБлижайшие, но страница не подтверждает всё:\n1. 232М — 221 ₽ · 01:14 · 28 марта · цена не похожа на настоящую — проверьте на странице — https://www.tutu.ru/poezda/Moskva/Kazan/\n2. 202Й — 346 ₽ · 10:23 · 31 декабря · цена не похожа на настоящую — проверьте на странице — https://www.tutu.ru/poezda/Moskva/Kazan/',
  }
  const q = 'Какой из найденных билетов самый дешёвый, и во сколько отправляется поезд?'
  it('is added when the answer left it out (12-30 phone run 7)', () => {
    const hint = cheapestHint([report, { role: 'user', text: q }], q)
    expect(hint).toContain('232М — 221 ₽')
    expect(cheapestCaveat(hint, 'Самый дешевый билет — 232М — 221 ₽. Поезд отправляется 01:14.', true)).toBe(
      'Но цена у него не похожа на настоящую — проверьте её на странице: https://www.tutu.ru/poezda/Moskva/Kazan/'
    )
    expect(cheapestCaveat(hint, 'Самый дешёвый — 232М за 221 ₽, но проверьте цену на странице.', true)).toBe('')
    expect(cheapestCaveat('CHECKED BY CODE …: entry 1: 024Г 22:10 — от 1 980 ₽', 'Самый дешёвый — 024Г.', true)).toBe('')
  })
})
