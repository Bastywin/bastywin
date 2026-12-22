import { createFileRoute, Link } from '@tanstack/react-router'
import { route } from '@/constants/routes'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useBastywin } from '@/bastywin/store'
import { pick, useBwLang } from '@/bastywin/lang'
import { usePackJobs, percent } from '@/bastywin/jobs'
import { SpecialistIcon } from '@/bastywin/components/SpecialistIcon'
import { cn } from '@/lib/utils'
import { BUILT_IN_SPECIALISTS } from '@/bastywin/sales/specialist'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.bastywin.specialists as any)({
  component: SpecialistsPage,
})

function SpecialistsPage() {
  const { t } = useTranslation()
  const lang = useBwLang()
  const specialists = useBastywin((s) => s.specialists)
  const loadedOnce = useBastywin((s) => s.specialistsAt > 0)
  const installed = useBastywin((s) => s.installed)
  const jobs = usePackJobs((s) => s.jobs)

  return (
    <div className="flex flex-col h-full overflow-y-auto p-6" data-testid="bw-specialists">
      <h1 className="text-xl font-bold">{t('bastywin:spec.title')}</h1>
      <p className="text-muted-foreground mt-1 mb-6">{t('bastywin:spec.subtitle')}</p>

      {specialists.length <= BUILT_IN_SPECIALISTS.length && (
        <div className="rounded-lg bg-secondary/50 p-6 mb-4 text-muted-foreground" data-testid="bw-specialists-empty">
          {t(loadedOnce ? 'bastywin:spec.emptyOnline' : 'bastywin:spec.empty')}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {specialists.map((s) => {
          const inst = installed[s.id]
          const job = jobs[s.id]
          const update = Boolean(inst && s.pack && s.pack.version > inst.version)
          let status: string
          if (job) status = t('bastywin:spec.downloading', { percent: percent(job) })
          else if (update) status = t('bastywin:spec.updateAvailable', { version: s.pack?.version })
          else if (inst) status = t('bastywin:spec.installed', { version: inst.version })
          else status = t('bastywin:spec.notInstalled')
          return (
            <Link
              key={s.id}
              to={route.bastywin.specialist}
              params={{ specialistId: s.id }}
              className="group rounded-xl border bg-secondary/30 hover:bg-secondary/60 transition-colors p-5 flex gap-4"
              data-testid={`bw-specialist-${s.id}`}
            >
              <div className="size-12 shrink-0 rounded-xl bg-gradient-to-br from-[#5a9bff] to-[#2a55b8] text-white flex items-center justify-center">
                <SpecialistIcon name={s.icon} className="size-6" />
              </div>
              <div className="min-w-0">
                <div className="font-semibold">
                  {pick(s.name, lang)}
                  {s.draft && (
                    <span className="ml-2 align-middle text-[10px] font-medium uppercase tracking-wide rounded px-1.5 py-0.5 bg-amber-500/15 text-amber-700 dark:text-amber-400" data-testid={`bw-specialist-draft-${s.id}`}>
                      {t('bastywin:spec.draft')}
                    </span>
                  )}
                </div>
                <div className="text-sm text-muted-foreground line-clamp-3 mt-1">{pick(s.description, lang)}</div>
                <div
                  className={cn(
                    'text-xs mt-3 inline-block rounded-full px-2 py-0.5',
                    update || job ? 'bg-primary/15 text-primary' : inst ? 'bg-green-500/15 text-green-600 dark:text-green-400' : 'bg-muted text-muted-foreground'
                  )}
                >
                  {status}
                </div>
              </div>
            </Link>
          )
        })}
      </div>
    </div>
  )
}
