import { describe, expect, it } from 'vitest'
import { parseDates } from './dates'

const today = new Date(2026, 11, 24)

describe('dates in a request', () => {
  it('reads relative dates (the live scenarios are relative to the run day)', () => {
    expect(parseDates('flights Dubrovnik or Tivat to Milan, out in 2 days, back 4 days later, max 5 h each way', today)).toEqual({ out: '2026-12-26', back: '2026-12-30' })
    expect(parseDates('билеты из Тивата в Милан через 2 дня, обратно через 4 дня', today)).toEqual({ out: '2026-12-26', back: '2026-12-30' })
    expect(parseDates('вылет завтра на неделю', today)).toEqual({ out: '2026-12-25', back: '2027-01-01' })
    expect(parseDates('in three days for 5 days', today)).toEqual({ out: '2026-12-27', back: '2027-01-01' })
  })
  it('reads written dates; a past date means next year', () => {
    expect(parseDates('Dubrovnik → Milan 27.12–31.12', today)).toEqual({ out: '2026-12-27', back: '2026-12-31' })
    expect(parseDates('Москва — Казань 10 января', today)).toEqual({ out: '2027-01-10', back: undefined })
    expect(parseDates('New York to Miami on January 10', today)).toEqual({ out: '2027-01-10', back: undefined })
    expect(parseDates('2027-02-03 to 2027-02-09', today)).toEqual({ out: '2027-02-03', back: '2027-02-09' })
  })
  it('reads a range of days in one month', () => {
    expect(parseDates('flights from Dubrovnik to Milan, December 26-30', today)).toEqual({ out: '2026-12-26', back: '2026-12-30' })
    expect(parseDates('билеты из Тивата в Милан 26–30 декабря', today)).toEqual({ out: '2026-12-26', back: '2026-12-30' })
    expect(parseDates('Milan 26-30 December', today)).toEqual({ out: '2026-12-26', back: '2026-12-30' })
  })

  it('never invents a date', () => {
    expect(parseDates('cheap bicycle in Minsk', today)).toEqual({ out: undefined, back: undefined })
    expect(parseDates('iPhone 15 128 GB', today)).toEqual({ out: undefined, back: undefined })
  })
})

describe('days joined by "or" (12-25, it8 ru-tickets-dbv-milan)', () => {
  it('the first day is the date, the others are allowed too, never the return', () => {
    expect(parseDates('Дубровник — Милан, туда 27 или 28 декабря, обратно 31 декабря', today)).toEqual({ out: '2026-12-27', outAlso: ['2026-12-28'], back: '2026-12-31' })
    expect(parseDates('Dubrovnik to Milan, out Dec 27 or 28, back Dec 31', today)).toEqual({ out: '2026-12-27', outAlso: ['2026-12-28'], back: '2026-12-31' })
    expect(parseDates('fly 27 or 28 December, back 30 or 31 December', today)).toEqual({ out: '2026-12-27', outAlso: ['2026-12-28'], back: '2026-12-30', backAlso: ['2026-12-31'] })
  })
  it('leaves ranges and single days as they were', () => {
    expect(parseDates('26-30 декабря', today)).toEqual({ out: '2026-12-26', back: '2026-12-30' })
    expect(parseDates('27 декабря, на 2 или 3 дня', today).out).toBe('2026-12-27')
  })
})
