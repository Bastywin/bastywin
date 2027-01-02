import { describe, expect, it } from 'vitest'
import { serviceOffer, pickupNear, checkDates, checkNamed, partName, echoes, unechoed, checkPrice, checkTrip, checkYear, codeVerdict, datesIn, isTripCond, namedTokens, priceLimit, requestChecks, requestDates, requestTrip, routeInUrl, withChecks, yearMin, requestSpecs, checkSpec, requestAudience, checkAudience, requestState, checkState, isStateCond, headingSays, requestQuantity, checkQuantity, requestDuration, checkDuration, durationsIn, requestMode, checkMode, isModeCond, requestVehicle, checkVehicle, isVehicleCond, requestNear, checkNear, requestBack, isBack, backChecks, dateEvidence, otherCabin, siblingKind, dateInUrl, averagePrice, clockClash, checkSeason, ownSays, runsOnlyOn, checkSeller, codeChecked } from './conditions'
import { asPlan, isDateCond, offerMust, requestQuery, seedQueries, specificItem, withSort } from './prompts'

const OWNER = 'Find me tickets from Dubrovnik or Tivat on days December 26th through December 30th to any European city that are under 100 euro.'

describe('conditions the code checks (owner 12-24: his ticket task kept 1 result in 2 hours, a $700-800 forum post)', () => {
  it('reads a range of dates as one range, in English and Russian', () => {
    expect(requestDates(OWNER)).toMatchObject({ from: '12-26', to: '12-30', text: 'December 26–30' })
    expect(requestDates('flights Jan 26 - 30 please')).toMatchObject({ from: '01-26', to: '01-30' })
    expect(requestDates('билеты с 26 по 30 декабря')).toMatchObject({ from: '12-26', to: '12-30', text: '26–30 декабря' })
    expect(requestDates('билеты 26-30 декабря')).toMatchObject({ from: '12-26', to: '12-30' })
    expect(requestDates('between Dec 28 and Jan 3')).toMatchObject({ from: '12-28', to: '01-03' })
    expect(requestDates('One-way flight from New York to Miami on January 10')).toMatchObject({ from: '01-10', to: '01-10' })
    expect(requestDates('билет Москва — Казань на 10 января')).toMatchObject({ from: '01-10', to: '01-10' })
    expect(requestDates('going on December 27 or 28, coming back on January 3 or 4')).toMatchObject({ from: '12-27', to: '12-28' })
    expect(requestDates('туда 27 или 28 декабря')).toMatchObject({ from: '12-27', to: '12-28' })
    expect(requestDates('a plumber in Denver')).toBeUndefined()
  })

  it('reads the days an offer names, not its prices or times', () => {
    expect(datesIn('Depart Tue, Sep 10, Return Wed, Sep 11')).toEqual(['09-10', '09-11'])
    expect(datesIn('Fri Jan 22, 6:00 am - 4:21 pm JFK-MIA')).toEqual(['01-22'])
    expect(datesIn('27 Dec 20:40 Dubrovnik - Dublin')).toEqual(['12-27'])
    expect(datesIn('вылет 27 декабря')).toEqual(['12-27'])
    expect(datesIn('2026-12-26 09:15')).toEqual(['12-26'])
    expect(datesIn('27.12.2026')).toEqual(['12-27'])
    expect(datesIn('from €12.05 one way, 12.05 EUR')).toEqual([])
  })

  it('reads every day of a list before its month (phone run 9: «31 декабря, 1, 2, 3, 4 января» is no «не 1 января»)', () => {
    expect(datesIn('Отправление 31 декабря, 1, 2, 3, 4 января и в др. дни')).toEqual(['12-31', '01-04', '01-01', '01-02', '01-03'])
    expect(datesIn('рейсы 1 и 2 января')).toEqual(['01-02', '01-01'])
    expect(datesIn('1–4 января')).toEqual(['01-04', '01-01', '01-02', '01-03'])
    expect(datesIn('Sailings 5, 6 and 7 Jan')).toEqual(['01-07', '01-05', '01-06'])
    // a time or a price before a day is no day of the list
    expect(datesIn('10:30, 12 января')).toEqual(['01-12'])
    expect(datesIn('1 200, 3 января')).toEqual(['01-03'])
    const fri = requestDates('на 1 января')!
    expect(checkDates(fri, 'Поезд 130Х — от 1 810 ₽ (Купе). Отправление 31 декабря, 1, 2, 3, 4 января и в др. дни')).toBe('yes')
    expect(checkDates(fri, 'Отправление 2, 3, 4 января')).toBe('no')
  })
  it('a day the offer excepts is no day it runs (12-31 phone run 21: 232М «кроме … 01.01» fitting 1 January)', () => {
    const fri = requestDates('на 1 января')!
    expect(checkDates(fri, 'ежедневно с 26.12 по 11.01, кроме 27.12, 29.12, 01.01')).toBe('no')
    expect(checkDates(fri, 'СК ФПК 232М — от 1 891 ₽', 'ежедневно с 26.12 по 11.01, кроме 27.12, 29.12, 01.01')).toBe('no')
    expect(checkDates(fri, 'Не курсирует 1 января. Отправление 23:10')).toBe('no')
    expect(checkDates(fri, 'Runs daily except Jan 1')).toBe('no')
    // other days excepted: the season still holds the asked day, and a day said outside the exception counts
    expect(checkDates(fri, 'ежедневно с 26.12 по 11.01, кроме 27.12, 29.12')).toBe('unknown')
    expect(checkDates(fri, 'Отправление 31 декабря, 1, 2 января; кроме 5 января')).toBe('yes')
    // a span asked: only all of its days excepted is a no
    const span = requestDates('с 1 по 3 января')!
    expect(checkDates(span, 'кроме 01.01')).toBe('unknown')
    expect(checkDates(span, 'Отправление 2 января, кроме 01.01')).toBe('yes')
  })
  it("a trip's arrival day is not its day (12-31 phone run 21: onetwotrip's Friday trains listed for Saturday)", () => {
    const sat = requestDates('на 2 января')!
    const fri = requestDates('на 1 января')!
    const row = 'Детали и маршрут 4.7 Пассажирам нравится качество еды 1 янв 20:40 11 ч 20 мин 2 янв 08:00 Москва, Казанский вкз Казань П'
    expect(checkDates(sat, row)).toBe('no')
    expect(checkDates(fri, row)).toBe('yes')
    expect(checkDates(sat, '01.01 23:23 → 02.01 10:49')).toBe('no')
    expect(checkDates(sat, 'Jan 1 21:05 3h 10m Jan 2 00:15')).toBe('no')
    // two departures in a list are both days
    expect(checkDates(sat, 'Отправление 1 янв 20:40, 2 янв 08:00')).toBe('yes')
  })
  it('even or odd days against the day asked (12-31 phone run 21: 286М «по чётным с 26.12» not on 2 January)', () => {
    const sat = requestDates('на 2 января')!
    const fri = requestDates('на 1 января')!
    expect(checkDates(sat, 'Плацкарт от 1 891 ₽ Купе от 2 111 ₽ по чётным с 26.12')).toBe('yes')
    expect(checkDates(fri, 'Плацкарт от 1 891 ₽ Купе от 2 111 ₽ по чётным с 26.12')).toBe('no')
    expect(checkDates(fri, 'по нечётным числам')).toBe('yes')
    expect(checkDates(sat, 'по чётным с 10.01 по 30.01')).toBe('no')
    expect(checkDates(sat, 'по чётным с 26.12 по 31.12')).toBe('no')
    expect(checkDates(sat, 'по чётным с 26.12 по 10.01')).toBe('yes')
  })

  it('a day in the range meets it, other days do not, no day says nothing', () => {
    const r = requestDates(OWNER)!
    expect(checkDates(r, 'Sat, Dec 27 19:05 DBV-STN')).toBe('yes')
    expect(checkDates(r, 'Mon Mar 15')).toBe('no')
    expect(checkDates(r, 'Dubrovnik to Krakow from €29')).toBe('unknown')
    // the first text that names a day decides (the offer's own facts before the whole page)
    expect(checkDates(r, '', 'Dec 26', 'Jan 5')).toBe('yes')
    const ny = requestDates('between Dec 28 and Jan 3')!
    expect(checkDates(ny, 'Jan 2')).toBe('yes')
    expect(checkDates(ny, 'Jan 5')).toBe('no')
  })

  it('reads a price limit, and no limit from hours, kilometres or a year', () => {
    expect(priceLimit(OWNER)).toEqual({ max: 100, cur: 'EUR' })
    expect(priceLimit('used Toyota RAV4, 2019 or newer, under $22,000 near Denver')).toEqual({ max: 22000, cur: 'USD' })
    expect(priceLimit('велосипед до 7000₽')).toEqual({ max: 7000, cur: 'RUB' })
    expect(priceLimit('телефон дешевле 30 тысяч рублей')).toEqual({ max: 30000, cur: 'RUB' })
    expect(priceLimit('не дороже 200 евро за всё')).toEqual({ max: 200, cur: 'EUR' })
    expect(priceLimit('a bus under 5 hours')).toBeUndefined()
    expect(priceLimit('до 10 км от центра')).toBeUndefined()
    expect(priceLimit('2019 or newer')).toBeUndefined()
  })

  it('compares a price with the limit, in other money too', () => {
    const lim = { max: 100, cur: 'EUR' }
    expect(checkPrice(lim, '€29.79')).toBe('yes')
    expect(checkPrice(lim, '$700-800')).toBe('no')
    expect(checkPrice(lim, '£36.99')).toBe('yes')
    expect(checkPrice(lim, '9 500 ₽')).toBe('yes')
    expect(checkPrice(lim, '15 000 руб.')).toBe('no')
    expect(checkPrice(lim, 'no price here')).toBe('unknown')
    expect(checkPrice({ max: 22000, cur: 'USD' }, '$15,999')).toBe('yes')
    expect(checkPrice({ max: 22000, cur: 'USD' }, '$24,500')).toBe('no')
  })

  it('reads a trip with alternatives and an end that is anywhere', () => {
    expect(requestTrip(OWNER)).toEqual({ from: ['Dubrovnik', 'Tivat'], to: [] })
    expect(requestTrip('One-way flight from New York to Miami on January 10')).toEqual({ from: ['New York'], to: ['Miami'] })
    expect(requestTrip('билеты из Дубровника или Тивата в Милан на 26-30 декабря')).toEqual({ from: ['Дубровника', 'Тивата'], to: ['Милан'] })
    expect(requestTrip('a plumber in Denver')).toBeUndefined()
    // a route written with a dash after a travel word (ru-tickets-watch, it1)
    const mk = requestTrip('Нужно купить билет на самолёт Москва — Казань на 10 января, в одну сторону')!
    expect(mk).toEqual({ from: ['Москва'], to: ['Казань'] })
    expect(checkTrip(mk, 'Авиабилеты Москва — Казань от 3 500 ₽')).toBe('yes')
    expect(checkTrip(mk, 'Казань — Москва, 10 января, 4 200 ₽')).toBe('no')
    expect(checkTrip(mk, 'Рейс Сочи — Казань, 10 января')).toBe('no')
    expect(checkTrip(mk, 'Перелёт в Казань из Сочи, 10 января')).toBe('no')
    // the start with another end (it2: a Moscow – St Petersburg fare raised the Kazan alert)
    expect(checkTrip(mk, 'Москва — Санкт-Петербург, 26 дек, 1 394 ₽')).toBe('no')
    expect(checkTrip(mk, 'Победа, Москва, вылет 07:05')).toBe('yes')
    // only the end named: it may be from anywhere, the page decides
    expect(checkTrip(mk, 'Авиабилеты в Казань, подходящий вариант Казань')).toBe('unknown')
    // the route as a condition is the trip, checked apart (it2: "маршрут: Москва — Казань" was left to the model)
    expect(isTripCond('маршрут: Москва — Казань', mk)).toBe(true)
    expect(isTripCond('тип поездки: в одну сторону', mk)).toBe(false)
    // in the other alphabet, for a place the app knows (phone run 13: «from Moscow to Kazan» for «из Москвы в Казань»)
    expect(isTripCond('from Moscow to Kazan', { from: ['Москвы'], to: ['Казань'] })).toBe(true)
    expect(isTripCond('arrival in Kazan', { from: ['Москвы'], to: ['Казань'] })).toBe(true)
    expect(withChecks(['поездом', 'from Moscow to Kazan', '1 января'], requestChecks('Найди билеты на поезд из Москвы в Казань на 1 января подешевле', ['поездом', 'from Moscow to Kazan', '1 января']), isDateCond)).not.toContain('from Moscow to Kazan')
    expect(isTripCond('from a reliable seller', { from: ['Москвы'], to: ['Казань'] })).toBe(false)
    expect(requestTrip('cheap flight New York - Miami on January 10')).toEqual({ from: ['New York'], to: ['Miami'] })
    expect(requestTrip('Москва — лучший город, ищу репетитора')).toBeUndefined()
  })

  it('an offer from a start fits; the wrong way round or from elsewhere does not', () => {
    const trip = requestTrip(OWNER)!
    expect(checkTrip(trip, 'Dubrovnik - Krakow, Ryanair, €29.79')).toBe('yes')
    expect(checkTrip(trip, 'Flights from Tivat to Belgrade')).toBe('yes')
    expect(checkTrip(trip, 'London to Dubrovnik from £40')).toBe('no')
    expect(checkTrip(trip, 'Turkish Airlines, $700-800, long layover in Istanbul')).toBe('unknown')
    const ru = requestTrip('из Дубровника или Тивата в Милан')!
    expect(checkTrip(ru, 'Дубровник — Милан, 89 €')).toBe('yes')
    expect(checkTrip(ru, 'Милан — Дубровник')).toBe('no')
    const ny = requestTrip('from New York to Miami')!
    expect(checkTrip(ny, 'Dallas to Miami $89')).toBe('no')
    expect(checkTrip(ny, 'New York - Miami $89')).toBe('yes')
    // a route of its own, naming none of the trip's places (it1: "Flight Hartford - Florida (BDL - USFL)" was kept)
    expect(checkTrip(ny, 'Flight Hartford - Florida (BDL - USFL) $177+')).toBe('no')
    expect(checkTrip(ny, 'Boston (BOS) to Fort Lauderdale (FLL)')).toBe('no')
    expect(checkTrip(ny, 'Spirit Airlines - Book cheap flights $84')).toBe('unknown')
    // the trip's own airports by code (it3: codes the app knows are evidence; an unknown one proves nothing)
    expect(checkTrip(ny, 'JFK–MIA American Airlines $159')).toBe('yes')
    expect(checkTrip(ny, 'MIA–JFK American Airlines $159')).toBe('no')
    expect(checkTrip(ny, 'BDL–MIA Breeze $79')).toBe('unknown')
  })

  it('writes the conditions once: one date range, the price, no trip ends, no bare kind of thing', () => {
    const checks = requestChecks(OWNER, ['flight', 'under 100 euro', 'December 26th', 'December 30th'])
    expect(isTripCond('from Dubrovnik or Tivat', checks.trip)).toBe(true)
    expect(isTripCond('to any European city', checks.trip)).toBe(true)
    const must = withChecks(['flight', 'under 100 euro', 'December 26th', 'December 30th', 'from Dubrovnik or Tivat'], checks, isDateCond)
    expect(must).toEqual(['flight', 'under 100 euro', 'December 26–30'])
    expect(offerMust('flight', must, OWNER, ['Dubrovnik', 'Tivat'])).toEqual(['under 100 euro', 'December 26–30'])
    // a brand or model the request names stays the first condition
    const rav = 'Find me a used Toyota RAV4, 2019 or newer, under $22,000 near Denver'
    expect(specificItem('used Toyota RAV4', rav)).toBe(true)
    expect(specificItem('flight', OWNER, ['Dubrovnik', 'Tivat'])).toBe(false)
    expect(offerMust('used Toyota RAV4', ['2019 or newer', 'under $22,000'], rav, ['Denver'])[0]).toBe('used Toyota RAV4')
  })

  it('keeps the way of a trip when the item is that way (phone runs 9-10: item «поезд» dropped «поездом», flights fit)', () => {
    const d = 'Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле. Ищи 15 минут.'
    expect(offerMust('поезд', ['поездом', 'на эту пятницу', '1 января'], d, ['Москва', 'Казань'], ['поездом'])).toEqual(['поездом', 'на эту пятницу', '1 января'])
    const p = asPlan({ goal: 'билеты на поезд Москва — Казань', item: 'поезд', kinds: ['поезд'], resultKind: 'offer', must: ['на эту пятницу'], places: ['Москва', 'Казань'] }, { description: d, mode: 'find' } as never, new Date('2026-12-30T20:00:00Z'))
    expect(p.must).toContain('поездом')
    // the day by its word is the code's date, not a condition of its own for the model
    expect(p.must).toEqual(['поездом', '1 января'])
    expect(isDateCond('суббота')).toBe(true)
    expect(isDateCond('next Saturday')).toBe(true)
    expect(isDateCond('доставка в субботу')).toBe(false)
    expect(codeVerdict('поездом', p.checks, isDateCond, [''], [], 'Победа — от 1 695 ₽ · ежедневно')).toBe('no')
  })

  it('plans the owner\'s task with the checks and searches from each start, not "Dubrovnik Tivat"', () => {
    const brief = { description: OWNER, hours: 2, maxLeads: 0, mode: 'find' as const, watch: true, alertBelow: 100 }
    const plan = asPlan(
      {
        goal: 'cheap flights', item: 'flight', kinds: ['flight', 'cheap flights'], must: ['flight', 'under 100 euro', 'December 26th', 'December 30th'],
        places: ['Dubrovnik', 'Tivat', 'any European city'], fields: ['price', 'dates'], words: ['cheap flights'], languages: ['en'], resultKind: 'offer',
      },
      brief as never
    )
    expect(plan.checks).toMatchObject({ price: { max: 100, cur: 'EUR' }, dates: { from: '12-26', to: '12-30' }, trip: { from: ['Dubrovnik', 'Tivat'], to: [] } })
    expect(plan.must).toEqual(['under 100 euro', 'December 26–30'])
    expect(plan.areas).toEqual(['Dubrovnik', 'Tivat'])
    const qs = seedQueries(plan, brief as never).map((q) => q.text)
    expect(qs).toContain('flight from Dubrovnik December 26')
    expect(qs).toContain('cheap flight from Tivat')
    expect(qs).toContain('flight from Dubrovnik December 30')
    expect(qs).toContain('Tivat airport departures airlines')
    expect(qs.some((q) => /Dubrovnik Tivat/.test(q))).toBe(false)
    expect(qs.some((q) => /reddit|reviews/.test(q))).toBe(false)
  })

  it('the thing a request names: the make, model and size are read off the offer (sb3b: Tiguans and an F-150 passed as a RAV4)', () => {
    const rav = 'Find me a used Toyota RAV4, 2019 or newer, under $22,000 near Denver'
    expect(namedTokens('used Toyota RAV4', rav, ['Denver'])).toEqual(['Toyota', 'RAV4'])
    expect(checkNamed(['Toyota', 'RAV4'], '2019 Toyota RAV4 LE, $15,999, 64,659 miles')).toBe('yes')
    expect(checkNamed(['Toyota', 'RAV4'], '2019 Volkswagen Tiguan $12,966')).toBe('no')
    expect(checkNamed(['Toyota', 'RAV4'], '2020 Ford F-150 XL')).toBe('no')
    expect(checkNamed(['Toyota', 'RAV4'], '2026 Toyota 4Runner 2.4L')).toBe('no')
    const tyres = 'Нужны зимние шины 205/55 R16, комплект из 4 штук, можно б/у, в Новосибирске'
    expect(namedTokens('шины 205/55 R16', tyres)).toEqual(['205/55', 'R16'])
    expect(checkNamed(['205/55', 'R16'], 'Triangle PL01 SnowLink 215/65 R16')).toBe('no')
    expect(checkNamed(['205/55', 'R16'], 'Nokian Hakkapeliitta 9 205/55 R16 б/у 4 шт, 12 000 ₽')).toBe('yes')
    const bosch = 'Хочу купить посудомоечную машину Bosch шириной 45 см в Казани'
    expect(namedTokens('Bosch', bosch)).toEqual(['Bosch'])
    expect(checkNamed(['Bosch'], 'Kuppersberg GS 4505, 29 990 ₽')).toBe('no')
    // a model code alone may be the Bosch: not dropped
    expect(checkNamed(['Bosch', '45'], 'SMV4HVX33E 45 см, 39 990 ₽')).toBe('unknown')
    expect(checkNamed(['Bosch', '45'], 'Bosch SPV2HKX42E 60 см')).toBe('no')
  })

  it('the earliest year: "2019 or newer", "от 2019 года"', () => {
    expect(yearMin('used Toyota RAV4, 2019 or newer, under $22,000')).toBe(2019)
    expect(yearMin('машина не старше 2018 года')).toBe(2018)
    expect(yearMin('a plumber in Denver')).toBeUndefined()
    expect(checkYear(2019, '2021 Toyota RAV4 AWD LE')).toBe('yes')
    expect(checkYear(2019, '2017 Toyota RAV4 XLE $14,500')).toBe('no')
    expect(checkYear(2019, 'Toyota RAV4 LE')).toBe('unknown')
    const rav = 'Find me a used Toyota RAV4, 2019 or newer, under $22,000 near Denver'
    const checks = requestChecks(rav, ['2019 or newer', 'under $22,000'], 'used Toyota RAV4', ['Denver'])
    expect(checks.yearMin).toBe(2019)
    expect(checks.named).toEqual([{ cond: 'used Toyota RAV4', tokens: ['Toyota', 'RAV4'] }])
    const v = (cond: string, own: string, price = '') => codeVerdict(cond, checks, () => false, [own], [price, own], own)
    expect(v('used Toyota RAV4', '2019 Volkswagen Tiguan')).toBe('no')
    expect(v('2019 or newer', '2017 Toyota RAV4')).toBe('no')
    expect(v('under $22,000', '2021 Toyota RAV4', '$12,999')).toBe('yes')
  })

  it('words that only say the request back are no evidence (it1: a route page passed as a January 10 fare)', () => {
    const req = 'Нужно купить билет на самолёт Москва — Казань на 10 января, в одну сторону'
    expect(echoes('Поиск билетов на самолёт Москва — Казань на 10 января', req)).toBe(true)
    expect(echoes('Nordwind, 10 января, вылет 22:00, 3 341 ₽, Шереметьево', req)).toBe(false)
    expect(echoes('цены на прямые рейсы', req)).toBe(false)
    expect(echoes('New York (LGA) to Miami, one-way $89, Jan 9', 'One-way flight from New York to Miami on January 10')).toBe(false)
    expect(echoes('one-way New York to Miami on January 10', 'One-way flight from New York to Miami on January 10')).toBe(true)
  })

  it('a model\'s note with its own verdicts taken out (it2: "Meets criteria: used Toyota RAV4 (No)" passed a Nissan)', () => {
    const must = ['used Toyota RAV4', '2019 or newer', 'under $22,000', 'near Denver']
    const note = 'Private Seller. Price: $3,400. Condition: unknown. Mileage: 99,000. Meets criteria: used Toyota RAV4 (No), 2019 or newer (No), under $22,000 (Yes)'
    expect(unechoed(note, must)).toBe('Private Seller. Price: $3,400. Condition: unknown. Mileage: 99,000.')
    expect(unechoed('2021 Toyota RAV4 LE, 41k miles, used Toyota RAV4 (yes)', must)).toBe('2021 Toyota RAV4 LE, 41k miles,')
    // the thing's own state and size stay unless a verdict follows (it8 12-25: «Б/у, цена 14 000 ₽» lost its «Б/у»)
    const phone = ['б/у iPhone 13 128 ГБ', '128 ГБ', 'б/у', 'до 30 000 рублей']
    const pc = requestChecks('Куплю б/у iPhone 13 на 128 ГБ в Москве, недорого, до 30 000 рублей.', phone)
    expect(unechoed('Б/у, цена 14 000 ₽', phone, pc)).toBe('Б/у, цена 14 000 ₽')
    expect(unechoed('iPhone 13 128 ГБ, б/у (да), до 30 000 рублей (да)', phone, pc)).toBe('iPhone 13 128 ГБ, ,')
    expect(codeVerdict('б/у', pc, isDateCond, [unechoed('Б/у, цена 14 000 ₽', phone, pc)], [], 'iPhone 13 128gb')).toBe('yes')
    const v = codeVerdict('used Toyota RAV4', requestChecks('Find me a used Toyota RAV4, 2019 or newer, under $22,000 near Denver', must), isDateCond, [], [], `Nissan Versa ${unechoed(note, must)}`)
    expect(v).toBe('no')
    // a price fact with no money sign is in the request's money (it2: "25,893" for a $22,000 limit)
    expect(checkPrice({ max: 22000, cur: 'USD' }, '25,893')).toBe('no')
    expect(checkPrice({ max: 22000, cur: 'USD' }, '18 900')).toBe('yes')
    expect(checkPrice({ max: 22000, cur: 'USD' }, '', 'Mileage: 99,000')).toBe('unknown')
    // another model of the make is no match; a part named after the thing is no offer of it (it3, used RAV4)
    expect(checkNamed(['Toyota', 'RAV4'], '2025 Toyota Corolla LE · 42K mi · $19,998')).toBe('no')
    expect(checkNamed(['Toyota', 'RAV4'], '2019 Toyota Sienna XLE')).toBe('no')
    expect(checkNamed(['Toyota', 'RAV4'], 'Used 2019 Toyota RAV 4 XLE')).toBe('unknown')
    expect(checkNamed(['Toyota', 'RAV4'], 'Certified 2020 Toyota Rav-4 LE')).toBe('unknown')
    expect(checkNamed(['Toyota', 'RAV4'], 'Toyota Certified Used Vehicles, Denver')).toBe('unknown')
    const rav = 'Find me a used Toyota RAV4, 2019 or newer, under $22,000 near Denver'
    expect(partName('2019-2024 Toyota Rav4 Oem black carpeted floor mat', rav)).toBeTruthy()
    expect(partName('2019 to 2022 Toyota Rav-4 Rack and Pinion', rav)).toBeTruthy()
    expect(partName('2021 Toyota RAV4 XLE AWD', rav)).toBeUndefined()
    expect(partName('Чехлы на сиденья Toyota RAV4', 'Куплю б/у Toyota RAV4')).toBeTruthy()
    expect(partName('Зимние шины 205/55 R16 на дисках', 'Нужны зимние шины 205/55 R16, комплект')).toBeUndefined()
    // a part named last, after the thing (it8 12-25)
    const bike = 'an adult bike, used is fine, in Manchester, under £80'
    expect(partName('Carrera Hellcat 29 Large Mountain bike frame', bike)).toBe('frame')
    expect(partName('Bike Buddy Adult Rated Passenger Seat - For 14mm Axles', bike)).toBe('Seat')
    expect(partName('Huffy Rock Creek 26 inch Mountain Bike - 56301P7 (Blue)', bike)).toBeUndefined()
    expect(partName('Adult mountain bike with lights', bike)).toBeUndefined()
    expect(partName('Michelin Alpin 6 205/55 R16 winter tyres', 'winter tires 205/55 R16 near Denver')).toBeUndefined()
    expect(partName('Шины новые 28 дюймов', 'Ищу велосипед очень дёшево: взрослый, можно б/у')).toBeTruthy()
    expect(partName('Шины зимние 205/55 R16 Nordman', 'Нужны зимние шины 205/55 R16')).toBeUndefined()
    expect(partName('Seat covers for RAV4', 'seat covers for a Toyota RAV4')).toBeUndefined()
    // a route in airport or city codes (it3: aviasales' Kazan → Moscow page kept for Moscow → Kazan)
    const mk = { from: ['Москва'], to: ['Казань'] }
    expect(checkTrip(mk, routeInUrl('https://www.aviasales.ru/routes/kzn/mow'))).toBe('no')
    expect(checkTrip(mk, routeInUrl('https://www.aviasales.ru/routes/mow/kzn'))).toBe('yes')
    expect(checkTrip(mk, routeInUrl('https://www.aviasales.ru/search/MOW1001KZN1'))).toBe('yes')
    // a train board's route page in transliterated names (12-31 phone run 30: tutu.ru's Kazan → Moscow page)
    expect(routeInUrl('https://www.tutu.ru/poezda/Kazan/Moskva/')).toBe('Kazan→Moskva')
    expect(checkTrip({ from: ['Москвы'], to: ['Казань'] }, routeInUrl('https://www.tutu.ru/poezda/Kazan/Moskva/'))).toBe('no')
    expect(checkTrip({ from: ['Москвы'], to: ['Казань'] }, routeInUrl('https://www.tutu.ru/poezda/Moskva/Kazan/?date=02.01.2027'))).toBe('yes')
    expect(routeInUrl('https://www.tutu.ru/poezda/Kazanskiy_vokzal/')).toBe('')
    // only a link's route is read in Latin letters: a page's "permit" is no Пермь
    expect(checkTrip({ from: ['Москва'], to: ['Пермь'] }, 'parking permit required')).toBe('unknown')
    expect(checkTrip(mk, 'Победа, SVO→LED, 2 990 ₽')).toBe('no')
    expect(checkTrip({ from: ['New York'], to: ['Miami'] }, 'Frontier EWR→MIA 10 Jan, 105 €')).toBe('yes')
    const dt = { from: ['Dubrovnik', 'Tivat'], to: [] }
    expect(checkTrip(dt, 'Ryanair: DBV→STN 10:05–12:00')).toBe('yes')
    expect(checkTrip(dt, 'Ryanair: TIA→MXP 06:20')).toBe('unknown')
    expect(checkTrip(dt, 'price in EUR-USD')).toBe('unknown')
    expect(routeInUrl('https://www.expedia.com/lp/airports/dbv/flights-from-dubrovnik-airport')).toBe('')
    // the request as a search keeps its last condition (owner2: "under 100 euro" was cut at 120 characters)
    expect(requestQuery(OWNER)).toBe('tickets from Dubrovnik or Tivat on days December 26th through December 30th to any European city that are under 100 euro')
    expect(requestQuery('Нужно купить билет на самолёт Москва — Казань на 10 января, в одну сторону')).toBe('купить билет на самолёт Москва — Казань на 10 января, в одну сторону')
    expect(requestQuery('x '.repeat(100)).length).toBeLessThanOrEqual(150)
    // a season holding the days asked is no other date (it3: "Nonstop 1h 25m on 3/30 to 12/31. Price: $26")
    const dec = requestDates('December 26th through December 30th')!
    expect(checkDates(dec, 'Nonstop 1h 25m on 3/30 to 12/31. Price: $26')).toBe('unknown')
    expect(checkDates(dec, 'round trip $140, Dec 9 - Dec 19')).toBe('no')
    expect(checkDates(dec, 'Ryanair, Sat 27 Dec, €36.99')).toBe('yes')
  })
})

