import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { route } from '@/constants/routes'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { createRun, resumeAgents, useLeadAgent } from '@/bastywin/agents/leads/runtime'
import { Field, Limits, RunView, runTitle } from '@/bastywin/agents/leads/RunView'
import type { Brief, Run } from '@/bastywin/agents/leads/types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.bastywin.agents as any)({
  component: AgentsPage,
})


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

