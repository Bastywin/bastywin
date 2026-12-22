import { useState } from 'react'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { TASK_DEFAULT_HOURS, TASK_DEFAULT_STOP_AT, TASK_HOURS, TASK_STOP_AT, durationText, type TaskRequest } from './tasks'

/**
 * "Create a task" under a chat answer (owner 12-22): the question, a time and "stop at N good results", all
 * prefilled, so one click starts a long search; the person can change the words or the time first.
 */
export function TaskChip({ threadId, question }: { threadId: string; question: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(question)
  const [hours, setHours] = useState(TASK_DEFAULT_HOURS)
  const [stopAt, setStopAt] = useState(TASK_DEFAULT_STOP_AT)
  const lang = /[А-Яа-яЁё]/.test(question) ? 'ru' : 'en'
  const start = () => {
    const task: TaskRequest = { text: text.trim() || question, hours, stopAt }
    window.dispatchEvent(new CustomEvent('bw-task', { detail: { threadId, task } }))
    setOpen(false)
  }
  const chip = (on: boolean) =>
    cn('rounded-full border px-2.5 py-0.5 text-xs', on ? 'bg-primary text-primary-foreground border-primary' : 'text-muted-foreground hover:bg-secondary')
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (o) setText(question)
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" size="xs" className="text-xs rounded-full" data-testid="bw-task-create">
          ⏱ {t('bastywin:task.create')}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 space-y-3" align="start" data-testid="bw-task-form">
        <p className="text-xs text-muted-foreground">{t('bastywin:task.hint')}</p>
        <div className="space-y-1">
          <div className="text-xs font-medium">{t('bastywin:task.what')}</div>
          <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} data-testid="bw-task-text" />
        </div>
        <div className="space-y-1">
          <div className="text-xs font-medium">{t('bastywin:task.howLong')}</div>
          <div className="flex flex-wrap gap-1.5">
            {TASK_HOURS.map((h) => (
              <button key={h} className={chip(h === hours)} onClick={() => setHours(h)} data-testid={`bw-task-hours-${h}`}>
                {durationText(h, lang)}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1">
          <div className="text-xs font-medium">{t('bastywin:task.stopAt')}</div>
          <div className="flex flex-wrap gap-1.5">
            {TASK_STOP_AT.map((n) => (
              <button key={n} className={chip(n === stopAt)} onClick={() => setStopAt(n)} data-testid={`bw-task-stop-${n}`}>
                {n > 0 ? t('bastywin:task.nGood', { count: n }) : t('bastywin:task.noLimit')}
              </button>
            ))}
          </div>
        </div>
        <Button className="w-full" onClick={start} disabled={!text.trim()} data-testid="bw-task-start">
          {t('bastywin:task.start')}
        </Button>
      </PopoverContent>
    </Popover>
  )
}
