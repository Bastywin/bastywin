import { describe, expect, it } from 'vitest'
import { latin, namesPlace } from './place'

describe('the asked place on a page, across alphabets (12-28: «Стамбул» against booking.com\'s "Istanbul")', () => {
  it('writes Cyrillic in Latin letters', () => {
    expect(latin('Ростов-на-Дону')).toBe('rostov-na-donu')
    expect(latin('Хвар')).toBe('hvar')
  })
  it('finds the place as written, in the other alphabet, by its English name or a near spelling', () => {
    expect(namesPlace('Стамбул', 'Sisli, Istanbul · 4-star hotel')).toBe(true)
    expect(namesPlace('Москва', 'Hotel in central Moscow')).toBe(true)
    expect(namesPlace('Санкт-Петербург', 'Saint Petersburg, Nevsky prospect')).toBe(true)
    expect(namesPlace('Хвар', 'Apartments in Hvar town, Croatia')).toBe(true)
    expect(namesPlace('Rostov-on-Don', 'Шины в Ростове-на-Дону')).toBe(true)
    expect(namesPlace('Ростов-на-Дону', 'Ростов-на-Дону, ул. Садовая')).toBe(true)
    expect(namesPlace('Istanbul', 'a hotel in Sisli, Istanbul')).toBe(true)
  })
  it('does not take another place for it', () => {
    expect(namesPlace('Стамбул', 'Hotel in Antalya, Turkey')).toBe(false)
    expect(namesPlace('Rostov', 'Rostock harbour hotels')).toBe(false)
    expect(namesPlace('Москва', 'Hotels in Minsk')).toBe(false)
  })
})
