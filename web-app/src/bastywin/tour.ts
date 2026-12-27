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
  /** shown only when its control is on screen (the first-run "download a model" button) */
  optional?: boolean
}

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
  { id: 'models', target: 'bw-nav-models' },
  { id: 'feedback', target: 'bw-nav-feedback' },
  { id: 'again', target: 'bw-nav-settings' },
]

type TourState = {
  /** finished or skipped once: never opens by itself again */
  done: boolean
  open: boolean
  step: number
  start: () => void
  go: (step: number) => void
  finish: () => void
}

export const useTour = create<TourState>()(
  persist(
    (set) => ({
      done: false,
      open: false,
      step: 0,
      start: () => set({ open: true, step: 0 }),
      go: (step) => set({ step }),
      finish: () => set({ open: false, done: true, step: 0 }),
    }),
    { name: 'bastywin-tour', storage: createJSONStorage(() => localStorage), partialize: (s) => ({ done: s.done }) }
  )
)

/** The next step to show from `from` going `dir`, past optional steps whose control is not on screen. */
export function nextStep(from: number, dir: 1 | -1, onScreen: (target: string) => boolean, steps = TOUR_STEPS): number {
  let i = from + dir
  while (i >= 0 && i < steps.length && steps[i].optional && !(steps[i].target && onScreen(steps[i].target!))) i += dir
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