describe('sizes the request asks for (it5 12-24: "шириной 45 см" lost, 60 cm dishwashers kept; "205/55 R16" became "R16")', () => {
  const TYRES = 'Нужны зимние шины 205/55 R16, комплект из 4 штук, можно б/у, в Новосибирске. Где дешевле всего?'
  const DISH = 'Хочу купить посудомоечную машину Bosch шириной 45 см в Казани, подешевле, с доставкой'

  it('a tyre size and a number with its unit are read off the request as it writes them', () => {
    expect(requestSpecs(TYRES)).toEqual([{ cond: '205/55 R16', unit: 'tyre', values: [205, 55, 16] }])
    expect(requestSpecs(DISH)).toEqual([{ cond: 'шириной 45 см', unit: 'cm', values: [45], dim: 'w' }])
    expect(requestSpecs('iPhone 13 на 128 ГБ, до 30000 рублей')).toEqual([{ cond: '128 ГБ', unit: 'gb', values: [128] }])
    expect(requestSpecs('a 55" TV under $500')[0]).toMatchObject({ unit: 'in', values: [55] })
    expect(requestSpecs('комплект из 4 штук, 10 л.с., до 7000 ₽')).toEqual([])
  })

  it('checks the make of a condition that also says the size (it8 12-25: Korting "met" «посудомоечная машина Bosch 45 см»)', () => {
    const must = ['посудомоечная машина Bosch 45 см', 'шириной 45 см']
    const checks = requestChecks(DISH, must, 'посудомоечная машина Bosch 45 см', ['Казань'])
    expect(checks.named?.find((n) => n.cond === must[0])?.tokens).toEqual(['Bosch'])
    expect(codeVerdict(must[0], checks, () => false, ['', ''], ['', ''], 'Korting KDI 60460 SD Встраиваемая посудомоечная машина')).toBe('no')
    expect(codeVerdict(must[0], checks, () => false, ['', ''], ['', ''], 'BOSCH/Встраиваемая посудомоечная машина узкая 45 см, SPV2IKX10E')).toBe('yes')
    // a tyre size alone is still only the size's
    expect(requestChecks(TYRES, ['205/55 R16']).named).toBeUndefined()
  })

  it('checks an offer by the size it shows, of the same dimension', () => {
    const [w45] = requestSpecs(DISH)
    expect(checkSpec(w45, 'Bosch SPV2HKX39E, 45 см, 9 комплектов')).toBe('yes')
    expect(checkSpec(w45, 'Bosch SPS4HMI10E ширина 44.8 см')).toBe('yes')
    expect(checkSpec(w45, 'Посудомоечная машина Bosch SMS25AW01R 60 см')).toBe('no')
    expect(checkSpec(w45, 'Bosch SMV4HVX31E, ширина 59.8 см, высота 81.5 см')).toBe('no')
    expect(checkSpec(w45, 'Bosch Serie 2, высота 85 см')).toBe('unknown')
    expect(checkSpec(w45, 'Bosch 60x85x55 см')).toBe('unknown')
    expect(checkSpec(w45, 'Bosch Serie 4')).toBe('unknown')
    const [tyre] = requestSpecs(TYRES)
    expect(checkSpec(tyre, 'Nokian Hakkapeliitta R5 205/55R16 94R')).toBe('yes')
    expect(checkSpec(tyre, 'Шина 125/70R16 докатка')).toBe('no')
    expect(checkSpec(tyre, 'Зимние шины R16 в Новосибирске')).toBe('unknown')
  })

  it("the plan's part of a size gives way to the size, and code checks it", () => {
    const checks = requestChecks(TYRES, ['R16', 'б/у'], 'зимние шины', ['Новосибирск'])
    expect(checks.trip).toBeUndefined()
    expect(checks.specs?.[0].cond).toBe('205/55 R16')
    expect((checks.named ?? []).some((n) => n.cond === 'R16')).toBe(false)
    const must = withChecks(['R16', 'б/у'], checks, () => false)
    expect(must).toEqual(['205/55 R16', 'комплект из 4 штук', 'б/у'])
    expect(codeVerdict('205/55 R16', checks, () => false, [], [], 'Шина 125/70R16')).toBe('no')
    const dish = requestChecks(DISH, ['Bosch', 'с доставкой'], 'посудомоечная машина', ['Казань'])
    expect(withChecks(['Bosch', 'с доставкой'], dish, () => false)).toEqual(['шириной 45 см', 'Bosch', 'с доставкой'])
    expect(codeVerdict('шириной 45 см', dish, () => false, [], [], 'Bosch SMS25AW01R 60 см')).toBe('no')
    // a menu's "узкие 45 см" on the page only makes the offer's "no" unsure
    expect(codeVerdict('шириной 45 см', dish, () => false, [], [], 'Bosch SMS25AW01R 60 см', 'Каталог: узкие 45 см, полноразмерные 60 см')).toBe('unknown')
  })

  it('"из" that is "of" is no trip; a trip starts at a place or the request travels', () => {
    expect(requestTrip(TYRES)).toBeUndefined()
    expect(requestTrip('Диван из натуральной кожи в Казани')).toBeUndefined()
    expect(requestTrip('как добраться из москвы в казань 10 января')).toEqual({ from: ['москвы'], to: ['казань'] })
    expect(requestTrip('как добраться из москвы в казань')).toEqual({ from: ['москвы'], to: ['казань'] })
    expect(requestTrip('Из Москвы в Казань подешевле')).toEqual({ from: ['Москвы'], to: ['Казань'] })
    expect(requestTrip('used RAV4 from 2019 to 2022')).toBeUndefined()
  })
})

