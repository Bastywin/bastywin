import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { IconArrowLeft, IconRefresh } from '@tabler/icons-react'
import { route } from '@/constants/routes'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { useBastywin } from '@/bastywin/store'
import { pick, useBwLang } from '@/bastywin/lang'
import { ProviderIcon } from '@/bastywin/components/CommsIcons'
import {
  comms, errorKey, localModelFor, replyDraft, writeReply,
  type EmailAccount, type FullMessage, type Inbox,
} from '@/bastywin/comms'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.bastywin.commsAccount as any)({
  component: MailboxPage,
})

type Problem = { key: string; detail: string } | null

function when(ts: number, lang: string) {
  if (!ts) return ''
  const d = new Date(ts * 1000)
  const today = new Date().toDateString() === d.toDateString()
  const loc = lang === 'ru' ? 'ru-RU' : 'en-US'
  return today ? d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString(loc)
}

function MailboxPage() {
  const { t } = useTranslation()
  const lang = useBwLang()
  const navigate = useNavigate()
  const { accountId } = Route.useParams() as { accountId: string }
  const [account, setAccount] = useState<EmailAccount | null>(null)
  const [inbox, setInbox] = useState<Inbox | null>(null)
  const [loading, setLoading] = useState(false)
  const [problem, setProblem] = useState<Problem>(null)
  const [openUid, setOpenUid] = useState<number | null>(null)
  const [message, setMessage] = useState<FullMessage | null>(null)
  const [opening, setOpening] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    setProblem(null)
    try {
      const list = await comms.accounts()
      setAccount(list.find((a) => a.id === accountId) ?? null)
      setInbox(await comms.inbox(accountId))
    } catch (e) {
      setProblem(errorKey(e))
    } finally {
      setLoading(false)
    }
  }, [accountId])
  useEffect(() => void refresh(), [refresh])

  async function open(uid: number) {
    setOpenUid(uid)
    setMessage(null)
    setOpening(true)
    setProblem(null)
    try {
      setMessage(await comms.message(accountId, uid))
      setInbox((b) => b && { ...b, messages: b.messages.map((m) => (m.uid === uid ? { ...m, seen: true } : m)) })
    } catch (e) {
      setProblem(errorKey(e))
    } finally {
      setOpening(false)
    }
  }

  async function remove() {
    await comms.remove(accountId).catch(() => undefined)
    navigate({ to: route.bastywin.comms })
  }

  return (
    <div className="flex flex-col h-full min-h-0" data-testid="bw-mailbox">
      <div className="flex items-center gap-3 px-6 py-4 border-b">
        <Link to={route.bastywin.comms} className="text-muted-foreground hover:text-foreground" title={t('bastywin:comms.back')}>
          <IconArrowLeft className="size-5" />
        </Link>
        <ProviderIcon provider={account?.provider} className="size-8" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold truncate">{account?.name ?? ''}</div>
          <div className="text-xs text-muted-foreground truncate">{account?.address ?? ''}</div>
        </div>
        <Button variant="ghost" size="sm" onClick={() => void refresh()} disabled={loading} data-testid="bw-mailbox-refresh">
          <IconRefresh className={cn('size-4', loading && 'animate-spin')} />
          <span className="ml-1">{t('bastywin:comms.refresh')}</span>
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setConfirmRemove(true)}>
          {t('bastywin:comms.remove')}
        </Button>
      </div>

      {problem && (
        <div className="mx-6 mt-3 text-sm text-destructive" data-testid="bw-mailbox-error">
          {t(problem.key)}
          {problem.detail && <div className="text-xs text-muted-foreground break-words">{problem.detail}</div>}
        </div>
      )}

      <div className="flex flex-1 min-h-0 flex-col md:flex-row">
        <div className="md:w-80 shrink-0 border-b md:border-b-0 md:border-r overflow-y-auto max-h-64 md:max-h-none" data-testid="bw-mailbox-list">
          {!inbox && loading && <div className="p-4 text-sm text-muted-foreground">{t('bastywin:comms.loading')}</div>}
          {inbox && inbox.messages.length === 0 && <div className="p-4 text-sm text-muted-foreground">{t('bastywin:comms.empty')}</div>}
          {inbox?.messages.map((m) => (
            <button
              key={m.uid}
              type="button"
              onClick={() => void open(m.uid)}
              className={cn(
                'w-full text-left px-4 py-3 border-b hover:bg-secondary/50',
                openUid === m.uid && 'bg-secondary/70'
              )}
              data-testid={`bw-mail-${m.uid}`}
            >
              <div className="flex gap-2 items-baseline">
                <span className={cn('truncate flex-1 text-sm', !m.seen && 'font-semibold')}>{m.from_name || m.from_address}</span>
                <span className="text-[11px] text-muted-foreground shrink-0">{when(m.date, lang)}</span>
              </div>
              <div className={cn('truncate text-sm', m.seen ? 'text-muted-foreground' : 'font-medium')}>
                {m.subject || t('bastywin:comms.noSubject')}
              </div>
            </button>
          ))}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-6">
          {!message && !opening && <div className="text-sm text-muted-foreground">{t('bastywin:comms.pick')}</div>}
          {opening && <div className="text-sm text-muted-foreground">{t('bastywin:comms.loading')}</div>}
          {message && account && <MessageView key={message.uid} account={account} message={message} />}
        </div>
      </div>

      <Dialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('bastywin:comms.remove')}</DialogTitle>
            <DialogDescription>{t('bastywin:comms.removeConfirm', { address: account?.address ?? '' })}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-2">
            <Button variant="ghost" onClick={() => setConfirmRemove(false)}>{t('bastywin:spec.cancel')}</Button>
            <Button variant="destructive" onClick={() => void remove()}>{t('bastywin:comms.remove')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** A specialist that writes e-mail, when there is one; else none (plain polite replies). */
function defaultSpecialist(ids: string[]): string {
  return ids.find((id) => /mail|letter|pis|писем|почт/i.test(id)) ?? ''
}

function MessageView({ account, message }: { account: EmailAccount; message: FullMessage }) {
  const { t } = useTranslation()
  const lang = useBwLang()
  const specialists = useBastywin((s) => s.specialists)
  const [specId, setSpecId] = useState(() => defaultSpecialist(specialists.map((s) => s.id)))
  const [instruction, setInstruction] = useState('')
  const [draft, setDraft] = useState('')
  const [writing, setWriting] = useState(false)
  const [busy, setBusy] = useState<'save' | 'send' | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [problem, setProblem] = useState<Problem>(null)
  const [confirmSend, setConfirmSend] = useState(false)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])

  const specialist = specialists.find((s) => s.id === specId)
  const model = useMemo(() => localModelFor(specId || '*'), [specId])
  const replyLang = /[а-яё]/i.test(message.text.slice(0, 2000)) ? 'ru' : lang
  const myName = account.name && account.name !== account.address ? account.name : account.address.split('@')[0]

  async function write() {
    abort.current?.abort()
    const ctl = new AbortController()
    abort.current = ctl
    setWriting(true)
    setProblem(null)
    setNote(null)
    setDraft('')
    try {
      await writeReply({
        accountId: account.id, message, instruction, myName, specialist, lang: replyLang,
        onText: setDraft, signal: ctl.signal,
      })
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') setProblem(errorKey(e))
    } finally {
      setWriting(false)
    }
  }

  async function save() {
    setBusy('save')
    setProblem(null)
    try {
      await comms.saveDraft(account.id, replyDraft(message, draft, replyLang))
      setNote(t('bastywin:comms.saved'))
    } catch (e) {
      setProblem(errorKey(e))
    } finally {
      setBusy(null)
    }
  }

  async function send() {
    setConfirmSend(false)
    setBusy('send')
    setProblem(null)
    try {
      await comms.send(account.id, replyDraft(message, draft, replyLang))
      setNote(t('bastywin:comms.sent'))
      setDraft('')
    } catch (e) {
      setProblem(errorKey(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="max-w-3xl" data-testid="bw-mail-open">
      <h2 className="text-lg font-semibold">{message.subject || t('bastywin:comms.noSubject')}</h2>
      <div className="text-sm text-muted-foreground mt-1">
        {t('bastywin:comms.from')}: {message.from_name ? `${message.from_name} <${message.from_address}>` : message.from_address}
        {message.date ? ` · ${new Date(message.date * 1000).toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-US')}` : ''}
      </div>
      <div className="mt-4 whitespace-pre-wrap break-words text-sm leading-relaxed" data-testid="bw-mail-text">
        {message.text}
      </div>

      <section className="mt-8 rounded-xl border p-4" data-testid="bw-reply">
        <h3 className="font-semibold">{t('bastywin:comms.replyTitle')}</h3>
        <p className="text-xs text-muted-foreground mt-1">{t('bastywin:comms.localOnly')}</p>

        <div className="flex flex-wrap items-center gap-2 mt-3">
          <label className="text-sm" htmlFor="bw-reply-spec">{t('bastywin:comms.specialist')}</label>
          <select
            id="bw-reply-spec"
            className="text-sm rounded-md border bg-background px-2 py-1"
            value={specId}
            onChange={(e) => setSpecId(e.target.value)}
            data-testid="bw-reply-specialist"
          >
            <option value="">{t('bastywin:comms.noSpecialist')}</option>
            {specialists.map((s) => (
              <option key={s.id} value={s.id}>{pick(s.name, lang)}</option>
            ))}
          </select>
        </div>

        <Textarea
          className="mt-3"
          rows={2}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          placeholder={t('bastywin:comms.instruction')}
          data-testid="bw-reply-instruction"
        />

        {!model ? (
          <p className="text-sm text-amber-700 dark:text-amber-400 mt-3">{t('bastywin:comms.err.no_local_model')}</p>
        ) : (
          <div className="flex gap-2 mt-3">
            <Button onClick={() => void write()} disabled={writing || busy !== null} data-testid="bw-reply-write">
              {writing ? t('bastywin:comms.writing') : t('bastywin:comms.write')}
            </Button>
            {writing && (
              <Button variant="ghost" onClick={() => abort.current?.abort()}>{t('bastywin:comms.stop')}</Button>
            )}
          </div>
        )}

        {(draft || writing) && (
          <>
            <label className="block text-sm mt-4 mb-1">{t('bastywin:comms.draftLabel')}</label>
            <Textarea
              rows={10}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              readOnly={writing}
              data-testid="bw-reply-draft"
            />
            <div className="text-xs text-muted-foreground mt-1">
              {t('bastywin:comms.to')}: {message.reply_to}
            </div>
            <div className="flex gap-2 mt-3">
              <Button
                variant="outline"
                disabled={writing || !draft.trim() || busy !== null}
                onClick={() => void save()}
                data-testid="bw-reply-save"
              >
                {busy === 'save' ? '…' : t('bastywin:comms.saveDraft')}
              </Button>
              <Button
                disabled={writing || !draft.trim() || busy !== null}
                onClick={() => setConfirmSend(true)}
                data-testid="bw-reply-send"
              >
                {busy === 'send' ? '…' : t('bastywin:comms.send')}
              </Button>
            </div>
          </>
        )}

        {note && <p className="text-sm text-green-600 dark:text-green-400 mt-3" data-testid="bw-reply-note">{note}</p>}
        {problem && (
          <div className="mt-3 text-sm text-destructive" data-testid="bw-reply-error">
            {t(problem.key)}
            {problem.detail && <div className="text-xs text-muted-foreground break-words">{problem.detail}</div>}
          </div>
        )}
      </section>

      <Dialog open={confirmSend} onOpenChange={setConfirmSend}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('bastywin:comms.send')}</DialogTitle>
            <DialogDescription>{t('bastywin:comms.sendConfirm', { to: message.reply_to })}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-2">
            <Button variant="ghost" onClick={() => setConfirmSend(false)}>{t('bastywin:spec.cancel')}</Button>
            <Button onClick={() => void send()} data-testid="bw-reply-send-confirm">{t('bastywin:comms.send')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
