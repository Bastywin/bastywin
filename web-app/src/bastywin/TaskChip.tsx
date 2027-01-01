import { useState } from 'react'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import {
  TASK_DAYS,
  TASK_DEFAULT_DAYS,
  TASK_DEFAULT_SESSION_HOURS,
  TASK_HOURS,
  TASK_SESSION_HOURS,
  TASK_STOP_AT,
  durationText,
  type TaskRequest,
  hasSubject,
} from './tasks'
import { suggestTemplate, templateById, type TaskTemplateId } from './taskTemplates'
import { specialistIdsOfThread } from './retrieval'

/** Lead search lengths (hours) and lead limits for the "Find leads" ready-made task. */
const LEAD_HOURS = [1, 4, 8, 24, 72]
const LEAD_LIMITS = [0, 25, 50, 100]

/**
 * The task form (owner 12-22), the same under an answer ("Create a task") and in the "+" menu: what to find
 * (prefilled), once for a time or every day at a set time, and for a price watch the price to be told about.
 * Everything is prefilled, so one click starts it.
 */
export function TaskForm({ question, template = 'search', onStart }: { question: string; template?: TaskTemplateId; onStart: (t: TaskRequest) => void }) {
  const { t } = useTranslation()
  const tpl = templateById(template)
  const leads = tpl.defaults.kind === 'leads'
  const watch = Boolean(tpl.defaults.watch)
  const [text, setText] = useState(question)
  const [hours, setHours] = useState(tpl.defaults.hours)
  const [stopAt, setStopAt] = useState(tpl.defaults.stopAt)
  // once for a time, or every day at a set time ("a task that runs nonstop and a task that runs periodically")
  const [daily, setDaily] = useState(Boolean(tpl.defaults.daily))
  const [at, setAt] = useState(tpl.defaults.daily?.at ?? '09:00')
  const [days, setDays] = useState(tpl.defaults.daily?.days ?? TASK_DEFAULT_DAYS)
  const [session, setSession] = useState(tpl.defaults.daily?.sessionHours ?? TASK_DEFAULT_SESSION_HOURS)
  const [below, setBelow] = useState('')
  const lang = /[А-Яа-яЁё]/.test(question || t('bastywin:task.what')) ? 'ru' : 'en'
  const chip = (on: boolean) =>
    cn('rounded-full border px-2.5 py-0.5 text-xs', on ? 'bg-primary text-primary-foreground border-primary' : 'text-muted-foreground hover:bg-secondary')
  const start = () => {
    const limit = Number(below.replace(/[^\d.,]/g, '').replace(',', '.'))
    onStart({
      text: text.trim(),
      hours,
      stopAt,
      ...(leads ? { kind: 'leads' as const } : {}),
      ...(!leads && daily ? { daily: { at: /^\d{1,2}:\d{2}$/.test(at) ? at : '09:00', days, sessionHours: session } } : {}),
      ...(watch ? { watch: true } : {}),
      ...(watch && limit > 0 ? { alertBelow: limit } : {}),
    })
  }
  return (
    <div className="space-y-3" data-testid="bw-task-form">
      <p className="text-xs text-muted-foreground">{t(`bastywin:task.tpl.${tpl.id}.hint`)}</p>
      <div className="space-y-1">
        <div className="text-xs font-medium">{t(leads ? 'bastywin:task.whatLeads' : watch ? 'bastywin:task.whatWatch' : 'bastywin:task.what')}</div>
        <Textarea
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t(`bastywin:task.tpl.${tpl.id}.placeholder`)}
          data-testid="bw-task-text"
          autoFocus={!question}
        />
      </div>
      {leads ? (
        <>
          <ChipRow label={t('bastywin:task.howLong')}>
            {LEAD_HOURS.map((h) => (
              <button key={h} className={chip(h === hours)} onClick={() => setHours(h)} data-testid={`bw-task-hours-${h}`}>
                {durationText(h, lang)}
              </button>
            ))}
          </ChipRow>
          <ChipRow label={t('bastywin:task.stopAt')}>
            {LEAD_LIMITS.map((n) => (
              <button key={n} className={chip(n === stopAt)} onClick={() => setStopAt(n)} data-testid={`bw-task-stop-${n}`}>
                {n > 0 ? t('bastywin:agents.nLeads', { count: n }) : t('bastywin:task.noLimit')}
              </button>
            ))}
          </ChipRow>
        </>
      ) : (
        <>
          <div className="flex gap-1.5">
            <button className={chip(!daily)} onClick={() => setDaily(false)} data-testid="bw-task-once">
              {t('bastywin:task.once')}
            </button>
            <button className={chip(daily)} onClick={() => setDaily(true)} data-testid="bw-task-daily">
              {t('bastywin:task.daily')}
            </button>
          </div>
          {!daily ? (
            <>
              <ChipRow label={t('bastywin:task.howLong')}>
                {TASK_HOURS.map((h) => (
                  <button key={h} className={chip(h === hours)} onClick={() => setHours(h)} data-testid={`bw-task-hours-${h}`}>
                    {durationText(h, lang)}
                  </button>
                ))}
              </ChipRow>
              <ChipRow label={t('bastywin:task.stopAt')}>
                {TASK_STOP_AT.map((n) => (
                  <button key={n} className={chip(n === stopAt)} onClick={() => setStopAt(n)} data-testid={`bw-task-stop-${n}`}>
                    {n > 0 ? t('bastywin:task.nGood', { count: n }) : t('bastywin:task.noLimit')}
                  </button>
                ))}
              </ChipRow>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <div className="text-xs font-medium">{t('bastywin:task.at')}</div>
                <Input type="time" value={at} onChange={(e) => setAt(e.target.value)} className="h-7 w-28 text-xs" data-testid="bw-task-at" />
              </div>
              <ChipRow label={t('bastywin:task.forDays')}>
                {TASK_DAYS.map((n) => (
                  <button key={n} className={chip(n === days)} onClick={() => setDays(n)} data-testid={`bw-task-days-${n}`}>
                    {t('bastywin:task.nDays', { count: n })}
                  </button>
                ))}
              </ChipRow>
              <ChipRow label={t('bastywin:task.eachRun')}>
                {TASK_SESSION_HOURS.map((h) => (
                  <button key={h} className={chip(h === session)} onClick={() => setSession(h)} data-testid={`bw-task-session-${h}`}>
                    {durationText(h, lang)}
                  </button>
                ))}
              </ChipRow>
              <p className="text-xs text-muted-foreground">{t('bastywin:task.dailyHint')}</p>
            </>
          )}
          {watch && (
            <div className="flex items-center gap-2">
              <div className="text-xs font-medium">{t('bastywin:task.alertBelow')}</div>
              <Input value={below} onChange={(e) => setBelow(e.target.value)} inputMode="decimal" placeholder="15000" className="h-7 w-28 text-xs" data-testid="bw-task-below" />
            </div>
          )}
        </>
      )}
      <Button className="w-full" onClick={start} disabled={!hasSubject(text)} data-testid="bw-task-start">
        {t('bastywin:task.start')}
      </Button>
    </div>
  )
}

function ChipRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium">{label}</div>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  )
}

/** Sends a task to the chat page, which posts it as the person's message (the reply is the task's live card). */
export function startTaskIn(threadId: string, task: TaskRequest) {
  window.dispatchEvent(new CustomEvent('bw-task', { detail: { threadId, task } }))
}

/** "Create a task" under a chat answer: the form in a popover, the question prefilled. */
export function TaskChip({ threadId, question }: { threadId: string; question: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [n, setN] = useState(0)
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (o) setN((x) => x + 1)
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" size="xs" className="text-xs rounded-full" data-testid="bw-task-create">
          ⏱ {t('bastywin:task.create')}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80" align="start">
        <TaskForm
          key={n}
          question={question}
          template={suggestTemplate(question, specialistIdsOfThread(threadId))}
          onStart={(task) => {
            startTaskIn(threadId, task)
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** A ready-made task picked in the "+" menu: the form in a dialog, prefilled with what is in the message box. */
export function TaskDialog({
  template,
  question,
  onClose,
  onStart,
}: {
  template: TaskTemplateId | null
  question: string
  onClose: () => void
  onStart: (t: TaskRequest) => void
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={template !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-sm"
        data-testid="bw-task-dialog"
        // the cursor in the request box, after any text already there: keys typed right away go into it (real-app
        // run 10, 01-01: the dialog took the focus after the first letter, and «Find a minivan…» became «F»)
        onOpenAutoFocus={(e) => {
          const box = (e.currentTarget as HTMLElement | null)?.querySelector<HTMLTextAreaElement>('[data-testid="bw-task-text"]')
          if (!box) return
          e.preventDefault()
          box.focus()
          box.setSelectionRange(box.value.length, box.value.length)
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {template ? `${templateById(template).icon} ${t(`bastywin:task.tpl.${template}.title`)}` : ''}
          </DialogTitle>
        </DialogHeader>
        {template && <TaskForm key={template} template={template} question={question} onStart={onStart} />}
      </DialogContent>
    </Dialog>
  )
}
