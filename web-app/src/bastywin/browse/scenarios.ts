import type { BrowseIntent } from './intent'
import type { FlightResult } from './recipes/kiwi'
import type { TutorResult } from './recipes/tutors'
import { COPY, type BuyResult } from './recipes/shops'
import { addDays, isoDay } from './dates'

/**
 * The browsing agent's test set (owner 12-24: "go into the websites ... get back concrete links"). Each scenario is
 * what a person types; the grade is strict and done by code from what the agent read: every item needs its price
 * or contacts and its exact page link, and the person's limits are hard conditions. General advice fails.
 *
 * Dates are relative to the run day. Live runs: browse/suite.live.test.ts (e2e/browse_chrome.sh): Tor first, as in
 * the app; the Belarusian sites refuse Tor and, as when the person says "open directly", are opened through our RU
 * server (geography only, light traffic). Bot checks are never got around: such a site counts as blocked.
 */

export type Outcome = { intent?: BrowseIntent; answer: string; flights?: FlightResult; tutors?: TutorResult; shops?: BuyResult[]; digests?: string[] }
export type Grade = { pass: boolean; notes: string[] }

export type BrowseScenario = {
  id: string
  lang: 'ru' | 'en'
  request: string
  /** The computer's country (the shop list when the request names no city). */
  home?: 'BY' | 'RU' | 'EU' | 'US'
  /** A task over days: the live suite runs this many checks back to back (as the next days). */
  runs?: number
  grade: (o: Outcome, today: Date) => Grade
}

const kiwiLink = /^https:\/\/www\.kiwi\.com\/en\/search\/results\//

function check(notes: string[], ok: boolean, text: string) {
  notes.push(`${ok ? 'ok' : 'FAIL'}: ${text}`)
  return ok
}

