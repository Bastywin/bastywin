import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { toast } from 'sonner'
import { route } from '@/constants/routes'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useBastywin } from '@/bastywin/store'
import { errorText, useBwLang } from '@/bastywin/lang'
import { api } from '@/bastywin/api'
import type { Lang } from '@/bastywin/types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.bastywin.account as any)({
  component: AccountPage,
})

function AccountPage() {
  const { t } = useTranslation()
  const lang = useBwLang()
  const user = useBastywin((s) => s.user)
  const setUser = useBastywin((s) => s.setUser)
  const signOutLocal = useBastywin((s) => s.signOutLocal)
  const setLanguage = useGeneralSetting((s) => s.setCurrentLanguage)
  const [busy, setBusy] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmAllOpen, setConfirmAllOpen] = useState(false)

  const fail = (e: unknown) =>
    toast.error(t('bastywin:common.error', { error: errorText(e, t) }))

  const toggleUpdates = async (on: boolean) => {
    setBusy(true)
    try {
      setUser(await api.updateMe({ notify_updates: on }))
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const changeLang = async (l: Lang) => {
    setLanguage(l as never)
    // the server language only decides which language e-mails are written in
    try {
      setUser(await api.updateMe({ lang: l }))
    } catch {
      /* offline: the next sign-in or change will carry it */
    }
  }

  const signOut = async () => {
    await api.logout().catch(() => undefined)
    signOutLocal()
  }

  const signOutAll = async () => {
    setConfirmAllOpen(false)
    setBusy(true)
    try {
      const r = await api.logoutAll()
      toast.success(t('bastywin:account.signedOutAll', { count: r.sessions }))
      signOutLocal()
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    setConfirmOpen(false)
    setBusy(true)
    try {
      await api.deleteAccount()
      toast.success(t('bastywin:account.deleted'))
      signOutLocal()
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col h-full overflow-y-auto p-6 max-w-2xl" data-testid="bw-account">
      <h1 className="text-xl font-bold mb-6">{t('bastywin:account.title')}</h1>

      <section className="rounded-xl border p-5 flex flex-col gap-5">
        {user?.bastyon ? (
          <div className="text-sm" data-testid="bw-account-bastyon">
            <div>{t('bastywin:account.bastyon', { name: user.bastyon.name || user.bastyon.address })}</div>
            <div className="mt-1 break-all font-mono text-xs text-muted-foreground">
              {t('bastywin:account.bastyonAddress', { address: user.bastyon.address })}
            </div>
          </div>
        ) : (
          <div className="text-sm" data-testid="bw-account-email">
            {t('bastywin:account.email', { email: user?.email ?? '' })}
          </div>
        )}

        {user?.email ? (
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="font-medium">{t('bastywin:account.updates')}</div>
              <div className="text-sm text-muted-foreground">{t('bastywin:account.updatesHint')}</div>
            </div>
            <Switch
              checked={user?.notify_updates ?? true}
              disabled={busy}
              onCheckedChange={(v) => void toggleUpdates(Boolean(v))}
              data-testid="bw-account-updates"
            />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t('bastywin:account.updatesBastyon')}</p>
        )}

        <div className="flex items-center justify-between gap-4">
          <div className="font-medium">{t('bastywin:account.language')}</div>
          <div className="flex gap-1">
            {(['en', 'ru'] as Lang[]).map((l) => (
              <Button key={l} size="sm" variant={lang === l ? 'secondary' : 'ghost'} onClick={() => void changeLang(l)}>
                {l === 'en' ? 'English' : 'Русский'}
              </Button>
            ))}
          </div>
        </div>

        <p className="text-xs text-muted-foreground">
          {t(user?.bastyon ? 'bastywin:auth.privacyBastyon' : 'bastywin:auth.privacyEmail')}
        </p>
        <p className="text-xs text-muted-foreground">{t('bastywin:account.offlineNote')}</p>

        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void signOut()} data-testid="bw-sign-out">
            {t('bastywin:account.signOut')}
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => setConfirmAllOpen(true)} data-testid="bw-sign-out-all">
            {t('bastywin:account.signOutAll')}
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => setConfirmOpen(true)}>
            {t('bastywin:account.delete')}
          </Button>
        </div>
      </section>

      <Dialog open={confirmAllOpen} onOpenChange={setConfirmAllOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('bastywin:account.signOutAll')}</DialogTitle>
            <DialogDescription>{t('bastywin:account.signOutAllConfirm')}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-2">
            <Button variant="ghost" onClick={() => setConfirmAllOpen(false)}>
              {t('bastywin:spec.cancel')}
            </Button>
            <Button onClick={() => void signOutAll()} data-testid="bw-sign-out-all-confirm">
              {t('bastywin:account.signOutAll')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('bastywin:account.delete')}</DialogTitle>
            <DialogDescription>{t('bastywin:account.deleteConfirm')}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-2">
            <Button variant="ghost" onClick={() => setConfirmOpen(false)}>
              {t('bastywin:spec.cancel')}
            </Button>
            <Button variant="destructive" onClick={() => void remove()} data-testid="bw-account-delete-confirm">
              {t('bastywin:account.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
