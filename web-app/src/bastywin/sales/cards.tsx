import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Link } from '@tanstack/react-router'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { CopyButton } from '@/containers/CopyButton'
import { route } from '@/constants/routes'
import { cn } from '@/lib/utils'
import { openAnswerLink } from '@/bastywin/reader'
import { leadStore, refreshRuns, useLeadAgent } from '../agents/leads/runtime'
import { RunView } from '../agents/leads/RunView'
import type { Lead } from '../agents/leads/types'
import { exportDrafts } from './exports'
import type { CardKind } from './cardBlocks'
import { MediaCard } from '../translate/MediaCard'
import { DidCard } from '../browse/DidCard'
import { draftStore, loadDrafts, pauseDrafts, setDraftSignature, startDrafts, stopDrafts, useDrafts } from './runtime'
import type { Draft, DraftJob } from './types'
import { withSignature } from './writer'
import { loadOffer, markOfferUsed, minutesLeftOf, timeText } from '../taskAmend'

/**
 * The cards a Sales chat shows inside an answer: the lead search, and the messages written to its leads. The
 * answer only holds a fenced block with the job id (```bastywin-leads / ```bastywin-drafts); the card reads the
 * job from storage, so it stays live while the job works and after a restart.
 */

export function BastywinCard({ kind, id }: { kind: CardKind; id: string }) {
  if (kind === 'did') return <DidCard id={id} />
  if (kind === 'amend') return <AmendButton id={id} />
  return (
    <div className="not-prose my-3 rounded-xl border bg-card p-4" data-testid={`bw-card-${kind}`}>
      {kind === 'leads' ? <LeadCard runId={id} /> : kind === 'drafts' ? <DraftsCard jobId={id} /> : <MediaCard jobId={id} />}
    </div>
  )
}

/** "Update the task with this": sends the change as the person's message; an offer the task moved past is shown so. */
function AmendButton({ id }: { id: string }) {
  const { t } = useTranslation()
  const [offer, setOffer] = useState(() => loadOffer(id))
  const latest = useLeadAgent((s) => (offer ? latestOf(s.runs, offer.threadId) : undefined))
  const run = useLeadAgent((s) => (offer ? s.runs.find((r) => r.id === offer.runId) : undefined))
  // redrawn each minute while it waits: the time left on its button goes down
  const [, setTick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 60_000)
    return () => clearInterval(t)
  }, [])
  if (!offer) return null
  const stale = latest !== undefined && latest !== offer.runId
  const lang = /[А-Яа-яЁё]/.test(offer.request) ? 'ru' : 'en'
  const left = run ? minutesLeftOf(run) : undefined
  const press = (how?: 'restart' | 'keep') => {
    markOfferUsed(id)
    setOffer({ ...offer, used: true })
    window.dispatchEvent(
      new CustomEvent('bw-amend', { detail: { threadId: offer.threadId, runId: offer.runId, request: offer.request, offer: id, how } })
    )
  }
  return (
    <div className="not-prose my-2" data-testid="bw-task-amend">
      {offer.used || stale ? (
        <span className="text-xs text-muted-foreground" data-testid="bw-task-amend-done">
          {offer.used ? t('bastywin:task.updated') : t('bastywin:task.updateOld')}
        </span>
      ) : left && run ? (
        // the search still has time: start over (its whole time) or keep the time left (owner 2027-01-01: "ask the
        // user if the task needs to be restarted")
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" data-testid="bw-task-amend-restart" onClick={() => press('restart')}>
            {t('bastywin:task.updateRestart', { time: timeText(run.brief.hours * 60, lang) })}
          </Button>
          <Button size="sm" variant="outline" data-testid="bw-task-amend-keep" onClick={() => press('keep')}>
            {t('bastywin:task.updateKeep', { time: timeText(left, lang) })}
          </Button>
        </div>
      ) : (
        <Button size="sm" variant="outline" data-testid="bw-task-amend-button" onClick={() => press()}>
          {t('bastywin:task.update')}
        </Button>
      )}
    </div>
  )
}

/** The latest Long search task of a chat (runtime latestTaskIn, on the store's runs). */
function latestOf(runs: Array<{ id: string; threadId?: string; createdAt: number; brief: { mode?: string } }>, threadId: string): string | undefined {
  return runs.filter((r) => r.threadId === threadId && r.brief.mode === 'find').sort((a, b) => b.createdAt - a.createdAt)[0]?.id
}

function LeadCard({ runId }: { runId: string }) {
  const { t } = useTranslation()
  const run = useLeadAgent((s) => s.runs.find((r) => r.id === runId))
  const asked = useRef(false)
  useEffect(() => {
    if (!run && !asked.current) {
      asked.current = true
      void refreshRuns()
    }
  }, [run])
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="font-semibold">{run?.brief.mode === 'find' ? t('bastywin:task.card') : t('bastywin:sales.leadCard')}</div>
        <Link to={route.bastywin.agents} className="text-xs text-muted-foreground hover:underline" data-testid="bw-card-open-all">
          {t('bastywin:sales.allSearches')}
        </Link>
      </div>
      {run ? <RunView run={run} compact /> : <p className="text-sm text-muted-foreground">{t('bastywin:sales.cardGone')}</p>}
    </div>
  )
}

function useJobData(job: DraftJob | undefined) {
  const tick = useDrafts((s) => s.tick)
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [leads, setLeads] = useState<Lead[]>([])
  useEffect(() => {
    if (!job) return
    let alive = true
    void Promise.all([draftStore.drafts(job.id), leadStore.leads(job.runId)]).then(([d, l]) => {
      if (!alive) return
      setDrafts(d)
      setLeads(l)
    })
    return () => {
      alive = false
    }
  }, [job, tick])
  return { drafts, leads }
}