describe('who the thing is for (it5 12-24: an adult bike search kept a 20" children\'s bike and 1:8 toy models)', () => {
  const BIKE = 'Ищу велосипед очень дёшево: взрослый, можно б/у, в Нижнем Новгороде, до 7000 рублей. Поищи для меня в течение недели.'
  it('reads it off the request and checks the offer\'s own words', () => {
    const a = requestAudience(BIKE)!
    expect(a).toEqual({ cond: 'взрослый', who: 'adult', wheels: true })
    expect(checkAudience(a, 'Велосипед детский Stels Pilot 20"')).toBe('no')
    expect(checkAudience(a, 'Велосипед подростковый 24')).toBe('no')
    expect(checkAudience(a, 'Велосипед складной взрослый')).toBe('yes')
    expect(checkAudience(a, 'Велосипед городской Stels Navigator')).toBe('unknown')
    // a child's wheels, not a frame size (it8 12-25)
    const bike = requestAudience('Ищу велосипед очень дёшево: взрослый, можно б/у')!
    expect(checkAudience(bike, 'NovaTrack Prime 16" 5 000 ₽')).toBe('no')
    expect(checkAudience(bike, 'Stels Navigator 500, рама 16", колёса 26"')).toBe('unknown')
    expect(checkAudience(bike, 'Велосипед складной 20 дюймов')).toBe('unknown')
    expect(checkAudience(requestAudience('an adult dishwasher')!, 'Bosch 16 in')).toBe('unknown')
    expect(requestAudience('Нужен самокат для ребёнка 7 лет')).toMatchObject({ who: 'child' })
    expect(requestAudience('Нужны зимние шины 205/55 R16')).toBeUndefined()
    const checks = requestChecks(BIKE, ['до 7000 рублей'], 'велосипед', ['Нижний Новгород'], (w) => w === 'б/у')
    expect(withChecks(['до 7000 рублей'], checks, () => false)).toEqual(['взрослый', 'до 7000 рублей'])
    expect(codeVerdict('взрослый', checks, () => false, [], [], 'Велосипед детский 20')).toBe('no')
    expect(codeVerdict('взрослый', checks, () => false, [], [], 'Велосипед городской')).toBeUndefined()
  })

  it('a scale model or a toy is not the thing', () => {
    expect(partName('Горный велосипед Downhill 1:8, оранжевый', BIKE)).toBe('1:8')
    expect(partName('Миниатюрный велосипед из сплава', BIKE)).toBe('Миниатюрный')
    expect(partName('Велосипед Stels 26"', BIKE)).toBeUndefined()
  })
})

