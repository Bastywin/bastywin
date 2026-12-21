import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { route } from '@/constants/routes'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { leadsCsv } from '@/bastywin/agents/leads/csv'
import {
  changeLimits,
  createRun,
  deleteRun,
  leadStore,
  pauseRun,
  resumeAgents,
  startRun,
  stopRun,
  useLeadAgent,
} from '@/bastywin/agents/leads/runtime'
import type { Brief, Lead, Profile, Run, RunEvent } from '@/bastywin/agents/leads/types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.bastywin.agents as any)({
  component: AgentsPage,
})

const HOURS = [1, 4, 8, 24, 48, 72]
const LEAD_LIMITS = [0, 25, 50, 100, 250, 500, 1000]

function AgentsPage() {
  const { t } = useTranslation()
  const runs = useLeadAgent((s) => s.runs)
  const [open, setOpen] = useState<string | 'new' | undefined>()
  useEffect(() => {
    void resumeAgents()
  }, [])
  const current = runs.find((r) => r.id === open)

  return (
    <div className="flex flex-col h-full overflow-y-auto p-6" data-testid="bw-agents">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">{t('bastywin:agents.title')}</h1>
          <p className="text-muted-foreground mt-1 mb-6 max-w-2xl">{t('bastywin:agents.subtitle')}</p>
        </div>
        {open && (
          <Button variant="outline" onClick={() => setOpen(undefined)} data-testid="bw-agents-back">
            {t('bastywin:agents.back')}
          </Button>
        )}
      </div>
      {open === 'new' ? (
        <NewRun onCreated={(id) => setOpen(id)} />
      ) : current ? (
        <RunView run={current} onDeleted={() => setOpen(undefined)} />
      ) : (
        <RunList runs={runs} onOpen={setOpen} />
      )}
    </div>
  )
}

function runTitle(r: Run) {
  const d = r.brief.description.trim().replace(/\s+/g, ' ')
  return d.length > 70 ? d.slice(0, 70) + '…' : d
}

function RunList({ runs, onOpen }: { runs: Run[]; onOpen: (id: string) => void }) {
  const { t } = useTranslation()
  return (
    <div className="space-y-4">
      <button
        className="w-full text-left rounded-xl border-2 border-dashed p-5 hover:bg-secondary/40 transition-colors"
        onClick={() => onOpen('new')}
        data-testid="bw-agents-new"
      >
        <div className="font-semibold">{t('bastywin:agents.leadFinder')}</div>
        <div className="text-muted-foreground text-sm mt-1">{t('bastywin:agents.leadFinderHint')}</div>
      </button>
      {runs.map((r) => (
        <button
          key={r.id}
          className="w-full text-left rounded-xl border bg-secondary/30 hover:bg-secondary/60 p-4 flex items-center justify-between gap-4"
          onClick={() => onOpen(r.id)}
          data-testid={`bw-run-${r.id}`}
        >
          <div className="min-w-0">
            <div className="font-medium truncate">{runTitle(r)}</div>
            <div className="text-xs text-muted-foreground mt-1">
              {new Date(r.createdAt).toLocaleString()} · {t(`bastywin:agents.status.${r.status}`)}
            </div>
          </div>
          <div className="text-right shrink-0">
            <div className="text-lg font-semibold">{r.stats.leads}</div>
            <div className="text-xs text-muted-foreground">{t('bastywin:agents.leads')}</div>
          </div>
        </button>
      ))}
    </div>
  )
}

