import { useEffect, useState } from 'react'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { FEEDBACK_KINDS, FEEDBACK_MAX, appVersion, sendFeedback, useFeedback, type FeedbackKind } from '../feedback'
import { errorText, useBwLang } from '../lang'

/**
 * The feedback form, opened from the side bar. It says, before anything is sent, exactly what leaves the computer:
 * the words typed here, the app version and the interface language (owner RULE 12-23).
 */
export function FeedbackDialog() {
  const { t } = useTranslation()
  const lang = useBwLang()
  const { open, setOpen } = useFeedback()
  const [kind, setKind] = useState<FeedbackKind>('idea')
  const [text, setText] = useState('')
  const [version, setVersion] = useState('')
  const [state, setState] = useState<'edit' | 'sending' | 'sent'>('edit')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    void appVersion().then(setVersion)
    setState('edit')
    setError('')
  }, [open])

  const send = async () => {
    setState('sending')
    setError('')
    try {
      await sendFeedback(text, kind, lang)
      setState('sent')
      setText('')
    } catch (e) {
      setError(errorText(e, t))
      setState('edit')
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-lg" data-testid="bw-feedback">
        <DialogHeader>
          <DialogTitle>{t('bastywin:feedback.title')}</DialogTitle>
          <DialogDescription>{t('bastywin:feedback.intro')}</DialogDescription>
        </DialogHeader>
        {state === 'sent' ? (
          <div className="space-y-4" data-testid="bw-feedback-sent">
            <p>{t('bastywin:feedback.thanks')}</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setState('edit')}>
                {t('bastywin:feedback.another')}
              </Button>
              <Button onClick={() => setOpen(false)}>{t('bastywin:feedback.close')}</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('bastywin:feedback.kindLabel')}>
              {FEEDBACK_KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={kind === k}
                  onClick={() => setKind(k)}
                  data-testid={`bw-feedback-kind-${k}`}
                  className={cn(
                    'rounded-full border px-3 py-1 text-xs',
                    kind === k ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted'
                  )}
                >
                  {t(`bastywin:feedback.kind.${k}`)}
                </button>
              ))}
            </div>
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, FEEDBACK_MAX))}
              placeholder={t(`bastywin:feedback.placeholder.${kind}`)}
              rows={6}
              autoFocus
              data-testid="bw-feedback-text"
            />
            <p className="text-xs text-muted-foreground" data-testid="bw-feedback-privacy">
              {t('bastywin:feedback.privacy', { version: version || '—', lang })}
            </p>
            {error && (
              <p className="text-sm text-destructive" data-testid="bw-feedback-error">
                {error}
              </p>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {text.length} / {FEEDBACK_MAX}
              </span>
              <Button onClick={() => void send()} disabled={state === 'sending' || text.trim().length < 2} data-testid="bw-feedback-send">
                {state === 'sending' ? t('bastywin:feedback.sending') : t('bastywin:feedback.send')}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
