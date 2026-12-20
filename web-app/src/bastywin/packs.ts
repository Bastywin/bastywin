import { downloads, getJanDataFolderPath, joinPath } from '@janhq/core'
import { importPack, packInfo, deleteCollection } from '@janhq/tauri-plugin-vector-db-api'
import { api } from './api'
import { useBastywin } from './store'
import { PACK_TASK_PREFIX } from './packIds'
import type { Specialist } from './types'

export function collectionFor(specialistId: string, version: number): string {
  return `pack_${specialistId.replace(/[^a-z0-9]/gi, '_')}_v${version}`
}

export type PackProgress = { transferred: number; total: number }

/**
 * Downloads a specialist's knowledge pack from our server (resumable, SHA-256 checked), moves it into the
 * vector store, removes the previous version, and tells the server which version this user has.
 */
export async function installPack(
  spec: Specialist,
  onProgress?: (p: PackProgress) => void
): Promise<void> {
  const pack = spec.pack
  if (!pack) throw new Error('This specialist has no knowledge pack yet')
  const collection = collectionFor(spec.id, pack.version)
  const relPath = `bastywin/packs/${collection}.bwpack`
  const taskId = `${PACK_TASK_PREFIX}${spec.id}`
  const unsubscribe = onProgress ? await downloads.onDownloadProgress(taskId, onProgress) : () => {}
  try {
    await downloads.downloadFiles(
      // model_id = the task id, so the download manager's events name this task (see isPackDownload)
      [{ url: pack.url, save_path: relPath, sha256: pack.sha256, size: pack.size, model_id: taskId }],
      taskId,
      {}
    )
  } finally {
    unsubscribe()
  }
  const abs = await joinPath([await getJanDataFolderPath(), relPath])
  const info = await importPack(collection, abs)
  if (info.specialist !== spec.id || info.version !== pack.version) {
    await deleteCollection(collection)
    throw new Error('The downloaded pack does not match this specialist')
  }
  const previous = useBastywin.getState().installed[spec.id]
  useBastywin.getState().setInstalled(spec.id, {
    version: pack.version,
    collection,
    sha256: pack.sha256,
    installedAt: Date.now(),
  })
  if (previous && previous.collection !== collection) {
    await deleteCollection(previous.collection).catch(() => undefined)
  }
  await reportInstalled(spec.id, pack.version)
}

export async function cancelPackDownload(specialistId: string): Promise<void> {
  await downloads.cancelDownload(`${PACK_TASK_PREFIX}${specialistId}`)
}

export async function removePack(specialistId: string): Promise<void> {
  const inst = useBastywin.getState().installed[specialistId]
  if (inst) await deleteCollection(inst.collection).catch(() => undefined)
  useBastywin.getState().setInstalled(specialistId, undefined)
  useBastywin.getState().setPendingReport(specialistId, undefined)
  await api.reportRemoved(specialistId).catch(() => undefined)
}

/** Server-side record of installed versions drives update e-mails; offline failures are retried by sync. */
export async function reportInstalled(id: string, version: number): Promise<void> {
  try {
    await api.reportInstalled(id, version)
    useBastywin.getState().setPendingReport(id, undefined)
  } catch {
    useBastywin.getState().setPendingReport(id, version)
  }
}

/** Drops records of packs whose files vanished (e.g. the user cleared the data folder). */
export async function verifyInstalledPacks(): Promise<void> {
  const { installed, setInstalled } = useBastywin.getState()
  for (const [id, p] of Object.entries(installed)) {
    try {
      const info = await packInfo(p.collection)
      if (!info) setInstalled(id, undefined)
    } catch {
      /* keep the record; a transient error must not uninstall */
    }
  }
}

export function updateAvailable(spec: Specialist): boolean {
  const inst = useBastywin.getState().installed[spec.id]
  return Boolean(inst && spec.pack && spec.pack.version > inst.version)
}
