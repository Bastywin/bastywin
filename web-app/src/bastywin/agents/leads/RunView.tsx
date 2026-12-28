import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { openAnswerLink } from '@/bastywin/reader'
import { exportLeads } from '@/bastywin/sales/exports'
import { autostartOffered, autostartOn, setAutostart } from '@/bastywin/autostart'
import { changeLimits, deleteRun, leadStore, pauseRun, startRun, stopRun, useLeadAgent } from './runtime'
import type { Lead, LeadKind, Profile, Run, RunEvent } from './types'

/**
 * A lead search as the person sees it: on the Lead searches screen (full) and as a card in a Sales chat
 * (compact). Same controls in both: Start after checking the profile, Stop ("that's enough"), Pause, Continue,
 * time and lead limits, export.
 */

export const HOURS = [1, 4, 8, 24, 48, 72]
export const LEAD_LIMITS = [0, 25, 50, 100, 250, 500, 1000]

export function runTitle(r: Run) {
  const d = r.brief.description.trim().replace(/\s+/g, ' ')
  return d.length > 70 ? d.slice(0, 70) + '…' : d
}

export function Limits({ hours, maxLeads, onChange }: { hours: number; maxLeads: number; onChange: (h: number, m: number) => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap gap-6">
      <label className="text-sm">
        <div className="mb-1 font-medium">{t('bastywin:agents.runFor')}</div>
        <select className="rounded-md border bg-background px-2 py-1.5" value={hours} onChange={(e) => onChange(Number(e.target.value), maxLeads)} data-testid="bw-agents-hours">
          {HOURS.map((h) => (
            <option key={h} value={h}>
              {t('bastywin:agents.hours', { count: h })}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        <div className="mb-1 font-medium">{t('bastywin:agents.stopAfter')}</div>
        <select className="rounded-md border bg-background px-2 py-1.5" value={maxLeads} onChange={(e) => onChange(hours, Number(e.target.value))} data-testid="bw-agents-max">
          {LEAD_LIMITS.map((n) => (
            <option key={n} value={n}>
              {n === 0 ? t('bastywin:agents.noLimit') : t('bastywin:agents.nLeads', { count: n })}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <div className="text-sm font-medium mb-1">{label}</div>
      {children}
      {hint && <div className="text-xs text-muted-foreground mt-1">{hint}</div>}
    </label>
  )
}

const lines = (a: string[]) => a.join('\n')
const unlines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean)

function ProfileEditor({ run, compact }: { run: Run; compact?: boolean }) {
  const { t } = useTranslation()
  const [p, setP] = useState<Profile>(run.profile!)
  const list = (k: 'segments' | 'roles' | 'triggers' | 'areas' | 'exclude' | 'sellerWords', label: string) => (
    <Field label={label}>
      <Textarea rows={Math.min(6, Math.max(2, p[k].length))} value={lines(p[k])} onChange={(e) => setP({ ...p, [k]: unlines(e.target.value) })} data-testid={`bw-profile-${k}`} />
    </Field>
  )
  const [editing, setEditing] = useState(!compact)
  if (!editing) {
    return (
      <div className="space-y-2 text-sm" data-testid="bw-agents-review">
        <div>
          <span className="text-muted-foreground">{t('bastywin:agents.offer')}: </span>
          {p.offer}
        </div>
        <div>
          <span className="text-muted-foreground">{t('bastywin:agents.whoBuys')}: </span>
          {p.summary}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[...p.segments, ...(p.buyerKind !== 'business' ? p.roles : [])].slice(0, 10).map((x) => (
            <span key={x} className="rounded-full bg-secondary px-2 py-0.5 text-xs">
              {x}
            </span>
          ))}
        </div>
        {p.areas.length > 0 && (
          <div>
            <span className="text-muted-foreground">{t('bastywin:agents.areas')}: </span>
            {p.areas.join(' · ')}
          </div>
        )}
        <div className="text-xs text-muted-foreground">
          {t('bastywin:agents.hours', { count: run.brief.hours })}
          {run.brief.maxLeads ? ` · ${t('bastywin:agents.nLeads', { count: run.brief.maxLeads })}` : ''}
        </div>
        <div className="flex gap-2 pt-1">
          <Button onClick={() => void startRun(run.id, p)} data-testid="bw-agents-start">
            {t('bastywin:agents.start')}
          </Button>
          <Button variant="outline" onClick={() => setEditing(true)} data-testid="bw-agents-edit">
            {t('bastywin:agents.change')}
          </Button>
        </div>
      </div>
    )
  }
  return (
    <div className="max-w-2xl space-y-4" data-testid="bw-agents-review">
      <p className="text-sm">{t('bastywin:agents.reviewHint')}</p>
      <Field label={t('bastywin:agents.offer')}>
        <Input value={p.offer} onChange={(e) => setP({ ...p, offer: e.target.value })} data-testid="bw-profile-offer" />
      </Field>
      <Field label={t('bastywin:agents.whoBuys')}>
        <Textarea rows={3} value={p.summary} onChange={(e) => setP({ ...p, summary: e.target.value })} />
      </Field>
      <Field label={t('bastywin:agents.buyerKind')}>
        <select className="rounded-md border bg-background px-2 py-1.5" value={p.buyerKind} onChange={(e) => setP({ ...p, buyerKind: e.target.value as Profile['buyerKind'] })}>
          {(['business', 'person', 'both'] as const).map((k) => (
            <option key={k} value={k}>
              {t(`bastywin:agents.kind.${k}`)}
            </option>
          ))}
        </select>
      </Field>
      {list('segments', t('bastywin:agents.segments'))}
      {list('roles', t('bastywin:agents.roles'))}
      {list('triggers', t('bastywin:agents.triggers'))}
      {list('areas', t('bastywin:agents.areas'))}
      {list('sellerWords', t('bastywin:agents.sellerWords'))}
      {list('exclude', t('bastywin:agents.exclude'))}
      <Button onClick={() => void startRun(run.id, p)} data-testid="bw-agents-start">
        {t('bastywin:agents.start')}
      </Button>
    </div>
  )
}

function useRunData(runId: string) {
  const tick = useLeadAgent((s) => s.tick)
  const [leads, setLeads] = useState<Lead[]>([])
  const [events, setEvents] = useState<RunEvent[]>([])
  useEffect(() => {
    let alive = true
    void Promise.all([leadStore.leads(runId), leadStore.events(runId, 200)]).then(([l, e]) => {
      if (!alive) return
      // results an opened page bears out first, then those only a search snippet speaks for (owner 12-24)
      const rank = (x: Lead) => (x.evidence === 'page' ? 0 : x.evidence === 'snippet' ? 2 : 1)
      setLeads(l.sort((a, b) => rank(a) - rank(b) || b.fit - a.fit))
      setEvents(e.reverse())
    })
    return () => {
      alive = false
    }
  }, [runId, tick])
  return { leads, events }
}

export function RunView({ run, onDeleted, compact }: { run: Run; onDeleted?: () => void; compact?: boolean }) {
  const { t } = useTranslation()
  const active = useLeadAgent((s) => s.active === run.id)
  const error = useLeadAgent((s) => (s.active === run.id ? s.error : undefined))
  const { leads, events } = useRunData(run.id)
  const [tab, setTab] = useState<'leads' | 'log'>('leads')
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(id)
  }, [])

  const find = run.brief.mode === 'find'
  if (run.status === 'profiling')
    return <p className="text-muted-foreground text-sm" data-testid="bw-run-profiling">{find ? t('bastywin:task.planning') : t('bastywin:agents.thinking')}</p>
  if (run.status === 'failed' && !run.profile)
    return <p className="text-destructive text-sm">{t(find ? 'bastywin:task.planFailed' : 'bastywin:agents.profileFailed', { error: run.note ?? '' })}</p>
  if (run.status === 'review' && run.profile) return <ProfileEditor run={run} compact={compact} />

  const left = run.deadline ? Math.max(0, run.deadline - now) : 0
  const exportAs = async (format: 'csv' | 'xlsx') => {
    try {
      const path = await exportLeads(leads, run.createdAt, format)
      if (path) toast.success(t('bastywin:agents.saved', { path }))
    } catch (e) {
      toast.error(String(e))
    }
  }
  const working = run.status === 'running'

  return (
    <div className={cn(compact ? 'space-y-3' : 'space-y-5')} data-testid="bw-agents-run">
      <div className={cn('space-y-3', !compact && 'rounded-xl border p-4')}>
        {!compact && <div className="font-medium">{runTitle(run)}</div>}
        {find && run.profile && <TaskPlan profile={run.profile} />}
        {find && run.brief.alertBelow && <div className="text-sm">🏷️ {t('bastywin:task.alertLine', { price: run.brief.alertBelow })}</div>}
        {find && run.schedule && <ScheduleLine run={run} />}
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <Stat
            label={t('bastywin:agents.statusLabel')}
            value={
              t(`bastywin:agents.status.${run.status}`) +
              (run.note && !working ? ` (${t(find && run.note === 'leads' ? 'bastywin:task.enough' : `bastywin:agents.note.${run.note}`, { defaultValue: run.note })})` : '')
            }
            testId="bw-run-status"
          />
          {find ? (
            <>
              <Stat label={t('bastywin:task.good')} value={String(run.stats.good ?? 0)} testId="bw-run-good" />
              <Stat label={t('bastywin:task.found')} value={String(run.stats.leads)} testId="bw-run-leads" />
            </>
          ) : (
            <Stat label={t('bastywin:agents.leads')} value={String(run.stats.leads)} testId="bw-run-leads" />
          )}
          <Stat label={t('bastywin:agents.contacts')} value={String(run.stats.contacts)} />
          <Stat label={t('bastywin:agents.searches')} value={String(run.stats.queries)} />
          <Stat label={t('bastywin:agents.pages')} value={String(run.stats.pages)} />
          {working && run.deadline && <Stat label={t('bastywin:agents.timeLeft')} value={fmtLeft(left, t('bastywin:agents.hoursShort'), t('bastywin:agents.minutesShort'))} />}
        </div>
        {Object.keys(run.stats.byEngine).length > 0 && (
          <div className="text-xs text-muted-foreground">
            {t(find ? 'bastywin:task.byEngine' : 'bastywin:agents.byEngine')}:{' '}
            {Object.entries(run.stats.byEngine)
              .sort((a, b) => b[1] - a[1])
              .map(([e, n]) => `${e} ${n}`)
              .join(' · ')}
          </div>
        )}
        {error && <div className="text-sm text-destructive">{error}</div>}
        <div className="flex flex-wrap gap-2 pt-1">
          {working ? (
            <>
              <Button variant="destructive" onClick={() => void stopRun(run.id)} data-testid="bw-run-stop">
                {t('bastywin:agents.stop')}
              </Button>
              <Button variant="outline" onClick={() => void pauseRun(run.id)} data-testid="bw-run-pause">
                {t('bastywin:agents.pause')}
              </Button>
            </>
          ) : run.status === 'scheduled' ? (
            <>
              <Button onClick={() => void startRun(run.id)} data-testid="bw-run-now">
                {t('bastywin:task.runNow')}
              </Button>
              <Button variant="destructive" onClick={() => void stopRun(run.id)} data-testid="bw-run-stop">
                {t('bastywin:task.stopDaily')}
              </Button>
            </>
          ) : (
            run.status !== 'failed' && (
              <Button onClick={() => void startRun(run.id)} data-testid="bw-run-continue">
                {t('bastywin:agents.continue')}
              </Button>
            )
          )}
          <Button variant="outline" disabled={!leads.length} onClick={() => void exportAs('csv')} data-testid="bw-run-export">
            {t('bastywin:agents.exportCsv')}
          </Button>
          <Button variant="outline" disabled={!leads.length} onClick={() => void exportAs('xlsx')} data-testid="bw-run-export-xlsx">
            {t('bastywin:agents.exportXlsx')}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              if (confirm(t('bastywin:agents.deleteConfirm'))) void deleteRun(run.id).then(() => onDeleted?.())
            }}
          >
            {t('bastywin:agents.delete')}
          </Button>
        </div>
        {find ? (
          !run.schedule && <TaskLimits run={run} />
        ) : (
          <Limits hours={run.brief.hours} maxLeads={run.brief.maxLeads} onChange={(h, m) => void changeLimits(run.id, h, m)} />
        )}
        {active && working && <p className="text-xs text-muted-foreground">{t('bastywin:agents.keepsRunning')}</p>}
      </div>

      {find && run.alert && run.brief.alertBelow && (
        <div className="rounded-lg border border-green-500/40 bg-green-500/10 p-3 text-sm" data-testid="bw-task-alert">
          🏷️ {t('bastywin:task.belowYour', { price: run.brief.alertBelow })}:{' '}
          <a
            href={run.alert.url}
            className="font-semibold hover:underline"
            onClick={(e) => {
              e.preventDefault()
              openAnswerLink(run.alert!.url)
            }}
          >
            {run.alert.name}
          </a>{' '}
          — {run.alert.value} <span className="text-muted-foreground">({new Date(run.alert.at).toLocaleString()})</span>
        </div>
      )}
      {run.summary && (
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm whitespace-pre-wrap" data-testid="bw-task-summary">
          <div className="font-medium mb-1">
            {run.schedule && run.summaries?.length
              ? t('bastywin:task.dayCheck', { day: run.summaries.length, date: new Date(run.summaries[run.summaries.length - 1].at).toLocaleDateString() })
              : t('bastywin:task.summary')}
          </div>
          {run.summary}
        </div>
      )}
      {find && run.schedule && (run.summaries?.length ?? 0) > 1 && (
        <details className="text-sm" data-testid="bw-task-earlier">
          <summary className="cursor-pointer text-muted-foreground">{t('bastywin:task.earlier')}</summary>
          {run.summaries!
            .slice(0, -1)
            .reverse()
            .map((d, i) => (
              <div key={d.at} className="mt-2 rounded-lg border p-2 whitespace-pre-wrap">
                <div className="text-xs text-muted-foreground mb-1">{t('bastywin:task.dayCheck', { day: run.summaries!.length - 1 - i, date: new Date(d.at).toLocaleDateString() })}</div>
                {d.text}
              </div>
            ))}
        </details>
      )}
      <div className="flex gap-2 border-b">
        {(['leads', 'log'] as const).map((k) => (
          <button key={k} className={cn('px-3 py-2 text-sm -mb-px border-b-2', tab === k ? 'border-primary font-medium' : 'border-transparent text-muted-foreground')} onClick={() => setTab(k)} data-testid={`bw-run-tab-${k}`}>
            {k === 'leads' ? `${find ? t('bastywin:task.results') : t('bastywin:agents.leads')} (${leads.length})` : t('bastywin:agents.log')}
          </button>
        ))}
      </div>
      {tab === 'leads' ? <LeadsTable leads={leads} compact={compact} find={find} since={run.schedule && run.schedule.done > 0 ? run.schedule.sessionStart : undefined} /> : <Log events={events} />}
    </div>
  )
}

