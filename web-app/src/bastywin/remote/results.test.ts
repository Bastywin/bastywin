import { describe, expect, it } from 'vitest'
import { cheapestCaveat, cheapestHint, cheapestPrice } from './results'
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
    expect(h).toContain('entry 2 of the first list: 2012 Toyota RAV4 Base — $6,199')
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

describe('one lowest price for several entries (12-30 phone run 14: three trains at 1 683 ₽, none named)', () => {
  it('lists each of them and asks for their names and times', () => {
    const report: ChatLine = {
      role: 'assistant',
      text:
        'Готово: «Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле. Ищи 15 минут.»\n\nПодходят по всем условиям (поездом, 1 января): 4. Сначала самые дешёвые:\n' +
        '1. raspisanija.ru: 130Х Москва — Казань 00:20–13:27 — 1 683 ₽ — https://raspisanija.ru/train/130h\n' +
        '2. raspisanija.ru: 112М Москва — Круглое Поле 16:15–04:52 — 1 683 ₽ — https://raspisanija.ru/train/112m\n' +
        '3. raspisanija.ru: 056М Москва — Екатеринбург 13:15–00:27 — 1 727 ₽ — https://raspisanija.ru/train/056m',
    }
    const h = cheapestHint([report], 'Какой из найденных билетов самый дешёвый, и во сколько отправляется поезд?')
    expect(h).toContain('2 entries of the first list share the lowest price')
    expect(h).toContain('entry 1: raspisanija.ru: 130Х')
    expect(h).toContain('entry 2: raspisanija.ru: 112М')
    expect(h).not.toContain('056М')
    expect(cheapestHint([rav4], 'Which of them is the cheapest RAV4?')).toContain('by its own name or number')
  })
})

describe('the cheapest is from the first list (phone run 9 12-30: «от 1190 ₽» was a price on other dates)', () => {
  it('leaves out prices on other dates', () => {
    const report = {
      role: 'assistant' as const,
      text: [
        'Готово: «Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле. Ищи 15 минут.»',
        '',
        'Подходят по всем условиям (на эту пятницу, 1 января): 10. Сначала самые дешёвые:',
        '1. raspisanija.ru: 130Х Москва — Казань · Казанский вокзал Казань-Пасс. 00:20–13:27 — 1 683 ₽ — https://raspisanija.ru/train/130h-moskva-kazan/',
        '2. raspisanija.ru: 056М Москва — Екатеринбург · Казанский вокзал 13:15–00:27 — 1 727 ₽ — https://raspisanija.ru/train/056m-moskva-ekaterinburg/',
        'Цены этого маршрута на другие даты:',
        '1. 130Х — от 1190 ₽ · Указано время отправления 00:20, прибытие 13:27. · не 1 января — https://rasp.ru/moskva_kazanskaya_stantsiya/kazan/train',
        'Запросов: 1, прочитано страниц: 8.',
      ].join('\n'),
    }
    const q = 'Какой из найденных билетов самый дешевый и во сколько отправляется поезд?'
    const h = cheapestHint([report, { role: 'user', text: q }], q)
    expect(h).toContain('entry 1 of the first list: raspisanija.ru: 130Х Москва — Казань')
    expect(h).toContain('1 683 ₽')
    expect(h).not.toContain('1190')
    expect(h).toContain('never the cheapest')
    expect(h).toContain('add no warning or advice of your own')
    // one entry in the first list is still named when other lists follow
    const one = { role: 'assistant' as const, text: report.text.split('\n').filter((l) => !l.startsWith('2. ')).join('\n') }
    expect(cheapestHint([one, { role: 'user', text: q }], q)).toContain('1 683 ₽')
  })
})

describe('the same search again: its newest report (phone run 10 12-30: the run before\'s 1 683 ₽ was named)', () => {
  it('reads the newest report of a request, not an older one with more words in common', () => {
    const head = 'Готово: «Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле. Ищи 15 минут.»'
    const old = { role: 'assistant' as const, text: [head, '', 'Подходят по всем условиям (на эту пятницу, 1 января): 2. Сначала самые дешёвые:', '1. raspisanija.ru: 130Х Москва — Казань поезд 00:20–13:27 — 1 683 ₽ — https://raspisanija.ru/train/130h/', '2. 056М Москва — Екатеринбург поезд 13:15 — 1 727 ₽ — https://raspisanija.ru/train/056m/'].join('\n') }
    const fresh = { role: 'assistant' as const, text: [head, '', 'Ничего не выполняет все условия (на эту пятницу, 1 января).', 'Ближайшие, но страница не подтверждает всё:', '1. Победа — от 1 695 ₽ · ежедневно · не подтверждено: 1 января — https://www.aviasales.ru/routes/mow/kzn', '2. Аэрофлот — от 3 812 ₽ · ежедневно — https://www.aviasales.ru/routes/mow/kzn'].join('\n') }
    const q = 'Какой из найденных билетов самый дешевый и во сколько отправляется поезд?'
    const h = cheapestHint([old, { role: 'user', text: 'статус' }, fresh, { role: 'user', text: q }], q)
    expect(h).toContain('Победа — от 1 695 ₽')
    expect(h).not.toContain('1 683')
  })
})

