import { describe, expect, it } from 'vitest'
import en from '../locales/en/bastywin.json'
import ru from '../locales/ru/bastywin.json'
import { TOUR_STEPS, nextStep, placeCard } from './tour'
import { FEEDBACK_KINDS, feedbackBody } from './feedback'

describe('first-run tour (owner 12-27: arrows, click through, the interface language)', () => {
  it('has every step and button in English and Russian, an example for the use cases', () => {
    for (const loc of [en, ru] as Array<Record<string, any>>) {
      for (const s of TOUR_STEPS) {
        expect(loc.tour[s.id]?.title, s.id).toBeTruthy()
        expect(loc.tour[s.id]?.text, s.id).toBeTruthy()
      }
      for (const k of ['skip', 'back', 'next', 'done', 'againTitle', 'againText', 'againButton']) expect(loc.tour[k], k).toBeTruthy()
      for (const id of ['ask', 'plus', 'sales', 'tasks']) expect(loc.tour[id].example, id).toBeTruthy()
    }
    // Russian words for a Russian interface (no English terms but names)
    for (const s of TOUR_STEPS) expect(ru.tour[s.id as keyof typeof ru.tour] as any).toBeTruthy()
    const ruText = JSON.stringify(ru.tour)
    const latin = (ruText.match(/[A-Za-z]{3,}/g) ?? []).filter((w) => !/^(?:Bastywin|Tor|title|text|example|skip|back|next|done|againTitle|againText|againButton|welcome|model|ask|plus|sales|tasks|web|specialists|comms|models|feedback|again)$/.test(w))
    expect(latin).toEqual([])
  })

  it('skips an optional step whose control is not on screen, both ways', () => {
    const steps = [{ id: 'a' }, { id: 'b', target: 'x', optional: true }, { id: 'c', target: 'y' }]
    expect(nextStep(0, 1, () => false, steps)).toBe(2)
    expect(nextStep(0, 1, (id) => id === 'x', steps)).toBe(1)
    expect(nextStep(2, -1, () => false, steps)).toBe(0)
    expect(nextStep(2, 1, () => true, steps)).toBe(3)
  })

  it('puts the card beside the control with the arrow at its middle, inside the window', () => {
    const view = { width: 1280, height: 800 }
    const card = { width: 340, height: 220 }
    // a side-bar item on the left: the card to its right, the arrow on the card's left side
    const nav = placeCard({ top: 200, left: 8, width: 230, height: 32 }, view, card)
    expect(nav.arrow).toBe('left')
    expect(nav.left).toBe(8 + 230 + 16)
    expect(nav.top + nav.arrowAt).toBeCloseTo(216, 0)
    // the chat box across the bottom: no room to the right, so above it, the arrow on the card's bottom
    const input = placeCard({ top: 680, left: 300, width: 960, height: 100 }, view, card)
    expect(input.arrow).toBe('bottom')
    expect(input.top + card.height).toBeLessThanOrEqual(680)
    // no control: the middle, no arrow
    const mid = placeCard(undefined, view, card)
    expect(mid.arrow).toBeNull()
    expect(mid.left).toBe((1280 - 340) / 2)
    // a small window: the card never leaves it
    // a small window: the card (as wide as the window allows: 360 - 24) never leaves it
    const narrow = { width: 336, height: 220 }
    const tiny = placeCard({ top: 10, left: 10, width: 300, height: 30 }, { width: 360, height: 640 }, narrow)
    expect(tiny.left).toBeGreaterThanOrEqual(12)
    expect(tiny.left + narrow.width).toBeLessThanOrEqual(360 - 12)
  })
})

describe('feedback form sends only what was typed (owner RULE 12-23)', () => {
  it('builds the whole message from the text, kind, version and language: nothing else', () => {
    const body = feedbackBody('  Хочу тёмную тему  ', 'idea', '0.1.10', 'ru')
    expect(body).toEqual({ text: 'Хочу тёмную тему', kind: 'idea', version: '0.1.10', lang: 'ru' })
    expect(Object.keys(body).sort()).toEqual(['kind', 'lang', 'text', 'version'])
    expect(feedbackBody('x'.repeat(5000), 'other', '', 'en').text).toHaveLength(4000)
    expect(FEEDBACK_KINDS).toEqual(['idea', 'problem', 'praise', 'other'])
    for (const loc of [en, ru] as Array<Record<string, any>>) {
      for (const k of FEEDBACK_KINDS) expect(loc.feedback.kind[k] && loc.feedback.placeholder[k], k).toBeTruthy()
      expect(loc.feedback.privacy).toMatch(/\{\{version\}\}/)
      expect(loc.nav.feedback).toBeTruthy()
    }
  })
})