describe('the price limit written without the money (it5 12-24: 28 iPhones skipped as "not до 30 000")', () => {
  const PHONE = 'Куплю б/у iPhone 13 на 128 ГБ в Москве, недорого, до 30 000 рублей. Найди объявления.'
  it('is the price, checked once by code, never a name with "30" and "000"', () => {
    const must = ['б/у', 'iPhone 13', '128 ГБ', 'до 30 000']
    const checks = requestChecks(PHONE, must, 'iPhone 13', ['Москва'])
    expect(checks.price).toEqual({ max: 30000, cur: 'RUB' })
    expect((checks.named ?? []).some((n) => n.cond === 'до 30 000')).toBe(false)
    const conds = withChecks(must, checks, () => false)
    expect(conds).toEqual(['128 ГБ', 'б/у', 'iPhone 13', 'до 30000 ₽'])
    expect(codeVerdict('128 ГБ', checks, () => false, [], [], 'Apple/iPhone 13 128 ГБ, синий, Восстановленный')).toBe('yes')
    expect(codeVerdict('128 ГБ', checks, () => false, [], [], 'Apple iPhone 13 256 ГБ')).toBe('no')
    // another limit stays what it is
    expect(withChecks(['до 25 000'], checks, () => false)).toContain('до 25 000')
  })
})

describe('new or used (it5 12-24: new WB bikes listed as meeting «б/у» on the model\'s word)', () => {
  it('reads it off the request unless the request only allows it', () => {
    expect(requestState('Куплю б/у iPhone 13 на 128 ГБ в Москве')).toEqual({ want: 'used' })
    expect(requestState('велосипед, можно б/у', (w) => w === 'б/у')).toBeUndefined()
    expect(requestState('шины новые или б/у')).toBeUndefined()
    expect(requestState('a brand new Toyota RAV4')).toEqual({ want: 'new' })
    expect(requestState('билеты на новый год в Казань')).toBeUndefined()
  })
  it('is checked on the offer\'s own words and facts; only a condition that says just that is checked', () => {
    const used = { want: 'used' as const }
    expect(checkState(used, 'Apple/iPhone 13 128 ГБ, Восстановленный')).toBe('yes')
    expect(checkState(used, 'Велосипед мужской stels · состояние: новое')).toBe('no')
    expect(checkState(used, 'iPhone 13, в отличном состоянии')).toBe('yes')
    expect(checkState(used, 'Велосипед городской')).toBe('unknown')
    expect(checkState(used, 'New Balance 574')).toBe('unknown')
    expect(isStateCond('б/у')).toBe(true)
    expect(isStateCond('used')).toBe(true)
    expect(isStateCond('used Toyota RAV4')).toBe(false)
    const checks = requestChecks('Куплю б/у iPhone 13 в Москве до 30 000 рублей', ['iPhone 13'], 'iPhone 13', ['Москва'])
    expect(withChecks(['iPhone 13', 'с гарантией'], checks, () => false)).toEqual(['б/у', 'iPhone 13', 'с гарантией', 'до 30000 ₽'])
    expect(codeVerdict('б/у', checks, () => false, ['состояние: новое'], [], 'Apple iPhone 13 128 ГБ')).toBe('no')
    expect(codeVerdict('б/у', checks, () => false, [''], [], 'Apple iPhone 13')).toBeUndefined()
  })
})

describe('a list headed with the size lists that size (it6 12-24: Bosch entries of a "45 см" category stayed unconfirmed)', () => {
  const DISH = 'Хочу купить посудомоечную машину Bosch шириной 45 см в Казани, подешевле, с доставкой'
  it('an entry silent on the size has it; one that says another size does not', () => {
    const checks = requestChecks(DISH, ['Bosch'], 'посудомоечная машина', ['Казань'])
    const head = 'посудомоечная машина Bosch 45 см Посудомоечные машины Bosch 45 см - купить по низкой цене на Яндекс Маркете category posudomoyechnyye mashiny bosch 45 sm'
    expect(headingSays(checks.specs![0], head)).toBe(true)
    expect(headingSays(checks.specs![0], 'Посудомоечные машины 45 и 60 см')).toBe(false)
    expect(codeVerdict('шириной 45 см', checks, () => false, [], [], 'Bosch SPV2HKX39E', '', head)).toBe('yes')
    expect(codeVerdict('шириной 45 см', checks, () => false, [], [], 'Bosch SMV4HVX03E 60 см', '', head)).toBe('no')
    expect(codeVerdict('шириной 45 см', checks, () => false, [], [], 'Bosch SPV2HKX39E', '', 'Посудомоечные машины Bosch')).toBe('unknown')
    const tyres = requestChecks('Нужны зимние шины 205/55 R16 в Новосибирске', [], 'зимние шины', ['Новосибирск'])
    expect(codeVerdict('205/55 R16', tyres, () => false, [], [], 'Goodyear Ice Navi 6', '', 'Зимние шины 205/55 R16 б/у в Новосибирске')).toBe('yes')
  })
})

describe('how many in one go (it6 12-24: every drom tyre skipped as "not a set of 4" on the model\'s word)', () => {
  const TYRES = 'Нужны зимние шины 205/55 R16, комплект из 4 штук, можно б/у, в Новосибирске. Где дешевле всего?'
  const q = requestQuantity(TYRES)!
  it('reads the count the request asks for', () => {
    expect(q).toEqual({ cond: 'комплект из 4 штук', n: 4 })
    expect(requestQuantity('winter tyres 205/55 R16, set of 4, Leeds')?.n).toBe(4)
    expect(requestQuantity('Нужны 2 шт. стоек амортизатора')?.n).toBe(2)
    expect(requestQuantity('iPhone 13 128 ГБ б/у в Москве')).toBeUndefined()
    expect(requestQuantity('Зимние шины 205/55 R16')).toBeUndefined()
  })
  it('the same count is a yes, another a no, none said is unknown', () => {
    expect(checkQuantity(q, 'Nokian Hakkapeliitta 9 205/55 R16 б/у 4 шт, 12 000 ₽')).toBe('yes')
    expect(checkQuantity(q, 'Комплект из 4 шин Dunlop Winter Maxx')).toBe('yes')
    expect(checkQuantity(q, 'Dunlop SP Winter Ice 01, 2 шт., 6 000 ₽')).toBe('no')
    expect(checkQuantity(q, 'Dunlop Winter Maxx WM02, 205/55 R16, цена 21 000 ₽')).toBe('unknown')
  })
  it("a shop's stock and a price per piece say nothing of the set", () => {
    expect(checkQuantity(q, 'Michelin X-Ice North 4, в наличии: 12 шт, 7 600 ₽')).toBe('unknown')
    expect(checkQuantity(q, 'Cordiant Snow Cross 2, 5 900 ₽ за 1 шт')).toBe('unknown')
    expect(checkQuantity(q, 'Yokohama iceGuard 4 шт, в наличии 8 шт')).toBe('yes')
    // a shop's piece and its stock are no set (it8 12-25)
    expect(checkQuantity(q, 'Viatti Brina V-521 205/55 R16 1 шт 5 200 ₽ В корзину')).toBe('unknown')
    expect(checkQuantity(q, 'Cordiant Winter Drive 205/55 R16, 2 шт в наличии, 4 900 ₽')).toBe('unknown')
  })
  it('code answers it, never the model; a list headed with the count lists sets', () => {
    const checks = requestChecks(TYRES, ['205/55 R16', 'комплект из 4 штук'], 'зимние шины')
    expect(checks.named?.some((n) => n.cond === 'комплект из 4 штук')).toBeFalsy()
    expect(codeVerdict('комплект из 4 штук', checks, () => false, [''], [''], 'Dunlop Winter Maxx WM02, 205/55 R16')).toBe('unknown')
    expect(codeVerdict('комплект из 4 штук', checks, () => false, [''], [''], 'Dunlop Winter Maxx WM02', '', 'Шины 205/55 R16, комплект 4 шт')).toBe('yes')
  })
})

describe('how long the trip may take (it6 12-24: a 12h 25m fare "met every condition" of a trip of at most five hours)', () => {
  const EN = 'Find tickets from Dubrovnik or Tivat to Milan, going on December 26 or 27, 2026, and coming back on December 30 or 31, 2026. Find me the best prices: under 200 € total, with total trip time no more than five hours.'
  const RU = 'Найди билеты из Дубровника или Тивата в Милан: туда 26 или 27 декабря 2026, обратно 30 или 31 декабря 2026. Нужны лучшие цены: до 200 € за всё, общее время в пути не больше 5 часов.'
  it('reads the limit in words or digits', () => {
    expect(requestDuration(EN)).toEqual({ cond: 'trip time at most 5 h', max: 300 })
    expect(requestDuration(RU)).toEqual({ cond: 'в пути не больше 5 ч', max: 300 })
    expect(requestDuration('Find me tickets from Dubrovnik to any European city under 100 euro')).toBeUndefined()
    expect(durationsIn('Vueling US$80 · 12h 25m (one-way)')).toEqual([745])
    expect(durationsIn('Option 6 — 1 stop (ZAG), 3h 5m, Sat, Dec 26. Layover at Velika Gorica (ZAG): 55m')).toEqual([185])
    expect(durationsIn('время в пути 4 ч 30 мин')).toEqual([270])
  })
  it('the longest time given decides; none given is unknown', () => {
    const d = requestDuration(EN)!
    expect(checkDuration(d, 'Vueling Airlines US$80 flight duration 12h 25m (one-way)')).toBe('no')
    expect(checkDuration(d, 'Air Serbia JU 683 $105 4 hours and 30 minutes')).toBe('yes')
    expect(checkDuration(d, 'Air Serbia JU 683 $76 55 hours and 40 minutes')).toBe('no')
    // only the clocks given (it8 12-25): far over the limit is a no, near it unknown (time zones)
    expect(checkDuration(d, 'Flight on December 28, 2026, from Tivat Aeroporto 08:10 to Milano Malpensa Aeroporto 19:50')).toBe('no')
    expect(checkDuration(d, 'TIV 10:05 → MXP 11:40')).toBe('unknown')
    expect(checkDuration(d, 'вылет 22:30, прилёт 01:15')).toBe('unknown')
    expect(checkDuration(d, 'Tivat 12.12 departures, 10:00')).toBe('unknown')
    expect(checkDuration(d, 'Volotea €84.92')).toBe('unknown')
  })
  it('is a condition code answers, put in place of the plan\'s wording', () => {
    const checks = requestChecks(RU, ['цена до 200 евро', 'общее время в пути не более 5 часов', '26–27 декабря'], 'билеты', ['Дубровник', 'Тиват', 'Милан'])
    const must = withChecks(['цена до 200 евро', 'общее время в пути не более 5 часов', '26–27 декабря'], checks, (c) => /декабр/.test(c))
    expect(must).toContain('в пути не больше 5 ч')
    expect(must).not.toContain('общее время в пути не более 5 часов')
    expect(codeVerdict('в пути не больше 5 ч', checks, () => false, ['время в пути: 12 ч 25 мин'], [''], 'Vueling')).toBe('no')
  })
})

describe('a trip named by its airports (it6 12-24: exa.ai itineraries to "Ferno [VA] (MXP)" dropped as other routes)', () => {
  const trip = requestTrip('Find tickets from Dubrovnik or Tivat to Milan, going on December 26 or 27')!
  it('an end written only as its airport code is that end', () => {
    expect(checkTrip(trip, 'Option 1 — 1 stop (BEG), 4h 45m: Dubrovnik (DBV) → Belgrade (BEG) → Ferno [VA] (MXP)')).toBe('yes')
    expect(checkTrip(trip, 'Option 6: Dubrovnik (DBV) 13:05 → Velika Gorica (ZAG) → Orio al Serio [BG] (BGY) 16:10')).toBe('yes')
    expect(checkTrip(trip, 'Croatia Airlines Dubrovnik (DBV) → Velika Gorica (ZAG)')).toBe('no')
    expect(checkTrip(trip, 'Ferno [VA] (MXP) → Dubrovnik (DBV)')).toBe('no')
  })
  it('"arrival in Milan" is the trip itself, checked apart', () => {
    expect(isTripCond('arrival in Milan', trip)).toBe(true)
    expect(isTripCond('trip time at most 5 h', trip)).toBe(false)
  })
})

