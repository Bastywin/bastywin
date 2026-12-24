import { describe, expect, it } from 'vitest'
import { memoryStore, RouteMemory, siteKey } from './routes'

describe('Tor or directly, per site', () => {
  it('names the site as people do', () => {
    expect(siteKey('minsk.repetitors.info')).toBe('repetitors.info')
    expect(siteKey('www.kiwi.com')).toBe('kiwi.com')
    expect(siteKey('profi-bel.by')).toBe('profi-bel.by')
    expect(siteKey('www.amazon.co.uk')).toBe('amazon.co.uk')
  })

  it('asks once per site, remembers, and never waits in background work', async () => {
    const store = memoryStore()
    const asked: string[] = []
    const notices: string[] = []
    const r = new RouteMemory(store, async (site) => (asked.push(site), true), (site) => notices.push(site))
    expect(await r.first('minsk.repetitors.info')).toBe('tor')
    expect(await r.afterTor('kufar.by', 'timed out', false)).toBe(false)
    expect(notices).toEqual(['kufar.by'])
    expect(await r.afterTor('minsk.repetitors.info', 'timed out', true)).toBe(true)
    expect(await r.afterTor('gomel.repetitors.info', 'timed out', true)).toBe(true)
    expect(asked).toEqual(['repetitors.info'])
    expect(await r.first('brest.repetitors.info')).toBe('direct')
    r.setChoice('repetitors.info', undefined)
    expect(await r.first('minsk.repetitors.info')).toBe('tor')
  })

  it('no answer is not a "no": asked again next time', async () => {
    let answer: boolean | undefined = undefined
    const r = new RouteMemory(memoryStore(), async () => answer)
    expect(await r.afterTor('kufar.by', 'timed out', true)).toBe(false)
    answer = true
    expect(await r.afterTor('kufar.by', 'timed out', true)).toBe(true)
    expect(await r.first('kufar.by')).toBe('direct')
  })

  it("opens a site that refuses Tor directly, without asking, unless the person said no (owner 12-24: 'access sites directly when necessary')", async () => {
    const store = memoryStore({ 'kufar.by': 'no' })
    const asked: string[] = []
    const r = new RouteMemory(store, async (site) => (asked.push(site), false), undefined, 'auto')
    expect(await r.first('www.21vek.by')).toBe('tor')
    expect(await r.afterTor('www.21vek.by', 'timed out', false)).toBe(true)
    // its next pages in this session go direct first, not to Tor again
    expect(await r.first('21vek.by')).toBe('direct')
    expect(await r.afterTor('kufar.by', 'refused', true)).toBe(false)
    expect(asked).toEqual([])
    // the Tor-only test runs
    const never = new RouteMemory(memoryStore(), async () => true, undefined, 'never')
    expect(await never.afterTor('avito.ru', 'refused', true)).toBe(false)
  })
})
