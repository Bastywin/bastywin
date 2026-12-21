import { createFileRoute } from '@tanstack/react-router'
import { route } from '@/constants/routes'
import SettingsMenu from '@/containers/SettingsMenu'
import HeaderPage from '@/containers/HeaderPage'
import { Switch } from '@/components/ui/switch'
import { Card, CardItem } from '@/containers/Card'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { getProviderMeta, isPrivateSearch, useWebSearchConfig } from '@/hooks/useWebSearchConfig'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.settings.privacy as any)({
  component: Privacy,
})

/**
 * Bastywin: a plain statement instead of Jan's analytics switch. Bastywin has no analytics, crash reports or
 * tracking at all (Jan's switch did nothing here; showing it suggested otherwise). Web search, the one thing
 * that sends anything, can be switched here too.
 */
function Privacy() {
  const { t } = useTranslation()
  const webSearchEnabled = useWebSearchConfig((s) => s.webSearchEnabled)
  const setWebSearchEnabled = useWebSearchConfig((s) => s.setWebSearchEnabled)

  return (
    <div className="flex flex-col h-svh w-full">
      <HeaderPage>
        <div className="flex items-center gap-2 w-full">
          <span className='font-medium text-base font-studio'>{t('common:settings')}</span>
        </div>
      </HeaderPage>
      <div className="flex h-[calc(100%-60px)]">
        <SettingsMenu />
        <div className="p-4 pt-0 w-full overflow-y-auto">
          <div className="flex flex-col justify-between gap-4 gap-y-3 w-full">
            <Card
              header={
                <h1 className="font-medium text-foreground text-base mb-4">
                  {t('bastywin:privacy.title')}
                </h1>
              }
            >
              <CardItem
                title={t('bastywin:privacy.noTracking')}
                description={<p>{t('bastywin:auth.privacyText')}</p>}
                align="start"
              />
              <CardItem
                title={t('common:web_search')}
                description={
                  <p>
                    {!webSearchEnabled
                      ? t('bastywin:privacy.webOffHint')
                      : isPrivateSearch(useWebSearchConfig.getState().searchProvider)
                        ? t('bastywin:privacy.webOnHintPrivate')
                        : t('bastywin:privacy.webOnHint', {
                            provider: getProviderMeta(useWebSearchConfig.getState().searchProvider).label,
                          })}
                  </p>
                }
                actions={
                  <Switch
                    data-testid="bw-privacy-web-search"
                    checked={webSearchEnabled}
                    onCheckedChange={(v) => setWebSearchEnabled(v === true)}
                  />
                }
                align="start"
              />
            </Card>
          </div>
        </div>
      </div>
    </div>
  )
}
