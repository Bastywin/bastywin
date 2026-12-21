import { useCallback, useEffect, useMemo, useState } from 'react'
import { createFileRoute, Link, useNavigate, useParams } from '@tanstack/react-router'
import {
  IconArrowLeft,
  IconExternalLink,
  IconMessagePlus,
  IconThumbDown,
  IconThumbUp,
} from '@tabler/icons-react'
import { toast } from 'sonner'
import { route } from '@/constants/routes'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Progress } from '@/components/ui/progress'
import { useThreads } from '@/hooks/useThreads'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { getServiceHub } from '@/hooks/useServiceHub'
import { EMBED_MODEL_ID } from '@/bastywin/config'
import { warmModel } from '@/bastywin/warmModel'
import { openExternalUrl } from '@/lib/externalLink'
import { cn } from '@/lib/utils'
import { useBastywin } from '@/bastywin/store'
import { errorText, pick, useBwLang } from '@/bastywin/lang'
import { downloadLibrary, percent, usePackJobs } from '@/bastywin/jobs'
import { cancelPackDownload, removePack } from '@/bastywin/packs'
import { availableChatModels, modelForSpecialist, startSpecialistChat } from '@/bastywin/chat'
import { formatGB } from '@/bastywin/recommend'
import { api, ApiError } from '@/bastywin/api'
import { SpecialistIcon } from '@/bastywin/components/SpecialistIcon'
import type { Proposal, Specialist } from '@/bastywin/types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.bastywin.specialist as any)({
  component: SpecialistPage,
})

type Tab = 'chat' | 'proposals'

function SpecialistPage() {
  const { t } = useTranslation()
  const lang = useBwLang()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { specialistId } = useParams({ from: route.bastywin.specialist as any }) as { specialistId: string }
  const spec = useBastywin((s) => s.specialists.find((x) => x.id === specialistId))
  const [tab, setTab] = useState<Tab>('chat')

  if (!spec) {
    return (
      <div className="p-6">
        <BackLink />
        <p className="text-muted-foreground mt-4">{t('bastywin:spec.empty')}</p>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full overflow-y-auto p-6" data-testid="bw-specialist-page">
      <BackLink />
      <div className="flex gap-4 items-start mt-3">
        <div className="size-14 shrink-0 rounded-2xl bg-gradient-to-br from-[#5a9bff] to-[#2a55b8] text-white flex items-center justify-center">
          <SpecialistIcon name={spec.icon} className="size-7" />
        </div>
        <div className="min-w-0">
          <h1 className="text-xl font-bold">{pick(spec.name, lang)}</h1>
          <p className="text-muted-foreground mt-1 max-w-3xl">{pick(spec.description, lang)}</p>
        </div>
      </div>

      <div className="flex gap-1 mt-6 border-b">
        {(['chat', 'proposals'] as Tab[]).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            data-testid={`bw-tab-${k}`}
            className={cn(
              'px-4 py-2 text-sm -mb-px border-b-2 transition-colors',
              tab === k ? 'border-primary text-foreground font-medium' : 'border-transparent text-muted-foreground hover:text-foreground'
            )}
          >
            {k === 'chat' ? t('bastywin:spec.chats') : t('bastywin:spec.proposals')}
          </button>
        ))}
      </div>

      <div className="mt-5">{tab === 'chat' ? <ChatTab spec={spec} /> : <ProposalsTab spec={spec} />}</div>
    </div>
  )
}

function BackLink() {
  const { t } = useTranslation()
  return (
    <Link
      to={route.bastywin.specialists}
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <IconArrowLeft className="size-4" />
      {t('bastywin:spec.title')}
    </Link>
  )
}

/* ------------------------------------------------------------------ chat tab */