function fmtLeft(ms: number, h: string, min: string) {
  const m = Math.round(ms / 60000)
  return m >= 60 ? `${Math.floor(m / 60)} ${h} ${m % 60} ${min}` : `${m} ${min}`
}

function Stat({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div>
      <span className="text-muted-foreground">{label}: </span>
      <span className="font-medium" data-testid={testId}>
        {value}
      </span>
    </div>
  )
}

const KINDS: Array<LeadKind | 'all'> = ['all', 'business', 'person', 'group']

/** What a task looks for, as the card shows it: the kind of result, where, and the conditions. */
function TaskPlan({ profile: p }: { profile: Profile }) {
  const { t } = useTranslation()
  return (
    <div className="text-sm space-y-0.5" data-testid="bw-task-plan">
      <div>
        <span className="text-muted-foreground">{t('bastywin:task.lookingFor')}: </span>
        <span className="font-medium">{p.item}</span>
        {p.segments.length > 1 && <span className="text-muted-foreground"> ({p.segments.join('; ')})</span>}
        {p.areas.length > 0 && <span> · {p.areas.join('; ')}</span>}
      </div>
      {(p.must?.length ?? 0) > 0 && (
        <div>
          <span className="text-muted-foreground">{t('bastywin:task.must')}: </span>
          {p.must!.join('; ')}
        </div>
      )}
    </div>
  )
}

