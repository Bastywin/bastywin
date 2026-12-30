import { describe, expect, it } from 'vitest'
import { parseDates, runsOn } from './dates'

const today = new Date(2026, 11, 24)

describe('dates in a request', () => {
  it('reads relative dates (the live scenarios are relative to the run day)', () => {
    expect(parseDates('flights Dubrovnik or Tivat to Milan, out in 2 days, back 4 days later, max 5 h each way', today)).toEqual({ out: '2026-12-26', back: '2026-12-30' })
    // it12 12-27: a window that began yesterday is its days ahead this year, not next year's
    const owner = 'Find me tickets from Dubrovnik or Tivat on days December 26th through December 30th to any European city that are under 100 euro.'
    expect(parseDates(owner, new Date(2026, 11, 27))).toEqual({ out: '2026-12-27', back: '2026-12-30' })
    expect(parseDates(owner, today)).toEqual({ out: '2026-12-26', back: '2026-12-30' })
    // the window over: next year's days; a year written stays
    expect(parseDates(owner, new Date(2026, 11, 31)).out).toBe('2027-12-26')
    expect(parseDates('tickets on December 26th 2027 through December 30th', new Date(2026, 11, 27)).out).toBe('2027-12-26')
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

describe('weekdays a row runs on (12-25, it9 ru-tickets-watch, avia.tutu.ru/f/)', () => {
  // 2027-01-10 is a Sunday, 2027-01-09 a Saturday, 2027-01-11 a Monday, 2027-01-12 a Tuesday
  it('a row that flies on Saturdays only does not fly on Sunday the 10th', () => {
    const row = 'Икар EO 63 16:10 Шереметьево 17:45 Казань сб · 1 ч 35 м в пути 3 024 ₽'
    expect(runsOn(row, '2027-01-10')).toBe(false)
    expect(runsOn(row, '2027-01-09')).toBe(true)
    expect(runsOn('Сб', '2027-01-10')).toBe(false)
  })
  it('reads lists, ranges, "daily" and "по субботам"', () => {
    expect(runsOn('SU 1276 08:10 Шереметьево 10:00 Казань вт , чт , сб · 1 ч 50 м', '2027-01-12')).toBe(true)
    expect(runsOn('SU 1276 08:10 Шереметьево 10:00 Казань вт , чт , сб', '2027-01-11')).toBe(false)
    expect(runsOn('Аэрофлот ежедневно от 4 115 ₽', '2027-01-10')).toBe(true)
    expect(runsOn('рейсы пн-пт', '2027-01-10')).toBe(false)
    expect(runsOn('рейсы пн-пт', '2027-01-11')).toBe(true)
    expect(runsOn('flights Mon–Fri', '2027-01-09')).toBe(false)
    expect(runsOn('летает по субботам', '2027-01-09')).toBe(true)
    expect(runsOn('летает по вторникам и субботам', '2027-01-10')).toBe(false)
    expect(runsOn('runs on Saturdays', '2027-01-10')).toBe(false)
  })
  it('a weekday that belongs to a date the row shows, a name, or no weekday at all: unknown', () => {
    expect(runsOn('Рейс DP 6841 24 января, вс вылет 07:30 · Шереметьево', '2027-01-10')).toBeUndefined()
    expect(runsOn('Sun Country SY 101 08:10', '2027-01-10')).toBeUndefined()
    expect(runsOn('SU 1276 08:10 Шереметьево 10:00 Казань', '2027-01-10')).toBeUndefined()
    expect(runsOn('все рейсы среднего класса', '2027-01-10')).toBeUndefined()
  })
})

describe('a weekday named as the day to go', () => {
  // Wednesday 30 December 2026
  const wed = new Date(2026, 11, 30)
  it('is the coming one; "next" is a week later; one after a return word is the way back', () => {
    // 12-30 phone run 7: no date, so no trip, so the shops (Ozon, DNS) were searched for train tickets
    expect(parseDates('Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле.', wed)).toEqual({ out: '2027-01-01' })
    expect(parseDates('поезд Москва — Казань в пятницу', wed).out).toBe('2027-01-01')
    expect(parseDates('билеты на среду', wed).out).toBe('2026-12-30')
    expect(parseDates('в следующую субботу', wed).out).toBe('2027-01-09')
    expect(parseDates('flights London to Rome this Friday', wed).out).toBe('2027-01-01')
    expect(parseDates('a bus on Monday', wed).out).toBe('2027-01-04')
    expect(parseDates('next Saturday', wed).out).toBe('2027-01-09')
    expect(parseDates('туда в пятницу, обратно в воскресенье', wed)).toEqual({ out: '2027-01-01', back: '2027-01-03' })
    expect(parseDates('out on Friday, back on Monday', wed)).toEqual({ out: '2027-01-01', back: '2027-01-04' })
  })
  it('leaves weekdays that are no day to go alone', () => {
    expect(parseDates('trains run on Fridays', wed).out).toBeUndefined()
    expect(parseDates('Friday\'s timetable', wed).out).toBeUndefined()
    // a calendar date wins
    expect(parseDates('в пятницу 8 января', wed).out).toBe('2027-01-08')
  })
})
