import { describe, expect, it } from 'vitest'
import { kindOf, maxFlightMinutes, maxPriceOf, placesIn, readIntent, siteOf, splitPlaces } from './intent'

const today = new Date(2026, 11, 24)

describe('reading a browsing request', () => {
  it('knows flights and tutors by their words, and leaves the rest to the chat model', () => {
    expect(kindOf('Find flights from Dubrovnik or Tivat to Milan')).toBe('flights')
    expect(kindOf('Найди авиабилеты из Тивата в Милан')).toBe('flights')
    expect(kindOf('билеты из Минска в Стамбул на 3 января')).toBe('flights')
    expect(kindOf('найди лучшего репетитора по математике в Минске')).toBe('tutors')
    expect(kindOf('What is the capital of France?')).toBeUndefined()
    expect(kindOf('билеты в театр на субботу')).toBeUndefined()
    // a named site and its contacts
    expect(kindOf('найди контакты 21vek.by')).toBe('site')
    expect(kindOf('contacts of https://example.com/about please')).toBe('site')
    expect(kindOf('напиши мне на info@example.by')).toBeUndefined()
    expect(siteOf('контакты 21vek.by.')).toBe('https://21vek.by/')
    expect(siteOf('see https://www.kufar.by/item/123?x=1, thanks')).toBe('https://www.kufar.by/item/123?x=1')
    expect(siteOf('mail me at a@b.com')).toBeUndefined()
  })

  it('finds the places and splits where from / where to, in English and Russian', () => {
    expect(placesIn('из Дубровника или Тивата в Милан').map((m) => m.place.slug)).toEqual(['dubrovnik-croatia', 'tivat-montenegro', 'milan-italy'])
    const en = splitPlaces('flights from Dubrovnik or Tivat (TIV) to Milan')!
    expect(en.from.map((p) => p.slug)).toEqual(['dubrovnik-croatia', 'tivat-montenegro'])
    expect(en.to.map((p) => p.slug)).toEqual(['milan-italy'])
    const ru = splitPlaces('билеты из Подгорицы в Ригу')!
    expect([ru.from[0].slug, ru.to[0].slug]).toEqual(['podgorica-montenegro', 'riga-latvia'])
    expect(splitPlaces('flights to Milan')).toBeUndefined()
  })

  it('reads the limits as hard conditions: hours each way and a budget', () => {
    expect(maxFlightMinutes('max 5 h each way')).toBe(300)
    expect(maxFlightMinutes('не дольше 5 часов в одну сторону')).toBe(300)
    expect(maxFlightMinutes('under 4.5 hours')).toBe(270)
    expect(maxFlightMinutes('до 6 ч')).toBe(360)
    expect(maxFlightMinutes('Dubrovnik to Milan')).toBeUndefined()
    expect(maxPriceOf('under 200 €')).toEqual({ value: 200, currency: 'eur' })
    expect(maxPriceOf('до 200 евро')).toEqual({ value: 200, currency: 'eur' })
    // a bare «р» is the local rouble (01-01: «аренда минивэна до 100 р в сутки»); «2 раза» is no price
    expect(maxPriceOf('аренда минивэна до 100 р в сутки')?.value).toBe(100)
    expect(maxPriceOf('до 2 раз в неделю')).toBeUndefined()
    expect(maxPriceOf('budget $300')).toEqual({ value: 300, currency: 'usd' })
    expect(maxPriceOf('не дороже 1 500 руб')).toEqual({ value: 1500, currency: 'rub' })
    expect(maxPriceOf('max 5 h each way')).toBeUndefined()
  })

  it('reads the owner\'s flight scenario into one trip', async () => {
    const i = await readIntent('Find flights from Dubrovnik or Tivat to Milan, out in 2 days, back 4 days later, max 5 h each way', today)
    expect(i).toMatchObject({ kind: 'flights', lang: 'en', trip: { out: '2026-12-26', back: '2026-12-30', maxMinutes: 300, currency: 'eur', nearby: true } })
    const r = await readIntent('Найди билеты из Дубровника или Тивата в Милан через 2 дня, обратно через 4 дня, не дольше 5 часов, до 200 евро', today)
    expect(r).toMatchObject({ kind: 'flights', lang: 'ru', trip: { out: '2026-12-26', back: '2026-12-30', maxMinutes: 300, maxPrice: 200, currency: 'eur' } })
  })

  it('asks the small model only for places it does not know, and asks the person when something is missing', async () => {
    const llm = async () => ({ from: [{ city: 'Bari', country: 'Italy' }], to: [{ city: 'Lisbon', country: 'Portugal' }] })
    const i = await readIntent('flights Bari to Lisbon on 10.01, one way', today, llm)
    expect(i).toMatchObject({ kind: 'flights', trip: { out: '2027-01-10', back: undefined } })
    if (i?.kind === 'flights') expect([i.trip.from[0].slug, i.trip.to[0].slug]).toEqual(['bari-italy', 'lisbon-portugal'])
    expect(await readIntent('flights to Milan tomorrow', today)).toMatchObject({ kind: 'ask' })
    expect(await readIntent('билеты из Тивата в Милан', today)).toMatchObject({ kind: 'ask', question: expect.stringMatching(/дату/) })
    expect(await readIntent('найди репетитора по английскому', today)).toMatchObject({ kind: 'ask', question: expect.stringMatching(/городе/) })
    expect(await readIntent('найди лучшего репетитора по математике в Минске, подготовка к ЦТ/ЦЭ', today)).toMatchObject({ kind: 'tutors', query: { country: 'BY', city: 'minsk', exam: true } })
  })
})

