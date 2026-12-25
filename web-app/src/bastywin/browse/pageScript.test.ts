import { beforeEach, describe, expect, it } from 'vitest'
import { decodeResult, extractCall, pageCall } from './pageScript'
import type { ActResult, Snapshot } from './types'

/** Runs the text the site window would evaluate, in the test page (as the engine does in a real one). */
const run = <T,>(js: string): T => decodeResult<T>(JSON.stringify(new Function(`return ${js}`)()))

beforeEach(() => {
  ;(window as unknown as { __bwAgent?: unknown }).__bwAgent = undefined
  document.title = 'Find a tutor'
  document.body.innerHTML = `
    <h1>Tutors in Minsk</h1>
    <form id="f" action="/search">
      <label for="q">Subject</label><input id="q" name="q" placeholder="e.g. maths">
      <select name="city" aria-label="City"><option value="">Any</option><option value="minsk">Минск</option><option value="brest">Брест</option></select>
      <input type="hidden" name="token" value="x">
      <button type="submit">Найти</button>
    </form>
    <a href="/repetitor/p/LarkinAV/">Андрей Викторович Ларькин</a>
    <a href="https://example.com/contacts"><img alt="Контакты"></a>
    <div hidden><a href="/secret">hidden link</a></div>
    <button id="more">Load more</button>`
})

