import type { MediaJob, MediaStore, Segment } from './types'

/** Translation jobs and their lines, in IndexedDB on this computer (their own database: they can be large). */

const DB = 'bastywin-translate'
let opening: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      db.createObjectStore('jobs', { keyPath: 'id' }).createIndex('threadId', 'threadId')
      db.createObjectStore('segments', { keyPath: 'id' }).createIndex('jobId', 'jobId')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => {
      opening = null
      reject(req.error)
    }
  })
  return opening
}

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })

export class IdbMediaStore implements MediaStore {
  async getJob(id: string) {
    return (await done((await open()).transaction('jobs').objectStore('jobs').get(id))) as MediaJob | undefined
  }
  async putJob(job: MediaJob) {
    await done((await open()).transaction('jobs', 'readwrite').objectStore('jobs').put(job))
  }
  async allJobs() {
    const all = (await done((await open()).transaction('jobs').objectStore('jobs').getAll())) as MediaJob[]
    return all.sort((a, b) => b.createdAt - a.createdAt)
  }
  async segments(jobId: string) {
    const list = (await done((await open()).transaction('segments').objectStore('segments').index('jobId').getAll(jobId))) as Segment[]
    return list.sort((a, b) => a.idx - b.idx)
  }
  async putSegments(segs: Segment[]) {
    if (!segs.length) return
    const tx = (await open()).transaction('segments', 'readwrite')
    for (const s of segs) tx.objectStore('segments').put(s)
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  }
}

export class MemoryMediaStore implements MediaStore {
  jobs = new Map<string, MediaJob>()
  segs = new Map<string, Segment>()
  async getJob(id: string) {
    const j = this.jobs.get(id)
    return j ? structuredClone(j) : undefined
  }
  async putJob(job: MediaJob) {
    this.jobs.set(job.id, structuredClone(job))
  }
  async allJobs() {
    return [...this.jobs.values()].sort((a, b) => b.createdAt - a.createdAt)
  }
  async segments(jobId: string) {
    return [...this.segs.values()].filter((s) => s.jobId === jobId).sort((a, b) => a.idx - b.idx).map((s) => structuredClone(s))
  }
  async putSegments(segs: Segment[]) {
    for (const s of segs) this.segs.set(s.id, structuredClone(s))
  }
}
