import type { LeadStore } from './pipeline'
import type { Candidate, Lead, Query, Run, RunEvent } from './types'

/** Keeps a run in memory: for tests and the live test harness (the app uses the IndexedDB store). */
export class MemoryStore implements LeadStore {
  runs = new Map<string, Run>()
  qs = new Map<string, Query>()
  cands: Candidate[] = []
  seen = new Set<string>()
  leadMap = new Map<string, Lead>()
  events: RunEvent[] = []

  async getRun(id: string) {
    const r = this.runs.get(id)
    return r ? structuredClone(r) : undefined
  }
  async putRun(run: Run) {
    this.runs.set(run.id, structuredClone(run))
  }
  async queries(runId: string) {
    return [...this.qs.values()].filter((q) => q.runId === runId).map((q) => ({ ...q }))
  }
  async putQuery(q: Query) {
    this.qs.set(q.id, { ...q })
  }
  async takeCandidate(runId: string) {
    let best = -1
    for (let i = 0; i < this.cands.length; i++) {
      if (this.cands[i].runId !== runId) continue
      if (best < 0 || this.cands[i].guess > this.cands[best].guess) best = i
    }
    return best < 0 ? undefined : this.cands.splice(best, 1)[0]
  }
  async pushCandidates(list: Candidate[]) {
    this.cands.push(...list)
  }
  async pendingCandidates(runId: string) {
    return this.cands.filter((c) => c.runId === runId).length
  }
  async hasSeen(runId: string, key: string) {
    return this.seen.has(`${runId}|${key}`)
  }
  async clearSeen(runId: string) {
    for (const k of [...this.seen]) if (k.startsWith(`${runId}|`)) this.seen.delete(k)
  }
  async markSeen(runId: string, keys: string[]) {
    for (const k of keys) this.seen.add(`${runId}|${k}`)
  }
  async getLead(runId: string, key: string) {
    const l = this.leadMap.get(`${runId}|${key}`)
    return l ? structuredClone(l) : undefined
  }
  async putLead(lead: Lead) {
    this.leadMap.set(`${lead.runId}|${lead.key}`, structuredClone(lead))
  }
  async leads(runId: string) {
    return [...this.leadMap.values()].filter((l) => l.runId === runId).map((l) => structuredClone(l))
  }
  async addEvent(ev: RunEvent) {
    this.events.push(ev)
  }
}