describe('reading a purchase', () => {
  it('finds the thing, the place, the days, and whether to watch the price or keep looking', async () => {
    const keep = await readIntent('ищу велосипед очень дёшево в Минске, ищи неделю', today)
    expect(keep).toMatchObject({ kind: 'buy', lang: 'ru', mode: 'keep', days: 7, query: { product: 'велосипед', country: 'BY', city: 'minsk' } })
    const watch = await readIntent('следи 3 дня за ценой на iPhone 15 128GB и скажи где дешевле', today, undefined, 'BY')
    expect(watch).toMatchObject({ kind: 'buy', mode: 'watch', days: 3, query: { product: 'iphone 15 128gb', country: 'BY' } })
    const once = await readIntent('find the cheapest airpods pro 2 under 200 €', today, undefined, 'EU')
    expect(once).toMatchObject({ kind: 'buy', lang: 'en', mode: 'once', query: { product: 'airpods pro 2', country: 'EU', maxPrice: 200 } })
    // the small model may name the thing better, and may say it is no purchase at all
    const named = await readIntent('где дешевле купить наушники эпл аирподс про второе поколение', today, async () => ({ buying: true, product: 'AirPods Pro 2', maxPrice: null }), 'RU')
    expect(named).toMatchObject({ kind: 'buy', query: { product: 'AirPods Pro 2', country: 'RU' } })
    expect(await readIntent('почему бензин такой дешёвый в этом году?', today, async () => ({ buying: false, product: '', maxPrice: null }))).toBeUndefined()
  })
})

describe('a price limit with thousands apart (run 11b 01-01: "under $9,000" was read as 9)', () => {
  it('reads the thousands', async () => {
    const { maxPriceOf } = await import('./intent')
    expect(maxPriceOf('Find a used minivan for sale by owner in Denver, under $9,000')).toEqual({ value: 9000, currency: 'usd' })
    expect(maxPriceOf('a bike under 1.500 €')).toEqual({ value: 1500, currency: 'eur' })
    expect(maxPriceOf('велосипед до 1 500 руб')).toEqual({ value: 1500, currency: 'rub' })
    expect(maxPriceOf('budget of $12,500.50')).toEqual({ value: 12500.5, currency: 'usd' })
    expect(maxPriceOf('аренда до 100 р в сутки')).toEqual({ value: 100, currency: 'rub' })
    expect(maxPriceOf('under 2,5 €')).toEqual({ value: 2.5, currency: 'eur' })
  })
})

