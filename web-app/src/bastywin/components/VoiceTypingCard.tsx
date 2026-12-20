import { useEffect, useState } from 'react'
import { IconMicrophone } from '@tabler/icons-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useBastywin } from '../store'
import {
  cancelVoiceDownload,
  installVoiceModel,
  removeVoiceModel,
  useDictation,
  voiceModelInstalled,
  VOICE_DOWNLOAD_MB,
} from '../dictation'

/**
 * Voice typing is optional: shown on the Models page next to the chat models, never downloaded unless the
 * person chooses it. People who already dictate with something else hide the microphone here.
 */
export function VoiceTypingCard() {
  const { t } = useTranslation()
  const mode = useBastywin((s) => s.voiceTyping)
  const setMode = useBastywin((s) => s.setVoiceTyping)
  const status = useDictation((s) => s.status)
  const progress = useDictation((s) => s.progress)
  const error = useDictation((s) => s.error)
  const [installed, setInstalled] = useState<boolean | null>(null)

  useEffect(() => {
    void voiceModelInstalled().then(setInstalled)
  }, [status])

  const download = async () => {
    setMode('on')
    await installVoiceModel().catch(() => undefined)
    setInstalled(await voiceModelInstalled())
  }

  return (
    <section className="rounded-xl border p-5 mb-6" data-testid="bw-voice-card">
      <div className="flex items-start gap-4">
        <IconMicrophone className="size-8 text-muted-foreground shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="font-semibold">{t('bastywin:voice.title')}</div>
          <p className="text-sm text-muted-foreground mt-1 max-w-3xl">
            {t('bastywin:voice.desc', { mb: VOICE_DOWNLOAD_MB })}
          </p>
          <div className="flex flex-wrap items-center gap-3 mt-3">
            {installed ? (
              <>
                <span className="text-sm text-primary" data-testid="bw-voice-installed">
                  {t('bastywin:voice.installed')}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    await removeVoiceModel()
                    setInstalled(false)
                  }}
                >
                  {t('bastywin:voice.remove')}
                </Button>
              </>
            ) : status === 'downloading' ? (
              <>
                <span className="text-sm" data-testid="bw-voice-progress">
                  {t('bastywin:voice.downloading', { pct: Math.round(progress * 100) })}
                </span>
                <Button size="sm" variant="outline" onClick={() => void cancelVoiceDownload()}>
                  {t('bastywin:spec.cancel')}
                </Button>
              </>
            ) : (
              <Button size="sm" onClick={() => void download()} data-testid="bw-voice-download">
                {t('bastywin:voice.download', { mb: VOICE_DOWNLOAD_MB })}
              </Button>
            )}
            <label className="flex items-center gap-2 text-sm text-muted-foreground ml-auto">
              <Switch
                data-testid="bw-voice-show-mic"
                checked={mode !== 'hidden'}
                onCheckedChange={(v) => setMode(v ? (installed ? 'on' : 'ask') : 'hidden')}
              />
              {t('bastywin:voice.showMic')}
            </label>
          </div>
          {status === 'error' && error && !error.startsWith('mic-') && (
            <p className="text-sm text-destructive mt-2">{error}</p>
          )}
        </div>
      </div>
    </section>
  )
}