describe('a list headed with the asked days (it6 12-24: "TIV Departures | Sat, Dec 26, 2026")', () => {
  const checks = requestChecks('Find me tickets from Dubrovnik or Tivat on days December 26th through December 30th to any European city that are under 100 euro', ['December 26–30'])
  const d = checks.dates!.text
  it("dates its entries; an entry's own other date and a heading's other date do not", () => {
    expect(codeVerdict(d, checks, isDateCond, [''], [''], 'JU 681 Belgrade 06:00', '', 'TIV Departures | Sat, Dec 26, 2026 | Exa')).toBe('yes')
    expect(codeVerdict(d, checks, isDateCond, ['Mon, Aug 3'], [''], 'Ryanair Rome', '', 'TIV Departures | Sat, Dec 26, 2026')).toBe('no')
    expect(codeVerdict(d, checks, isDateCond, [''], [''], 'Volotea €54', '', 'Dubrovnik to Milan Flights: €54 Seen 23 Dec')).toBe('unknown')
  })
})

describe('accessories and other things named after a bike (it6 12-24: two helmets and a unicycle as adult bikes)', () => {
  const bike = "I'm looking for a bicycle, really cheap: an adult bike, used is fine, in Manchester, under £80."
  it('are no bike; a request for one keeps it', () => {
    expect(partName('NTA 8776 E-Bike & Mountain Bike Helmet for Adults Youth', bike)).toBeTruthy()
    expect(partName('20" Unicycle Height Adjustable Balance Training Bike Exercise For Adult Teenager', bike)).toBeTruthy()
    expect(partName('Велосипедный шлем взрослый', 'Нужен взрослый велосипед б/у')).toBeTruthy()
    expect(partName('Adult Tricycle Bike, Steel, Black, Rear Basket, Cruiser Bar', bike)).toBeUndefined()
    expect(partName('Huffy Rock Creek Mountain Bike 24" Unisex Purple, Adult', bike)).toBeUndefined()
    expect(partName('Giro Fixture MIPS helmet', 'a cheap bike helmet in Manchester')).toBeUndefined()
  })
})

describe('the wrong way with no end named (it6 12-24: "Helsinki HEL Dubrovnik DBV" for flights from Dubrovnik to any European city)', () => {
  const any = { from: ['Dubrovnik', 'Tivat'], to: [] }
  it('a route in codes that arrives at the start is no flight from it', () => {
    expect(checkTrip(any, 'Helsinki HEL Dubrovnik DBV')).toBe('no')
    expect(checkTrip(any, 'Dubrovnik DBV Helsinki HEL')).toBe('yes')
    expect(checkTrip(any, 'Ryanair: STN→DBV 10:05')).toBe('no')
    expect(checkTrip(any, 'Ryanair: DBV→STN 10:05–12:00')).toBe('yes')
    expect(checkTrip(any, 'Ryanair flights from Dubrovnik (DBV) to Helsinki Vantaa (HEL)')).toBe('yes')
  })
})

describe('the one train or flight a request names (12-31 phone run 27: «на поезд 130Х … на субботу» listed every train as a fit)', () => {
  const req = 'Найди билеты на поезд 130Х из Москвы в Казань на субботу подешевле.'
  it('reads it with its way, and code judges each offer by its own number', () => {
    const v = requestVehicle(req)
    expect(v).toEqual({ cond: 'поезд 130Х', code: '130Х' })
    expect(requestVehicle('find a flight DP 6843 from Moscow to Kazan on Sunday')).toEqual({ cond: 'flight DP6843', code: 'DP6843' })
    // no number, two, or no way's word: none
    expect(requestVehicle('Найди билеты на поезд из Москвы в Казань')).toBeUndefined()
    expect(requestVehicle('поезд 130Х или 128М из Москвы в Казань')).toBeUndefined()
    expect(requestVehicle('тур из Москвы в Анталью до 300К')).toBeUndefined()
    expect(checkVehicle(v!, 'tutu.ru: 130Х Казанский вокзал Казань Пасс 00:20–13:27')).toBe('yes')
    expect(checkVehicle(v!, 'Поезд 130X — от 1810 ₽')).toBe('yes')
    expect(checkVehicle(v!, 'tutu.ru: 274Х Казанский вокзал Казань Пасс 16:15–05:01')).toBe('no')
    expect(checkVehicle(v!, 'Москва, Казанский вкз. Казань Пасс, сидячий 19:16–07:50')).toBe('unknown')
    expect(isVehicleCond('поезд 130Х', v!)).toBe(true)
    expect(isVehicleCond('поездом', v!)).toBe(false)
  })
  it('is one of the plan\'s conditions, in place of the way, and never the model\'s yes', () => {
    const c = requestChecks(req, ['поездом', 'поезд 130Х', '2 января'], 'билеты на поезд', ['Москва', 'Казань'], undefined, new Date('2026-12-31T12:00:00Z'))
    expect(c.vehicle).toEqual({ cond: 'поезд 130Х', code: '130Х' })
    expect(c.named ?? []).toEqual([])
    const must = withChecks(['поездом', 'поезд 130Х', '2 января'], c, isDateCond)
    expect(must).toContain('поезд 130Х')
    expect(must).not.toContain('поездом')
    expect(codeVerdict('поезд 130Х', c, isDateCond, ['', ''], [], 'tutu.ru: 274Х Казанский вокзал Казань Пасс')).toBe('no')
    expect(codeVerdict('поезд 130Х', c, isDateCond, ['', ''], [], 'onetwotrip.com: Москва, Казанский вкз. Казань Пасс')).toBe('unknown')
    // another way of travel is no train, whatever its number (12-31 phone run 29: aviasales' Победа listed as close)
    expect(codeVerdict('поезд 130Х', c, isDateCond, ['', ''], [], 'Победа — от 1 694 ₽ · Ежедневно от 1 694 ₽')).toBe('no')
    expect(codeVerdict('поезд 130Х', c, isDateCond, ['', ''], [], 'DP6843 → Шереметьево (SVO) · Рейс Москва – Казань, отправление 02.01.2027 06:45')).toBe('no')
  })
})

describe('how the trip is made (it6 12-24: a train with a плацкарт fare among the fits of a plane ticket)', () => {
  const plane = 'Нужно купить билет на самолёт Москва — Казань на 10 января, в одну сторону'
  it('reads the one way a request names', () => {
    expect(requestMode(plane)).toEqual({ cond: 'самолётом', want: 'air' })
    expect(requestMode('One-way flight from New York to Miami on January 10')).toEqual({ cond: 'by plane', want: 'air' })
    expect(requestMode('Билет на поезд из Москвы в Казань')?.want).toBe('rail')
    // none named, or two: no check
    expect(requestMode('Find tickets from Dubrovnik or Tivat to Milan')).toBeUndefined()
    expect(requestMode('самолёт или поезд из Москвы в Казань')).toBeUndefined()
    // a trip ("поездка") is no train
    expect(requestMode('Поездка из Москвы в Казань на самолёте')?.want).toBe('air')
  })
  it('a schedule row is judged by the words it runs together', () => {
    const air = { cond: 'самолётом', want: 'air' as const }
    expect(checkMode(air, 'rasp.yandex.ru: DP 6843 Москва — КазаньПобедаBoeing 737-800 Шереметьево1 Казань1 ч 40 мин')).toBe('yes')
    expect(checkMode(air, 'rasp.yandex.ru: SU 1282 Москва — КазаньАэрофлот Шереметьево1 Казань1 ч 35 минэкономот')).toBe('yes')
    expect(checkMode(air, 'rasp.yandex.ru: 130Х Москва — КазаньЭРДЦ1 Казанский вокзал1 Казань-Пасс. 7 минплацкарт: 1900 ₽')).toBe('no')
    expect(checkMode(air, 'rasp.yandex.ru: Москва — КазаньТранспортный Мир Центральный автовокзал Казань')).toBe('no')
    expect(checkMode(air, 'rasp.yandex.ru: Москва — КазаньТК АКМА Автостанция Котельники Казань14 ч 30 мин')).toBe('no')
    // an airline named is a plane (it12 12-27: left to the model, «Победа» rows were "not by plane")
    expect(checkMode(air, 'Победа MOW → KZN 1 694 ₽')).toBe('yes')
    expect(checkMode({ cond: 'by plane', want: 'air' }, 'Frecciarossa FR 9525 Milano Centrale')).toBe('no')
    expect(checkMode({ cond: 'поездом', want: 'rail' }, 'Авиабилеты Москва — Казань, Аэрофлот')).toBe('no')
    // hand luggage, airports by their codes, a flight site's address (12-31 phone run 17: aviasales rows "by train")
    const rail = { cond: 'поездом', want: 'rail' as const }
    expect(checkMode(rail, 'chipfly.ru: с багажом 10 кг Ручная кладь → KZN 1 15:30–17:15')).toBe('no')
    expect(checkMode(rail, 'с багажом 23 кг Москва SVO 1 ч 40 м прямой KZN Казань 10:40–12:20')).toBe('no')
    expect(checkMode(rail, 'Москва → Казань 15:30–17:15 https://www.aviasales.ru/search/MOW0101KZN1')).toBe('no')
    // money codes are no airports, and a train row stays a train
    expect(checkMode(rail, 'Москва → Казань 00:20–13:27, 20 USD / 18 EUR')).toBe('unknown')
    expect(checkMode(rail, 'tutu.ru: 130Х Казанский вокзал Казань Пасс 00:20–13:27')).toBe('yes')
  })
  it('a Moscow station named after Kazan is no Kazan (12-30 phone run 14: tutu.ru rows)', () => {
    const trip = requestTrip('Найди билеты на поезд из Москвы в Казань')!
    expect(checkTrip(trip, '130Х 00:20 13:27 Казанский вокзал Казань Пасс 2 янв, сб Казанский вокзал Москва')).toBe('yes')
    expect(checkTrip(trip, '129Х 07:00 Казань Пасс 19:55 Казанский вокзал')).toBe('no')
  })
  it('a train number is a train; a list headed with trains only lists trains (12-30 phone run 14: tutu.ru «202Й» was "not by train")', () => {
    const rail = { cond: 'поездом', want: 'rail' as const }
    expect(checkMode(rail, 'tutu.ru: 202Й Фирменный 06:45 — 3 120 ₽')).toBe('yes')
    expect(checkMode(rail, 'tutu.ru: 024МДвухэтажный Фирменный 22:10')).toBe('yes')
    expect(checkMode(rail, '146Э «Ингушетия» 23:05')).toBe('yes')
    expect(checkMode({ cond: 'самолётом', want: 'air' }, 'tutu.ru: 202Й Фирменный 06:45')).toBe('no')
    // a flight number, a price, a length: no train
    expect(checkMode(rail, 'DP 6843 Москва — Казань 1 694 ₽')).toBe('no')
    expect(checkMode(rail, 'Москва — Казань 1 694 ₽ · 800 м до метро')).toBe('unknown')
    expect(checkMode(rail, 'Москва — Казань от 1 500Р')).toBe('unknown')
    expect(checkMode(rail, 'Москва — Казань от 1 500К')).toBe('unknown')
    const checks = requestChecks('Найди билеты на поезд из Москвы в Казань на субботу', ['поездом', '2 января'])
    expect(codeVerdict('поездом', checks, isDateCond, ['', ''], [], 'Фирменный 06:45 — 3 120 ₽', '', 'Расписание поездов Москва — Казань')).toBe('yes')
    expect(codeVerdict('поездом', checks, isDateCond, ['', ''], [], 'Фирменный 06:45 — 3 120 ₽', '', 'Москва — Казань: поезд, автобус, самолёт')).toBeUndefined()
  })
  it('the condition is written once, by code, and the plan\'s own words for it go', () => {
    const m = { cond: 'самолётом', want: 'air' as const }
    expect(isModeCond('авиабилет', m)).toBe(true)
    expect(isModeCond('на самолёте', m)).toBe(true)
    expect(isModeCond('тип поездки: в одну сторону', m)).toBe(false)
    const checks = requestChecks(plane, ['самолёт', 'тип поездки: в одну сторону', '10 января'])
    expect(checks.mode?.want).toBe('air')
    expect(checks.named ?? []).toEqual([])
    expect(withChecks(['самолёт', 'тип поездки: в одну сторону', '10 января'], checks, isDateCond)).toEqual(['самолётом', 'тип поездки: в одну сторону', '10 января'])
    expect(codeVerdict('самолётом', checks, isDateCond, ['', ''], [], '130Х Москва — Казань Казанский вокзал плацкарт')).toBe('no')
    expect(codeVerdict('самолётом', checks, isDateCond, ['', ''], [], 'Победа 1 694 ₽')).toBe('yes')
    expect(codeVerdict('самолётом', checks, isDateCond, ['', ''], [], 'Москва — Казань 1 694 ₽')).toBeUndefined()
  })
})

