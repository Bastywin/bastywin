import { Link } from '@tanstack/react-router'
import { route } from '@/constants/routes'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { BastywinMark } from './BastywinMark'

/** Shown on the home screen until the first model is downloaded (replaces Jan's setup wizard). */
export function Welcome() {
  const { t } = useTranslation()
  return (
    <div className="flex h-full items-center justify-center p-6" data-testid="bw-welcome">
      <div className="w-full max-w-lg rounded-2xl border bg-background p-8">
        <div className="flex items-center gap-3 mb-4">
          <BastywinMark className="size-10" />
          <h1 className="text-xl font-bold">{t('bastywin:welcome.title')}</h1>
        </div>
        <p className="text-muted-foreground">{t('bastywin:welcome.text')}</p>
        <ol className="mt-5 flex flex-col gap-3 text-sm">
          <li className="flex gap-3 items-start">
            <span className="size-6 shrink-0 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-xs font-bold">1</span>
            <span className="pt-0.5">{t('bastywin:welcome.step1')}</span>
          </li>
          <li className="flex gap-3 items-start">
            <span className="size-6 shrink-0 rounded-full bg-primary/20 text-primary flex items-center justify-center text-xs font-bold">2</span>
            <span className="pt-0.5">{t('bastywin:welcome.step2')}</span>
          </li>
        </ol>
        <div className="mt-6 flex flex-wrap gap-2">
          <Button asChild data-testid="bw-welcome-models">
            <Link to={route.bastywin.models}>{t('bastywin:welcome.toModels')}</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to={route.bastywin.specialists}>{t('bastywin:welcome.toSpecialists')}</Link>
          </Button>
        </div>
      </div>
    </div>
  )
}
