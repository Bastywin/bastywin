import { describe, expect, it } from 'vitest'
import { MemoryStore } from '../leads/memoryStore'
import { newRun, type Deps } from '../leads/pipeline'
import { FindRunner } from './pipeline'
import { SHOPS } from '../../browse/recipes/shops.data'
import type { BuyResult } from '../../browse/recipes/shops'
import type { Listing } from '../../browse/types'

/** Buying tasks (owner 12-24): every run visits each shop on the list; watch = lowest price + change, keep = only new. */
function deps(day: { offers: Listing[]; blocked?: string[] }) {
  let t = Date.UTC(2026, 11, 24, 10, 0)
  const store = new MemoryStore()
  const asked: string[] = []
  const d: Deps = {
    llm: async () => {
      throw new Error('a buying task asks no model')
    },
    search: async () => {
      throw new Error('a buying task does not search the web')
    },
    fetch: async () => ({ title: '', content: '' }),
    engines: [],
    store,
    now: () => t,
    sleep: async (ms) => void (t += ms),
    shops: async (q, _signal, onStep) => {
      asked.push(q.product)
      onStep?.('Sent to kufar.by: велосипед')
      const shops = SHOPS.filter((s) => s.country === 'BY')
      const r: BuyResult = {
        query: q,
        offers: day.offers,
        rejected: [],
        checkedAt: t,
        reads: shops.map((shop) => (day.blocked?.includes(shop.host) ? { shop, url: shop.search(q.product, q.city), listings: [], status: 'blocked', why: 'did not open over Tor' } : { shop, url: shop.search(q.product, q.city), listings: day.offers.filter((o) => o.site === shop.host), status: 'ok' })),
      }
      return r
    },
  }
  return { d, store, asked, setTime: (ms: number) => (t = ms), time: () => t }
}

const bike = (title: string, price: number, id: string): Listing => ({ site: 'kufar.by', title, price, currency: 'BYN', url: `https://www.kufar.by/item/${id}`, location: 'Минск' })

describe('buying tasks', () => {
  it('keep looking: a week, each day only the listings that are new', async () => {
    const day = { offers: [bike('Велосипед Stels детский', 40, '1'), bike('Велосипед Aist', 75, '2')], blocked: ['21vek.by'] }
    const { d, store, setTime } = deps(day)
    const run = newRun({ description: 'ищу велосипед очень дёшево в Минске, ищи неделю', hours: 0.5, maxLeads: 0, mode: 'find', shops: { product: 'велосипед', country: 'BY', city: 'minsk', keep: true } }, Date.UTC(2026, 11, 24, 10, 0))
    run.schedule = { at: '11:00', days: 7, sessionHours: 0.5, done: 0, nextAt: 0 }
    await store.putRun(run)
    const r = new FindRunner(d, run.id)
    await r.plan()
    const day1 = await r.loop(new AbortController().signal)
    expect(day1.status).toBe('scheduled')
    expect(day1.summary).toContain('Новых объявлений: 2')
    expect(day1.summary).toContain('**40 р.** — Велосипед Stels детский (Минск) — [kufar.by](https://www.kufar.by/item/1)')
    expect(day1.summary).toContain('⚠ 21vek.by не открылся (did not open over Tor): https://www.21vek.by/search/?term=')
    // the next day one more bike is listed: only it is reported
    day.offers = [...day.offers, bike('Велосипед Forward горный', 55, '3')]
    setTime(day1.schedule!.nextAt)
    await r.startDay()
    const day2 = await r.loop(new AbortController().signal)
    expect(day2.summary).toContain('Проверка 2 из 7')
    expect(day2.summary).toContain('Новых объявлений: 1')
    expect(day2.summary).toContain('Велосипед Forward горный')
    expect(day2.summary).not.toContain('1. **40 р.**')
    expect(day2.summary).toContain('Дешевле всего по-прежнему: **40 р.**')
    expect(store.events.some((e) => e.runId === run.id && e.text === 'Sent to kufar.by: велосипед')).toBe(true)
  })

  it('watch prices: 3 days, the lowest price with its link and the change since the last run', async () => {
    const day = { offers: [bike('Велосипед Aist', 75, '2')] }
    const { d, store, setTime } = deps(day)
    const run = newRun({ description: 'следи 3 дня за ценой на велосипед Aist и скажи где дешевле', hours: 0.5, maxLeads: 0, mode: 'find', watch: true, shops: { product: 'велосипед aist', country: 'BY' } }, Date.UTC(2026, 11, 24, 10, 0))
    run.schedule = { at: '11:00', days: 3, sessionHours: 0.5, done: 0, nextAt: 0 }
    await store.putRun(run)
    const r = new FindRunner(d, run.id)
    await r.plan()
    const day1 = await r.loop(new AbortController().signal)
    expect(day1.summary).toContain('Дешевле всего сейчас: **75 р.**')
    day.offers = [{ ...bike('Велосипед Aist', 69, '2') }]
    setTime(day1.schedule!.nextAt)
    await r.startDay()
    const day2 = await r.loop(new AbortController().signal)
    expect(day2.summary).toContain('Дешевле всего сейчас: **69 р.**')
    expect(day2.summary).toContain('Дешевле, чем в прошлый раз, на 6 р. (было 75 р. на kufar.by)')
    const lead = (await store.leads(run.id))[0]
    expect(lead.history![0].facts[0].value).toBe('75 р.')
    setTime(day2.schedule!.nextAt)
    await r.startDay()
    const day3 = await r.loop(new AbortController().signal)
    expect(day3.status).toBe('done')
    expect(day3.summary).toContain('Цена не изменилась с прошлой проверки (69 р.)')
    expect(day3.lows).toHaveLength(3)
  })
})