describe('where the offer is (it6 12-24: RAV4s in CA, TX, FL and OH under "Meet every condition" of a car near Denver)', () => {
  const near = requestNear('near Denver')!
  it('reads the place and its state', () => {
    expect(near).toMatchObject({ cond: 'near Denver', place: 'Denver', states: ['CO'] })
    expect(requestNear('в Москве')?.place).toBe('Москве')
    expect(requestNear('в Нижнем Новгороде')?.metro).toBeDefined()
    expect(requestNear('near Boulder, CO')?.states).toEqual(['CO'])
    expect(requestNear('in January')).toBeUndefined()
    expect(requestNear('в одну сторону')).toBeUndefined()
    expect(requestNear('used Toyota RAV4')).toBeUndefined()
  })
  it('another state or another metro area is no; the place is yes; a town it does not know is unknown', () => {
    expect(checkNear(near, '2021 Toyota RAV4 Selma, CA')).toBe('no')
    expect(checkNear(near, '2020 Toyota RAV4 Wichita Falls, TX')).toBe('no')
    expect(checkNear(near, '2020 Toyota RAV4 LE North Coast Mitsubishi West Cleveland')).toBe('no')
    expect(checkNear(near, '2019 Toyota RAV4 LE Denver, CO')).toBe('yes')
    expect(checkNear(near, '4301 MORRISON RD DENVER CO 80219')).toBe('yes')
    expect(checkNear(near, '2025 RAV4 Aurora, CO')).toBe('yes')
    expect(checkNear(near, '2021 Toyota RAV4 Longmont, CO')).toBe('unknown')
    expect(checkNear(near, '2019 Toyota RAV4 LE Montrose Chrysler Jeep Dodge Ram')).toBe('unknown')
    expect(checkNear(near, 'Denver, PA')).toBe('no')
    const msk = requestNear('в Москве')!
    expect(checkNear(msk, 'iPhone 13 128 ГБ, Москва, м. Сокол')).toBe('yes')
    expect(checkNear(msk, 'iPhone 13 128 ГБ, Санкт-Петербург')).toBe('no')
    expect(checkNear(msk, 'iPhone 13 128 ГБ, Казанский вокзал')).toBe('unknown')
    const nn = requestNear('в Нижнем Новгороде')!
    expect(checkNear(nn, 'Велосипед Stels, Нижний Новгород, Сормовский р-н')).toBe('yes')
  })
  it('is checked by code, and an offer that does not show it is no good result', () => {
    const checks = requestChecks('Find me a used Toyota RAV4, 2019 or newer, under $22,000 near Denver', ['used Toyota RAV4', 'used', '2019 or newer', 'under $22,000', 'near Denver'], 'Toyota RAV4')
    expect(checks.near?.cond).toBe('near Denver')
    expect((checks.named ?? []).map((n) => n.cond)).not.toContain('near Denver')
    expect(codeVerdict('near Denver', checks, isDateCond, ['price: $18,609; location: Selma, CA', ''], [], '2021 Toyota RAV4')).toBe('no')
    expect(codeVerdict('near Denver', checks, isDateCond, ['location: Longmont, CO', ''], [], '2021 Toyota RAV4')).toBe('unknown')
    // a trip's places are its ends: no "near" check
    expect(requestChecks('flight from New York to Miami', ['in Miami']).near).toBeUndefined()
  })
})

describe('bike accessories are no bike (it7 12-25: «велокомпьютер» kept for «взрослый велосипед до 7000»)', () => {
  it('names them, and leaves a bike that comes with one', () => {
    const ask = 'Ищу велосипед очень дёшево: взрослый, можно б/у, в Нижнем Новгороде, до 7000 рублей.'
    expect(partName('велокомпьютер', ask)).toBeTruthy()
    expect(partName('Фонарь для велосипеда, 2 шт', ask)).toBeTruthy()
    expect(partName('Детское кресло на велосипед', ask)).toBeTruthy()
    expect(partName('Bike lights set USB', 'an adult bike in Manchester')).toBeTruthy()
    expect(partName('Велосипед городской с багажником и корзиной', ask)).toBeUndefined()
    expect(partName('стелс 230 алюминиевый', ask)).toBeUndefined()
    expect(partName('Велосипед складной взрослый', ask)).toBeUndefined()
  })
})

describe('a place code cannot locate is left to the model (a country, an unknown town)', () => {
  it('only its name settles it', () => {
    const checks = requestChecks('suppliers of olive oil in Spain', ['olive oil', 'in Spain'])
    expect(checks.near?.place).toBe('Spain')
    expect(codeVerdict('in Spain', checks, isDateCond, ['location: Andalusia', ''], [], 'Mueloliva')).toBeUndefined()
    expect(codeVerdict('in Spain', checks, isDateCond, ['location: Priego de Córdoba, Spain', ''], [], 'Mueloliva')).toBe('yes')
  })
})

describe('tyre sizes as ads write them, and parts listings (it7 12-25)', () => {
  it('reads "205 55 16" and "235/65/17"', () => {
    const spec = requestSpecs('зимние шины 205/55 R16')[0]
    expect(checkSpec(spec, 'Шины бу зимние 205 55 16 Dunlop Ice Touch')).toBe('yes')
    expect(checkSpec(spec, 'Nordman 5 235/65/17')).toBe('no')
    expect(checkSpec(spec, 'Зимние шины 205/55R16 Nokian')).toBe('yes')
    expect(checkSpec(spec, 'Шины 225/60/17 летние')).toBe('no')
  })
  it('a parts listing is no bike', () => {
    expect(partName('Bike parts, New or good Condition!', 'an adult bike in Manchester')).toBeTruthy()
    expect(partName('Raleigh bike, spares or repair', 'an adult bike in Manchester')).toBeTruthy()
    expect(partName('Carrera Valour', 'an adult bike in Manchester')).toBeUndefined()
  })
})

describe('a return trip (it7 12-25: a round trip DBV/TIV-Milan answered with fares out only)', () => {
  const en = 'Find tickets from Dubrovnik or Tivat to Milan, going on December 27 or 28, 2026, and coming back on December 31, 2026 or January 1, 2027. Find me the best prices: under 200 € total, with total trip time no more than five hours.'
  const ru = 'Найди билеты из Дубровника или Тивата в Милан: туда 26 или 27 декабря 2026, обратно 30 или 31 декабря 2026. Нужны лучшие цены: до 200 € за всё.'
  it('reads the days out and the days back', () => {
    expect(requestBack(en)).toMatchObject({ from: '12-31', to: '01-01' })
    expect(requestBack(ru)).toMatchObject({ from: '12-30', to: '12-31' })
    const c = requestChecks(en, ['under 200 €'])
    expect(c.dates).toMatchObject({ from: '12-27', to: '12-28' })
    expect(c.back).toMatchObject({ from: '12-31', to: '01-01' })
    expect(requestChecks(ru, []).back).toMatchObject({ from: '12-30', to: '12-31' })
    // one way: no return
    expect(requestChecks('One-way flight from New York to Miami on January 10', []).back).toBeUndefined()
    expect(requestChecks('Find me tickets from Dubrovnik or Tivat on days December 26th through December 30th to any European city', []).back).toBeUndefined()
  })
  it('a fare home is the trip the other way, judged on the days back', () => {
    const c = requestChecks(en, ['under 200 €'])
    expect(isBack(c, ['Ryanair MXP → DBV, Thu 31 Dec'])).toBe(true)
    expect(isBack(c, ['Milan Bergamo (BGY) to Dubrovnik (DBV)'])).toBe(true)
    expect(isBack(c, ['Air Serbia DBV → MXP, Sun 27 Dec'])).toBe(false)
    expect(isBack(c, ['Ryanair'])).toBe(false)
    const b = backChecks(c)!
    expect(b.trip).toEqual({ from: ['Milan'], to: ['Dubrovnik', 'Tivat'] })
    expect(codeVerdict('December 27–28', b, isDateCond, ['Thu 31 Dec'], [])).toBe('yes')
    expect(codeVerdict('December 27–28', b, isDateCond, ['Sun 27 Dec'], [])).toBe('no')
  })
})

describe('a date the model wrote back or guessed is no evidence (it7 12-25: route pages "met" December 26–30)', () => {
  const r = { from: '12-26', to: '12-30', text: 'December 26–30' }
  it('drops hedged facts and the asked range written back, keeps a day of its own', () => {
    expect(dateEvidence('price: from €33.00; dates: December 26–30 (prices listed for specific dates)', r)).toBe('price: from €33.00')
    expect(dateEvidence('price: €77 (return); dates: December 26-30 (implied by context)', r)).toBe('price: €77 (return)')
    expect(dateEvidence('price: €29.79; departs: Sat 26 Dec 06:00', r)).toBe('price: €29.79; departs: Sat 26 Dec 06:00')
    const checks = requestChecks('Find me tickets from Dubrovnik or Tivat on days December 26th through December 30th to any European city that are under 100 euro', ['under 100 euro'])
    expect(codeVerdict('December 26–30', checks, isDateCond, ['price: from €33.00; dates: December 26–30 (implied by context)', 'Dubrovnik – Krakow flight ticket price'], [])).toBe('unknown')
    expect(codeVerdict('December 26–30', checks, isDateCond, ['price: €29.79; departs: Sat 26 Dec 06:00', 'Ryanair DBV→KRK'], [])).toBe('yes')
  })
})

describe('a country is a market, not a name (it7 12-25: Spanish olive-oil producers on lists all failed "export to US" by code)', () => {
  const ask = 'Keep looking for suppliers of cold-pressed olive oil in Spain that export in bulk to the US'
  it('names no country as a thing to find on the offer', () => {
    expect(namedTokens('export to US', ask, ['Spain'])).toEqual([])
    expect(namedTokens('ships to the U.S.', 'Olive oil suppliers that ship to the U.S.')).toEqual([])
    expect(namedTokens('exports to the United States', 'Olive oil that exports to the United States')).toEqual([])
    expect(namedTokens('поставки в США', 'Найди поставщиков оливкового масла с поставками в США')).toEqual([])
    expect(requestChecks(ask, ['cold-pressed olive oil', 'export to US']).named).toBeUndefined()
    // a thing's name stays one
    expect(namedTokens('Bosch dealer in the UK', 'Find a Bosch dealer in the UK')).toEqual(['Bosch'])
  })
})

describe('a service around the thing is not the thing (it8 12-25: шиномонтаж at 300 ₽ "close" to a set of winter tyres)', () => {
  const ask = 'Нужны зимние шины 205/55 R16, комплект из 4 штук, можно б/у, в Новосибирске. Где дешевле всего?'
  it('by its name or the words before its price', () => {
    expect(serviceOffer('Катки54', 'Шиномонтаж AT шин: 300 ₽, Шиномонтаж мото дисков: 1000 ₽', '300 ₽', ask)).toBeTruthy()
    expect(serviceOffer('Kolesa Darom', "Rating 4.6, 223 ratings. Offers 'Шиномонтаж 500 ₽' and special offer for winter tires", '500 ₽', ask)).toBeTruthy()
    expect(serviceOffer('Шиномонтаж на Ленина', 'круглосуточно', '400 ₽', ask)).toBeTruthy()
    expect(serviceOffer('зимние шины 205/55 R16 Dunlop Ice Touch', 'износ протектора 30%, 4 000 ₽', '4 000,00 ₽', ask)).toBeUndefined()
    expect(serviceOffer('Bosch SPV2IKX10E', 'Встраиваемая, установка за 1 500 ₽', '40 490 ₽', 'посудомоечная машина Bosch 45 см')).toBeUndefined()
    expect(serviceOffer('Шиномонтаж Колесо', 'от 300 ₽', '300 ₽', 'шиномонтаж в Новосибирске недорого')).toBeUndefined()
  })
  it('reads "БУ" written without a slash as used', () => {
    expect(checkState({ cond: 'б/у', want: 'used' }, 'Nordman 5 205 55 R16 шины зимние шипованные БУ КОМПЛЕКТ 4ШТ')).toBe('yes')
  })
})

