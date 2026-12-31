import { useEffect, useState } from 'react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useBastywin } from '../store'
import { useTour } from '../tour'
import { isBastyonAddress } from './bastyonScripts'
import { qrPath } from './pairing'
import {
  allowPairing,
  disableRemote,
  disconnectPhone,
  enableRemote,
  loadRemote,
  refusePairing,
  renewPairing,
  serviceTitle,
  setRemoteService,
  showRemoteWindow,
  startPairing,
  startRemote,
  stopPairing,
  useRemote,
  type RemoteService,
} from './remote'

/**
 * "Control from your phone" (Forta Chat, preferred, or Bastyon) on the Communications page: the messenger, the steps,
 * the address, on/off and the state. "Step by step" runs the tour's phone guide over this card (owner 12-27).
 */
export function RemoteCard() {
  const { t } = useTranslation()
  const user = useBastywin((s) => s.user)
  const st = useRemote()
  const saved = loadRemote()
  const [owner, setOwner] = useState(saved.owner || user?.bastyon?.address || '')
  const [on, setOn] = useState(saved.enabled)
  const [service, setService] = useState<RemoteService>(saved.service)
  const app = serviceTitle(service)
  const valid = isBastyonAddress(owner)
  // the window shows whether the computer's account is signed in even before it is switched on
  useEffect(() => {
    if (saved.enabled) startRemote()
  }, [saved.enabled])

  const status =
    !on && st.status === 'off'
      ? t('bastywin:remote.state.off')
      : st.status === 'ready'
        ? st.room
          ? t('bastywin:remote.state.listening')
          : t('bastywin:remote.state.noChat')
        : t(`bastywin:remote.state.${st.status}`, { app })
  const connect = st.me && service === 'bastyon' ? `https://bastyon.com/welcome?connect=${st.me}` : ''

  return (
    <div className="rounded-xl border bg-secondary/30 p-5 mt-6 max-w-3xl" data-testid="bw-remote">
      <div className="flex items-center gap-3">
        <h2 className="font-semibold text-lg flex-1">{t('bastywin:remote.title')}</h2>
        <Button size="xs" variant="outline" onClick={() => useTour.getState().start('phone')} data-testid="bw-remote-guide">
          {t('bastywin:remote.guide')}
        </Button>
        <Switch
          checked={on}
          disabled={!valid && !on}
          data-testid="bw-remote-switch"
          onCheckedChange={(v) => {
            setOn(v)
            if (v) enableRemote(owner)
            else void disableRemote()
          }}
        />
      </div>
      <p className="text-sm text-muted-foreground mt-1">{t('bastywin:remote.subtitle')}</p>
      <div className="flex items-center gap-2 mt-3 text-sm" role="radiogroup" data-testid="bw-remote-service">
        <span className="font-medium">{t('bastywin:remote.service')}</span>
        {(['forta', 'bastyon'] as const).map((s) => (
          <Button
            key={s}
            size="xs"
            variant={service === s ? 'default' : 'outline'}
            disabled={on}
            role="radio"
            aria-checked={service === s}
            data-testid={`bw-remote-service-${s}`}
            onClick={() => {
              setService(s)
              void setRemoteService(s)
            }}
          >
            {s === 'forta' ? t('bastywin:remote.serviceForta') : serviceTitle(s)}
          </Button>
        ))}
      </div>
      <ol className="list-decimal ml-5 mt-4 space-y-3 text-sm">
        <li data-testid="bw-remote-step-app">{t('bastywin:remote.stepApp', { app })}</li>
        <li>
          {t('bastywin:remote.stepAccount', { app })}{' '}
          <Button size="xs" variant="outline" onClick={() => void showRemoteWindow(!st.windowShown)} data-testid="bw-remote-window">
            {st.windowShown ? t('bastywin:remote.hideWindow', { app }) : t('bastywin:remote.openWindow', { app })}
          </Button>
          {st.me ? <div className="text-muted-foreground mt-1">{t('bastywin:remote.computerAccount', { address: st.me })}</div> : null}
        </li>
        <li>
          {t('bastywin:remote.step3', { app })}
          <Input
            className="mt-1 max-w-md font-mono text-xs"
            value={owner}
            disabled={on}
            placeholder="P..."
            onChange={(e) => setOwner(e.target.value.trim())}
            data-testid="bw-remote-owner"
          />
          {owner && !valid ? <div className="text-destructive text-xs mt-1">{t('bastywin:remote.badAddress')}</div> : null}
        </li>
        <li>{t('bastywin:remote.stepOn')}</li>
        <li data-testid="bw-remote-step-write">
          {t('bastywin:remote.stepWrite')}{' '}
          {connect ? (
            <button className="text-primary underline" onClick={() => void openUrl(connect)}>
              {connect}
            </button>
          ) : null}
        </li>
      </ol>
      {service === 'forta' ? (
        <PairPanel
          onPaired={(address) => {
            setOwner(address)
            setOn(true)
          }}
        />
      ) : null}
      <div className="mt-4 text-sm" data-testid="bw-remote-state-row">
        <span className="font-medium">{t('bastywin:remote.stateLabel')}</span> <span data-testid="bw-remote-state">{status}</span>
        {st.handled ? <span className="text-muted-foreground"> · {t('bastywin:remote.handled', { count: st.handled })}</span> : null}
      </div>
      {st.error && on ? <div className="text-xs text-muted-foreground mt-1 break-all">{st.error}</div> : null}
      {saved.owner ? (
        <Button
          size="xs"
          variant="outline"
          className="mt-2"
          data-testid="bw-remote-disconnect"
          onClick={() => {
            void disconnectPhone()
            setOn(false)
            setOwner('')
          }}
        >
          {t('bastywin:remote.pair.disconnect')}
        </Button>
      ) : null}
      <p className="text-xs text-muted-foreground mt-3">{t('bastywin:remote.privacy', { app })}</p>
    </div>
  )
}

