import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { saveExport } from '../sales/xlsx'
import { timeLeft } from './runner'
import { chooseMediaFile, installMediaTools, loadMedia, mediaStore, mediaTools, pauseMedia, startMedia, stopMedia, useMedia, type ToolsStatus } from './runtime'
import { hostOf } from './runner'
import { stamp, toMd, toSrt, toTxt, toVtt, type Which } from './subtitles'
import { langName } from './translator'
import type { MediaJob, Segment } from './types'

/** A Translation job in the chat: progress, the lines with their times, and the exports. */
export function MediaCard({ jobId }: { jobId: string }) {
  const { t } = useTranslation()
  const job = useMedia((s) => s.jobs[jobId])
  const tick = useMedia((s) => s.tick)
  const pct = useMedia((s) => s.fetchPct[jobId])
  const toolsProgress = useMedia((s) => s.tools)
  const [tools, setTools] = useState<ToolsStatus | null>(null)
  const [installing, setInstalling] = useState(false)
  const asked = useRef(false)
  const [segs, setSegs] = useState<Segment[]>([])
  const [all, setAll] = useState(false)
  useEffect(() => {
    if (!job && !asked.current) {
      asked.current = true
      void loadMedia()
    }
  }, [job])
  useEffect(() => {
    let alive = true
    void mediaStore.segments(jobId).then((s) => alive && setSegs(s))
    return () => {
      alive = false
    }
  }, [jobId, tick])
  useEffect(() => {
    if (job?.status === 'needs_tools') void mediaTools().then(setTools).catch(() => setTools(null))
  }, [job?.status])
  const progress = useMemo(() => (job ? progressOf(job, pct) : 0), [job, pct])
  if (!job) return <p className="text-sm text-muted-foreground">{t('bastywin:sales.cardGone')}</p>

  const working = job.status === 'working'
  const left = timeLeft(job)
  const base = (job.source?.name ?? 'recording').replace(/\.[^.]+$/, '')
  const exportAs = async (kind: 'srt' | 'srt2' | 'vtt' | 'txt' | 'md') => {
    const which: Which = kind === 'srt2' ? 'both' : job.target && job.translated ? 'translation' : 'source'
    const suffix = which === 'translation' ? `.${(job.target ?? '').slice(0, 2).toLowerCase()}` : which === 'both' ? '.bilingual' : ''
    const content =
      kind === 'vtt' ? toVtt(segs, which) : kind === 'txt' ? toTxt(segs, job.target ? 'both' : 'source') : kind === 'md' ? toMd(segs, job.source?.name ?? '', job.target ? 'both' : 'source') : toSrt(segs, which)
    try {
      const path = await saveExport(`${base}${suffix}.${kind === 'srt2' ? 'srt' : kind}`, content)
      if (path) toast.success(t('bastywin:agents.saved', { path }))
    } catch (e) {
      toast.error(String(e))
    }
  }
  const shown = all ? segs : segs.slice(0, 12)
  return (
    <div className="space-y-3" data-testid="bw-media">
      <div className="flex items-center justify-between gap-2">
        <div className="font-semibold">{t(job.target ? 'bastywin:translate.subtitlesCard' : 'bastywin:translate.transcriptCard')}</div>
        {job.source && <div className="truncate text-xs text-muted-foreground">{job.source.name}</div>}
      </div>
      <div className="text-sm" data-testid="bw-media-status">
        {t(`bastywin:translate.stage.${job.status === 'working' ? job.stage : job.status}`, {
          from: langName(job.detected ?? (job.language === 'auto' ? undefined : job.language)),
          to: job.target ?? '',
          done: job.chunks.filter((c) => c.done).length,
          total: job.chunks.length,
          lines: segs.length,
          translated: job.translated,
          site: job.source?.url ? hostOf(job.source.url) : '',
          percent: pct ?? 0,
        })}
        {left !== undefined && working ? ` · ${t('bastywin:translate.left', { min: Math.max(1, Math.round(left / 60)) })}` : ''}
        {job.status === 'failed' && job.note ? ` (${job.note})` : ''}
      </div>
      {working && <Progress value={progress * 100} className="h-1.5" />}
      {job.status === 'needs_tools' && (
        <div className="space-y-2 rounded-md bg-muted/50 p-3 text-sm" data-testid="bw-media-tools">
          <p>{t('bastywin:translate.toolsWhy')}</p>
          {tools && !tools.supported ? (
            <p className="text-amber-700 dark:text-amber-400">{t('bastywin:translate.toolsUnsupported')}</p>
          ) : (
            <Button
              size="sm"
              disabled={installing}
              data-testid="bw-media-tools-install"
              onClick={async () => {
                setInstalling(true)
                try {
                  await installMediaTools(job.id)
                } catch (e) {
                  toast.error(String(e))
                } finally {
                  setInstalling(false)
                }
              }}
            >
              {installing && toolsProgress
                ? t('bastywin:translate.toolsDownloading', { percent: Math.min(99, Math.round((toolsProgress.done / Math.max(1, toolsProgress.total)) * 100)) })
                : t('bastywin:translate.toolsInstall', { mb: tools?.download_mb ?? 60 })}
            </Button>
          )}
        </div>
      )}
      {job.translator && (
        <div className="text-xs text-muted-foreground" data-testid="bw-media-translator">
          {t('bastywin:translate.translatedWith', { name: job.translator })}
        </div>
      )}
      {job.glossary.length > 0 && (
        <div className="text-xs text-muted-foreground" data-testid="bw-media-glossary">
          {t('bastywin:translate.glossary')}: {job.glossary.map((g) => `${g.term} = ${g.translation}`).join(', ')}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {job.status === 'needs_file' && (
          <Button size="sm" onClick={() => void chooseMediaFile(job.id)} data-testid="bw-media-choose">
            {t('bastywin:translate.choose')}
          </Button>
        )}
        {working && (
          <>
            <Button size="sm" variant="outline" onClick={() => void pauseMedia(job.id)} data-testid="bw-media-pause">
              {t('bastywin:agents.pause')}
            </Button>
            <Button size="sm" variant="destructive" onClick={() => void stopMedia(job.id)} data-testid="bw-media-stop">
              {t('bastywin:agents.stop')}
            </Button>
          </>
        )}
        {(job.status === 'paused' || job.status === 'stopped' || job.status === 'failed') && job.source && (
          <Button size="sm" onClick={() => void startMedia(job.id)} data-testid="bw-media-continue">
            {t('bastywin:agents.continue')}
          </Button>
        )}
        {segs.length > 0 && (
          <>
            <Button size="sm" variant="outline" onClick={() => void exportAs('srt')} data-testid="bw-media-srt">SRT</Button>
            {job.target && job.translated > 0 && (
              <Button size="sm" variant="outline" onClick={() => void exportAs('srt2')} data-testid="bw-media-srt2">
                {t('bastywin:translate.bilingual')}
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => void exportAs('vtt')}>VTT</Button>
            <Button size="sm" variant="outline" onClick={() => void exportAs('txt')}>TXT</Button>
            <Button size="sm" variant="outline" onClick={() => void exportAs('md')}>Markdown</Button>
          </>
        )}
      </div>
      {segs.length > 0 && (
        <div className="max-h-96 space-y-1.5 overflow-y-auto text-sm" data-testid="bw-media-lines">
          {shown.map((s) => (
            <div key={s.id} className="grid grid-cols-[3.5rem_1fr] gap-2">
              <span className="pt-0.5 font-mono text-xs text-muted-foreground">{stamp(s.t0)}</span>
              <div className="select-text">
                <div>{s.text}</div>
                {s.translation !== undefined && <div className="text-muted-foreground">{s.translation}</div>}
                {s.problems && <div className="text-xs text-amber-700 dark:text-amber-400">{s.problems.join('; ')}</div>}
              </div>
            </div>
          ))}
        </div>
      )}
      {segs.length > shown.length && (
        <Button variant="ghost" size="sm" onClick={() => setAll(true)}>
          {t('bastywin:agents.showAll', { count: segs.length })}
        </Button>
      )}
      <p className="text-xs text-muted-foreground">
        {job.source?.url ? t('bastywin:translate.direct', { site: hostOf(job.source.url) }) + ' ' : ''}
        {t('bastywin:translate.private')}
      </p>
    </div>
  )
}

function progressOf(job: MediaJob, pct?: number): number {
  if (job.stage === 'download') return Math.max(0.02, (pct ?? 0) / 100) * 0.15
  if (job.stage === 'transcribe' && job.chunks.length) return job.chunks.filter((c) => c.done).length / job.chunks.length / (job.target ? 2 : 1)
  if (job.stage === 'translate' && job.segments) return 0.5 + job.translated / job.segments / 2
  return job.stage === 'done' ? 1 : 0.02
}
