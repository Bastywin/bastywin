import type { LeadStore } from './pipeline'
import type { Candidate, Lead, Query, Run, RunEvent } from './types'

/**
 * The Lead Finder's storage in the app: IndexedDB on this computer only. A run keeps its searches, the pages
 * waiting to be read, what it has seen, its leads and its log, so it continues after a restart.
 */

const DB = 'bastywin-agents'
const VERSION = 2

let opening: Promise<IDBDatabase> | null = null

export function openAgentsDb(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION)
    req.onupgradeneeded = (ev) => {
      const db = req.result
      if (ev.oldVersion < 1) {
        db.createObjectStore('runs', { keyPath: 'id' })
        db.createObjectStore('queries', { keyPath: 'id' }).createIndex('runId', 'runId')
        db.createObjectStore('candidates', { autoIncrement: true }).createIndex('runId', 'runId')
        db.createObjectStore('seen')
        db.createObjectStore('leads', { keyPath: ['runId', 'key'] }).createIndex('runId', 'runId')
        db.createObjectStore('events', { autoIncrement: true }).createIndex('runId', 'runId')
      }
      if (ev.oldVersion < 2) {
        // Sales specialist (12-22): messages written to the leads
        db.createObjectStore('draftJobs', { keyPath: 'id' }).createIndex('threadId', 'threadId')
        db.createObjectStore('drafts', { keyPath: 'id' }).createIndex('jobId', 'jobId')
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => {
      opening = null
      reject(req.error)
    }
  })
  return opening
}

function done<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

async function store(name: string, mode: IDBTransactionMode = 'readonly'): Promise<IDBObjectStore> {
  return (await openAgentsDb()).transaction(name, mode).objectStore(name)
}

async function byRun<T>(name: string, runId: string): Promise<T[]> {
  return done((await store(name)).index('runId').getAll(runId)) as Promise<T[]>
}

export class IdbStore implements LeadStore {
  async getRun(id: string) {
    return (await done((await store('runs')).get(id))) as Run | undefined
  }
  async putRun(run: Run) {
    await done((await store('runs', 'readwrite')).put(run))
  }
  async allRuns(): Promise<Run[]> {
    const runs = (await done((await store('runs')).getAll())) as Run[]
    return runs.sort((a, b) => b.createdAt - a.createdAt)
  }
  async queries(runId: string) {
    return (await byRun<Query>('queries', runId)).sort((a, b) => a.createdAt - b.createdAt)
  }
  async putQuery(q: Query) {
    await done((await store('queries', 'readwrite')).put(q))
  }
  async takeCandidate(runId: string) {
    const s = await store('candidates', 'readwrite')
    return new Promise<Candidate | undefined>((resolve, reject) => {
      let best: { key: IDBValidKey; value: Candidate } | undefined
      const cur = s.index('runId').openCursor(IDBKeyRange.only(runId))
      cur.onsuccess = () => {
        const c = cur.result
        if (c) {
          const v = c.value as Candidate
          if (!best || v.guess > best.value.guess) best = { key: c.primaryKey, value: v }
          c.continue()
          return
        }
        if (!best) return resolve(undefined)
        const del = s.delete(best.key)
        del.onsuccess = () => resolve(best!.value)
        del.onerror = () => reject(del.error)
      }
      cur.onerror = () => reject(cur.error)
    })
  }
  async pushCandidates(list: Candidate[]) {
    if (!list.length) return
    const tx = (await openAgentsDb()).transaction('candidates', 'readwrite')
    for (const c of list) tx.objectStore('candidates').add(c)
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  }
  async pendingCandidates(runId: string) {
    return done((await store('candidates')).index('runId').count(runId))
  }
  async hasSeen(runId: string, key: string) {
    return (await done((await store('seen')).count(`${runId}|${key}`))) > 0
  }
  async markSeen(runId: string, keys: string[]) {
    if (!keys.length) return
    const tx = (await openAgentsDb()).transaction('seen', 'readwrite')
    for (const k of keys) tx.objectStore('seen').put(1, `${runId}|${k}`)
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  }
  async clearSeen(runId: string) {
    await done((await store('seen', 'readwrite')).delete(IDBKeyRange.bound(`${runId}|`, `${runId}|\uffff`)))
  }
  async getLead(runId: string, key: string) {
    return (await done((await store('leads')).get([runId, key]))) as Lead | undefined
  }
  async putLead(lead: Lead) {
    await done((await store('leads', 'readwrite')).put(lead))
  }
  async leads(runId: string) {
    return byRun<Lead>('leads', runId)
  }
  async addEvent(ev: RunEvent) {
    await done((await store('events', 'readwrite')).add(ev))
  }
  async events(runId: string, last = 300): Promise<RunEvent[]> {
    return (await byRun<RunEvent>('events', runId)).slice(-last)
  }
  /** Removes a run and everything it found. */
  async deleteRun(runId: string) {
    const db = await openAgentsDb()
    const tx = db.transaction(['runs', 'queries', 'candidates', 'leads', 'events', 'seen'], 'readwrite')
    tx.objectStore('runs').delete(runId)
    for (const name of ['queries', 'candidates', 'leads', 'events']) {
      const cur = tx.objectStore(name).index('runId').openKeyCursor(IDBKeyRange.only(runId))
      cur.onsuccess = () => {
        if (!cur.result) return
        tx.objectStore(name).delete(cur.result.primaryKey)
        cur.result.continue()
      }
    }
    tx.objectStore('seen').delete(IDBKeyRange.bound(`${runId}|`, `${runId}|￿`))
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  }
}
