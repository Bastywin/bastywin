import { useEffect, useMemo } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { IconCpu, IconDeviceDesktop } from '@tabler/icons-react'
import { toast } from 'sonner'
import { route } from '@/constants/routes'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { useHardware } from '@/hooks/useHardware'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { openExternalUrl } from '@/lib/externalLink'
import { cn } from '@/lib/utils'
import { useBastywin } from '@/bastywin/store'
import { errorText, pick, useBwLang } from '@/bastywin/lang'
import { LLAMACPP, modelForSpecialist } from '@/bastywin/chat'
import { formatGB, recommend, type ModelAdvice } from '@/bastywin/recommend'
import { VoiceTypingCard } from '@/bastywin/components/VoiceTypingCard'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.bastywin.models as any)({
  component: ModelsPage,
})

function ModelsPage() {
  const { t } = useTranslation()
  const serviceHub = useServiceHub()
  const hardware = useHardware((s) => s.hardwareData)
  const setHardwareData = useHardware((s) => s.setHardwareData)
  const catalog = useBastywin((s) => s.catalog)

  useEffect(() => {
    serviceHub
      .hardware()
      .getHardwareInfo()
      .then((d) => d && setHardwareData(d))
      .catch((e) => console.error('hardware info failed', e))
  }, [serviceHub, setHardwareData])

  const rec = useMemo(
    () => (catalog && hardware.total_memory ? recommend(catalog.models, hardware) : undefined),
    [catalog, hardware]
  )
  const tr = useMemo(
    () => (catalog?.translation?.length && hardware.total_memory ? recommend(catalog.translation, hardware) : undefined),
    [catalog, hardware]
  )

  return (
    <div className="flex flex-col h-full overflow-y-auto p-6" data-testid="bw-models">
      <h1 className="text-xl font-bold">{t('bastywin:models.title')}</h1>
      <p className="text-muted-foreground mt-1 mb-6 max-w-3xl">{t('bastywin:models.subtitle')}</p>

      {rec && (
        <section className="rounded-xl border p-5 mb-6 flex gap-4 items-center" data-testid="bw-machine">
          {rec.machine.kind === 'cpu' ? (
            <IconCpu className="size-8 text-muted-foreground shrink-0" />
          ) : (
            <IconDeviceDesktop className="size-8 text-muted-foreground shrink-0" />
          )}
          <div>
            <div className="font-semibold">{t('bastywin:models.yourComputer')}</div>
            <div className="text-sm text-muted-foreground">
              {t('bastywin:models.memory', { ram: formatGB(rec.machine.ramGB, false) })}
              {' · '}
              {rec.machine.kind === 'gpu'
                ? t('bastywin:models.gpu', { name: rec.machine.gpuName, vram: formatGB(rec.machine.vramGB, false) })
                : rec.machine.kind === 'apple'
                  ? t('bastywin:models.appleSilicon')
                  : t('bastywin:models.cpuOnly')}
            </div>
          </div>
        </section>
      )}

      {!catalog && <div className="rounded-lg bg-secondary/50 p-6 text-muted-foreground">{t('bastywin:models.noCatalog')}</div>}

      <VoiceTypingCard />

      {rec && (rec.best || rec.bigger) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-8">
          {rec.best && <ModelCard advice={rec.best} badge={t('bastywin:models.best')} highlight />}
          {rec.bigger && (
            <ModelCard advice={rec.bigger} badge={t('bastywin:models.bigger')} hint={t('bastywin:models.biggerHint')} />
          )}
        </div>
      )}

      {rec && (
        <>
          <h2 className="font-semibold mb-3">{t('bastywin:models.all')}</h2>
          <div className="flex flex-col gap-3">
            {rec.advice.map((a) => (
              <ModelCard key={a.model.id} advice={a} compact />
            ))}
          </div>
        </>
      )}

      {tr && (
        <section className="mt-8" data-testid="bw-translation-models">
          <h2 className="font-semibold">{t('bastywin:models.translation.title')}</h2>
          <p className="text-sm text-muted-foreground mt-1 mb-3 max-w-3xl">{t('bastywin:models.translation.intro')}</p>
          <div className="flex flex-col gap-3">
            {[...tr.advice].reverse().map((a) => (
              <ModelCard key={a.model.id} advice={a} compact translation />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function ModelCard({
  advice,
  badge,
  hint,
  highlight,
  compact,
  translation,
}: {
  advice: ModelAdvice
  badge?: string
  hint?: string
  highlight?: boolean
  compact?: boolean
  /** A translation-only model: what it is for and whether it is worth it on this computer, no "use for chat". */
  translation?: boolean
}) {
  const { t } = useTranslation()
  const lang = useBwLang()
  const serviceHub = useServiceHub()
  const { model, quant, fit } = advice
  const providers = useModelProvider((s) => s.providers)
  const setProviders = useModelProvider((s) => s.setProviders)
  const installed = providers.find((p) => p.provider === LLAMACPP)?.models.some((m) => m.id === model.id) ?? false
  const download = useDownloadStore((s) => s.downloads[model.id])
  const localDownloading = useDownloadStore((s) => s.localDownloadingModels.has(model.id))
  const addLocal = useDownloadStore((s) => s.addLocalDownloadingModel)
  const removeLocal = useDownloadStore((s) => s.removeLocalDownloadingModel)
  const isDefault = useBastywin((s) => s.modelFor['*'] === model.id)
  const setModelFor = useBastywin((s) => s.setModelFor)
  const downloading = Boolean(download) || localDownloading

  const start = async () => {
    addLocal(model.id)
    try {
      await serviceHub.models().pullModel(model.id, quant.url, quant.sha256, quant.size)
    } catch (e) {
      toast.error(t('bastywin:common.error', { error: errorText(e, t) }))
    } finally {
      removeLocal(model.id)
    }
  }

  const cancel = () => void serviceHub.models().abortDownload(model.id)

  const remove = async () => {
    try {
      await serviceHub.models().deleteModel(model.id, LLAMACPP)
      setProviders(await serviceHub.providers().getProviders())
      if (isDefault) setModelFor('*', '')
    } catch (e) {
      toast.error(t('bastywin:common.error', { error: errorText(e, t) }))
    }
  }

  const verdict = translation ? translationVerdict(advice, t) : undefined

  const fitLabel =
    fit === 'fast' ? t('bastywin:models.fitFast') : fit === 'slow' ? t('bastywin:models.fitSlow') : t('bastywin:models.fitNo')

  return (
    <section
      className={cn('rounded-xl border p-5', highlight && 'border-primary/60 bg-primary/5', compact && 'p-4')}
      data-testid={`bw-model-${model.id}`}
    >
      {badge && <div className="text-xs font-semibold uppercase tracking-wide text-primary mb-2">{badge}</div>}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-semibold">{model.name}</div>
          <div className="text-sm text-muted-foreground mt-1 max-w-2xl">{pick(model.description, lang)}</div>
          <div className="text-xs mt-2 flex flex-wrap gap-2 items-center">
            <span
              className={cn(
                'rounded-full px-2 py-0.5',
                fit === 'fast' && 'bg-green-500/15 text-green-700 dark:text-green-400',
                fit === 'slow' && 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
                fit === 'no' && 'bg-muted text-muted-foreground'
              )}
            >
              {fitLabel}
            </span>
            <span className="text-muted-foreground">
              {quant.name} · {t('bastywin:models.needs', { gb: formatGB(advice.needGB, false) })}
            </span>
            {model.source && (
              <button
                type="button"
                className="text-muted-foreground underline-offset-2 hover:underline"
                onClick={() => openExternalUrl(model.source)}
              >
                {t('bastywin:models.source')}
              </button>
            )}
          </div>
          {hint && <div className="text-xs text-muted-foreground mt-2">{hint}</div>}
          {verdict && (
            <div
              className={cn('text-sm mt-2', verdict.ok ? 'text-foreground' : 'text-amber-700 dark:text-amber-400')}
              data-testid={`bw-model-verdict-${model.id}`}
            >
              {installed ? t('bastywin:models.translation.inUse') : verdict.text}
            </div>
          )}
          {model.abliterated && !compact && (
            <div className="text-xs text-muted-foreground mt-2">{t('bastywin:models.uncensored')}</div>
          )}
        </div>

        <div className={cn('flex flex-col gap-2 shrink-0', compact ? 'items-end min-w-40' : 'items-start')}>
          {installed ? (
            <>
              <span className="text-sm text-green-600 dark:text-green-400">{t('bastywin:models.downloaded')}</span>
              {!translation && (
              <Button
                size="sm"
                variant={isDefault ? 'secondary' : 'outline'}
                disabled={isDefault}
                onClick={() => setModelFor('*', model.id)}
              >
                {isDefault ? t('bastywin:models.isDefault') : t('bastywin:models.useDefault')}
              </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => void remove()}>
                {t('bastywin:models.delete')}
              </Button>
            </>
          ) : downloading ? (
            <div className="w-40">
              <Progress value={(download?.progress ?? 0) * 100} />
              <div className="flex justify-between items-center mt-1 text-xs text-muted-foreground">
                <span>{Math.floor((download?.progress ?? 0) * 100)}%</span>
                <button type="button" className="hover:text-foreground" onClick={cancel}>
                  {t('bastywin:spec.cancel')}
                </button>
              </div>
            </div>
          ) : (
            <Button
              size="sm"
              variant={fit === 'fast' && (!verdict || verdict.ok) ? 'default' : 'outline'}
              disabled={fit === 'no'}
              onClick={() => void start()}
              data-testid={`bw-model-download-${model.id}`}
            >
              {t('bastywin:models.download', { size: formatGB(quant.size) })}
            </Button>
          )}
        </div>
      </div>
    </section>
  )
}

/**
 * Whether a translation model is worth downloading here (owner 12-22: say what it is for and whether it will work
 * on this computer; if not, discourage it): too big, too slow, or not better than the chat model already there.
 */
function translationVerdict(advice: ModelAdvice, t: (k: string, o?: Record<string, unknown>) => string): { ok: boolean; text: string } {
  if (advice.fit === 'no') return { ok: false, text: t('bastywin:models.translation.no') }
  if (advice.fit === 'slow') return { ok: false, text: t('bastywin:models.translation.slow') }
  const chat = modelForSpecialist('*')
  const ranks = useBastywin.getState().catalog?.models ?? []
  const chatRank = chat?.local ? ranks.find((m) => m.id === chat.id)?.rank : undefined
  if (chat && (!chat.local || (chatRank ?? 0) > (advice.model.better_than_rank ?? 0)))
    return { ok: false, text: t('bastywin:models.translation.notNeeded', { name: chat.name }) }
  return chat
    ? { ok: true, text: t('bastywin:models.translation.good', { name: chat.name }) }
    : { ok: true, text: t('bastywin:models.translation.goodNoChat') }
}