/** A daily task: when it runs, which day it is on, when the next run starts. */
function ScheduleLine({ run }: { run: Run }) {
  const { t } = useTranslation()
  const s = run.schedule!
  const next = s.nextAt > 0 ? new Date(s.nextAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : ''
  return (
    <div className="text-sm" data-testid="bw-task-schedule">
      {t('bastywin:task.scheduleLine', { at: s.at, done: Math.min(s.days, s.done + (run.status === 'running' ? 1 : 0)), days: s.days })}
      {run.status === 'scheduled' && next && <span className="text-muted-foreground"> · {t('bastywin:task.next', { when: next })}</span>}
      {(run.status === 'scheduled' || run.status === 'running') && autostartOffered() && <AutostartSwitch />}
    </div>
  )
}

/** "Start Bastywin with the computer", so a daily run is not missed (Windows; it goes off with the last daily task). */
function AutostartSwitch() {
  const { t } = useTranslation()
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => {
    void autostartOn().then(setOn)
  }, [])
  if (on === null) return null
  return (
    <label className="mt-1 flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          const want = e.target.checked
          void setAutostart(want).then((ok) => ok && setOn(want))
        }}
        data-testid="bw-task-autostart"
      />
      {t('bastywin:task.autostart')}
    </label>
  )
}