describe('the newest report, unless an older one is far more on topic (phone run 12 12-30: the Saturday report of an hour before)', () => {
  it('reads the report just sent, though an older one of another request shares a few more words', () => {
    const saturday = {
      role: 'assistant' as const,
      text: ['Готово: «Найди билеты на поезд из Москвы в Казань на субботу подешевле.»', '', 'Подходят по всем условиям (поездом, 2 января): 6. Сначала самые дешёвые:', '1. Поезд 130Х — от 1 810 ₽ (Купе) · 00:20 — https://rasp.ru/moskva/kazan_pass_stantsiya/train', '2. Поезд 274Х — от 2 970 ₽ (Плацкарт) · 16:15 — https://rasp.ru/moskva/kazan_pass_stantsiya/train', 'Как можно добраться в эти дни (поезд отправляется …):', '1. 024М скорый — https://traintickets.ru/raspisanie/poezd_024'].join('\n'),
    }
    const friday = {
      role: 'assistant' as const,
      text: ['Готово: «Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле. Ищи 15 минут.»', '', 'Ничего не выполняет все условия (поездом, 1 января).', 'Цены этого маршрута на другие даты:', '1. Поезд 232М — от 1190 руб · 01:20 · не 1 января — https://rasp.ru/moskva/kazan/train', 'Ближайшие, но страница не подтверждает всё:', '1. поезд Москва — Казань — 3 561 ₽ · не подтверждено: 1 января — https://avia.tutu.ru/'].join('\n'),
    }
    const q = 'Какой из найденных билетов самый дешевый и во сколько отправляется поезд?'
    const h = cheapestHint([saturday, { role: 'user', text: 'статус' }, friday, { role: 'user', text: q }], q)
    expect(h).toContain('232М')
    expect(h).not.toContain('130Х')
  })
})

describe('the newest report found nothing (phone run 13 12-30: «130Х от 1 683 ₽» from a search two runs before)', () => {
  it('says this search found nothing, never an older one\'s offer', () => {
    const old = { role: 'assistant' as const, text: ['Готово: «Найди билеты на поезд из Москвы в Казань на субботу подешевле.»', '', 'Подходят по всем условиям (поездом, 2 января): 2. Сначала самые дешёвые:', '1. Поезд 130Х — от 1 683 ₽ · 00:20 — https://rasp.ru/a', '2. Поезд 274Х — от 2 970 ₽ · 16:15 — https://rasp.ru/b'].join('\n') }
    const none = { role: 'assistant' as const, text: 'Готово: «Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле. Ищи 15 минут.»\n\nНичего подходящего не нашлось (поездом, 1 января). Запросов: 1, прочитано страниц: 7.' }
    const q = 'Какой из найденных билетов самый дешевый и во сколько отправляется поезд?'
    const h = cheapestHint([old, { role: 'user', text: 'статус' }, none, { role: 'user', text: q }], q)
    expect(h).toContain('lists no offers')
    expect(h).toContain('на эту пятницу')
    expect(h).not.toContain('1 683')
  })
})