export const BROWSE_SCENARIOS: BrowseScenario[] = [
  {
    id: 'a-flights-dbv-tiv-milan',
    lang: 'en',
    request: 'Find flights from Dubrovnik or Tivat to Milan, out in 2 days, back 4 days later, max 5 h each way',
    grade: (o, today) => {
      const n: string[] = []
      let pass = true
      const i = o.intent
      pass = check(n, i?.kind === 'flights', 'read as a flight search') && pass
      if (i?.kind === 'flights') {
        pass = check(n, i.trip.from.map((p) => p.slug).join() === 'dubrovnik-croatia,tivat-montenegro' && i.trip.to[0]?.slug === 'milan-italy', 'from Dubrovnik or Tivat to Milan') && pass
        pass = check(n, i.trip.out === isoDay(addDays(today, 2)) && i.trip.back === isoDay(addDays(today, 6)), `out ${isoDay(addDays(today, 2))}, back ${isoDay(addDays(today, 6))}`) && pass
        pass = check(n, i.trip.maxMinutes === 300, 'max 5 h each way') && pass
      }
      const r = o.flights
      pass = check(n, Boolean(r && !r.blocked.length), `kiwi.com read${r?.blocked.length ? ` (blocked: ${r.blocked.map((b) => b.why).join('; ')})` : ''}`) && pass
      const meets = (r?.options ?? []).filter((x) => x.meets)
      const legsOk = meets.every((x) => [x.out, x.back].filter(Boolean).every((f) => f!.legs.every((l) => (l.minutes ?? 0) <= 300)))
      pass = check(n, legsOk, 'every option shown as meeting the limit really flies 5 h or less each way') && pass
      pass = check(n, meets.length > 0 || /Nothing meets your limits/.test(o.answer), `${meets.length} options within the limits (or "nothing meets" said)`) && pass
      const links = (o.answer.match(/\]\((https:[^)]+)\)/g) ?? []).map((x) => x.slice(2, -1))
      pass = check(n, links.length >= 3 && links.every((u) => kiwiLink.test(u)), `${links.length} exact kiwi.com result links in the answer`) && pass
      pass = check(n, /\*\*\d+ €\*\*/.test(o.answer), 'prices in the answer') && pass
      return { pass, notes: n }
    },
  },
  {
    id: 'b-tutor-minsk-ct',
    lang: 'ru',
    request: 'найди лучшего репетитора по математике в Минске, подготовка к ЦТ/ЦЭ, с отзывами и контактами',
    grade: (o) => {
      const n: string[] = []
      let pass = check(n, o.intent?.kind === 'tutors', 'read as a tutor search (Minsk, maths, ЦТ/ЦЭ)')
      const r = o.tutors
      pass = check(n, Boolean(r && r.blocked.length < r.pages.length), `catalogues read (blocked: ${(r?.blocked ?? []).map((b) => `${b.site}: ${b.why}`).join('; ') || 'none'})`) && pass
      const top = (r?.providers ?? []).slice(0, 3)
      pass = check(n, top.length === 3, `${top.length} tutors in the answer`) && pass
      pass = check(n, top.every((p) => /^https:\/\/(minsk\.repetitors\.info|profi-bel\.by)\//.test(p.url) && o.answer.includes(p.url)), 'each with the exact profile link') && pass
      pass = check(n, top.every((p) => p.rating && p.reviews), 'each with rating and number of reviews') && pass
      const read = top.filter((p) => ((p as { gradesRead?: number }).gradesRead ?? 0) > 0).length
      pass = check(n, read >= 2, `reviews read and low grades counted for ${read} of the top 3`) && pass
      pass = check(n, !/₽|ЕГЭ/.test(o.answer), 'no Moscow online tutors (₽, ЕГЭ)') && pass
      pass = check(n, (o.answer.match(/Связаться/g) ?? []).length >= 3, 'how to contact each') && pass
      return { pass, notes: n }
    },
  },
  {
    id: 'c-bike-minsk-keep',
    lang: 'ru',
    request: 'ищу велосипед очень дёшево в Минске, ищи неделю',
    runs: 2,
    grade: (o) => {
      const n: string[] = []
      const i = o.intent
      let pass = check(n, i?.kind === 'buy' && i.mode === 'keep' && i.days === 7 && i.query.country === 'BY' && i.query.city === 'minsk', 'read as "keep looking" for a week, Belarusian shops, Minsk')
      const first = o.shops?.[0]
      const offers = first?.offers ?? []
      pass = check(n, offers.length >= 3, `${offers.length} bikes with prices on the first check`) && pass
      pass = check(n, offers.every((x) => x.price && /велос/i.test(x.title) && /^https:\/\/([a-z0-9-]+\.)*(kufar\.by|onliner\.by|21vek\.by)\//.test(x.url)), 'each a bike, with its price and exact listing link') && pass
      pass = check(n, Boolean(o.digests?.[0]?.includes('Новых объявлений')), 'first report lists the listings') && pass
      pass = check(n, Boolean(o.digests?.[1] && /Новых объявлений|Новых объявлений с прошлой проверки нет/.test(o.digests[1])), 'second report: only new listings (or "none new")') && pass
      return { pass, notes: n }
    },
  },
  {
    id: 'd-watch-airpods-3-days',
    lang: 'ru',
    request: 'следи 3 дня за ценой на AirPods Pro 2 и скажи где дешевле',
    home: 'BY',
    runs: 2,
    grade: (o) => {
      const n: string[] = []
      const i = o.intent
      let pass = check(n, i?.kind === 'buy' && i.mode === 'watch' && i.days === 3 && /airpods pro 2/i.test(i.query.product), 'read as a 3-day price watch on AirPods Pro 2')
      const ok = (o.shops?.[0]?.reads ?? []).filter((x) => x.status === 'ok').length
      pass = check(n, ok >= 2, `${ok} shops read`) && pass
      pass = check(n, Boolean(o.digests?.[0] && /Дешевле всего сейчас: \*\*[\d.]+ [^*]+\*\*.*\]\(https:/.test(o.digests[0])), 'lowest price with its link') && pass
      pass = check(n, Boolean(o.digests?.[1] && /(Дешевле|Дороже), чем в прошлый раз|Цена не изменилась/.test(o.digests[1])), 'the change since the last check') && pass
      pass = check(n, (o.shops?.[0]?.offers ?? []).every((x) => !/box only|чехол|case only|ersatz|(?<!\p{L})(левый|правый)(?!\p{L})/iu.test(x.title) && !COPY.test(x.title)), 'no boxes, cases, single earbuds, parts or copies among the offers') && pass
      return { pass, notes: n }
    },
  },
]
