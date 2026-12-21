import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { openExternalUrl } from '@/lib/externalLink'
import { closeReader, isOnion, useReader } from '../reader'

/** A web page from an answer, as text read through Tor (see reader.ts). */
export function ReaderDialog() {
  const { t } = useTranslation()
  const { url, page, error, loading } = useReader()
  if (!url) return null
  const onion = isOnion(url)
  return (
    <Dialog open onOpenChange={(o) => !o && closeReader()}>
      <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col" data-testid="bw-reader">
        <DialogHeader>
          <DialogTitle className="pr-6 break-words">{page?.title || url}</DialogTitle>
          <DialogDescription className="break-all text-xs">
            {t('bastywin:reader.viaTor')} · {url}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-40 flex-1 overflow-y-auto rounded-md border p-4 text-sm leading-relaxed whitespace-pre-wrap">
          {loading && <p className="text-muted-foreground">{t('bastywin:reader.loading')}</p>}
          {error && (
            <p className="text-destructive" data-testid="bw-reader-error">
              {t('bastywin:reader.failed')}
            </p>
          )}
          {page && <div data-testid="bw-reader-text">{page.content}</div>}
          {page?.truncated && <p className="mt-3 text-muted-foreground">{t('bastywin:reader.truncated')}</p>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            {onion ? t('bastywin:reader.onionNote') : t('bastywin:reader.browserNote')}
          </p>
          {!onion && (
            <Button variant="outline" size="sm" onClick={() => openExternalUrl(url)} data-testid="bw-reader-browser">
              {t('bastywin:reader.openBrowser')}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