describe('nothing meets every condition (phone run 11 12-30: an other-date fare named as the cheapest, no word of it)', () => {
  it('says so, and names what the entry lacks', () => {
    const report = { role: 'assistant' as const, text: ['Готово: «Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле. Ищи 15 минут.»', '', 'Ничего не выполняет все условия (поездом, 1 января).', 'Цены этого маршрута на другие даты:', '1. Москва — Казань — От 1 574 ₽ (Сидячий) · 00:20 - 13:27 · не 1 января — https://www.tutu.ru/poezda/Kazan/Kazanskiy_vokzal/', '2. Москва — Казань-2 — Плацкарт от 2 011 ₽ · 09:18 · не 1 января — https://www.tutu.ru/poezda/Kazanskiy_vokzal/Kazan/', 'Запросов: 3, прочитано страниц: 6.'].join('\n') }
    const q = 'Какой из найденных билетов самый дешевый и во сколько отправляется поезд?'
    const h = cheapestHint([report, { role: 'user', text: q }], q)
    expect(h).toContain('1 574 ₽')
    expect(h).toContain('Nothing in these results meets every condition')
    expect(h).toContain('say the warning its entry carries')
    expect(cheapestCaveat(h, 'Самый дешевый билет — Москва — Казань — От 1 574 ₽ (Сидячий), отправление в 00:20.', true)).toBe('Но это цена не на 1 января: на нужный день подходящего ничего не нашлось.')
    expect(cheapestCaveat(h, 'На 1 января ничего не нашлось; самый дешёвый — 1 574 ₽, но не на 1 января.', true)).toBe('')
  })
  it('a long entry keeps «не 1 января» whole (phone run 22 12-31: «Но это цена не на 1 ян …: …»)', () => {
    const e = (n: number, name: string) =>
      `${n}. СК ФИРМ ФПК ${name} — от 1539 р. (самый дешевый) · Отправление 13:00 Москва Казанский вокзал, Прибытие 00:27 Казань Казань-2 (Восстание-Пасс.). 11 ч 27 мин. Купе от 4 089 ₽, плацкарт от 2 100 ₽, СВ от 9 870 ₽ · не 1 января — https://poezda.biletyplus.ru/poezd-274-h`
    const report = { role: 'assistant' as const, text: ['Готово: «Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле. Ищи 15 минут.»', '', 'Ничего не выполняет все условия (поездом, 1 января).', 'Цены этого маршрута на другие даты:', e(1, '056М «Урал»'), e(2, '202Й'), 'Ближайшие, но страница не подтверждает всё:', '1. Поезд 148М — от 853 ₽ за 1 пасс · не подтверждено: 1 января — https://example.ru/'].join('\n') }
    const q = 'Какой из найденных билетов самый дешёвый, и во сколько отправляется поезд?'
    const h = cheapestHint([report, { role: 'user', text: q }], q)
    expect(h).not.toMatch(/1 ян …/)
    expect(h).toContain('… · не 1 января')
    expect(h).toContain('(«не 1 января»: another date)')
    expect(cheapestCaveat(h, 'Самый дешевый вариант — это поезд 056М «Урал». Он отправляется в 13:00. Внимание: этот вариант не подтвержден.', true)).toBe('Но это цена не на 1 января: на нужный день подходящего ничего не нашлось.')
  })
})

describe('phone text', () => {
  it('drops an app label the model wrote back as a heading (phone run 9: «TRANSLATION TARGET: English»)', () => {
    expect(forPhone('TRANSLATION TARGET: English\nThe meeting is postponed to Monday at ten in the morning.')).toBe('The meeting is postponed to Monday at ten in the morning.')
    expect(forPhone('**ANSWER LANGUAGE: Russian**\nВстреча в понедельник.')).toBe('Встреча в понедельник.')
    // a sentence that only names the words stays
    expect(forPhone('The app adds a TRANSLATION TARGET line when you name no language, so the text is never sent back unchanged.')).toContain('TRANSLATION TARGET line')
    expect(forPhone('Translation Target: English\nThe meeting is rescheduled for Monday at ten in the morning.')).toBe('The meeting is rescheduled for Monday at ten in the morning.')
  })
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

describe('the price of the cheapest entry', () => {
  const report = {
    role: 'assistant' as const,
    text: 'Готово: «Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле. Ищи 15 минут.»\n\nПодходят по всем условиям (поездом, 1 января): 3. Сначала самые дешёвые:\n1. Поезд 130Х — от 1302 ₽ (Купе), от 1887 ₽ (Плацкарт) · 11 ч 10 мин — https://rasp.ru/moskva_kazanskaya_stantsiya/kazan/train\n2. Поезд 112М — от 2 702 ₽ (Плацкарт), от 3 171 ₽ (Купе) · 12 ч 37 м — https://rasp.ru/moskva_kazanskaya_stantsiya/kazan/train\n3. tutu.ru: 128М Казанский вокзал Казань Пасс 19:16 — 3 100 ₽ — https://www.tutu.ru/poezda/Moskva/Kazan/',
  }
  const q = 'Какой из найденных билетов самый дешёвый, и во сколько отправляется поезд?'
  it('is added when the answer named the train without it (12-31 phone run 31)', () => {
    const hint = cheapestHint([report, { role: 'user', text: q }], q)
    expect(hint).toContain('entry 1')
    expect(cheapestPrice(hint, 'Самый дешевый билет — Поезд 130Х. Отправляется в 00:20.', true)).toBe('Цена: от 1302 ₽.')
    expect(cheapestPrice(hint, 'Самый дешевый — поезд 130Х, от 1302 ₽, отправление в 00:20.', true)).toBe('')
    expect(cheapestPrice(hint, 'The cheapest is train 130Х, leaving at 00:20.', false)).toBe('Price: от 1302 ₽.')
  })
  it('one price for several: said once', () => {
    const hint = 'CHECKED BY CODE in the results above: 2 entries of the first list share the lowest price:\nentry 1: 130Х 00:20 — 1 683 ₽\nentry 2: 112М 16:15 — 1 683 ₽\nSay that these cost the same'
    expect(cheapestPrice(hint, 'Одинаково стоят 130Х (00:20) и 112М (16:15).', true)).toBe('Цена у них одна: 1 683 ₽.')
  })
})
