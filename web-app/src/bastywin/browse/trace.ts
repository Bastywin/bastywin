import type { Step, StepKind } from './types'

/**
 * "What I did / Что я сделал" (owner 12-24 11:31): the sites opened, the words typed, the searches made, the
 * options checked and those rejected with why, then a short summary; shown under the answer, collapsed. Steps are
 * recorded as they happen (no model call, no waiting), so it costs no speed.
 *
 * Privacy: only what the agent itself did is kept (sites, the words it typed there); the person's own message is
 * not stored here.
 */

export class Trace {
  readonly steps: Step[] = []
  private listeners: Array<(s: Step) => void> = []
  constructor(private now: () => number = () => Date.now()) {}

  add(kind: StepKind, text: string, site?: string, url?: string): Step {
    const s: Step = { at: this.now(), kind, text: text.slice(0, 300), ...(site ? { site } : {}), ...(url ? { url } : {}) }
    this.steps.push(s)
    for (const l of this.listeners) {
      try {
        l(s)
      } catch {
        // a listener's failure never stops the work
      }
    }
    return s
  }

  /** What was typed into a site, shown as it went: "Sent to kiwi.com: Dubrovnik → Milan, 27.12–31.12". */
  sent(site: string, words: string, url?: string) {
    return this.add('typed', words, site, url)
  }

  onStep(l: (s: Step) => void): () => void {
    this.listeners.push(l)
    return () => {
      this.listeners = this.listeners.filter((x) => x !== l)
    }
  }

  /** Sites that could not be read, with why (said in the answer). */
  blocked(): Array<{ site: string; why: string }> {
    const out = new Map<string, string>()
    for (const s of this.steps) if (s.kind === 'blocked' && s.site) out.set(s.site, s.text)
    return [...out].map(([site, why]) => ({ site, why }))
  }

  counts() {
    const c = { sites: new Set<string>(), typed: 0, checked: 0, rejected: 0, found: 0 }
    for (const s of this.steps) {
      if (s.site) c.sites.add(s.site)
      if (s.kind === 'typed' || s.kind === 'search') c.typed++
      if (s.kind === 'checked') c.checked++
      if (s.kind === 'rejected') c.rejected++
      if (s.kind === 'found') c.found++
    }
    return { sites: c.sites.size, typed: c.typed, checked: c.checked, rejected: c.rejected, found: c.found }
  }
}

export type DidRecord = { id: string; at: number; lang: 'en' | 'ru'; summary: string; steps: Step[] }

const KEY = 'bw-did-v1'
const MAX = 60

function load(): Record<string, DidRecord> {
  try {
    return typeof localStorage === 'undefined' ? {} : JSON.parse(localStorage.getItem(KEY) ?? '{}')
  } catch {
    return {}
  }
}

/** Keeps a finished trace for its answer's card (the last 60 answers). Returns the id the answer carries. */
export function saveDid(trace: Trace, lang: 'en' | 'ru', summary: string, id = `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`): string {
  const rec: DidRecord = { id, at: Date.now(), lang, summary, steps: trace.steps }
  try {
    const all = { ...load(), [id]: rec }
    const keep = Object.values(all)
      .sort((a, b) => b.at - a.at)
      .slice(0, MAX)
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(keep.map((r) => [r.id, r]))))
  } catch {
    // storage full or absent: the answer still has its links
  }
  return id
}

export function loadDid(id: string): DidRecord | undefined {
  return load()[id]
}

/** The fenced block an answer ends with; the chat shows it as the collapsed "What I did" card. */
export const didBlock = (id: string) => `\n\n\`\`\`bastywin-did\n${id}\n\`\`\``

/** Plain lines of a trace (the card, the tests and the live suite's report). */
export function stepLine(s: Step, lang: 'en' | 'ru'): string {
  const site = s.site ? `${s.site}: ` : ''
  const label: Record<StepKind, [string, string]> = {
    open: ['Opened', 'Открыл'],
    typed: ['Sent to', 'Отправил на'],
    search: ['Searched', 'Искал'],
    checked: ['Checked', 'Проверил'],
    rejected: ['Rejected', 'Отклонил'],
    blocked: ['Blocked', 'Не открылся'],
    found: ['Found', 'Нашёл'],
    note: ['Note', 'Заметка'],
  }
  const [en, ru] = label[s.kind]
  if (s.kind === 'typed') return `${lang === 'ru' ? ru : en} ${s.site ?? ''}: ${s.text}`
  return `${lang === 'ru' ? ru : en} — ${site}${s.text}`
}