function Limits({ hours, maxLeads, onChange }: { hours: number; maxLeads: number; onChange: (h: number, m: number) => void }) {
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

function NewRun({ onCreated }: { onCreated: (id: string) => void }) {
  const { t } = useTranslation()
  const [brief, setBrief] = useState<Brief>({ description: '', website: '', examples: '', area: '', exclude: '', hours: 24, maxLeads: 0 })
  const [busy, setBusy] = useState(false)
  const set = (k: keyof Brief) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setBrief({ ...brief, [k]: e.target.value })
  const submit = async () => {
    setBusy(true)
    const run = await createRun({ ...brief, description: brief.description.trim() })
    setBusy(false)
    if (run.status === 'failed') toast.error(t('bastywin:agents.profileFailed', { error: run.note ?? '' }))
    onCreated(run.id)
  }
  return (
    <div className="max-w-2xl space-y-4">
      <Field label={t('bastywin:agents.description')} hint={t('bastywin:agents.descriptionHint')}>
        <Textarea rows={6} value={brief.description} onChange={set('description')} data-testid="bw-agents-description" />
      </Field>
      <Field label={t('bastywin:agents.area')} hint={t('bastywin:agents.areaHint')}>
        <Input value={brief.area} onChange={set('area')} data-testid="bw-agents-area" />
      </Field>
      <Field label={t('bastywin:agents.website')}>
        <Input value={brief.website} onChange={set('website')} placeholder="https://" data-testid="bw-agents-website" />
      </Field>
      <Field label={t('bastywin:agents.examples')} hint={t('bastywin:agents.examplesHint')}>
        <Textarea rows={3} value={brief.examples} onChange={set('examples')} data-testid="bw-agents-examples" />
      </Field>
      <Field label={t('bastywin:agents.exclude')}>
        <Input value={brief.exclude} onChange={set('exclude')} data-testid="bw-agents-exclude" />
      </Field>
      <Limits hours={brief.hours} maxLeads={brief.maxLeads} onChange={(hours, maxLeads) => setBrief({ ...brief, hours, maxLeads })} />
      <p className="text-xs text-muted-foreground">{t('bastywin:agents.privacy')}</p>
      <Button disabled={busy || brief.description.trim().length < 10} onClick={() => void submit()} data-testid="bw-agents-profile">
        {busy ? t('bastywin:agents.thinking') : t('bastywin:agents.next')}
      </Button>
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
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

function ProfileEditor({ run }: { run: Run }) {
  const { t } = useTranslation()
  const [p, setP] = useState<Profile>(run.profile!)
  const list = (k: 'segments' | 'roles' | 'triggers' | 'areas' | 'exclude' | 'sellerWords', label: string) => (
    <Field label={label}>
      <Textarea rows={Math.min(6, Math.max(2, p[k].length))} value={lines(p[k])} onChange={(e) => setP({ ...p, [k]: unlines(e.target.value) })} data-testid={`bw-profile-${k}`} />
    </Field>
  )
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
      setLeads(l.sort((a, b) => b.fit - a.fit))
      setEvents(e.reverse())
    })
    return () => {
      alive = false
    }
  }, [runId, tick])
  return { leads, events }
}

