import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from '@tanstack/react-router'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { useSidebar } from '@/components/ui/sidebar'
import { route } from '@/constants/routes'
import { TOUR_STEPS, inMode, nextStep, placeCard, shownSteps, useTour, type Box } from '../tour'

const CARD_W = 340
const find = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const visible = (el: HTMLElement | null) => {
  if (!el) return false
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0
}

/**
 * The first-run tour: opens by itself once, the first time the app is used after signing in; skipped or finished,
 * it stays closed until "Show the tour again" (Settings > General). Each step dims the window, lights up one
 * control and points at it with the card's arrow; a step whose control is not on screen shows its card in the middle.
 * The phone-control guide (Forta Chat) is part of it after "Show me how", or runs alone from its card's "Step by step";
 * its steps leave the page usable, so the person can follow them.
 */
export function Tour() {
  const { t } = useTranslation()
  const { open, step, mode, done, start, go, setMode, finish } = useTour()
  const navigate = useNavigate()
  const pathname = useLocation({ select: (l) => l.pathname })
  const { isMobile, setOpen: setSidebar, setOpenMobile } = useSidebar()
  const [box, setBox] = useState<Box | undefined>()
  const [view, setView] = useState({ width: window.innerWidth, height: window.innerHeight })
  const cardRef = useRef<HTMLDivElement>(null)
  const [cardH, setCardH] = useState(220)
  /** the step whose control was scrolled into view (once, so the person can scroll on) */
  const scrolled = useRef('')
  /** optional steps whose control was on screen in this run: they count in "n / total" until the tour closes */
  const counted = useRef(new Set<string>())
  const s = TOUR_STEPS[Math.min(step, TOUR_STEPS.length - 1)]

  // the first launch after signing in
  useEffect(() => {
    if (done || open) return
    const id = window.setTimeout(() => start(), 1200)
    return () => window.clearTimeout(id)
  }, [done, open, start])

  // a step on the chat screen opens it, one on the phone-control card opens Communications; a side-bar step opens the side bar
  useEffect(() => {
    if (!open || !s) return
    if (s.home && pathname !== route.home) navigate({ to: route.home })
    if (s.comms && pathname.replace(/\/$/, '') !== route.bastywin.comms.replace(/\/$/, '')) navigate({ to: route.bastywin.comms })
    if (s.target?.startsWith('bw-nav-')) {
      if (isMobile) setOpenMobile(true)
      else setSidebar(true)
    }
  }, [open, s, pathname, navigate, isMobile, setOpenMobile, setSidebar])

  // follow the control as the page lays out, scrolls or resizes
  useEffect(() => {
    if (!open) return
    const measure = () => {
      setView({ width: window.innerWidth, height: window.innerHeight })
      const el = s?.target ? find(s.target) : null
      if (!visible(el)) return setBox(undefined)
      let r = el!.getBoundingClientRect()
      // a control below or above the window (the phone card is low on its page): bring it to the middle once
      if (scrolled.current !== s!.id && (r.top < 0 || r.bottom > window.innerHeight)) {
        scrolled.current = s!.id
        el!.scrollIntoView({ block: 'center' })
        r = el!.getBoundingClientRect()
      }
      setBox((b) => (b && b.top === r.top && b.left === r.left && b.width === r.width && b.height === r.height ? b : { top: r.top, left: r.left, width: r.width, height: r.height }))
    }
    measure()
    const id = window.setInterval(measure, 250)
    window.addEventListener('resize', measure)
    return () => {
      window.clearInterval(id)
      window.removeEventListener('resize', measure)
    }
  }, [open, s])

  useLayoutEffect(() => {
    if (cardRef.current) setCardH(cardRef.current.offsetHeight)
  })

  const move = useCallback(
    (dir: 1 | -1) => {
      const n = nextStep(step, dir, (id) => visible(find(id)), TOUR_STEPS, mode)
      if (n >= TOUR_STEPS.length) finish()
      else if (n >= 0) go(n)
    },
    [step, mode, go, finish]
  )

  // "Show me how" on the phone step: the guide's steps join the tour, and it goes on to the first of them
  const showPhoneGuide = useCallback(() => {
    setMode('all')
    const n = nextStep(step, 1, (id) => visible(find(id)), TOUR_STEPS, 'all')
    if (n < TOUR_STEPS.length) go(n)
  }, [step, setMode, go])

  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => {
      // typing on a live step (the address box) is not a tour key
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable="true"]')) return
      if (e.key === 'Escape') finish()
      else if (e.key === 'ArrowRight' || e.key === 'Enter') move(1)
      else if (e.key === 'ArrowLeft') move(-1)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [open, move, finish])

  if (!open || !s) {
    counted.current.clear()
    return null
  }
  for (const x of TOUR_STEPS) if (x.optional && x.target && inMode(x, mode) && visible(find(x.target))) counted.current.add(x.id)
  const width = Math.min(CARD_W, view.width - 24)
  const pad = 6
  const lit = box && { top: box.top - pad, left: box.left - pad, width: box.width + pad * 2, height: box.height + pad * 2 }
  const at = placeCard(lit, view, { width, height: cardH })
  const shown = shownSteps(mode, s, counted.current)
  const index = shown.indexOf(s) + 1
  const last = nextStep(step, 1, (id) => visible(find(id)), TOUR_STEPS, mode) >= TOUR_STEPS.length
  const guideSteps = TOUR_STEPS.filter((x) => x.phoneGuide).length
  const example = t(`bastywin:tour.${s.id}.example`)
  const hasExample = example && !example.endsWith(`tour.${s.id}.example`)
  const arrowStyle: React.CSSProperties =
    at.arrow === 'left'
      ? { left: -7, top: at.arrowAt - 7 }
      : at.arrow === 'right'
        ? { right: -7, top: at.arrowAt - 7 }
        : at.arrow === 'top'
          ? { top: -7, left: at.arrowAt - 7 }
          : { bottom: -7, left: at.arrowAt - 7 }

  return (
    <div
      className={`fixed inset-0 z-[100] ${s.live ? 'pointer-events-none' : ''}`}
      data-testid="bw-tour"
      data-step={s.id}
      data-live={s.live ? '1' : undefined}
      role="dialog"
      aria-modal={!s.live}
      aria-labelledby="bw-tour-title"
    >
      {/* the dim layer with a window over the control; clicks outside the card do nothing */}
      {lit ? (
        <div
          className="pointer-events-none absolute rounded-xl ring-2 ring-primary transition-all duration-200"
          style={{ ...lit, boxShadow: '0 0 0 9999px rgba(0,0,0,0.55)' }}
          data-testid="bw-tour-light"
        />
      ) : (
        <div className="absolute inset-0 bg-black/55" />
      )}
      <div
        ref={cardRef}
        className="pointer-events-auto absolute rounded-2xl border bg-background p-5 shadow-2xl transition-all duration-200"
        style={{ top: at.top, left: at.left, width }}
        data-testid="bw-tour-card"
        data-arrow={at.arrow ?? 'none'}
      >
        {at.arrow && <span className="absolute size-3.5 border-l border-t bg-background" style={{ ...arrowStyle, transform: `rotate(${{ top: 45, right: 135, bottom: 225, left: 315 }[at.arrow]}deg)` }} data-testid="bw-tour-arrow" />}
        <div className="mb-1 text-xs text-muted-foreground">
          {index} / {shown.length}
        </div>
        <h2 id="bw-tour-title" className="text-base font-semibold">
          {t(`bastywin:tour.${s.id}.title`)}
        </h2>
        <p className="mt-2 whitespace-pre-line text-sm text-muted-foreground">{t(`bastywin:tour.${s.id}.text`)}</p>
        {hasExample && (
          <p className="mt-3 rounded-lg bg-muted px-3 py-2 text-sm italic" data-testid="bw-tour-example">
            {example}
          </p>
        )}
        {s.id === 'phone' && mode === 'main' && (
          <Button variant="secondary" size="sm" className="mt-3 w-full" onClick={showPhoneGuide} data-testid="bw-tour-phone-guide">
            {t('bastywin:tour.phone.showMe', { count: guideSteps })}
          </Button>
        )}
        <div className="mt-4 flex items-center justify-between gap-2">
          <button type="button" className="text-xs text-muted-foreground underline" onClick={finish} data-testid="bw-tour-skip">
            {t('bastywin:tour.skip')}
          </button>
          <div className="flex gap-2">
            {index > 1 && (
              <Button variant="outline" size="sm" onClick={() => move(-1)} data-testid="bw-tour-back">
                {t('bastywin:tour.back')}
              </Button>
            )}
            <Button size="sm" onClick={() => move(1)} data-testid="bw-tour-next">
              {last ? t('bastywin:tour.done') : t('bastywin:tour.next')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
