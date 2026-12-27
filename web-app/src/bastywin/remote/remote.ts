/**
 * Control Bastywin from the Bastyon chat (owner 12-27, 11:19 CET: "set up a separate Bastyon account ... log in
 * with that browser so that Bastywin can read messages ... I can start controlling my Bastywin through the
 * messages, assuming the computer is open").
 *
 * The person makes a second Bastyon account for this computer and signs in to Bastyon web with it once, in a
 * Bastywin site window (direct, its own login kept in the window's profile). Bastywin keeps that window open
 * off-screen and every few seconds reads the 1:1 chat with the person's own address (and nobody else's): a text or
 * voice message (heard by the local speech model) becomes a Long search task in a new chat in the app, and the
 * task's best results go back to the Bastyon chat when it ends. "status" and "stop" work too.
 *
 * Nothing goes through our servers; the key stays in Bastyon web's own page (see bastyonScripts.ts).
 */
import { create } from 'zustand'
import { tauriEngine } from '../browse/tauriEngine'
import { addTask, leadStore, localModelId, stopRun } from '../agents/leads/runtime'
import { TASK_DEFAULT_STOP_AT, taskMessage, taskReply, type TaskRequest } from '../tasks'
import { resample, transcribe, voiceModelInstalled } from '../dictation'
import { useThreads } from '@/hooks/useThreads'
import { useMessages } from '@/hooks/useMessages'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { newAssistantThreadContent, newUserThreadContent } from '@/lib/completion'
import {
  BASTYON_URL,
  matrixIdOf,
  parsePageResult,
  pollScript,
  sendScript,
  type PageItem,
  type PageStatus,
  type PollResult,
} from './bastyonScripts'
import { isRu, readCommand, say, type RemoteCommand } from './commands'

const KEY = 'bw-remote'
const POLL_MS = 12_000
/** A finished task whose summary is still being written gets this long before the results go without it. */
const SUMMARY_WAIT_MS = 120_000
/** Bastyon shows long messages fine, but a phone screen does not: longer answers go in parts. */
const PART = 3500

type RemoteRun = { runId: string; text: string; ru: boolean; reported?: boolean; endedSeenAt?: number }
type Saved = { enabled: boolean; owner: string; since: number; runs: RemoteRun[] }

export function loadRemote(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Saved>
    return { enabled: !!s.enabled, owner: s.owner ?? '', since: s.since ?? 0, runs: s.runs ?? [] }
  } catch {
    return { enabled: false, owner: '', since: 0, runs: [] }
  }
}

function save(patch: Partial<Saved>): Saved {
  const s = { ...loadRemote(), ...patch }
  localStorage.setItem(KEY, JSON.stringify(s))
  return s
}

export type RemoteState = {
  status: 'off' | 'opening' | PageStatus | 'error'
  /** The computer's own Bastyon address, signed in in the window. */
  me?: string
  /** The person has a chat with it. */
  room?: boolean
  error?: string
  /** Messages handled since the app started. */
  handled: number
  windowShown: boolean
}

export const useRemote = create<RemoteState>(() => ({ status: 'off', handled: 0, windowShown: false }))

let windowId: string | undefined
let timer: ReturnType<typeof setInterval> | undefined
let ticking = false

async function ensureWindow(): Promise<string> {
  if (windowId) return windowId
  useRemote.setState({ status: 'opening' })
  const r = await tauriEngine().open(BASTYON_URL, 'direct')
  windowId = r.id
  tauriEngine().keep(r.id)
  return r.id
}

/** Starts listening (the app's start calls this when it was on). */
export function resumeRemote() {
  const s = loadRemote()
  if (s.enabled && s.owner) startRemote()
}

export function startRemote() {
  if (timer) return
  timer = setInterval(() => void tick(), POLL_MS)
  void tick()
}

/** Turns it on for the person's address; only messages written after this moment count. */
export function enableRemote(owner: string) {
  save({ enabled: true, owner: owner.trim(), since: Date.now() })
  startRemote()
}

export async function disableRemote() {
  save({ enabled: false })
  if (timer) clearInterval(timer)
  timer = undefined
  const id = windowId
  windowId = undefined
  if (id) {
    tauriEngine().unkeep(id)
    await tauriEngine().close(id).catch(() => undefined)
  }
  useRemote.setState({ status: 'off', windowShown: false, room: undefined })
}

