import { useEffect, useState } from 'react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useBastywin } from '../store'
import { useTour } from '../tour'
import { isBastyonAddress } from './bastyonScripts'
import { disableRemote, enableRemote, loadRemote, serviceTitle, setRemoteService, showRemoteWindow, startRemote, useRemote, type RemoteService } from './remote'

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
      <div className="mt-4 text-sm" data-testid="bw-remote-state-row">
        <span className="font-medium">{t('bastywin:remote.stateLabel')}</span> <span data-testid="bw-remote-state">{status}</span>
        {st.handled ? <span className="text-muted-foreground"> · {t('bastywin:remote.handled', { count: st.handled })}</span> : null}
      </div>
      {st.error && on ? <div className="text-xs text-muted-foreground mt-1 break-all">{st.error}</div> : null}
      <p className="text-xs text-muted-foreground mt-3">{t('bastywin:remote.privacy', { app })}</p>
    </div>
  )
}
