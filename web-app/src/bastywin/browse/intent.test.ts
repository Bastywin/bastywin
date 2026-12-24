import { describe, expect, it } from 'vitest'
import { kindOf, maxFlightMinutes, maxPriceOf, placesIn, readIntent, splitPlaces } from './intent'

const today = new Date(2026, 11, 24)

describe('reading a browsing request', () => {
  it('knows flights and tutors by their words, and leaves the rest to the chat model', () => {
    expect(kindOf('Find flights from Dubrovnik or Tivat to Milan')).toBe('flights')
    expect(kindOf('Найди авиабилеты из Тивата в Милан')).toBe('flights')
    expect(kindOf('билеты из Минска в Стамбул на 3 января')).toBe('flights')
    expect(kindOf('найди лучшего репетитора по математике в Минске')).toBe('tutors')
    expect(kindOf('What is the capital of France?')).toBeUndefined()
    expect(kindOf('билеты в театр на субботу')).toBeUndefined()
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
