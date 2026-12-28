import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'

/**
 * The first-run tour (owner 12-27: "a tutorial when the first time user installs with arrows and click through
 * explaining the main functions in the language of the interface, explaining the use cases"). Each step points at
 * one control by its data-testid; its words are `bastywin:tour.<id>.title|text|example` in the interface language.
 */
export type TourStep = {
  id: string
  /** data-testid of the control the arrow points at; none = a card in the middle */
  target?: string
  /** the control is on the chat screen: the tour opens it first */
  home?: boolean
  /** the control is on the Communications page (the phone-control card): the tour opens it first */
  comms?: boolean
  /** shown only when its control is on screen (the first-run "download a model" button) */
  optional?: boolean
  /**
   * a step of the phone-control guide (owner 12-27: "control of Bastywin through Forta Chat, detailed instructions
   * first in the tutorial"): in the first-run tour only after "Show me how", alone from the card's "Step by step"
   */
  phoneGuide?: boolean
  /** the page stays usable under the card, so the person can do the step (press a button, paste the address) */
  live?: boolean
}

/** main = the first-run tour without the phone guide; all = with it; phone = the phone guide alone */
export type TourMode = 'main' | 'all' | 'phone'

export const inMode = (s: TourStep, mode: TourMode): boolean => (mode === 'all' ? true : mode === 'phone' ? !!s.phoneGuide : !s.phoneGuide)

export const TOUR_STEPS: TourStep[] = [
  { id: 'welcome' },
  { id: 'model', target: 'bw-welcome-models', home: true, optional: true },
  { id: 'ask', target: 'chat-input', home: true },
  { id: 'plus', target: 'bw-composer-plus', home: true },
  { id: 'sales', target: 'bw-composer-plus', home: true },
  { id: 'tasks', target: 'bw-composer-plus', home: true },
  { id: 'web', target: 'bw-web-search-toggle', home: true },
  { id: 'specialists', target: 'bw-nav-specialists' },
  { id: 'comms', target: 'bw-nav-comms' },
  { id: 'phone', target: 'bw-nav-comms' },
  { id: 'phoneApp', target: 'bw-remote-service', comms: true, phoneGuide: true, live: true },
  { id: 'phoneAccount', target: 'bw-remote-window', comms: true, phoneGuide: true, live: true },
  { id: 'phoneOwner', target: 'bw-remote-owner', comms: true, phoneGuide: true, live: true },
  { id: 'phoneOn', target: 'bw-remote-switch', comms: true, phoneGuide: true, live: true },
  { id: 'phoneChat', target: 'bw-remote-step-write', comms: true, phoneGuide: true, live: true },
  { id: 'phoneTalk', target: 'bw-remote-state-row', comms: true, phoneGuide: true, live: true },
  { id: 'models', target: 'bw-nav-models' },
  { id: 'feedback', target: 'bw-nav-feedback' },
  { id: 'again', target: 'bw-nav-settings' },
]

type TourState = {
  /** finished or skipped once: never opens by itself again */
  done: boolean
  open: boolean
  step: number
  mode: TourMode
  start: (mode?: TourMode) => void
  go: (step: number) => void
  /** "Show me how" on the phone step: the guide's steps join the tour from here on */
  setMode: (mode: TourMode) => void
  finish: () => void
}

export const useTour = create<TourState>()(
  persist(
    (set) => ({
      done: false,
      open: false,
      step: 0,
      mode: 'main',
      start: (mode = 'main') => set({ open: true, mode, step: Math.max(0, TOUR_STEPS.findIndex((s) => inMode(s, mode))) }),
      go: (step) => set({ step }),
      setMode: (mode) => set({ mode }),
      finish: () => set({ open: false, done: true, step: 0, mode: 'main' }),
    }),
    { name: 'bastywin-tour', storage: createJSONStorage(() => localStorage), partialize: (s) => ({ done: s.done }) }
  )
)

/**
 * The cards counted in "n / total": the mode's steps, plus an optional step once its control has been on screen in
 * this run (the model card while there is no model yet). Counting it only while it was the current card made the
 * first-run tour read "1 / 12", "2 / 13", "2 / 12" (12-28 real-app test).
 */
export function shownSteps(mode: TourMode, current: TourStep, counted: ReadonlySet<string>, steps = TOUR_STEPS): TourStep[] {
  return steps.filter((x) => inMode(x, mode) && (!x.optional || x === current || counted.has(x.id)))
}

/** The next step to show from `from` going `dir`: past steps of another mode and optional steps whose control is not on screen. */
export function nextStep(from: number, dir: 1 | -1, onScreen: (target: string) => boolean, steps = TOUR_STEPS, mode: TourMode = 'all'): number {
  const skip = (s: TourStep) => !inMode(s, mode) || (s.optional && !(s.target && onScreen(s.target)))
  let i = from + dir
  while (i >= 0 && i < steps.length && skip(steps[i])) i += dir
  return i
}

export type Box = { top: number; left: number; width: number; height: number }
export type Side = 'left' | 'right' | 'top' | 'bottom'

/**
 * Where the card goes beside its control, and where its arrow sits: to the right of the control first (the side bar
 * is on the left), then below, above, left; always inside the window. `arrow` is the card's side that faces the
 * control, `arrowAt` the arrow's distance along that side, so it points at the control's middle.
 */
export function placeCard(
  target: Box | undefined,
  view: { width: number; height: number },
  card: { width: number; height: number },
  gap = 16
): { top: number; left: number; arrow: Side | null; arrowAt: number } {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
  const margin = 12
  if (!target) return { top: Math.max(margin, (view.height - card.height) / 2), left: Math.max(margin, (view.width - card.width) / 2), arrow: null, arrowAt: 0 }
  const cx = target.left + target.width / 2
  const cy = target.top + target.height / 2
  const fits = {
    right: target.left + target.width + gap + card.width <= view.width - margin,
    bottom: target.top + target.height + gap + card.height <= view.height - margin,
    top: target.top - gap - card.height >= margin,
    left: target.left - gap - card.width >= margin,
  }
  const side: Side = fits.right ? 'right' : fits.bottom ? 'bottom' : fits.top ? 'top' : fits.left ? 'left' : 'bottom'
  let top: number
  let left: number
  if (side === 'right' || side === 'left') {
    left = side === 'right' ? target.left + target.width + gap : target.left - gap - card.width
    top = clamp(cy - card.height / 2, margin, view.height - card.height - margin)
  } else {
    top = side === 'bottom' ? target.top + target.height + gap : target.top - gap - card.height
    left = clamp(cx - card.width / 2, margin, view.width - card.width - margin)
  }
  top = clamp(top, margin, Math.max(margin, view.height - card.height - margin))
  left = clamp(left, margin, Math.max(margin, view.width - card.width - margin))
  // the card's side facing the control
  const arrow: Side = side === 'right' ? 'left' : side === 'left' ? 'right' : side === 'bottom' ? 'top' : 'bottom'
  const arrowAt = arrow === 'left' || arrow === 'right' ? clamp(cy - top, 18, card.height - 18) : clamp(cx - left, 18, card.width - 18)
  return { top, left, arrow, arrowAt }
}