/**
 * "Connect my phone with a QR code" (owner 12-31, pairing.ts): the QR code for Forta on the phone, its time left, and
 * Allow / Refuse when a phone sent its code. Bastywin gets no access to the person's account or keys.
 */
function PairPanel({ onPaired }: { onPaired: (address: string) => void }) {
  const { t } = useTranslation()
  const st = useRemote()
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!st.pair) return
    const i = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(i)
  }, [st.pair])
  // the card closed: the code goes with it
  useEffect(() => () => stopPairing(), [])
  const ready = st.status === 'ready' && !!st.me
  if (st.pairAsk) {
    const a = st.pairAsk
    return (
      <div className="mt-4 rounded-lg border p-4 text-sm" data-testid="bw-remote-pair-ask">
        <div>{t('bastywin:remote.pair.ask', { name: a.name || t('bastywin:remote.pair.someone'), address: a.address })}</div>
        {a.replaces ? <div className="text-muted-foreground mt-1">{t('bastywin:remote.pair.replaces', { address: a.replaces })}</div> : null}
        <div className="flex gap-2 mt-3">
          <Button
            size="sm"
            data-testid="bw-remote-pair-allow"
            onClick={() => {
              void allowPairing().then((address) => address && onPaired(address))
            }}
          >
            {t('bastywin:remote.pair.allow')}
          </Button>
          <Button size="sm" variant="outline" data-testid="bw-remote-pair-refuse" onClick={() => void refusePairing()}>
            {t('bastywin:remote.pair.refuse')}
          </Button>
        </div>
      </div>
    )
  }
  if (st.pair) {
    const { size, d } = qrPath(st.pair.link)
    const left = Math.max(0, Math.round((st.pair.until - now) / 1000))
    return (
      <div className="mt-4 rounded-lg border p-4 text-sm flex gap-4 items-start" data-testid="bw-remote-pair">
        <svg viewBox={`0 0 ${size} ${size}`} width={200} height={200} shapeRendering="crispEdges" role="img" aria-label={t('bastywin:remote.pair.qrLabel')} data-testid="bw-remote-pair-qr">
          <rect width={size} height={size} fill="#fff" />
          <path d={d} fill="#000" />
        </svg>
        <div className="flex-1 space-y-2">
          <div>{t('bastywin:remote.pair.scan')}</div>
          <div className="text-muted-foreground">{t('bastywin:remote.pair.noKeys')}</div>
          <div className="text-muted-foreground" data-testid="bw-remote-pair-left">
            {t('bastywin:remote.pair.left', { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })}
          </div>
          <div className="flex gap-2">
            <Button size="xs" variant="outline" onClick={() => renewPairing()} data-testid="bw-remote-pair-renew">
              {t('bastywin:remote.pair.renew')}
            </Button>
            <Button size="xs" variant="outline" onClick={() => stopPairing()} data-testid="bw-remote-pair-cancel">
              {t('bastywin:remote.pair.cancel')}
            </Button>
          </div>
        </div>
      </div>
    )
  }
  return (
    <div className="mt-4 text-sm">
      <Button size="sm" variant="outline" disabled={!ready} onClick={() => startPairing()} data-testid="bw-remote-pair-start">
        {t('bastywin:remote.pair.start')}
      </Button>
      <div className="text-muted-foreground text-xs mt-1">{ready ? t('bastywin:remote.pair.startHint') : t('bastywin:remote.pair.needAccount')}</div>
    </div>
  )
}