function DraftsCard({ jobId }: { jobId: string }) {
  const { t } = useTranslation()
  const job = useDrafts((s) => s.jobs[jobId])
  const asked = useRef(false)
  useEffect(() => {
    if (!job && !asked.current) {
      asked.current = true
      void loadDrafts()
    }
  }, [job])
  const { drafts, leads } = useJobData(job)
  const [signature, setSignature] = useState<string | undefined>()
  const [all, setAll] = useState(false)
  useEffect(() => {
    if (job && signature === undefined) setSignature(job.signature)
  }, [job, signature])
  useEffect(() => {
    if (!job || signature === undefined || signature === job.signature) return
    const h = setTimeout(() => void setDraftSignature(job.id, signature), 600)
    return () => clearTimeout(h)
  }, [signature, job])
  const ready = useMemo(() => drafts.filter((d) => d.body), [drafts])

  if (!job) return <p className="text-sm text-muted-foreground">{t('bastywin:sales.cardGone')}</p>
  const sig = signature ?? job.signature
  const working = job.status === 'writing' || job.status === 'waiting'
  const exportAs = async (format: 'csv' | 'xlsx') => {
    try {
      const path = await exportDrafts(drafts, { ...job, signature: sig }, leads, format)
      if (path) toast.success(t('bastywin:agents.saved', { path }))
    } catch (e) {
      toast.error(String(e))
    }
  }
  const shown = all ? ready : ready.slice(0, 5)
  return (
    <div className="space-y-3">
      <div className="font-semibold">{t('bastywin:sales.draftsCard')}</div>
      <div className="text-sm" data-testid="bw-drafts-status">
        {t(`bastywin:sales.status.${job.status}`, { count: ready.length })}
        {job.note && job.status === 'failed' ? ` (${job.note})` : ''}
      </div>
      <div className="flex flex-wrap gap-2">
        {working ? (
          <>
            <Button size="sm" variant="outline" onClick={() => void pauseDrafts(job.id)} data-testid="bw-drafts-pause">
              {t('bastywin:agents.pause')}
            </Button>
            <Button size="sm" variant="destructive" onClick={() => void stopDrafts(job.id)} data-testid="bw-drafts-stop">
              {t('bastywin:agents.stop')}
            </Button>
          </>
        ) : (
          job.status !== 'done' && (
            <Button size="sm" onClick={() => void startDrafts(job.id)} data-testid="bw-drafts-continue">
              {t('bastywin:agents.continue')}
            </Button>
          )
        )}
        <Button size="sm" variant="outline" disabled={!ready.length} onClick={() => void exportAs('csv')} data-testid="bw-drafts-export">
          {t('bastywin:agents.exportCsv')}
        </Button>
        <Button size="sm" variant="outline" disabled={!ready.length} onClick={() => void exportAs('xlsx')} data-testid="bw-drafts-export-xlsx">
          {t('bastywin:agents.exportXlsx')}
        </Button>
      </div>
      <label className="block">
        <div className="text-xs font-medium mb-1">{t('bastywin:sales.signature')}</div>
        <Textarea rows={2} value={sig} onChange={(e) => setSignature(e.target.value)} placeholder={t('bastywin:sales.signatureHint')} data-testid="bw-drafts-signature" />
      </label>
      <div className="space-y-3" data-testid="bw-drafts">
        {shown.map((d) => (
          <DraftItem key={d.id} d={d} signature={sig} />
        ))}
      </div>
      {ready.length > shown.length && (
        <Button variant="ghost" size="sm" onClick={() => setAll(true)} data-testid="bw-drafts-more">
          {t('bastywin:agents.showAll', { count: ready.length })}
        </Button>
      )}
      <p className="text-xs text-muted-foreground">{t('bastywin:sales.nothingSent')}</p>
    </div>
  )
}

function DraftItem({ d, signature }: { d: Draft; signature: string }) {
  const { t } = useTranslation()
  const body = withSignature(d.body, signature)
  return (
    <div className="rounded-lg border p-3 text-sm space-y-2" data-testid="bw-draft">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <span className="mr-1.5 rounded bg-secondary px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
            {t(`bastywin:sales.channel.${d.channel}`)}
          </span>
          <span className="font-semibold">{d.leadName}</span>
        </div>
        <CopyButton text={d.subject && d.channel === 'post' ? `${d.subject}\n\n${body}` : body} />
      </div>
      {d.to && (
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <span>{t('bastywin:sales.to')}:</span>
          {/^https?:/.test(d.to) ? (
            <a
              href={d.to}
              className="truncate hover:underline"
              onClick={(e) => {
                e.preventDefault()
                openAnswerLink(d.to)
              }}
            >
              {d.to}
            </a>
          ) : (
            <span className="select-all truncate">{d.to}</span>
          )}
          {!/^https?:/.test(d.to) && <CopyButton text={d.to} />}
        </div>
      )}
      {d.subject && (
        <div className="flex items-center gap-1">
          <span className="font-medium">{d.subject}</span>
          <CopyButton text={d.subject} />
        </div>
      )}
      <div className="whitespace-pre-wrap leading-relaxed select-text">{body}</div>
      {d.hook && (
        <div className="text-xs text-muted-foreground">
          {t('bastywin:sales.builtOn')}: “{d.hook}”
        </div>
      )}
      {d.problems && d.problems.length > 0 && (
        <div className={cn('text-xs text-amber-700 dark:text-amber-400')}>{t('bastywin:sales.check')}: {d.problems.join('; ')}</div>
      )}
    </div>
  )
}