const TASK_TIME = [0.25, 1, 4, 8, 24]
const TASK_ENOUGH = [10, 25, 50, 0]

/** A task's time and "stop at N good results" as chips: changeable while it works and after it ends. */
function TaskLimits({ run }: { run: Run }) {
  const { t } = useTranslation()
  const chip = (on: boolean) =>
    cn('rounded-full border px-2.5 py-0.5 text-xs', on ? 'bg-primary text-primary-foreground border-primary' : 'text-muted-foreground hover:bg-secondary')
  const ru = /[А-Яа-яЁё]/.test(run.brief.description)
  const dur = (h: number) => (h < 1 ? `${Math.round(h * 60)} ${ru ? 'мин' : 'min'}` : `${h} ${ru ? 'ч' : 'h'}`)
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-muted-foreground">{t('bastywin:task.howLong')}:</span>
        {TASK_TIME.map((h) => (
          <button key={h} className={chip(run.brief.hours === h)} onClick={() => void changeLimits(run.id, h, run.brief.maxLeads)} data-testid={`bw-run-hours-${h}`}>
            {dur(h)}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-muted-foreground">{t('bastywin:task.stopAt')}:</span>
        {TASK_ENOUGH.map((n) => (
          <button key={n} className={chip(run.brief.maxLeads === n)} onClick={() => void changeLimits(run.id, run.brief.hours, n)} data-testid={`bw-run-stop-${n}`}>
            {n > 0 ? String(n) : t('bastywin:task.noLimit')}
          </button>
        ))}
      </div>
    </div>
  )
}

function LeadsTable({ leads, compact, find, since }: { leads: Lead[]; compact?: boolean; find?: boolean; since?: number }) {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<LeadKind | 'all'>('all')
  const [more, setMore] = useState(false)
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return leads
      .filter((l) => kind === 'all' || l.kind === kind)
      .filter((l) => !s || `${l.name} ${l.what} ${l.location}`.toLowerCase().includes(s))
  }, [leads, q, kind])
  if (!leads.length) return <p className="text-muted-foreground text-sm">{t(find ? 'bastywin:task.noneYet' : 'bastywin:agents.noLeadsYet')}</p>
  const limit = compact && !more ? 8 : shown.length
  return (
    <div className="space-y-3">
      <div className={cn('flex flex-wrap items-center gap-2', find && compact && 'hidden')}>
        {(find ? [] : KINDS).map((k) => {
          const n = k === 'all' ? leads.length : leads.filter((l) => l.kind === k).length
          if (k !== 'all' && !n) return null
          return (
            <button
              key={k}
              className={cn('rounded-full px-2.5 py-0.5 text-xs border', kind === k ? 'bg-primary text-primary-foreground border-primary' : 'text-muted-foreground')}
              onClick={() => setKind(k)}
              data-testid={`bw-leads-kind-${k}`}
            >
              {t(`bastywin:agents.kinds.${k}`)} {n}
            </button>
          )
        })}
        {!compact && <Input placeholder={t('bastywin:agents.filter')} value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs h-8" />}
      </div>
      <div className="space-y-2" data-testid="bw-leads">
        {shown.slice(0, limit).map((l) => (
          <div key={l.key} className="rounded-lg border p-3 text-sm" data-testid="bw-lead">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                {!find && <span className="mr-1.5 rounded bg-secondary px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">{t(`bastywin:agents.rowKind.${l.kind}`)}</span>}
                <a
                  href={l.url}
                  className="font-semibold hover:underline"
                  onClick={(e) => {
                    e.preventDefault()
                    openAnswerLink(l.url)
                  }}
                >
                  {l.name}
                </a>
                <span className="text-muted-foreground"> · {l.what}{l.location ? ` · ${l.location}` : ''}{l.members ? ` · ${l.members}` : ''}</span>
              </div>
              <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold', l.fit >= 75 ? 'bg-green-500/15 text-green-700 dark:text-green-400' : 'bg-secondary')}>{l.fit}</span>
            </div>
            {l.why && <div className="text-muted-foreground mt-1">{l.why}</div>}
            {(l.evidence === 'snippet' || l.evidence === 'opened' || (l.unverified?.length ?? 0) > 0) && (
              <div className="mt-1 text-xs text-amber-700 dark:text-amber-400" data-testid="bw-lead-unverified" title={(l.unverified ?? []).join('\n')}>
                ⚠ {l.evidence === 'snippet' || l.evidence === 'opened' ? t(`bastywin:agents.evidence.${l.evidence}`) : t('bastywin:agents.notOpened')}
                {l.evidence !== 'snippet' && (l.unverified ?? []).map((u) => <div key={u}>{u}</div>)}
              </div>
            )}
            {since !== undefined && l.foundAt >= since && (
              <span className="mt-1 inline-block rounded bg-green-500/15 px-1.5 py-0.5 text-[10px] uppercase text-green-700 dark:text-green-400">{t('bastywin:task.new')}</span>
            )}
            {(l.facts ?? []).some((f) => f.value) && (
              <div className="mt-1 flex flex-wrap gap-x-3">
                {l.facts!.filter((f) => f.value).map((f) => {
                  const before = l.history?.length ? l.history[l.history.length - 1].facts.find((o) => o.label === f.label && o.value && o.value !== f.value) : undefined
                  return (
                    <span key={f.label}>
                      <span className="text-muted-foreground">{f.label}:</span> {f.value}
                      {before && <span className="text-muted-foreground"> ({t('bastywin:task.was', { value: before.value })})</span>}
                    </span>
                  )
                })}
              </div>
            )}
            {((l.meets?.length ?? 0) > 0 || (l.unknown?.length ?? 0) > 0 || (l.differs?.length ?? 0) > 0) && (
              <div className="mt-1 text-xs">
                {(l.differs ?? []).map((m) => (
                  <span key={`d-${m}`} className="mr-2 text-amber-700 dark:text-amber-400" title={t('bastywin:task.otherDate')}>≠ {m}</span>
                ))}
                {(l.meets ?? []).map((m) => (
                  <span key={m} className="mr-2 text-green-700 dark:text-green-400">✓ {m}</span>
                ))}
                {(l.unknown ?? []).map((m) => (
                  <span key={m} className="mr-2 text-muted-foreground" title={t('bastywin:task.askThem')}>? {m}</span>
                ))}
              </div>
            )}
            {l.whyNow && l.whyNow !== l.what && <div className="mt-1">⏱ {l.whyNow}</div>}
            {l.people.length > 0 && <div className="mt-1">👤 {l.people.map((p) => (p.role ? `${p.name} (${p.role})` : p.name)).join(', ')}</div>}
            {l.contacts.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                {l.contacts.slice(0, 8).map((c) => (
                  <span key={c.type + c.value} title={`${t(`bastywin:agents.conf.${c.confidence}`)} · ${c.source}`} className={cn('select-all', c.confidence !== 'page' && 'text-muted-foreground')}>
                    {c.type}: {c.value}
                    {c.confidence !== 'page' && ` (${t(`bastywin:agents.conf.${c.confidence}`)})`}
                  </span>
                ))}
              </div>
            )}
            {l.message && (
              <details className="mt-2 rounded border bg-secondary/30 p-2" data-testid="bw-lead-message">
                <summary className="cursor-pointer text-xs text-muted-foreground">
                  {t('bastywin:agents.message')}
                  {l.message.to ? ` → ${l.message.to}` : ''}
                </summary>
                {l.message.subject && <div className="mt-1 font-medium">{l.message.subject}</div>}
                <div className="mt-1 whitespace-pre-wrap select-all">{l.message.body}</div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-1 h-7 px-2 text-xs"
                  onClick={() => {
                    void navigator.clipboard.writeText([l.message!.subject, l.message!.body].filter(Boolean).join('\n\n')).then(() => toast.success(t('bastywin:agents.copied')))
                  }}
                >
                  {t('bastywin:agents.copyMessage')}
                </Button>
              </details>
            )}
          </div>
        ))}
      </div>
      {shown.length > limit && (
        <Button variant="ghost" size="sm" onClick={() => setMore(true)} data-testid="bw-leads-more">
          {t('bastywin:agents.showAll', { count: shown.length })}
        </Button>
      )}
    </div>
  )
}

function Log({ events }: { events: RunEvent[] }) {
  const { t } = useTranslation()
  return (
    <div className="space-y-1 text-xs font-mono" data-testid="bw-run-log">
      <p className="font-sans text-muted-foreground mb-2">{t('bastywin:agents.logHint')}</p>
      {events.map((e, i) => (
        <div key={i} className={cn(e.kind === 'error' && 'text-destructive', e.kind === 'lead' && 'text-green-700 dark:text-green-400')}>
          {new Date(e.at).toLocaleTimeString()} {t(`bastywin:agents.ev.${e.kind}`)} {e.text}
        </div>
      ))}
    </div>
  )
}