function RunView({ run, onDeleted }: { run: Run; onDeleted: () => void }) {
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

  if (run.status === 'profiling') return <p className="text-muted-foreground">{t('bastywin:agents.thinking')}</p>
  if (run.status === 'review' && run.profile) return <ProfileEditor run={run} />

  const left = run.deadline ? Math.max(0, run.deadline - now) : 0
  const exportCsv = async () => {
    const name = `leads-${new Date(run.createdAt).toISOString().slice(0, 10)}.csv`
    try {
      const path = await invoke<string | null>('bw_save_text_as', { fileName: name, content: leadsCsv(leads) })
      if (path) toast.success(t('bastywin:agents.saved', { path }))
    } catch (e) {
      toast.error(String(e))
    }
  }
  const working = run.status === 'running'

  return (
    <div className="space-y-5" data-testid="bw-agents-run">
      <div className="rounded-xl border p-4 space-y-3">
        <div className="font-medium">{runTitle(run)}</div>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <Stat label={t('bastywin:agents.statusLabel')} value={t(`bastywin:agents.status.${run.status}`) + (run.note && !working ? ` (${t(`bastywin:agents.note.${run.note}`, { defaultValue: run.note })})` : '')} testId="bw-run-status" />
          <Stat label={t('bastywin:agents.leads')} value={String(run.stats.leads)} testId="bw-run-leads" />
          <Stat label={t('bastywin:agents.contacts')} value={String(run.stats.contacts)} />
          <Stat label={t('bastywin:agents.searches')} value={String(run.stats.queries)} />
          <Stat label={t('bastywin:agents.pages')} value={String(run.stats.pages)} />
          {working && run.deadline && <Stat label={t('bastywin:agents.timeLeft')} value={fmtLeft(left)} />}
        </div>
        {Object.keys(run.stats.byEngine).length > 0 && (
          <div className="text-xs text-muted-foreground">
            {t('bastywin:agents.byEngine')}:{' '}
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
          ) : (
            run.status !== 'failed' && (
              <Button onClick={() => void startRun(run.id)} data-testid="bw-run-continue">
                {t('bastywin:agents.continue')}
              </Button>
            )
          )}
          <Button variant="outline" disabled={!leads.length} onClick={() => void exportCsv()} data-testid="bw-run-export">
            {t('bastywin:agents.export')}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              if (confirm(t('bastywin:agents.deleteConfirm'))) void deleteRun(run.id).then(onDeleted)
            }}
          >
            {t('bastywin:agents.delete')}
          </Button>
        </div>
        <Limits hours={run.brief.hours} maxLeads={run.brief.maxLeads} onChange={(h, m) => void changeLimits(run.id, h, m)} />
        {active && working && <p className="text-xs text-muted-foreground">{t('bastywin:agents.keepsRunning')}</p>}
      </div>

      <div className="flex gap-2 border-b">
        {(['leads', 'log'] as const).map((k) => (
          <button key={k} className={cn('px-3 py-2 text-sm -mb-px border-b-2', tab === k ? 'border-primary font-medium' : 'border-transparent text-muted-foreground')} onClick={() => setTab(k)} data-testid={`bw-run-tab-${k}`}>
            {k === 'leads' ? `${t('bastywin:agents.leads')} (${leads.length})` : t('bastywin:agents.log')}
          </button>
        ))}
      </div>
      {tab === 'leads' ? <LeadsTable leads={leads} /> : <Log events={events} />}
    </div>
  )
}

function fmtLeft(ms: number) {
  const m = Math.round(ms / 60000)
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`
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

function LeadsTable({ leads }: { leads: Lead[] }) {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return s ? leads.filter((l) => `${l.name} ${l.what} ${l.location}`.toLowerCase().includes(s)) : leads
  }, [leads, q])
  if (!leads.length) return <p className="text-muted-foreground text-sm">{t('bastywin:agents.noLeadsYet')}</p>
  return (
    <div className="space-y-3">
      <Input placeholder={t('bastywin:agents.filter')} value={q} onChange={(e) => setQ(e.target.value)} className="max-w-sm" />
      <div className="space-y-2" data-testid="bw-leads">
        {shown.map((l) => (
          <div key={l.key} className="rounded-lg border p-3 text-sm" data-testid="bw-lead">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <a href={l.url} target="_blank" rel="noreferrer" className="font-semibold hover:underline">
                  {l.name}
                </a>
                <span className="text-muted-foreground"> · {l.what}{l.location ? ` · ${l.location}` : ''}</span>
              </div>
              <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold', l.fit >= 75 ? 'bg-green-500/15 text-green-700 dark:text-green-400' : 'bg-secondary')}>{l.fit}</span>
            </div>
            <div className="text-muted-foreground mt-1">{l.why}</div>
            {l.whyNow && <div className="mt-1">⏱ {l.whyNow}</div>}
            {l.people.length > 0 && <div className="mt-1">👤 {l.people.map((p) => (p.role ? `${p.name} (${p.role})` : p.name)).join(', ')}</div>}
            {l.contacts.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                {l.contacts.slice(0, 8).map((c) => (
                  <span key={c.type + c.value} title={`${t(`bastywin:agents.conf.${c.confidence}`)} · ${c.source}`} className={cn(c.confidence !== 'page' && 'text-muted-foreground')}>
                    {c.type}: {c.value}
                    {c.confidence !== 'page' && ` (${t(`bastywin:agents.conf.${c.confidence}`)})`}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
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
