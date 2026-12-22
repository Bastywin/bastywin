import { openAgentsDb } from '../agents/leads/idbStore'
import type { DraftStore } from './writer'
import type { Draft, DraftJob } from './types'

/** Messages written to leads: IndexedDB on this computer only, next to the lead searches. */

function done<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

async function os(name: 'draftJobs' | 'drafts', mode: IDBTransactionMode = 'readonly') {
  return (await openAgentsDb()).transaction(name, mode).objectStore(name)
}

export class IdbDraftStore implements DraftStore {
  async getJob(id: string) {
    return (await done((await os('draftJobs')).get(id))) as DraftJob | undefined
  }
  async putJob(job: DraftJob) {
    await done((await os('draftJobs', 'readwrite')).put(job))
  }
  async allJobs(): Promise<DraftJob[]> {
    return ((await done((await os('draftJobs')).getAll())) as DraftJob[]).sort((a, b) => b.createdAt - a.createdAt)
  }
  async drafts(jobId: string) {
    const list = (await done((await os('drafts')).index('jobId').getAll(jobId))) as Draft[]
    return list.sort((a, b) => a.createdAt - b.createdAt)
  }
  async putDraft(d: Draft) {
    await done((await os('drafts', 'readwrite')).put(d))
  }
}

/** The same in memory: tests and the live test harness. */
export class MemoryDraftStore implements DraftStore {
  jobs = new Map<string, DraftJob>()
  list = new Map<string, Draft>()
  async getJob(id: string) {
    const j = this.jobs.get(id)
    return j ? structuredClone(j) : undefined
  }
  async putJob(job: DraftJob) {
    this.jobs.set(job.id, structuredClone(job))
  }
  async drafts(jobId: string) {
    return [...this.list.values()].filter((d) => d.jobId === jobId).sort((a, b) => a.createdAt - b.createdAt)
  }
  async putDraft(d: Draft) {
    this.list.set(d.id, structuredClone(d))
  }
}
