import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { openExternalUrl } from '@/lib/externalLink'
import { api, ApiError } from '../api'
import { errorText } from '../lang'
import { useBastywin } from '../store'
import type { BastyonStart, Lang } from '../types'

const POLL_MS = 2000

type Translate = (key: string, opts?: Record<string, unknown>) => string

/** What Bastyon shows the person before they approve, so they can tell the request is theirs. */
function deviceName(t: Translate): string {
  const os = IS_WINDOWS ? 'Windows' : IS_MACOS ? 'macOS' : IS_LINUX ? 'Linux' : 'Computer'
  return t('bastywin:auth.device', { os, version: VERSION })
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

/**
 * Sign in with Bastyon. The server gives a one-time code; the person opens the Bastywin mini-app in Bastyon,
 * types the code and approves; Bastyon signs it with their key (which never leaves Bastyon) and we poll for
 * the session. The link and QR never carry the code, so nobody can approve this computer from a link alone.
 * Its own consent comes first and names only the Bastyon address and name: no e-mail is asked for or kept.
 */
export function BastyonSignIn({ lang, onBack }: { lang: Lang; onBack: () => void }) {
  const { t } = useTranslation()
  const setSession = useBastywin((s) => s.setSession)
  const [req, setReq] = useState<BastyonStart>()
  const [state, setState] = useState<'consent' | 'starting' | 'waiting' | 'expired' | 'denied' | 'error'>('consent')
  const [left, setLeft] = useState(0)
  const [error, setError] = useState<string>()
  const [copied, setCopied] = useState(false)
  const [consent, setConsent] = useState(false)
  const [showPrivacy, setShowPrivacy] = useState(false)
  const deadline = useRef(0)
  const tRef = useRef<Translate>(t)
  tRef.current = t

  const begin = useCallback(async () => {
    setState('starting')
    setError(undefined)
    setReq(undefined)
    try {
      const r = await api.bastyonStart(deviceName(tRef.current), lang, consent)
      deadline.current = Date.now() + r.expires_in * 1000
      setLeft(r.expires_in)
      setReq(r)
      setState('waiting')
    } catch (e) {
      setError(errorText(e, tRef.current))
      setState('error')
    }
  }, [lang, consent])

  // countdown
  useEffect(() => {
    if (state !== 'waiting') return
    const id = setInterval(() => setLeft(Math.max(0, Math.round((deadline.current - Date.now()) / 1000))), 1000)
    return () => clearInterval(id)
  }, [state])

  // ask the server whether Bastyon approved
  useEffect(() => {
    if (state !== 'waiting' || !req) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      try {
        const r = await api.bastyonPoll(req.poll_token)
        if (stopped) return
        if (r.status === 'ok') {
          setSession(r.token, r.user) // the sign-in screen closes
          return
        }
        if (r.status === 'denied' || r.status === 'expired') {
          setState(r.status)
          return
        }
        if (r.status === 'banned') {
          setError(tRef.current('bastywin:errors.banned'))
          setState('error')
          return
        }
        setError(undefined)
      } catch (e) {
        if (stopped) return
        // offline for a moment or polled too often: keep trying until the code runs out
        if (!(e instanceof ApiError && (e.code === 'offline' || e.status === 429))) setError(errorText(e, tRef.current))
      }
      if (Date.now() > deadline.current + 15000) {
        setState('expired')
        return
      }
      timer = setTimeout(() => void tick(), POLL_MS)
    }
    timer = setTimeout(() => void tick(), POLL_MS)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [state, req, setSession])

  const copy = async () => {
    if (!req) return
    try {
      await navigator.clipboard.writeText(req.code)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      /* clipboard unavailable: the code is on screen */
    }
  }

  return (
    <div className="space-y-4" data-testid="bw-bastyon">
      <h2 className="font-medium">{t('bastywin:auth.bastyonTitle')}</h2>
      {state === 'consent' && (
        <>
          <label className="flex items-start gap-2 text-xs">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              className="mt-0.5"
              data-testid="bastywin-bastyon-consent"
            />
            <span>
              {t('bastywin:auth.consentBastyon')}{' '}
              <button type="button" className="underline" onClick={() => setShowPrivacy((v) => !v)}>
                {t('bastywin:auth.privacyLink')}
              </button>
            </span>
          </label>
          {showPrivacy && <p className="rounded-lg bg-secondary p-3 text-xs">{t('bastywin:auth.privacyBastyon')}</p>}
          <Button
            type="button"
            className="w-full"
            disabled={!consent}
            onClick={() => void begin()}
            data-testid="bastywin-bastyon-start"
          >
            {t('bastywin:auth.bastyonGetCode')}
          </Button>
        </>
      )}
      {state === 'starting' && <p className="text-sm text-muted-foreground">…</p>}
      {req && state === 'waiting' && (
        <>
          <ol className="space-y-4 text-sm">
            <li>
              <div>1. {t('bastywin:auth.bastyonStep1')}</div>
              <div className="mt-2 flex items-center gap-4">
                <Button type="button" onClick={() => openExternalUrl(req.link)} data-testid="bw-bastyon-open">
                  {t('bastywin:auth.bastyonOpen')}
                </Button>
                <figure className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
                  {/* an <img> cannot run anything inside the SVG */}
                  <img
                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(req.qr_svg)}`}
                    alt=""
                    width={112}
                    height={112}
                    className="rounded bg-white"
                    data-testid="bw-bastyon-qr"
                  />
                  <figcaption>{t('bastywin:auth.bastyonScan')}</figcaption>
                </figure>
              </div>
            </li>
            <li>
              <div>2. {t('bastywin:auth.bastyonStep2')}</div>
              <div className="mt-2 flex items-center gap-3">
                <span className="font-mono text-3xl font-semibold tracking-[0.15em]" data-testid="bw-bastyon-code">
                  {req.code}
                </span>
                <Button type="button" variant="ghost" size="sm" onClick={() => void copy()}>
                  {copied ? t('bastywin:auth.bastyonCopied') : t('bastywin:auth.bastyonCopy')}
                </Button>
              </div>
            </li>
            <li>3. {t('bastywin:auth.bastyonStep3')}</li>
          </ol>
          <p className="text-xs text-muted-foreground" data-testid="bw-bastyon-wait">
            {t('bastywin:auth.bastyonWaiting', { time: mmss(left) })}
          </p>
        </>
      )}
      {state === 'expired' && <p className="text-sm">{t('bastywin:auth.bastyonExpired')}</p>}
      {state === 'denied' && <p className="text-sm" data-testid="bw-bastyon-denied">{t('bastywin:auth.bastyonDenied')}</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
      {(state === 'expired' || state === 'denied' || state === 'error') && (
        <Button type="button" className="w-full" onClick={() => void begin()} data-testid="bw-bastyon-again">
          {t('bastywin:auth.bastyonNewCode')}
        </Button>
      )}
      <p className="rounded-lg bg-secondary p-3 text-xs">{t('bastywin:auth.bastyonKeyNote')}</p>
      <button type="button" className="text-xs underline" onClick={onBack} data-testid="bw-bastyon-back">
        {t('bastywin:auth.back')}
      </button>
    </div>
  )
}
