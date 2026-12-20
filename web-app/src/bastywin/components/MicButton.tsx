import { useEffect, useState } from 'react'
import { IconMicrophone, IconPlayerStopFilled, IconLoader2 } from '@tabler/icons-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { cn } from '@/lib/utils'
import { useBastywin } from '../store'
import {
  cancelRecording,
  installVoiceModel,
  startRecording,
  stopRecording,
  useDictation,
  voiceModelInstalled,
  VOICE_DOWNLOAD_MB,
} from '../dictation'

/**
 * The chat box's microphone: click to talk, click again to put the words into the box (Esc cancels).
 * Hidden when the person chose their own dictation. The first press without the speech model asks once.
 */
export function MicButton({ onText, disabled }: { onText: (text: string) => void; disabled?: boolean }) {
  const { t } = useTranslation()
  const mode = useBastywin((s) => s.voiceTyping)
  const setMode = useBastywin((s) => s.setVoiceTyping)
  const status = useDictation((s) => s.status)
  const seconds = useDictation((s) => s.seconds)
  const level = useDictation((s) => s.level)
  const progress = useDictation((s) => s.progress)
  const error = useDictation((s) => s.error)
  const [asking, setAsking] = useState(false)

  useEffect(() => {
    if (status !== 'recording') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelRecording()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [status])

  if (mode === 'hidden') return null

  const finish = async () => {
    const text = await stopRecording().catch(() => '')
    if (text) onText(text)
  }

  const press = async () => {
    if (status === 'recording') return void finish()
    if (status === 'transcribing' || status === 'downloading') return
    if (!(await voiceModelInstalled())) {
      setAsking(true)
      return
    }
    await startRecording().catch(() => undefined)
  }

  const download = async () => {
    setAsking(false)
    setMode('on')
    try {
      await installVoiceModel()
      await startRecording()
    } catch {
      /* the button shows the error */
    }
  }

  const tip =
    status === 'recording'
      ? t('bastywin:voice.recordingHint')
      : status === 'transcribing'
        ? t('bastywin:voice.transcribing')
        : status === 'downloading'
          ? t('bastywin:voice.downloading', { pct: Math.round(progress * 100) })
          : status === 'error' && error === 'mic-denied'
            ? t('bastywin:voice.micDenied')
            : status === 'error' && error === 'mic-missing'
              ? t('bastywin:voice.micMissing')
              : status === 'error'
                ? t('bastywin:voice.failed')
                : t('bastywin:voice.hint')

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size={status === 'recording' ? 'xs' : 'icon-xs'}
            className={cn(
              status === 'recording' && 'h-7 gap-1 px-2 text-xs text-destructive',
              status === 'error' && 'text-destructive'
            )}
            disabled={disabled && status !== 'recording'}
            aria-label={t('bastywin:voice.title')}
            data-testid="bw-mic"
            data-state={status}
            data-error={status === 'error' ? error : undefined}
            onClick={() => void press()}
          >
            {status === 'recording' ? (
              <>
                <IconPlayerStopFilled size={14} />
                <span className="tabular-nums">
                  {Math.floor(seconds / 60)}:{String(Math.floor(seconds % 60)).padStart(2, '0')}
                </span>
                <span
                  className="inline-block w-1.5 rounded-sm bg-destructive transition-all"
                  style={{ height: `${4 + level * 12}px` }}
                />
              </>
            ) : status === 'transcribing' || status === 'downloading' ? (
              <IconLoader2 size={18} className="animate-spin" />
            ) : (
              <IconMicrophone size={18} />
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent className="max-w-72">
          <p>{tip}</p>
        </TooltipContent>
      </Tooltip>

      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent data-testid="bw-voice-offer">
          <DialogHeader>
            <DialogTitle>{t('bastywin:voice.title')}</DialogTitle>
            <DialogDescription>{t('bastywin:voice.desc', { mb: VOICE_DOWNLOAD_MB })}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col gap-2 sm:flex-row">
            <Button
              variant="ghost"
              onClick={() => {
                setAsking(false)
                setMode('hidden')
              }}
              data-testid="bw-voice-own"
            >
              {t('bastywin:voice.useOwn')}
            </Button>
            <Button variant="outline" onClick={() => setAsking(false)}>
              {t('bastywin:voice.notNow')}
            </Button>
            <Button onClick={() => void download()} data-testid="bw-voice-offer-download">
              {t('bastywin:voice.download', { mb: VOICE_DOWNLOAD_MB })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