function ChatTab({ spec }: { spec: Specialist }) {
  const { t } = useTranslation()
  const lang = useBwLang()
  const navigate = useNavigate()
  const inst = useBastywin((s) => s.installed[spec.id])
  const job = usePackJobs((s) => s.jobs[spec.id])
  const embedderProgress = useDownloadStore((s) => s.downloads[EMBED_MODEL_ID]?.progress ?? 0)
  const chosen = useBastywin((s) => s.modelFor[spec.id] ?? '')
  const setModelFor = useBastywin((s) => s.setModelFor)
  // re-render when models are added or removed
  const providers = useModelProvider((s) => s.providers)
  const models = useMemo(() => availableChatModels(), [providers]) // eslint-disable-line react-hooks/exhaustive-deps
  // Opening a specialist usually means a question is coming: load its model now, not on the first question.
  useEffect(() => {
    if (inst) void warmModel(spec.id)
  }, [spec.id, inst, chosen, providers])
  const allThreads = useThreads((s) => s.threads)
  const threads = useMemo(
    () =>
      Object.values(allThreads)
        .filter((th) => (th.metadata?.bastywin as { specialistId?: string } | undefined)?.specialistId === spec.id)
        .sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0)),
    [allThreads, spec.id]
  )
  const [starting, setStarting] = useState(false)
  const pack = spec.pack
  const update = Boolean(inst && pack && pack.version > inst.version)
  const canChat = Boolean(inst) || !pack
  const effectiveModel = modelForSpecialist(spec.id)
  const name = pick(spec.name, lang)

  const download = () =>
    void downloadLibrary(spec, {
      ok: t('bastywin:spec.installed_ok', { name }),
      failed: (error) => t('bastywin:spec.installFailed', { error }),
    })

  const newChat = async () => {
    setStarting(true)
    try {
      const id = await startSpecialistChat(spec, lang)
      navigate({ to: route.threadsDetail, params: { threadId: id } })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (msg === 'no_model') toast.error(t('bastywin:spec.noModel'))
      else toast.error(t('bastywin:spec.startFailed', { error: msg }))
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* library */}
      <section className="rounded-xl border p-5" data-testid="bw-library">
        <h2 className="font-semibold">{t('bastywin:spec.library')}</h2>
        {pack ? (
          <p className="text-sm text-muted-foreground mt-1">
            {t('bastywin:spec.librarySize', { chunks: pack.chunks.toLocaleString(), size: formatGB(pack.size) })}
            {' · v'}
            {pack.version}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground mt-1">{t('bastywin:spec.notInstalled')}</p>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {job ? (
            <div className="w-full">
              <div className="text-sm mb-2">
                {job.phase === 'embedder'
                  ? `${t('bastywin:spec.needEmbedder')} ${Math.floor(embedderProgress * 100)}%`
                  : t('bastywin:spec.downloading', { percent: percent(job) })}
              </div>
              <Progress value={job.phase === 'embedder' ? embedderProgress * 100 : percent(job)} />
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() =>
                  void (job.phase === 'embedder'
                    ? getServiceHub().models().abortDownload(EMBED_MODEL_ID)
                    : cancelPackDownload(spec.id))
                }
              >
                {t('bastywin:spec.cancel')}
              </Button>
            </div>
          ) : (
            <>
              {pack && (!inst || update) && (
                <Button onClick={download} data-testid="bw-download-library">
                  {update
                    ? t('bastywin:spec.updateAvailable', { version: pack.version })
                    : t('bastywin:spec.download')}
                </Button>
              )}
              {inst && (
                <>
                  <span className="text-sm text-green-600 dark:text-green-400">
                    {t('bastywin:spec.installed', { version: inst.version })}
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => void removePack(spec.id)}>
                    {t('bastywin:spec.remove')}
                  </Button>
                </>
              )}
            </>
          )}
        </div>
      </section>

      {/* model */}
      <section className="rounded-xl border p-5" data-testid="bw-model">
        <h2 className="font-semibold">{t('bastywin:spec.model')}</h2>
        {models.length === 0 ? (
          <div className="mt-2">
            <p className="text-sm text-muted-foreground">{t('bastywin:spec.noModel')}</p>
            <Button asChild size="sm" className="mt-3">
              <Link to={route.bastywin.models}>{t('bastywin:spec.goModels')}</Link>
            </Button>
          </div>
        ) : (
          <select
            className="mt-3 w-full h-9 rounded-md border bg-background px-3 text-sm"
            value={chosen}
            onChange={(e) => setModelFor(spec.id, e.target.value)}
            data-testid="bw-model-select"
          >
            <option value="">
              {t('bastywin:spec.modelDefault')}
              {effectiveModel && !chosen ? ` — ${effectiveModel.name}` : ''}
            </option>
            {models.some((m) => m.local) && (
              <optgroup label={t('bastywin:spec.groupLocal')}>
                {models.filter((m) => m.local).map((m) => (
                  <option key={m.key} value={m.key}>{m.name}</option>
                ))}
              </optgroup>
            )}
            {[...new Set(models.filter((m) => !m.local).map((m) => m.providerTitle))].map((title) => (
              <optgroup key={title} label={title}>
                {models.filter((m) => !m.local && m.providerTitle === title).map((m) => (
                  <option key={m.key} value={m.key}>{m.name}</option>
                ))}
              </optgroup>
            ))}
          </select>
        )}
        {effectiveModel && !effectiveModel.local && (
          <p className="text-xs text-muted-foreground mt-2" data-testid="bw-model-online-note">
            {t('bastywin:spec.onlineNote', { provider: effectiveModel.providerTitle })}
          </p>
        )}
      </section>

      {/* chats */}
      <section className="rounded-xl border p-5 lg:col-span-2" data-testid="bw-chats">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">{t('bastywin:spec.chats')}</h2>
          <Button
            onClick={() => void newChat()}
            disabled={!canChat || starting || models.length === 0}
            data-testid="bw-new-chat"
          >
            <IconMessagePlus className="size-4" />
            {t('bastywin:spec.newChat')}
          </Button>
        </div>
        {!canChat && <p className="text-sm text-muted-foreground mt-2">{t('bastywin:spec.needLibrary')}</p>}
        {threads.length === 0 ? (
          <p className="text-sm text-muted-foreground mt-3">{t('bastywin:spec.noChats')}</p>
        ) : (
          <ul className="mt-3 divide-y">
            {threads.map((th) => (
              <li key={th.id}>
                <Link
                  to={route.threadsDetail}
                  params={{ threadId: th.id }}
                  className="flex justify-between gap-3 py-2 text-sm hover:text-primary"
                >
                  <span className="truncate">{th.title}</span>
                  <span className="text-muted-foreground shrink-0">
                    {th.updated ? new Date(th.updated * (th.updated < 1e12 ? 1000 : 1)).toLocaleDateString(lang) : ''}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

/* ------------------------------------------------------------- proposals tab */

function ProposalsTab({ spec }: { spec: Specialist }) {
  const { t } = useTranslation()
  const lang = useBwLang()
  const [items, setItems] = useState<Proposal[] | null>(null)
  const [offline, setOffline] = useState(false)
  const [sort, setSort] = useState<'new' | 'top'>('new')
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const r = await api.proposals(spec.id)
      setItems(r.proposals)
      setOffline(false)
    } catch (e) {
      if (e instanceof ApiError && e.status > 0) setError(errorText(e, t))
      else setOffline(true)
    }
  }, [spec.id, t])

  useEffect(() => {
    void load()
  }, [load])

  // while the server is out of reach, try again on reconnect and every 20 s, so the tab recovers by itself
  useEffect(() => {
    if (!offline) return
    const retry = () => void load()
    const timer = setInterval(retry, 20000)
    window.addEventListener('online', retry)
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', retry)
    }
  }, [offline, load])

  // a link waiting for its virus check changes status within a minute or two: keep the list current meanwhile
  const checking = items?.some((p) => p.status === 'queued' || p.status === 'scanning') ?? false
  useEffect(() => {
    if (!checking) return
    const timer = setInterval(() => void load(), 15000)
    return () => clearInterval(timer)
  }, [checking, load])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api.propose(spec.id, url.trim(), title.trim(), note.trim())
      setUrl('')
      setTitle('')
      setNote('')
      toast.success(t('bastywin:prop.submitted'))
      await load()
    } catch (err) {
      setError(errorText(err, t))
    } finally {
      setBusy(false)
    }
  }

  const vote = async (p: Proposal, value: 1 | -1) => {
    const next = (p.my_vote === value ? 0 : value) as -1 | 0 | 1
    try {
      const r = await api.vote(p.id, next)
      setItems((list) => (list ?? []).map((x) => (x.id === p.id ? { ...x, ...r } : x)))
    } catch (err) {
      toast.error(errorText(err, t))
    }
  }

  const sorted = useMemo(() => {
    const list = [...(items ?? [])]
    if (sort === 'top') list.sort((a, b) => b.up - b.down - (a.up - a.down) || b.created_at - a.created_at)
    else list.sort((a, b) => b.created_at - a.created_at)
    return list
  }, [items, sort])

  return (
    <div className="max-w-3xl" data-testid="bw-proposals">
      <h2 className="font-semibold">{t('bastywin:prop.title', { name: pick(spec.name, lang) })}</h2>
      <p className="text-sm text-muted-foreground mt-1">{t('bastywin:prop.intro')}</p>

      <form onSubmit={submit} className="mt-4 rounded-xl border p-4 flex flex-col gap-3">
        <label className="text-sm">
          {t('bastywin:prop.url')}
          <Input
            type="url"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={t('bastywin:prop.urlPlaceholder')}
            className="mt-1"
            data-testid="bw-prop-url"
          />
        </label>
        <label className="text-sm">
          {t('bastywin:prop.titleField')}
          <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} className="mt-1" />
        </label>
        <label className="text-sm">
          {t('bastywin:prop.note')}
          <Textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} className="mt-1" rows={2} />
        </label>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <div>
          <Button type="submit" disabled={busy || offline || !url.trim()} data-testid="bw-prop-submit">
            {t('bastywin:prop.submit')}
          </Button>
        </div>
      </form>

      <div className="flex gap-2 mt-6 mb-2">
        {(['new', 'top'] as const).map((k) => (
          <Button key={k} size="sm" variant={sort === k ? 'secondary' : 'ghost'} onClick={() => setSort(k)}>
            {k === 'new' ? t('bastywin:prop.sortNew') : t('bastywin:prop.sortTop')}
          </Button>
        ))}
      </div>

      {offline && <p className="text-sm text-muted-foreground">{t('bastywin:prop.offline')}</p>}
      {items && items.length === 0 && <p className="text-sm text-muted-foreground">{t('bastywin:prop.empty')}</p>}

      <ul className="flex flex-col gap-2">
        {sorted.map((p) => {
          const votable = (p.status === 'voting' || p.status === 'flagged') && !p.mine
          return (
            <li key={p.id} className="rounded-lg border p-3 flex gap-3" data-testid={`bw-prop-${p.id}`}>
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  className="font-medium text-left hover:text-primary inline-flex items-center gap-1 max-w-full"
                  onClick={() => openExternalUrl(p.url)}
                  title={p.url}
                >
                  <span className="truncate">{p.title || p.url}</span>
                  <IconExternalLink className="size-3.5 shrink-0" />
                </button>
                {p.title && <div className="text-xs text-muted-foreground truncate">{p.url}</div>}
                {p.note && <div className="text-sm mt-1">{p.note}</div>}
                <div className="text-xs mt-2 flex flex-wrap gap-2 items-center">
                  <span className="rounded-full bg-muted px-2 py-0.5">
                    {t(`bastywin:prop.status.${p.status}`, { version: p.merged_version ?? '' })}
                  </span>
                  {p.mine && <span className="text-primary">{t('bastywin:prop.mine')}</span>}
                  {p.status === 'blocked' && p.detail && <span className="text-muted-foreground">{p.detail}</span>}
                </div>
              </div>
              <div className="flex flex-col items-center gap-1 shrink-0">
                <Button
                  size="icon-sm"
                  variant={p.my_vote === 1 ? 'secondary' : 'ghost'}
                  disabled={!votable}
                  title={p.mine ? t('bastywin:prop.cantVoteOwn') : t('bastywin:prop.voteUp')}
                  onClick={() => void vote(p, 1)}
                  data-testid={`bw-vote-up-${p.id}`}
                >
                  <IconThumbUp className={cn('size-4', p.my_vote === 1 && 'text-green-600')} />
                </Button>
                <span className="text-xs tabular-nums">
                  {p.up} / {p.down}
                </span>
                <Button
                  size="icon-sm"
                  variant={p.my_vote === -1 ? 'secondary' : 'ghost'}
                  disabled={!votable}
                  title={p.mine ? t('bastywin:prop.cantVoteOwn') : t('bastywin:prop.voteDown')}
                  onClick={() => void vote(p, -1)}
                  data-testid={`bw-vote-down-${p.id}`}
                >
                  <IconThumbDown className={cn('size-4', p.my_vote === -1 && 'text-red-600')} />
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