describe('a component named first is no bike; a used thing is collected in town (it8 12-25)', () => {
  it('reads the head words', () => {
    expect(partName('Цепь KMC X9 9ск 106 зв', 'Ищу велосипед очень дёшево: взрослый, можно б/у')).toBeTruthy()
    expect(partName('8 Pcs Disc Brake Pads for Mountain Bike Cycling Adjustment Gap', 'an adult bike in Manchester')).toBeTruthy()
    expect(partName('Велосипед горный с дисковыми тормозами', 'Ищу велосипед очень дёшево: взрослый')).toBeUndefined()
    expect(partName('Mountain Bike rock rider 100', 'an adult bike in Manchester')).toBeUndefined()
    expect(partName('Chain for Shimano 9 speed', 'a bike chain for Shimano 9 speed')).toBeUndefined()
  })
  it('asks the town for a used thing unless it is delivered', () => {
    const n = pickupNear("I'm looking for a bicycle, really cheap: an adult bike, used is fine, in Manchester, under £80.", ['Manchester'])
    expect(n?.place).toBe('Manchester')
    expect(checkNear(n!, 'Apollo Slant Adult Mountain Bike Red - Bristol Bristol')).toBe('no')
    expect(checkNear(n!, 'Mountain Bike rock rider 100 Farnworth, Manchester')).toBe('yes')
    expect(pickupNear('Хочу купить посудомоечную машину Bosch шириной 45 см в Казани, подешевле, с доставкой', ['Казань'])).toBeUndefined()
    expect(pickupNear('Хочу купить новую посудомоечную машину в Казани', ['Казань'])).toBeUndefined()
    // said in the request's language (it15 12-30: «не подтверждено: in Москва»)
    const ru = pickupNear('Куплю б/у iPhone 13 на 128 ГБ в Москве, недорого, до 30 000 рублей', ['Москва'])
    if (ru) {
      expect(ru.cond).toBe('Москва, самовывоз')
      expect(ru.place).toBe('Москва')
    }
    expect(n?.cond).toBe('in Manchester')
  })
})

describe('a price range is a page of many (it8 12-25: "$8,999 - $40,000" met "under $22,000")', () => {
  it('fits only when its top does', () => {
    const lim = priceLimit('a used Toyota RAV4 under $22,000')!
    expect(checkPrice(lim, '$8,999 - $40,000')).toBe('unknown')
    expect(checkPrice(lim, '$18,000 - $21,500')).toBe('yes')
    expect(checkPrice(lim, '$18,950')).toBe('yes')
    expect(checkPrice(lim, '$24,000 - $30,000')).toBe('no')
  })
})

describe('a dearer cabin than asked (it8 12-25: a business-class route page as a one-way ticket)', () => {
  it('drops business or first class when the request names no cabin, keeps it when asked', () => {
    const req = 'One-way flight from New York to Miami on January 10'
    expect(otherCabin('Jan 10 JFK to MIA $815 https://www.priceline.com/flight-routes/business/en-us/JFK/MIA/business-class-flights-from-new-york', req)).toBe(true)
    expect(otherCabin('Frontier Airlines EWR→MIA 106 €', req)).toBe(false)
    expect(otherCabin('Business class JFK to MIA $815', 'Business class flight New York to Miami on January 10')).toBe(false)
    expect(otherCabin('Аэрофлот SU 1278 бизнес-класс 25 000 ₽', 'Билет Москва — Казань 10 января')).toBe(true)
    expect(otherCabin('Аэрофлот SU 1278 эконом 6 735 ₽', 'Билет Москва — Казань 10 января')).toBe(false)
  })
})

describe('what a bike list sells beside bikes (it9 12-25: a battery and a Segway among adult bikes)', () => {
  it('a thing made for the asked one is an accessory', () => {
    const req = 'Ищу велосипед очень дёшево: взрослый, можно б/у, в Нижнем Новгороде, до 7000 рублей.'
    expect(partName('Аккумулятор для велосипеда ALX072-01', req)).toBe('Аккумулятор')
    expect(partName('Детское кресло для велосипеда', req)).toBe('Детское кресло')
    expect(partName('Велосипед для взрослых Stels', req)).toBeUndefined()
    expect(partName('Lock for a bike, D-lock', 'cheap adult bike in Manchester')).toBe('Lock')
    expect(partName('Bike for adults, 26 inch', 'cheap adult bike in Manchester')).toBeUndefined()
  })
  it('another kind in the page\'s heading is not the thing', () => {
    const heading = 'Велосипеды и самокаты — купить б/у в Нижнем Новгороде'
    expect(siblingKind('Электросамокат Segway-Ninebot KickScooter Max G2', 'велосипед', heading)).toBe('самок')
    expect(siblingKind('Велосипед горный Hot Wolf', 'велосипед', heading)).toBeUndefined()
    expect(siblingKind('Электровелосипед Kugoo V3 pro', 'велосипед', heading)).toBeUndefined()
    expect(siblingKind('Stels Navigator 600', 'велосипед', heading)).toBeUndefined()
    expect(siblingKind('Электросамокат Kugoo', 'велосипед', 'Самокаты Нижний Новгород')).toBeUndefined()
  })
})

describe('hours with a decimal (it9 12-25: «около 1,5 ч» read as 5 h)', () => {
  it('reads 1,5 h as an hour and a half', () => {
    expect(durationsIn('Подгорица (TGD): около 1,5 ч до Тивата (80 км)')).toEqual([90])
    expect(durationsIn('2h 05m, direct')).toEqual([125])
    expect(durationsIn('TIA→MXP 27.12 06:20–08:25, 2h 05m')).toEqual([125])
  })
})

describe('a fare\'s day by its link, and an average that is no fare (it9 12-25 Milan)', () => {
  it('reads the searched day off the link', () => {
    const r = requestDates('Find tickets from Dubrovnik or Tivat to Milan, going on December 27 or 28, 2026')!
    const feb = dateInUrl('https://flightconnect.co/go/search/flight/?sid=fc_route&o=TIV&d=MIL&dt=2027-02-05')
    expect(feb).toBe('05.02.2027')
    expect(checkDates(r, feb!)).toBe('no')
    const dec = dateInUrl('https://www.kiwi.com/en/search/results/tirana-albania/milan-italy/2026-12-27/no-return?currency=eur')
    expect(dec).toBe('27.12.2026')
    expect(checkDates(r, dec!)).toBe('yes')
    expect(dateInUrl('https://www.trip.com/flights/city-tiv-airport-mxp/')).toBeUndefined()
  })
  it("reads aviasales' search code, wrapped or not (it15 12-30 kibrisyolcu)", () => {
    const r = requestDates('Find tickets from Dubrovnik or Tivat to Milan, going on January 1 or 2, 2027, and coming back on January 5 or 6, 2027')!
    const feb = dateInUrl('https://www.kibrisyolcu.com/api/git/ucus?u=https%3A%2F%2Fucak.kibrisyolcu.com%2F%3FflightSearch%3DDBV1202MIL1%26locale%3Den%26currency%3DEUR')
    expect(feb).toBe('12.02')
    expect(checkDates(r, feb!)).toBe('no')
    expect(dateInUrl('https://www.aviasales.ru/search/MOW0101KZN05011')).toBe('01.01')
    expect(checkDates(r, '01.01')).toBe('yes')
    // a flight number or a code that is no day stays unread
    expect(dateInUrl('https://www.aviasales.ru/search/MOW3913KZN1')).toBeUndefined()
    expect(dateInUrl('https://example.com/search/ABC1234DEFG')).toBeUndefined()
    expect(dateInUrl('https://example.com/?q=%E0%A4%A')).toBeUndefined()
  })
  it('knows an average price from a fare', () => {
    expect(averagePrice('Displayed flight fares from Tivat to Milan are based on average prices across airlines for the next 3 months')).toBe(true)
    expect(averagePrice('Средняя цена билета Москва — Казань 5 400 ₽')).toBe(true)
    expect(averagePrice('Air Serbia JU 418, 27.12, 4h 45m, 189 €')).toBe(false)
  })
})

describe('an entry\'s own other date beside the request written back (it9 12-25: getflydown Feb 5 – 8 as December 26–30)', () => {
  it('keeps the entry\'s date and drops only the echo', () => {
    const req = 'Find me tickets from Dubrovnik or Tivat on days December 26th through December 30th to any European city that are under 100 euro.'
    const checks = requestChecks(req, ['under 100 euro price', 'December 26–30'])
    const name = 'Flight from Dubrovnik to Kraków is listed for €29.98 for Feb 5 – 8 (3 nights)'
    const note = `${name}. This is under the €100 limit and for the requested dates December 26–30.`
    expect(codeVerdict('December 26–30', checks, isDateCond, ['price: €29.98', note], [], name, '', 'Cheap flights from Dubrovnik, Sat, Dec 26, 2026')).toBe('no')
    expect(codeVerdict('December 26–30', checks, isDateCond, ['price: €42', 'Dubrovnik → Dublin 27.12'], [], 'Dubrovnik → Dublin', '', '')).toBe('yes')
  })
})

describe('clock times that are not the row\'s flight (a1 12-25: "9:40 Внуково - 18:00 Казань, 3 ч 25 мин")', () => {
  it('flags a span that differs from the time on the way, not a time zone\'s whole hours', () => {
    expect(clockClash('Рейс 9:40 Внуково - 18:00 Казань, 3 ч 25 мин')).toBe(true)
    expect(clockClash('SVO 07:05 → KZN 08:45, 1 ч 40 мин')).toBe(false)
    expect(clockClash('DBV 10:00 → LGW 12:05, 3h 05m')).toBe(false)
    expect(clockClash('EWR→MIA 10.01 06:03–13:38, 7h 35m, 1 stop')).toBe(false)
    expect(clockClash('Смартавиа 9:40 Внуково - 18:00 Казань')).toBe(false)
    // each leg by its own time on the way; the road to a nearby airport is no leg (it10 12-25)
    expect(clockClash('Ryanair / Wizz Air Malta: TIA→MXP 06:20–08:25, MXP→TGD 20:40–22:25 TIA→MXP 27.12 06:20–08:25, 2h 05m, direct, Ryanair MXP→TGD 31.12 20:40–22:25, 1h 45m, direct, Wizz Air Malta about 4 h by car or bus to Tivat')).toBe(false)
    expect(clockClash('TIA→BGY 27.12 22:45–00:30 +1, 1h 45m, direct, Ryanair')).toBe(false)
    expect(clockClash('Рейс DP 6843 SVO 06:55 → KZN, Прямой, 1ч 50м, Продавец: Kupi.com, 1 694 ₽')).toBe(false)
    expect(clockClash('MXP→TGD 31.12 20:40–22:25, 1h 45m · DBV→MXP 27.12 09:10–16:55, 2h 05m')).toBe(true)
  })
})

describe('a route a link names in words (it11 12-25: "Tivat to Milan €103" on the Tivat–London page)', () => {
  it('reads "x-to-y" slugs, not the site section', () => {
    const url = 'https://www.booking.com/flights/route/city-to-city/me-tivat-to-gb-london.html?aid=304142'
    expect(routeInUrl(url)).toBe('Tivat→London')
    const tm = requestTrip('Find tickets from Dubrovnik or Tivat to Milan on December 27')!
    expect(checkTrip(tm, routeInUrl(url))).toBe('no')
    const ny = requestTrip('One-way flight from New York to Miami on January 10')!
    expect(checkTrip(ny, routeInUrl('https://mistakefares.co/new-york-to-miami-flights-ewr/'))).not.toBe('no')
    expect(routeInUrl('https://www.booking.com/flights/route/city-to-city/')).toBe('')
  })
  it("a list entry's link to another route's page is not its link (it12 12-27)", async () => {
    const { otherRouteLink } = await import('./pipeline')
    const checks = requestChecks('Find tickets from Dubrovnik or Tivat to Milan on December 29 or 30, back January 2 or 3', [], 'flight', [])
    expect(otherRouteLink('https://www.booking.com/flights/route/city-to-city/me-tivat-to-gb-london.html?aid=1', checks, checks)).toBe(true)
    expect(otherRouteLink('https://www.booking.com/flights/route/city-to-city/me-tivat-to-it-milan.html', checks, checks)).toBe(false)
    // the way home is the trip too
    expect(otherRouteLink('https://www.booking.com/flights/route/city-to-city/it-milan-to-me-tivat.html', checks, checks)).toBe(false)
    expect(otherRouteLink('https://www.example.com/offer/123', checks, checks)).toBe(false)
  })
})