/** Shows the Bastyon window so the person signs in (or checks it); hides it again. */
export async function showRemoteWindow(show: boolean) {
  const id = await ensureWindow()
  await tauriEngine().show(id, show, 'Bastyon')
  useRemote.setState({ windowShown: show })
  if (!timer) startRemote()
}

async function tick() {
  if (ticking) return
  ticking = true
  try {
    const s = loadRemote()
    const id = await ensureWindow()
    const raw = await tauriEngine().eval(id, pollScript(s.owner ? matrixIdOf(s.owner) : '', s.since), 15_000)
    const r = parsePageResult<PollResult>(raw)
    useRemote.setState({ status: r.status, me: r.me || undefined, room: r.room, error: undefined })
    if (s.enabled && s.owner) {
      for (const item of r.out) await handle(item)
      await reportEnded()
    }
  } catch (e) {
    const msg = String((e as Error)?.message ?? e)
    // the window was closed (by the person, or with the other site windows): it opens again next time
    if (/closed|not a site window|dropped/i.test(msg)) windowId = undefined
    useRemote.setState({ status: 'error', error: msg.slice(0, 300) })
  } finally {
    ticking = false
  }
}

async function handle(item: PageItem) {
  if (item.kind === 'sent' || item.kind === 'send_error') {
    if (item.kind === 'send_error') useRemote.setState({ error: item.text.slice(0, 300) })
    return
  }
  if ('ts' in item && item.ts) save({ since: Math.max(loadRemote().since, item.ts + 1) })
  if (item.kind === 'error') {
    console.warn('[bastywin] remote:', item.text)
    return
  }
  useRemote.setState((st) => ({ handled: st.handled + 1 }))
  if (item.kind === 'too_big') return send(say.tooBig(useGeneralSetting.getState().currentLanguage === 'ru'))
  if (item.kind === 'text') {
    const cmd = readCommand(item.text)
    if (cmd) await run(cmd, isRu(item.text))
    return
  }
  // a voice message: heard on this computer by the local speech model (whisper), never sent anywhere; until it is
  // heard, answers are in the app's language
  const ru = useGeneralSetting.getState().currentLanguage === 'ru'
  if (!(await voiceModelInstalled().catch(() => false))) return send(say.noVoiceModel(ru))
  const text = await hear(item.b64).catch((e) => {
    console.warn('[bastywin] remote voice:', e)
    return ''
  })
  if (!text) return send(say.voiceFailed(ru))
  await send(say.heard(text, isRu(text)))
  const cmd = readCommand(text)
  if (cmd) await run(cmd, isRu(text))
}

/** Decodes the voice message in the app's own page and returns what the local speech model heard. */
async function hear(b64: string): Promise<string> {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
  const ctx = new Ctx()
  try {
    const audio = await ctx.decodeAudioData(bytes.buffer)
    const mono = new Float32Array(audio.length)
    for (let c = 0; c < audio.numberOfChannels; c++) {
      const ch = audio.getChannelData(c)
      for (let i = 0; i < ch.length; i++) mono[i] += ch[i] / audio.numberOfChannels
    }
    return await transcribe(resample(mono, audio.sampleRate))
  } finally {
    void ctx.close().catch(() => undefined)
  }
}

async function run(cmd: RemoteCommand, ru: boolean) {
  if (cmd.kind === 'help') return send(say.help(ru))
  const s = loadRemote()
  if (cmd.kind === 'status') {
    const lines: string[] = []
    for (const r of s.runs.slice(-10)) {
      const run = await leadStore.getRun(r.runId)
      if (!run) continue
      const st = run.status
      if (st === 'done' && r.reported) continue
      lines.push(`• ${r.text.slice(0, 80)} — ${statusWord(st, ru)}${run.stats.leads ? (ru ? `, найдено ${run.stats.leads}` : `, ${run.stats.leads} found`) : ''}`)
    }
    return send(lines.length ? lines.join('\n') : say.nothing(ru))
  }
  if (cmd.kind === 'stop') {
    let n = 0
    for (const r of s.runs) {
      const run = await leadStore.getRun(r.runId)
      if (run && ['profiling', 'running', 'paused', 'scheduled', 'review'].includes(run.status)) {
        await stopRun(r.runId)
        n++
      }
    }
    return send(n ? say.stopped(n, ru) : say.nothing(ru))
  }
  try {
    const runId = await startTask(cmd.text, cmd.hours)
    save({ runs: [...loadRemote().runs.slice(-30), { runId, text: cmd.text, ru }] })
    await send(say.started(cmd.text, cmd.hours, ru))
  } catch (e) {
    await send(say.failed(String((e as Error)?.message ?? e).slice(0, 200), ru))
  }
}

