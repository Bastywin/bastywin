import { useCallback, useEffect, useState } from 'react'
import { createFileRoute, Link } from '@tanstack/react-router'
import { openUrl } from '@tauri-apps/plugin-opener'
import { route } from '@/constants/routes'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { ProviderIcon } from '@/bastywin/components/CommsIcons'
import { RemoteCard } from '@/bastywin/remote/RemoteCard'
import {
  OTHER, PRESETS, comms, errorKey, presetFor,
  type EmailAccount, type Preset, type SmtpTls,
} from '@/bastywin/comms'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.bastywin.comms as any)({
  component: CommsPage,
})

function CommsPage() {
  const { t } = useTranslation()
  const [accounts, setAccounts] = useState<EmailAccount[] | null>(null)
  const [unread, setUnread] = useState<Record<string, number>>({})
  const [adding, setAdding] = useState(false)

  const load = useCallback(async () => {
    const list = await comms.accounts().catch(() => [] as EmailAccount[])
    setAccounts(list)
    for (const a of list) {
      comms.inbox(a.id).then(
        (box) => setUnread((u) => ({ ...u, [a.id]: box.unseen })),
        () => undefined
      )
    }
  }, [])
  useEffect(() => void load(), [load])

  return (
    <div className="flex flex-col h-full overflow-y-auto p-6" data-testid="bw-comms">
      <h1 className="text-xl font-bold">{t('bastywin:comms.title')}</h1>
      <p className="text-muted-foreground mt-1 mb-6">{t('bastywin:comms.subtitle')}</p>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {(accounts ?? []).map((a) => (
          <Link
            key={a.id}
            to={route.bastywin.commsAccount}
            params={{ accountId: a.id }}
            className="rounded-xl border bg-secondary/30 hover:bg-secondary/60 transition-colors p-5 flex gap-4 items-center"
            data-testid={`bw-comms-account-${a.address}`}
          >
            <ProviderIcon provider={a.provider} />
            <div className="min-w-0 flex-1">
              <div className="font-semibold truncate">{a.name}</div>
              <div className="text-sm text-muted-foreground truncate">{a.address}</div>
            </div>
            {unread[a.id] ? (
              <span className="text-xs rounded-full px-2 py-0.5 bg-primary/15 text-primary shrink-0">
                {t('bastywin:comms.unread', { count: unread[a.id] })}
              </span>
            ) : null}
          </Link>
        ))}

        <button
          type="button"
          onClick={() => setAdding(true)}
          className="rounded-xl border border-dashed hover:bg-secondary/40 transition-colors p-5 flex gap-4 items-center text-left"
          data-testid="bw-comms-add-email"
        >
          <ProviderIcon provider={null} />
          <div>
            <div className="font-semibold">{t('bastywin:comms.addEmail')}</div>
            <div className="text-sm text-muted-foreground">Gmail, Яндекс, Mail.ru, iCloud…</div>
          </div>
        </button>

        <div className="rounded-xl border p-5 flex gap-4 items-center opacity-60" data-testid="bw-comms-telegram">
          <ProviderIcon provider="telegram" />
          <div>
            <div className="font-semibold">Telegram</div>
            <div className="text-sm text-muted-foreground">{t('bastywin:comms.soon')}</div>
          </div>
        </div>
      </div>

      <p className="text-xs text-muted-foreground mt-6 max-w-2xl">{t('bastywin:comms.privacy')}</p>

      <RemoteCard />

      {adding && (
        <AddEmail
          onCancel={() => setAdding(false)}
          onAdded={() => {
            setAdding(false)
            void load()
          }}
        />
      )}
    </div>
  )
}