describe('page script', () => {
  it('a listing card link keeps its heading first and 280 characters (Gumtree cards wrap title + description)', () => {
    const desc = 'Ladies Reebok Paris Brand bicycle , suit someone 5ft 6 and above approx, 17 inch Aluminium frame with front suspension forks, 26 inch Alloy wheels'
    document.body.innerHTML += `<a data-q="search-result-anchor" href="/p/city-bikes/cheap-ladies/15117263"><article><div>1/</div><div>9</div>
      <h2 data-q="tile-title">Cheap Ladies, city/commuter bike in used but fully working condition</h2>
      <p data-q="tile-description">${desc}</p><div>£45</div><div>Manchester</div></article></a>`
    const s = run<Snapshot>(pageCall('snapshot'))
    const card = s.links.find((l) => l.href.endsWith('/p/city-bikes/cheap-ladies/15117263'))!
    expect(card.text.startsWith('Cheap Ladies, city/commuter bike in used but fully working condition | ')).toBe(true)
    expect(card.text).toContain('Ladies Reebok Paris Brand bicycle')
    expect(card.text.length).toBeLessThanOrEqual(280)
    const short = s.links.find((l) => l.href.endsWith('/repetitor/p/LarkinAV/'))!
    expect(short.text).toBe('Андрей Викторович Ларькин')
  })

  it('snapshots what a person sees: text, links, fields with labels and options, buttons', () => {
    const s = run<Snapshot>(pageCall('snapshot'))
    expect(s.title).toBe('Find a tutor')
    expect(s.headings).toEqual(['Tutors in Minsk'])
    expect(s.text).toContain('Tutors in Minsk')
    const links = s.links.map((l) => [l.text, l.href])
    expect(links).toContainEqual(['Андрей Викторович Ларькин', `${location.origin}/repetitor/p/LarkinAV/`])
    expect(links).toContainEqual(['Контакты', 'https://example.com/contacts'])
    expect(links.some(([t]) => t === 'hidden link')).toBe(false)
    const q = s.fields.find((f) => f.name === 'q')!
    expect(q.label).toContain('Subject')
    expect(q.label).toContain('e.g. maths')
    const city = s.fields.find((f) => f.name === 'city')!
    expect(city.options?.map((o) => o.text)).toEqual(['Any', 'Минск', 'Брест'])
    expect(s.fields.some((f) => f.name === 'token')).toBe(false)
    expect(s.buttons.map((b) => b.text)).toEqual(['Найти', 'Load more'])
    expect(s.botcheck).toBeNull()
  })

  it('types, chooses an option, submits and clicks by the numbers of the snapshot', () => {
    const s = run<Snapshot>(pageCall('snapshot'))
    const q = s.fields.find((f) => f.name === 'q')!
    const city = s.fields.find((f) => f.name === 'city')!
    let inputs = 0
    document.getElementById('q')!.addEventListener('input', () => inputs++)
    let submitted = 0
    document.getElementById('f')!.addEventListener('submit', (e) => {
      e.preventDefault()
      submitted++
    })
    expect(run<ActResult>(pageCall('act', { kind: 'type', id: q.id, value: 'математика ЦТ' })).ok).toBe(true)
    expect((document.getElementById('q') as HTMLInputElement).value).toBe('математика ЦТ')
    expect(inputs).toBe(1)
    expect(run<ActResult>(pageCall('act', { kind: 'select', id: city.id, value: 'минск' }))).toMatchObject({ ok: true, chose: 'Минск' })
    expect((document.querySelector('select') as HTMLSelectElement).value).toBe('minsk')
    expect(run<ActResult>(pageCall('act', { kind: 'submit', id: q.id })).ok).toBe(true)
    expect(submitted).toBe(1)
    let more = 0
    document.getElementById('more')!.addEventListener('click', () => more++)
    expect(run<ActResult>(pageCall('act', { kind: 'clickText', text: 'load more' }))).toMatchObject({ ok: true, clicked: 'Load more' })
    expect(more).toBe(1)
    expect(run<ActResult>(pageCall('act', { kind: 'click', id: 999 })).ok).toBe(false)
  })

  it('reports human checks and never touches them', () => {
    document.title = 'Just a moment...'
    document.body.innerHTML = '<div id="challenge-running">Checking your browser before accessing kiwi.com</div>'
    expect(run<Snapshot>(pageCall('snapshot')).botcheck?.kind).toMatch(/captcha|cloudflare/)
    // it4: 2gis.ru's DDoS-Guard page (title "DDoS-Guard") is a check, not a page to read
    document.title = 'DDoS-Guard'
    document.body.innerHTML = '<p>Checking your browser before accessing 2gis.ru</p>'
    expect(run<Snapshot>(pageCall('snapshot')).botcheck?.kind).toBe('cloudflare')
    document.title = 'Авиабилеты'
    document.body.innerHTML = '<p>Подтвердите, что вы не робот</p><div class="smart-captcha"></div>'
    expect(run<Snapshot>(pageCall('snapshot')).botcheck?.kind).toBe('captcha')
    // a page that only mentions the word in a long text is no check
    document.title = 'Shop'
    document.body.innerHTML = `<p>${'Our shop sells bicycles. '.repeat(200)} We never use captcha.</p>`
    expect(run<Snapshot>(pageCall('snapshot')).botcheck).toBeNull()
  })

  it('probes settling and counts elements', () => {
    const p = run<{ ready: string; textLen: number; quietMs: number }>(pageCall('probe'))
    expect(p.ready).toBe('complete')
    expect(p.textLen).toBeGreaterThan(10)
    expect(run<{ n: number }>(pageCall('count', 'a[href]')).n).toBe(2)
  })

  it('runs a self-contained extractor in the page', () => {
    const fn = (doc: Document, url: string, arg?: unknown) => ({ h1: doc.querySelector('h1')?.textContent, url, arg })
    expect(run<{ h1: string; arg: number }>(extractCall(fn, 7))).toMatchObject({ h1: 'Tutors in Minsk', arg: 7 })
  })

  it('decodes results however the engine wraps them', () => {
    expect(decodeResult<{ a: number }>('{"a":1}')).toEqual({ a: 1 })
    expect(decodeResult<{ a: number }>(JSON.stringify('{"a":1}'))).toEqual({ a: 1 })
    expect(decodeResult<{ a: number }>({ a: 1 })).toEqual({ a: 1 })
  })
})

describe('a clock time is never part of a word (12-25, it9 ru-tickets-watch)', () => {
  it('cells with no space between them read apart', () => {
    document.body.innerHTML = '<div class="row"><span>9:40</span><span>Внуково</span> - <span>18:00</span><span>Казань</span></div><p>Open 10:00am, ratio 3:1</p>'
    const s = run<Snapshot>(pageCall('snapshot'))
    expect(s.text).toContain('9:40 Внуково - 18:00 Казань')
    expect(s.text).toContain('ratio 3:1')
  })
})
