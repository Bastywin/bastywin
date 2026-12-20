import { create } from 'zustand'
import { toast } from 'sonner'
import { ensureEmbedder } from './chat'
import { installPack } from './packs'
import type { Specialist } from './types'

/** Library downloads in progress, kept outside the pages so leaving a page does not lose them. */
type Job = { transferred: number; total: number; phase?: 'pack' | 'embedder' }
type JobsState = {
  jobs: Record<string, Job>
  set: (id: string, job: Job | undefined) => void
}

export const usePackJobs = create<JobsState>()((set) => ({
  jobs: {},
  set: (id, job) =>
    set((s) => {
      const jobs = { ...s.jobs }
      if (job) jobs[id] = job
      else delete jobs[id]
      return { jobs }
    }),
}))

export type Messages = { ok: string; failed: (error: string) => string }

/**
 * Downloads (or updates) a specialist's library. The search model is fetched alongside on first use,
 * because a library cannot be searched without it.
 */
export async function downloadLibrary(spec: Specialist, msg: Messages): Promise<boolean> {
  const { jobs, set } = usePackJobs.getState()
  if (jobs[spec.id]) return false
  set(spec.id, { transferred: 0, total: spec.pack?.size ?? 0 })
  try {
    const embedder = ensureEmbedder()
    // keep a rejection from surfacing as "unhandled" while the pack is still downloading
    embedder.catch(() => undefined)
    await installPack(spec, (p) =>
      set(spec.id, { transferred: p.transferred, total: p.total || spec.pack?.size || 0, phase: 'pack' })
    )
    set(spec.id, { transferred: 0, total: 0, phase: 'embedder' })
    await embedder
    toast.success(msg.ok)
    return true
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e)
    // a cancelled download is not an error worth a red toast
    if (!/cancel/i.test(text)) toast.error(msg.failed(text))
    return false
  } finally {
    set(spec.id, undefined)
  }
}

export function percent(job?: Job): number {
  if (!job || !job.total) return 0
  return Math.min(100, Math.floor((job.transferred / job.total) * 100))
}