describe('it12 12-27: a sort the request names, a part for the thing', () => {
  it('a sort of the thing the plan searches without is a condition (winter tyres)', () => {
    const d = 'Нужны зимние шины 205/55 R16, комплект из 4 штук, можно б/у, в Новосибирске. Где дешевле всего?'
    expect(withSort('зимние шины', ['205/55 R16', 'комплект из 4 штук'], ['б/у шины', 'продажа шин'], d)).toEqual(['зимние', '205/55 R16', 'комплект из 4 штук'])
    // a kind's own name, searched whole every time, stays the kind
    expect(withSort('посудомоечная машина', ['шириной 45 см', 'Bosch'], ['посудомоечная машина Bosch', 'посудомоечная машина 45 см'], 'Посудомоечная машина Bosch 45 см')).toEqual(['шириной 45 см', 'Bosch'])
    // a wish is no condition; an English "used" neither
    expect(withSort('недорогой велосипед', ['взрослый'], ['велосипед б/у'], 'Ищу недорогой велосипед')).toEqual(['взрослый'])
    expect(withSort('used adult bicycle', ['under £80'], ['second hand bike'], 'used is fine')).toEqual(['under £80'])
    // run 13b 01-02: a stroller is a child's; a bike for a child still is a sort
    const kid = 'Ищу б/у детскую коляску в Санкт-Петербурге до 15 000 рублей, от частных лиц'
    expect(withSort('детская коляска', ['б/у', 'до 15000 ₽'], ['покупка колясок', 'коляски СПб'], kid)).toEqual(['б/у', 'до 15000 ₽'])
    expect(withSort('детский велосипед', ['б/у'], ['велосипед б/у'], 'Нужен детский велосипед б/у')).toEqual(['детский', 'б/у'])
  })
  it('reads a season off the offer: another season is a no', () => {
    expect(checkSeason('зимние', 'SAILUN/Шины всесезонные 205 55R16 94V XL ATREZZO 4SEASONS')).toBe('no')
    expect(checkSeason('зимние', 'Cordiant Gravity летние, 2024 год')).toBe('no')
    expect(checkSeason('зимние', 'SAILUN/Шины зимние 205 55R16 94T Ice Blazer WST3')).toBe('yes')
    expect(checkSeason('зимние', 'Шины 205/55 R16')).toBeUndefined()
    expect(checkSeason('205/55 R16', 'Шины всесезонные')).toBeUndefined()
    expect(codeVerdict('зимние', undefined, isDateCond, [], [], 'Шины всесезонные 205/55 R16')).toBe('no')
  })
  it('a part named for a longer word of the thing is a part', () => {
    const d = 'Ищу велосипед очень дёшево: взрослый, можно б/у, в Нижнем Новгороде, до 7000 рублей.'
    expect(partName('Акб для электровелосипеда wenbox 1260WH', d)).toBe('Акб')
    expect(partName('Велосипед для взрослых Stels', d)).toBeUndefined()
  })
})

describe('it12 12-27: an airline by its name flies', () => {
  it('reads Победа, Nordwind, Smartavia as planes; a train is still a train', () => {
    const m = requestMode('Нужно купить билет на самолёт Москва — Казань на 10 января, в одну сторону')!
    expect(checkMode(m, 'Победа')).toBe('yes')
    expect(checkMode(m, 'Nordwind 1 487 ₽')).toBe('yes')
    expect(checkMode(m, 'Smartavia, прямой')).toBe('yes')
    expect(checkMode(m, 'Поезд 002М «Россия», плацкарт')).toBe('no')
    expect(checkMode(m, 'ул. Победы, 5')).toBe('unknown')
  })
})

describe('it12 12-27: what a firm\'s own words state is met', () => {
  it('reads a condition word for word, a country by its short names, and never a denied one', () => {
    expect(ownSays('export', 'Aperoliva S.L. Import and Export of olive and avocado oil in bulk')).toBe(true)
    expect(ownSays('US', 'exports to the USA and Canada')).toBe(true)
    expect(ownSays('US', 'contact us for prices')).toBe(false)
    expect(ownSays('cold-pressed', 'extra virgin, cold-pressed in our mill')).toBe(true)
    expect(ownSays('cold-pressed', 'packaging within two hours of pressing')).toBe(false)
    expect(ownSays('export', 'we do not export, local sales only')).toBe(false)
    expect(ownSays('экспорт', 'Не экспортируем')).toBe(false)
    expect(ownSays('a very long condition of words', 'a very long condition of words')).toBe(false)
  })
})

describe('the town a classifieds address names', () => {
  it('reads drom and avito addresses; another town than the one asked is told', async () => {
    const { townInUrl, otherTownInUrl } = await import('./conditions')
    // it15 12-30 ru-winter-tyres: listings in Irkutsk and Khabarovsk met every condition of tyres «в Новосибирске»
    expect(townInUrl('https://baza.drom.ru/irkutsk/wheel/tire/dunlop-sp-winter-ice-03-205-55-r16-140096378.html')).toBe('irkutsk')
    expect(townInUrl('https://www.avito.ru/novosibirsk/zapchasti_i_aksessuary/shiny_123')).toBe('novosibirsk')
    expect(townInUrl('https://novosibirsk.drom.ru/toyota/rav4/123.html')).toBe('novosibirsk')
    expect(townInUrl('https://www.avito.ru/rossiya/shiny')).toBeUndefined()
    expect(townInUrl('https://market.yandex.ru/card/shiny/5909091385')).toBeUndefined()
    expect(otherTownInUrl('https://baza.drom.ru/irkutsk/wheel/tire/x.html', 'Новосибирск')).toBe(true)
    expect(otherTownInUrl('https://baza.drom.ru/khabarovsk/wheel/tire/x.html', 'Новосибирск')).toBe(true)
    expect(otherTownInUrl('https://baza.drom.ru/novosibirsk/wheel/tire/x.html', 'Новосибирск')).toBe(false)
    expect(otherTownInUrl('https://www.avito.ru/novosibirskaya_oblast/shiny/x', 'Новосибирск')).toBe(false)
    expect(otherTownInUrl('https://www.avito.ru/moskovskaya_oblast/shiny/x', 'Москва')).toBe(false)
    expect(otherTownInUrl('https://www.avito.ru/kazan/x', 'Kazan')).toBe(false)
    expect(otherTownInUrl('https://www.wildberries.ru/catalog/2427377257/detail.aspx', 'Новосибирск')).toBe(false)
  })
})

describe("a link's day in another year", () => {
  it('is off the days asked: the year written, else the coming days', async () => {
    const { linkYearOff } = await import('./conditions')
    const wed = new Date(2026, 11, 30)
    const dec = { from: '12-26', to: '12-30', text: 'December 26–30' }
    // it15 12-30 en-owner-tickets: exa's 2027-12-26 departure board as a way to fly on December 26-30 (asked on the 30th)
    expect(linkYearOff(dec, '26.12.2027', 'tickets from Dubrovnik on days December 26th through December 30th', wed)).toBe(true)
    expect(linkYearOff(dec, '30.12.2026', 'tickets from Dubrovnik on days December 26th through December 30th', wed)).toBe(false)
    const jan = { from: '01-01', to: '01-02', text: 'January 1–2' }
    expect(linkYearOff(jan, '01.01.2027', 'going on January 1 or 2, 2027', wed)).toBe(false)
    expect(linkYearOff(jan, '01.01.2028', 'going on January 1 or 2, 2027', wed)).toBe(true)
    expect(linkYearOff(jan, '02.01.2027', 'going on January 1 or 2', wed)).toBe(false)
    // over the new year: both years
    const ny = { from: '12-30', to: '01-02', text: 'December 30 – January 2' }
    expect(linkYearOff(ny, '30.12.2026', 'December 30 to January 2', wed)).toBe(false)
    expect(linkYearOff(ny, '01.01.2027', 'December 30 to January 2', wed)).toBe(false)
    expect(linkYearOff(ny, '31.12.2027', 'December 30 to January 2', wed)).toBe(true)
  })
})

describe("a fare's own day, not the days its train runs (12-30 phone run 11: rasp.ru's 31 December fare given for 2 January)", () => {
  const checks = { dates: { from: '01-02', to: '01-02', text: '2 января' } }
  const row = 'Поезд 130Х 00:20 13 ч 7 м в пути 13:27 31 дек, чт Москва Казанская Москва 31 дек, чт Казань Пасс Казань 31 декабря, 1, 2, 3, 4 января и в др. дни Купе от 1 810 ₽'
  it('a priced row whose own day is another: the asked day is not confirmed', () => {
    expect(runsOnlyOn(row, checks.dates)).toBe(true)
    expect(codeVerdict('2 января', checks, isDateCond, ['цена: от 1 810 ₽', row], ['от 1 810 ₽', row], row)).toBe('unknown')
  })
  it('the row on the asked day itself, a schedule with no price, a list with no own day: as before', () => {
    const own = row.replace(/31 дек, чт/g, '02 янв, сб')
    expect(runsOnlyOn(own, checks.dates)).toBe(false)
    expect(codeVerdict('2 января', checks, isDateCond, ['цена: от 1 810 ₽', own], ['от 1 810 ₽', own], own)).toBe('yes')
    expect(codeVerdict('2 января', checks, isDateCond, ['', row], ['', row], row)).toBe('yes')
    const list = 'Москва — Казань 00:20 Отправление 31 декабря, 1, 2, 3, 4 января · от 1 574 ₽'
    expect(codeVerdict('2 января', checks, isDateCond, ['цена: от 1 574 ₽', list], ['от 1 574 ₽', list], list)).toBe('yes')
  })
  it("a priced line with the run days and no day of its own (12-31 phone run 31, rasp.ru's undated route page)", () => {
    const line = 'Поезд 130Х — от 1 810 ₽ (Купе) · Отправление 31 декабря, 1, 2, 3, 4 января и в др. дни · 11 ч 10 мин'
    expect(runsOnlyOn(line, checks.dates)).toBe(true)
    expect(codeVerdict('2 января', checks, isDateCond, ['цена: от 1 810 ₽', line], ['от 1 810 ₽', line], line)).toBe('unknown')
    // no price: the days it runs are the answer
    expect(codeVerdict('2 января', checks, isDateCond, ['', line.replace(/от 1 810 ₽ /, '')], [''], line.replace(/от 1 810 ₽ /, ''))).toBe('yes')
  })
})

describe('a flight for the asked train, on another date (12-31 phone run 32: aviakassa «Aeroflot — Прямой рейс на 20.01.2027.»)', () => {
  const checks = requestChecks('Найди билеты на поезд 130Х из Москвы в Казань на субботу подешевле.', ['поезд 130Х', '2 января'], 'билеты', ['Москва', 'Казань'], undefined, new Date('2026-12-31T23:40:00Z'))
  const text = 'Прямой рейс на 20.01.2027. От 6 280 ₽.'
  it('a date before a full stop is a date', () => {
    expect(datesIn(text)).toEqual(['01-20'])
    expect(datesIn('Поезд уходит 27.12.')).toEqual(['12-27'])
    expect(datesIn('версия 1.5.2 и цена 12.05 €')).toEqual([])
    expect(codeVerdict('2 января', checks, isDateCond, ['цена: от 6 280 ₽', text], ['от 6 280 ₽', text], `Aeroflot ${text}`)).toBe('no')
  })
  it('Aeroflot in Latin letters is a flight, no train', () => {
    expect(checks.vehicle?.code).toBe('130Х')
    expect(codeVerdict('поезд 130Х', checks, isDateCond, ['цена: от 6 280 ₽', text], ['от 6 280 ₽', text], `Aeroflot ${text}`)).toBe('no')
  })
})

// real-app run 6 (01-01): a rental company's fleet pages were «от частных лиц — да (судя по наличию в списке)» on the
// model's word, and the answer listed six of them as meeting every condition
describe('private people asked for: the ad says who offers it, never the model', () => {
  const must = ['выходные', 'от частных лиц']
  const checks = requestChecks('Найди аренду минивэна в Минске на выходные от частных лиц, из рук в руки', must, 'аренда минивэна')
  it('the condition is checked by code, and not as a named thing', () => {
    expect(checks.seller).toEqual({ cond: 'от частных лиц' })
    expect(checks.named?.some((n) => n.cond === 'от частных лиц')).toBeFalsy()
    expect(codeChecked('от частных лиц', checks, isDateCond)).toBe(true)
  })
  it('a company page, the model\'s yes and the condition written back are no private seller', () => {
    const what = 'Механика, Дизель, 180 BYN / сутки, Залог 300. Доступность: выходные - да, от частных лиц - да (судя по наличию в списке)'
    expect(codeVerdict('от частных лиц', checks, isDateCond, [], [], `Минивэны [Ford Tourneo Connect] ${what}`, 'Аренда минивэнов в Минске. Весь наш автопарк застрахован.')).toBe('no')
    expect(codeVerdict('от частных лиц', checks, isDateCond, [], [], `Минивэны [Ford Tourneo Connect] ${what}`, '')).toBe('unknown')
    expect(checkSeller('от частных лиц', 'Сдам минивэн на выходные. Частное лицо, без посредников')).toBe('yes')
    expect(checkSeller('от частных лиц', 'Аренда микроавтобуса, ИП Петров')).toBe('no')
    expect(checkSeller('by owner', 'Dodge Grand Caravan for rent - by owner')).toBe('yes')
    expect(checkSeller('by owner', 'Enterprise car rental company, our fleet of minivans')).toBe('no')
    // the board's own mark decides
    expect(checkSeller('от частных лиц', 'Аренда минивэна', 'business')).toBe('no')
    expect(checkSeller('от частных лиц', 'Аренда минивэна ООО', 'private')).toBe('yes')
  })
  it('the model\'s verdict after a condition is taken out with its reason', () => {
    expect(unechoed('180 BYN / сутки. Доступность: выходные - да, от частных лиц - да (судя по наличию в списке)', must)).toBe('180 BYN / сутки. Доступность: ,')
  })
})