function statusWord(st: string, ru: boolean): string {
  const w: Record<string, [string, string]> = {
    profiling: ['планирую', 'planning'],
    review: ['ждёт проверки', 'waiting for review'],
    running: ['идёт', 'running'],
    scheduled: ['по расписанию', 'scheduled'],
    paused: ['на паузе', 'paused'],
    done: ['готово', 'done'],
    stopped: ['остановлена', 'stopped'],
    failed: ['не получилось', 'failed'],
  }
  return (w[st] ?? [st, st])[ru ? 0 : 1]
}

/** A Long search in a new chat of its own, shown in the app like one started there. */
async function startTask(text: string, hours: number): Promise<string> {
  const model = localModelId()
  if (!model) throw new Error('no local model is installed')
  const task: TaskRequest = { text, hours, stopAt: TASK_DEFAULT_STOP_AT, fromMenu: true }
  const thread = await useThreads.getState().createThread({ id: model, provider: 'llamacpp' }, text.slice(0, 80), undefined)
  const user = newUserThreadContent(thread.id, taskMessage(task))
  useMessages.getState().addMessage({ ...user, metadata: { ...(user.metadata ?? {}), bastywinTask: task, bastywinRemote: true } })
  const run = await addTask({ text, hours, stopAt: task.stopAt }, { threadId: thread.id, model })
  useMessages.getState().addMessage(newAssistantThreadContent(thread.id, `${taskReply(task)}\n\n\`\`\`bastywin-leads\n${run.id}\n\`\`\``))
  return run.id
}

/** Sends the results of tasks from the chat that ended since the last look. */
async function reportEnded() {
  const s = loadRemote()
  let changed = false
  for (const r of s.runs) {
    if (r.reported) continue
    const run = await leadStore.getRun(r.runId)
    if (!run) {
      r.reported = true
      changed = true
      continue
    }
    if (!['done', 'stopped', 'failed'].includes(run.status)) continue
    r.endedSeenAt ??= Date.now()
    changed = true
    const waiting = run.status !== 'failed' && !run.summary && run.stats.leads > 0
    if (waiting && Date.now() - r.endedSeenAt < SUMMARY_WAIT_MS) continue
    r.reported = true
    await send(endedText(r, run.status, run.summary, run.note, run.stats.leads))
  }
  if (changed) save({ runs: s.runs })
}

export function endedText(r: Pick<RemoteRun, 'text' | 'ru'>, status: string, summary: string | undefined, note: string | undefined, found: number): string {
  const ru = r.ru
  const head = status === 'failed' ? (ru ? 'Не получилось' : 'Failed') : status === 'stopped' ? (ru ? 'Остановлено' : 'Stopped') : ru ? 'Готово' : 'Done'
  const body =
    status === 'failed'
      ? note ?? ''
      : summary?.trim() || (found ? (ru ? `Найдено: ${found}. Подробности — в приложении.` : `${found} found. Details are in the app.`) : ru ? 'Ничего подходящего не нашлось.' : 'Nothing that fits was found.')
  return `${head}: «${r.text.slice(0, 120)}»\n\n${body}`.trim()
}

/** Splits a long answer at line ends into parts a phone shows well. */
export function parts(text: string, size = PART): string[] {
  const out: string[] = []
  let cur = ''
  for (const line of text.split('\n')) {
    if (cur && cur.length + line.length + 1 > size) {
      out.push(cur)
      cur = ''
    }
    cur = cur ? `${cur}\n${line}` : line
    while (cur.length > size) {
      out.push(cur.slice(0, size))
      cur = cur.slice(size)
    }
  }
  if (cur.trim()) out.push(cur)
  return out
}

async function send(text: string) {
  const s = loadRemote()
  if (!s.owner || !windowId) return
  for (const p of parts(text)) {
    const job = Math.random().toString(36).slice(2)
    const raw = await tauriEngine().eval(windowId, sendScript(matrixIdOf(s.owner), p, job), 15_000)
    const r = parsePageResult<{ ok: boolean; error?: string }>(raw)
    if (!r.ok) {
      useRemote.setState({ error: r.error })
      return
    }
  }
}
