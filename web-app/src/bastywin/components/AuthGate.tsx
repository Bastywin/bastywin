import { ReactNode, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { api, ApiError } from '../api'
import { SYNC_INTERVAL_MS } from '../config'
import { errorText as translateError, useBwLang } from '../lang'
import { useBastywin } from '../store'
import { startOnlineWatch } from '../online'
import { syncNow } from '../sync'
import { startModelWarmup } from '../warmModel'
import { BastywinMark } from './BastywinMark'
import { BastyonSignIn } from './BastyonSignIn'
import { WindowControls } from '@/components/WindowControls'

/**
 * Registration is required (owner's decision). Two separate kinds of account, never both (owner's privacy rule:
 * an e-mail is never connected to a Bastyon account): e-mail + 6-digit code, no name; or Bastyon (the person
 * approves a one-time code in the Bastywin mini-app inside Bastyon; their key never leaves Bastyon). Each path
 * has its own consent naming only what that path stores. Signing in needs the internet once; afterwards the
 * session is kept locally and the app works offline indefinitely.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const token = useBastywin((s) => s.token)
  const lang = useBwLang()

  // Web search is offered only while the internet works; keep that state current from the start.
  useEffect(() => {
    startOnlineWatch()
  }, [])

  useEffect(() => {
    void syncNow(lang)
    const id = setInterval(() => void syncNow(lang), SYNC_INTERVAL_MS)
    const online = () => void syncNow(lang)
    window.addEventListener('online', online)
    return () => {
      clearInterval(id)
      window.removeEventListener('online', online)
    }
  }, [lang, token])

  // Load the chat model into memory ahead of the first question (signed-in app only).
  useEffect(() => (token ? startModelWarmup() : undefined), [token])

  // Lead searches, message writing and transcriptions that were working when the app closed continue by themselves (after the
  // model warm-up has had its turn).
  useEffect(() => {
    if (!token) return
    const h = setTimeout(() => {
      void import('../agents/leads/runtime').then((m) => m.resumeAgents())
      void import('../sales/runtime').then((m) => m.resumeDrafts())
      void import('../translate/runtime').then((m) => m.resumeMedia())
      // the Bastyon chat control, when it was on (remote/remote.ts)
      void import('../remote/remote').then((m) => m.resumeRemote())
    }, 20_000)
    return () => clearTimeout(h)
  }, [token])

  if (!token) return <SignIn />
  return <>{children}</>
}

function SignIn() {
  const { t } = useTranslation()
  const lang = useBwLang()
  const setLang = useGeneralSetting((s) => s.setCurrentLanguage)
  const setSession = useBastywin((s) => s.setSession)
  const [step, setStep] = useState<'choose' | 'email' | 'code' | 'bastyon'>('choose')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [ttl, setTtl] = useState(15)
  const [showPrivacy, setShowPrivacy] = useState(false)

  const errorText = (e: unknown) =>
    e instanceof ApiError && e.code === 'offline' ? t('bastywin:auth.offline') : translateError(e, t)

  const send = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const r = await api.startLogin(email.trim(), lang, consent)
      setTtl(r.ttl_minutes)
      setStep('code')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const verify = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const r = await api.verifyLogin(email.trim(), code)
      setSession(r.token, r.user)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-svh w-full items-center justify-center bg-neutral-50 p-6 dark:bg-background" data-testid="bastywin-signin">
      <div className="fixed top-0 h-12 w-full" data-tauri-drag-region />
      {/* Windows and Linux windows have no system title bar: keep minimize/close reachable */}
      {(IS_WINDOWS || IS_LINUX) && <WindowControls />}
      <div className="w-full max-w-md rounded-2xl border bg-background p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <BastywinMark size={44} />
          <div>
            <h1 className="text-xl font-semibold">{t('bastywin:auth.title')}</h1>
            <p className="text-sm text-muted-foreground">{t('bastywin:auth.subtitle')}</p>
          </div>
        </div>
        <div className="mb-4 flex gap-1 text-xs">
          {(['en', 'ru'] as const).map((l) => (
            <button
              key={l}
              type="button"
              className={`rounded-full px-2.5 py-1 ${l === lang ? 'bg-primary text-primary-foreground' : 'hover:bg-accent'}`}
              onClick={() => setLang(l)}
            >
              {l === 'en' ? 'English' : 'Русский'}
            </button>
          ))}
        </div>
        {step === 'choose' ? (
          <div className="space-y-3" data-testid="bastywin-choose">
            <p className="text-sm">{t('bastywin:auth.choose')}</p>
            <Button
              type="button"
              className="w-full"
              onClick={() => {
                setError(undefined)
                setStep('bastyon')
              }}
              data-testid="bastywin-bastyon"
            >
              {t('bastywin:auth.withBastyon')}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => {
                setError(undefined)
                setConsent(false)
                setShowPrivacy(false)
                setStep('email')
              }}
              data-testid="bastywin-use-email"
            >
              {t('bastywin:auth.withEmail')}
            </Button>
            <p className="text-xs text-muted-foreground">{t('bastywin:auth.offline')}</p>
          </div>
        ) : step === 'email' ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              void send()
            }}
          >
            <label className="block text-sm">
              {t('bastywin:auth.emailLabel')}
              <Input
                type="email"
                required
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1"
                data-testid="bastywin-email"
              />
              <span className="mt-1 block text-xs text-muted-foreground">{t('bastywin:auth.emailHint')}</span>
            </label>
            <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" data-testid="bastywin-consent" />
              <span>
                {t('bastywin:auth.consentEmail')}{' '}
                <button type="button" className="underline" onClick={() => setShowPrivacy((v) => !v)}>
                  {t('bastywin:auth.privacyLink')}
                </button>
              </span>
            </label>
            {showPrivacy && <p className="rounded-lg bg-secondary p-3 text-xs">{t('bastywin:auth.privacyEmail')}</p>}
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy || !consent || !email.includes('@')} data-testid="bastywin-send">
              {t('bastywin:auth.sendCode')}
            </Button>
            <button type="button" className="text-xs underline" onClick={() => setStep('choose')} data-testid="bastywin-back">
              {t('bastywin:auth.back')}
            </button>
          </form>
        ) : step === 'bastyon' ? (
          <BastyonSignIn lang={lang} onBack={() => setStep('choose')} />
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              void verify()
            }}
          >
            <p className="text-sm">{t('bastywin:auth.codeSent', { email, minutes: ttl })}</p>
            <label className="block text-sm">
              {t('bastywin:auth.codeLabel')}
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                maxLength={8}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                className="mt-1 text-center text-2xl tracking-[0.4em]"
                data-testid="bastywin-code"
              />
            </label>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy || code.length !== 6} data-testid="bastywin-verify">
              {t('bastywin:auth.signIn')}
            </Button>
            <div className="flex justify-between text-xs">
              <button type="button" className="underline" onClick={() => { setStep('email'); setCode(''); setError(undefined) }}>
                {t('bastywin:auth.otherEmail')}
              </button>
              <button type="button" className="underline" disabled={busy} onClick={() => void send()}>
                {t('bastywin:auth.resend')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