function AddEmail({ onCancel, onAdded }: { onCancel: () => void; onAdded: () => void }) {
  const { t } = useTranslation()
  const [address, setAddress] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  const [imapHost, setImapHost] = useState('')
  const [imapPort, setImapPort] = useState('993')
  const [smtpHost, setSmtpHost] = useState('')
  const [smtpPort, setSmtpPort] = useState('465')
  const [smtpTls, setSmtpTls] = useState<SmtpTls>('implicit')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ key: string; detail: string } | null>(null)

  // The service follows the address unless the person picked one (a company domain on Gmail, say).
  const auto = presetFor(address)
  const providerId = picked ?? auto?.id ?? (address.includes('@') ? OTHER : null)
  const preset: Preset | undefined = PRESETS.find((p) => p.id === providerId)
  const other = providerId === OTHER

  const canConnect =
    address.includes('@') && password.length > 0 && name.trim().length > 0 && !preset?.unavailable &&
    (!other || (imapHost.trim() && smtpHost.trim())) && !busy

  async function connect() {
    setBusy(true)
    setError(null)
    try {
      await comms.addEmail({
        name: name.trim(),
        address: address.trim(),
        password,
        imap_host: other ? imapHost : preset!.imap[0],
        imap_port: other ? Number(imapPort) || 993 : preset!.imap[1],
        smtp_host: other ? smtpHost : preset!.smtp[0],
        smtp_port: other ? Number(smtpPort) || 465 : preset!.smtp[1],
        smtp_tls: other ? smtpTls : preset!.smtp[2],
        provider: other ? null : preset!.id,
      })
      onAdded()
    } catch (e) {
      setError(errorKey(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-6 rounded-xl border p-5 max-w-xl" data-testid="bw-comms-add-form">
      <h2 className="font-semibold mb-4">{t('bastywin:comms.addEmail')}</h2>

      <label className="block text-sm mb-1">{t('bastywin:comms.address')}</label>
      <Input
        type="email"
        autoFocus
        value={address}
        onChange={(e) => setAddress(e.target.value)}
        placeholder="name@example.com"
        data-testid="bw-comms-address"
      />

      {address.includes('@') && (
        <div className="flex flex-wrap gap-2 mt-3" role="radiogroup">
          {[...PRESETS, { id: OTHER, name: t('bastywin:comms.other') } as Preset].map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPicked(p.id)}
              className={cn(
                'text-sm rounded-full border px-3 py-1',
                providerId === p.id ? 'bg-primary text-primary-foreground border-primary' : 'hover:bg-secondary/60'
              )}
              data-testid={`bw-comms-provider-${p.id}`}
            >
              {p.name}
            </button>
          ))}
        </div>
      )}

      {preset?.unavailable ? (
        <p className="text-sm text-amber-700 dark:text-amber-400 mt-4">{t('bastywin:comms.outlookLater')}</p>
      ) : (
        address.includes('@') && (
          <>
            <label className="block text-sm mt-4 mb-1">{t('bastywin:comms.name')}</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} data-testid="bw-comms-name" />

            <label className="block text-sm mt-4 mb-1">{t('bastywin:comms.password')}</label>
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="off"
              data-testid="bw-comms-password"
            />
            <p className="text-xs text-muted-foreground mt-1">
              {t('bastywin:comms.passwordHelp')}{' '}
              {preset?.passwordUrl && (
                <button type="button" className="underline" onClick={() => void openUrl(preset.passwordUrl!)}>
                  {t('bastywin:comms.passwordLink', { name: preset.name })}
                </button>
              )}
            </p>
            {preset?.id === 'yandex' && <p className="text-xs text-muted-foreground mt-1">{t('bastywin:comms.yandexImap')}</p>}

            {other && (
              <div className="grid grid-cols-[1fr_6rem] gap-2 mt-4">
                <div>
                  <label className="block text-sm mb-1">{t('bastywin:comms.imapHost')}</label>
                  <Input value={imapHost} onChange={(e) => setImapHost(e.target.value)} placeholder="imap.example.com" data-testid="bw-comms-imap-host" />
                </div>
                <div>
                  <label className="block text-sm mb-1">{t('bastywin:comms.port')}</label>
                  <Input value={imapPort} onChange={(e) => setImapPort(e.target.value)} inputMode="numeric" />
                </div>
                <div>
                  <label className="block text-sm mb-1">{t('bastywin:comms.smtpHost')}</label>
                  <Input value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="smtp.example.com" data-testid="bw-comms-smtp-host" />
                </div>
                <div>
                  <label className="block text-sm mb-1">{t('bastywin:comms.port')}</label>
                  <Input
                    value={smtpPort}
                    onChange={(e) => {
                      setSmtpPort(e.target.value)
                      setSmtpTls(e.target.value.trim() === '587' ? 'starttls' : 'implicit')
                    }}
                    inputMode="numeric"
                  />
                </div>
              </div>
            )}
          </>
        )
      )}

      {error && (
        <div className="mt-4 text-sm text-destructive" data-testid="bw-comms-add-error">
          {t(error.key)}
          {error.detail && <div className="text-xs text-muted-foreground mt-1 break-words">{error.detail}</div>}
        </div>
      )}

      <div className="flex gap-2 mt-5">
        <Button disabled={!canConnect} onClick={() => void connect()} data-testid="bw-comms-connect">
          {busy ? t('bastywin:comms.connecting') : t('bastywin:comms.connect')}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          {t('bastywin:spec.cancel')}
        </Button>
      </div>
    </div>
  )
}
