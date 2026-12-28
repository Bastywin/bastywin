import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import en from '../locales/en/bastywin.json'
import ru from '../locales/ru/bastywin.json'
import { TOUR_STEPS, inMode, nextStep, placeCard, shownSteps, useTour, type TourMode } from './tour'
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
    // names (Bastywin, Tor, Forta Chat, Bastyon, forta.chat), the sample account name home_pc, {{count}} and the JSON keys
    const latin = (ruText.match(/[A-Za-z]{3,}/g) ?? []).filter(
      (w) =>
        !/^(?:Bastywin|Tor|Forta|Chat|forta|chat|Bastyon|home|count|title|text|example|showMe|skip|back|next|done|againTitle|againText|againButton|welcome|model|ask|plus|sales|tasks|web|specialists|comms|phone|phoneApp|phoneAccount|phoneOwner|phoneOn|phoneChat|phoneTalk|models|feedback|again)$/.test(w)
    )
    expect(latin).toEqual([])
  })

  it('has the phone guide (owner 12-27: control through Forta Chat, detailed steps in the tutorial)', () => {
    const walk = (mode: TourMode) => {
      const seen: string[] = []
      for (let i = nextStep(-1, 1, () => true, TOUR_STEPS, mode); i < TOUR_STEPS.length; i = nextStep(i, 1, () => true, TOUR_STEPS, mode)) seen.push(TOUR_STEPS[i].id)
      return seen
    }
    const guide = ['phoneApp', 'phoneAccount', 'phoneOwner', 'phoneOn', 'phoneChat', 'phoneTalk']
    // the first-run tour: one card about the phone, the guide only after "Show me how"
    expect(walk('main')).toContain('phone')
    for (const id of guide) expect(walk('main')).not.toContain(id)
    // after "Show me how": the guide right after the phone card, then the rest of the tour
    const all = walk('all')
    expect(all.slice(all.indexOf('phone'), all.indexOf('phone') + 7)).toEqual(['phone', ...guide])
    expect(all.at(-1)).toBe('again')
    // "Step by step" on the card: the guide alone, from its first step
    expect(walk('phone')).toEqual(guide)
    useTour.getState().start('phone')
    expect(TOUR_STEPS[useTour.getState().step].id).toBe('phoneApp')
    useTour.getState().finish()
    useTour.getState().start()
    expect(TOUR_STEPS[useTour.getState().step].id).toBe('welcome')
    useTour.getState().finish()
    expect(TOUR_STEPS.filter((s) => inMode(s, 'phone')).every((s) => s.comms && s.live)).toBe(true)
    // every arrow points at a control the phone card has
    const card = readFileSync(join(__dirname, 'remote', 'RemoteCard.tsx'), 'utf8')
    for (const s of TOUR_STEPS.filter((x) => x.phoneGuide)) expect(card, s.id).toContain(`data-testid="${s.target}"`)
    expect(card).toContain("start('phone')")
    // the words: both languages, the Forta Chat names of its buttons, and the chat's real commands
    for (const loc of [en, ru] as Array<Record<string, any>>) {
      expect(loc.tour.phone.showMe).toMatch(/\{\{count\}\}/)
      expect(loc.tour.phone.example).toBeTruthy()
      expect(loc.remote.guide).toBeTruthy()
    }
    expect(en.tour.phoneAccount.text).toMatch(/Create Account/)
    expect(en.tour.phoneAccount.text).toMatch(/I have saved my recovery phrase/)
    expect(en.tour.phoneChat.text).toMatch(/Contacts → Add contact/)
    expect(ru.tour.phoneAccount.text).toMatch(/Создать аккаунт/)
    expect(ru.tour.phoneAccount.text).toMatch(/Я сохранил фразу восстановления/)
    expect(ru.tour.phoneChat.text).toMatch(/«Контакты» → «Добавить контакт»/)
    expect(ru.tour.phoneOwner.text).toMatch(/«Настройки»/)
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

describe('tour counter', () => {
  const step = (id: string) => TOUR_STEPS.find((s) => s.id === id)!
  const label = (id: string, counted: Set<string>, mode: TourMode = 'main') => {
    const shown = shownSteps(mode, step(id), counted)
    return `${shown.indexOf(step(id)) + 1} / ${shown.length}`
  }

  it('keeps one total through the first-run tour when the model card is shown (12-28 real-app test)', () => {
    const main = TOUR_STEPS.filter((s) => inMode(s, 'main'))
    const withModel = new Set(['model'])
    const n = main.length
    // no model yet: the model card was on screen from the first card on, so every card counts it
    const labels = main.map((s) => label(s.id, withModel))
    expect(labels[0]).toBe(`1 / ${n}`)
    expect(labels[1]).toBe(`2 / ${n}`)
    expect(labels[2]).toBe(`3 / ${n}`)
    expect(new Set(labels.map((l) => l.split(' / ')[1])).size).toBe(1)
    expect(new Set(labels).size).toBe(n)
  })

  it('leaves the model card out of the count when it never showed (a model is there)', () => {
    const none = new Set<string>()
    const main = TOUR_STEPS.filter((s) => inMode(s, 'main') && !s.optional)
    expect(label('welcome', none)).toBe(`1 / ${main.length}`)
    expect(label(main[main.length - 1].id, none)).toBe(`${main.length} / ${main.length}`)
  })
})
