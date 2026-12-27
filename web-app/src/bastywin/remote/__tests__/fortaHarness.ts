/**
 * The app around remote.ts for the Forta live test (forta.live.test.ts): everything remote.ts, the router and the
 * answers touch, except the parts under test, which run as they are. Real here: the Forta Chat page (a Chromium tab
 * signed in to the computer's account, over the DevTools protocol), the local model (llama-server with the app's
 * smallest model), searches through Tor (bw_web), the speech model (whisper, behind a small helper), and the
 * Long-search and lead-search pipelines. Stand-ins: the app's chat stores (kept in memory and in a state file, so
 * a second run is the app after a restart), the Translation model (the same chat model translates) and the
 * Survival library (a few fixed passages instead of the vector search).
 *
 *   FORTA_CDP=http://127.0.0.1:19312  Chromium with the computer's forta.chat tab   FORTA_LLM=http://127.0.0.1:18081
 *   FORTA_WEB=http://127.0.0.1:18099  bw_web (search and pages over Tor)            FORTA_STT=http://127.0.0.1:19400
 *   FORTA_TASK_MIN=6  a search or a lead search runs at most this long here          FORTA_OUT=/out
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { MemoryStore } from '../../agents/leads/memoryStore'
import { LeadRunner, newRun, type Deps } from '../../agents/leads/pipeline'
import { FindRunner } from '../../agents/find/pipeline'
import { parseModelJson, withJsonRetry } from '../../agents/leads/llmRetry'
import type { Prompt } from '../../agents/leads/prompts'
import type { Brief, Hit, Run } from '../../agents/leads/types'

const env = (k: string, d: string) => process.env[k] ?? d
export const OUT = env('FORTA_OUT', '/out')
const LLM = env('FORTA_LLM', 'http://127.0.0.1:18081')
const WEB = env('FORTA_WEB', 'http://127.0.0.1:18099')
const CDP = env('FORTA_CDP', 'http://127.0.0.1:19312')
const STT = env('FORTA_STT', 'http://127.0.0.1:19400')
const TASK_MIN = Number(env('FORTA_TASK_MIN', '6'))
const MODEL = 'gemma-4-e2b'

mkdirSync(OUT, { recursive: true })
export function log(kind: string, data: Record<string, unknown> = {}) {
  appendFileSync(`${OUT}/app.jsonl`, JSON.stringify({ t: new Date().toISOString(), kind, ...data }) + '\n')
}

// ---------------------------------------------------------------- the local model

type ChatRes = { choices: Array<{ message: { content: string } }> }
export async function llamaChat(opts: Record<string, unknown>): Promise<ChatRes> {
  const { model: _m, stream: _s, ...body } = opts
  const t0 = Date.now()
  const r = await fetch(`${LLM}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) throw new Error(`llm ${r.status}: ${(await r.text()).slice(0, 200)}`)
  const j = (await r.json()) as ChatRes
  const msgs = (body.messages as Array<{ role: string; content: string }>) ?? []
  log('llm', { ms: Date.now() - t0, schema: !!body.response_format, last: String(msgs[msgs.length - 1]?.content ?? '').slice(0, 160), out: j.choices?.[0]?.message?.content?.slice(0, 300) })
  return j
}

export async function askModel(p: Prompt): Promise<unknown> {
  const res = await llamaChat({
    messages: [
      { role: 'system', content: p.system },
      { role: 'user', content: p.user },
    ],
    max_tokens: p.maxTokens,
    temperature: p.temperature ?? 0.4,
    ...(p.schema ? { response_format: { type: 'json_schema', json_schema: { name: 'answer', schema: p.schema } } } : {}),
    chat_template_kwargs: { enable_thinking: false },
    thinking_budget_tokens: 0,
  })
  const text = res.choices?.[0]?.message?.content ?? ''
  return p.schema ? parseModelJson(text) : text
}

// ---------------------------------------------------------------- the Forta Chat tab (the app's site window)

type WS = import('ws').WebSocket
class TabEngine {
  private ws?: WS
  private seq = 0
  private pending = new Map<number, (m: { result?: { result?: { value?: unknown }; exceptionDetails?: unknown }; error?: { message: string } }) => void>()

  async open(url: string): Promise<{ id: string; loaded: boolean }> {
    const host = new URL(url).host
    const tabs = (await (await fetch(`${CDP}/json`)).json()) as Array<{ id: string; type: string; url: string; webSocketDebuggerUrl: string }>
    const tab = tabs.find((t) => t.type === 'page' && t.url.includes(host))
    if (!tab) throw new Error(`no ${host} tab in the test browser`)
    const { default: WebSocket } = await import('ws')
    const ws = new WebSocket(tab.webSocketDebuggerUrl.replace(/^ws:\/\/[^/]+/, CDP.replace(/^http/, 'ws')), { maxPayload: 256 * 1024 * 1024 })
    await new Promise<void>((res, rej) => {
      ws.once('open', () => res())
      ws.once('error', rej)
    })
    ws.on('message', (d) => {
      const m = JSON.parse(String(d)) as { id?: number }
      if (m.id !== undefined) this.pending.get(m.id)?.(m as never)
    })
    ws.on('close', () => {
      this.ws = undefined
    })
    this.ws = ws
    log('window.open', { url, tab: tab.id })
    return { id: tab.id, loaded: true }
  }

  async eval(_id: string, js: string, timeoutMs = 15_000): Promise<unknown> {
    if (!this.ws) throw new Error('the window was closed')
    const sent = /const TEXT = (".*")\n/.exec(js)
    if (sent) log('phone.send', { text: JSON.parse(sent[1]) as string })
    const id = ++this.seq
    const m = await new Promise<Parameters<NonNullable<ReturnType<typeof this.pending.get>>>[0]>((res, rej) => {
      const t = setTimeout(() => {
        this.pending.delete(id)
        rej(new Error('eval timed out'))
      }, timeoutMs)
      this.pending.set(id, (x) => {
        clearTimeout(t)
        this.pending.delete(id)
        res(x)
      })
      this.ws!.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: js, returnByValue: true, timeout: timeoutMs } }))
    })
    if (m.error) throw new Error(m.error.message)
    if (m.result?.exceptionDetails) throw new Error(`page script failed: ${JSON.stringify(m.result.exceptionDetails).slice(0, 300)}`)
    return m.result?.result?.value
  }

  async show(_id: string, show: boolean) {
    log('window.show', { show })
  }
  async close() {
    this.ws?.close()
    this.ws = undefined
  }
  keep() {}
  unkeep() {}
  async closeAll() {}
}
export const tabEngine = new TabEngine()

// ---------------------------------------------------------------- the app's chat stores, kept across a restart

type Msg = { id: string; role: string; thread_id: string; content: Array<{ type: string; text: { value: string; annotations: unknown[] } }>; metadata?: Record<string, unknown>; created_at: number }
type Thread = { id: string; title: string; model: unknown; metadata?: Record<string, unknown> }
const state = { threads: {} as Record<string, Thread>, messages: {} as Record<string, Msg[]>, loaded: {} as Record<string, boolean> }
const STATE = `${OUT}/state.json`

export function saveState() {
  const ls: Record<string, string> = {}
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!
    ls[k] = localStorage.getItem(k)!
  }
  writeFileSync(STATE, JSON.stringify({ localStorage: ls, threads: state.threads, messages: state.messages }, null, 1))
}

/** A second run: the app after a restart (its settings and chats saved, nothing loaded until asked for). */
export function loadState(opts: { dropThread?: boolean } = {}) {
  if (!existsSync(STATE)) return false
  const s = JSON.parse(readFileSync(STATE, 'utf8')) as { localStorage: Record<string, string>; threads: Record<string, Thread>; messages: Record<string, Msg[]> }
  for (const [k, v] of Object.entries(s.localStorage)) localStorage.setItem(k, v)
  state.threads = s.threads
  state.messages = s.messages
  if (opts.dropThread) {
    // the person deleted the conversation's chat in the app
    for (const id of Object.keys(state.threads)) delete state.threads[id]
    log('thread.deleted_by_person')
  }
  return true
}

const threadsApi = {
  get threads() {
    return state.threads
  },
  async createThread(model: unknown, title: string) {
    const t: Thread = { id: `th${Date.now().toString(36)}`, title, model, metadata: {} }
    state.threads[t.id] = t
    state.messages[t.id] = []
    state.loaded[t.id] = true
    log('thread.created', { id: t.id, title })
    saveState()
    return t
  },
  updateThread(id: string, patch: Partial<Thread>) {
    if (state.threads[id]) state.threads[id] = { ...state.threads[id], ...patch }
    saveState()
  },
}
export const useThreads = { getState: () => threadsApi, setState: () => undefined, subscribe: () => () => undefined }

const messagesApi = {
  addMessage(m: Msg) {
    ;(state.messages[m.thread_id] ??= []).push(m)
    state.loaded[m.thread_id] = true
    log('thread.message', { thread: m.thread_id, role: m.role, route: m.metadata?.bastywinRemoteRoute, text: m.content[0]?.text.value.slice(0, 600) })
    saveState()
  },
  // after a restart a chat's messages are not loaded until it is opened (as in the app)
  getMessages: (id: string) => (state.loaded[id] ? state.messages[id] ?? [] : []),
  setMessages(id: string, ms: Msg[]) {
    state.messages[id] = ms
    state.loaded[id] = true
    log('thread.loaded', { thread: id, count: ms.length })
  },
}
export const useMessages = { getState: () => messagesApi, setState: () => undefined, subscribe: () => () => undefined }
export const getServiceHub = () => ({ messages: () => ({ fetchMessages: async (id: string) => state.messages[id] ?? [] }) })

const text = (threadId: string, role: string, value: string, metadata: Record<string, unknown> = {}): Msg => ({
  id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
  role,
  thread_id: threadId,
  content: [{ type: 'text', text: { value, annotations: [] } }],
  metadata,
  created_at: Date.now(),
})
export const newUserThreadContent = (threadId: string, value: string) => text(threadId, 'user', value)
export const newAssistantThreadContent = (threadId: string, value: string, metadata: Record<string, unknown> = {}) => text(threadId, 'assistant', value, metadata)

// ---------------------------------------------------------------- speech (the app's whisper, behind the helper)

export function installAudio() {
  class HelperAudioContext {
    async decodeAudioData(buf: ArrayBuffer) {
      const r = await fetch(`${STT}/decode`, { method: 'POST', body: Buffer.from(buf) })
      if (!r.ok) throw new Error(`decode ${r.status}: ${await r.text()}`)
      const pcm = new Float32Array(await r.arrayBuffer())
      log('voice.decoded', { bytes: buf.byteLength, seconds: +(pcm.length / 16000).toFixed(1) })
      return { length: pcm.length, sampleRate: 16000, numberOfChannels: 1, getChannelData: () => pcm }
    }
    async close() {}
  }
  ;(window as unknown as { AudioContext: unknown }).AudioContext = HelperAudioContext
}

export function resample(pcm: Float32Array, rate: number): Float32Array {
  if (rate === 16000) return pcm
  const out = new Float32Array(Math.floor((pcm.length * 16000) / rate))
  for (let i = 0; i < out.length; i++) out[i] = pcm[Math.min(pcm.length - 1, Math.round((i * rate) / 16000))]
  return out
}

export async function transcribe(pcm: Float32Array): Promise<string> {
  const t0 = Date.now()
  const r = await fetch(`${STT}/transcribe`, { method: 'POST', body: Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength) })
  if (!r.ok) throw new Error(`transcribe ${r.status}`)
  const j = (await r.json()) as { text: string; language: string }
  log('voice.heard', { ms: Date.now() - t0, language: j.language, text: j.text })
  return j.text
}

// ---------------------------------------------------------------- searches and lead searches (real pipelines)

export const leadStore = new MemoryStore()
export const localModelId = (m?: string) => m ?? MODEL
const controllers = new Map<string, AbortController>()

function deps(): Deps {
  return {
    llm: withJsonRetry((p: Prompt) => askModel(p)),
    search: async (q, engine) => {
      const r = await fetch(`${WEB}/search?engine=${engine}&q=${encodeURIComponent(q)}`)
      if (!r.ok) throw new Error(await r.text())
      return (await r.json()) as Hit[]
    },
    fetch: async (url) => {
      const r = await fetch(`${WEB}/fetch?url=${encodeURIComponent(url)}`)
      if (!r.ok) throw new Error(await r.text())
      return (await r.json()) as { title: string; content: string }
    },
    engines: ['duckduckgo', 'startpage', 'bing', 'exa'],
    store: leadStore,
    now: () => Date.now(),
    sleep: (ms, signal) =>
      new Promise((resolve) => {
        const t = setTimeout(resolve, ms)
        signal?.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true })
      }),
  }
}

const capped = (h: number) => Math.min(h, TASK_MIN / 60)

async function ended(runId: string, what: string) {
  const r = await leadStore.getRun(runId)
  log(`${what}.ended`, { runId, status: r?.status, leads: r?.stats.leads, note: r?.note, summary: r?.summary?.slice(0, 600) })
}

async function failed(runId: string, e: unknown) {
  const r = await leadStore.getRun(runId)
  if (!r) return
  r.status = 'failed'
  r.note = String(e instanceof Error ? e.message : e)
  await leadStore.putRun(r)
}

export async function addTask(request: { text: string; context?: string; hours: number; stopAt: number }, from?: { threadId?: string; model?: string }): Promise<Run> {
  const run = newRun({ description: request.text.trim(), context: request.context, hours: capped(request.hours), maxLeads: request.stopAt, mode: 'find' }, Date.now())
  run.threadId = from?.threadId
  run.model = localModelId(from?.model)
  await leadStore.putRun(run)
  log('task.added', { runId: run.id, text: request.text, askedHours: request.hours, hours: run.brief.hours, context: request.context?.slice(0, 300) })
  const ac = new AbortController()
  controllers.set(run.id, ac)
  void (async () => {
    const r = new FindRunner(deps(), run.id)
    try {
      await r.plan(ac.signal)
      await r.loop(ac.signal)
      const done = await leadStore.getRun(run.id)
      if (done && !done.summary && done.stats.leads > 0) await r.summarize().catch(() => undefined)
    } catch (e) {
      await failed(run.id, e)
    }
    await ended(run.id, 'task')
  })()
  return run
}

export async function addRun(brief: Brief, from?: { threadId?: string; model?: string }): Promise<Run> {
  const run = newRun({ ...brief, hours: capped(brief.hours) }, Date.now())
  run.threadId = from?.threadId
  run.model = localModelId(from?.model)
  await leadStore.putRun(run)
  log('leads.added', { runId: run.id, description: brief.description, area: brief.area, askedHours: brief.hours, hours: run.brief.hours })
  return run
}

export async function profileRun(runId: string): Promise<Run> {
  try {
    await new LeadRunner(deps(), runId).makeProfile()
  } catch (e) {
    await failed(runId, e)
  }
  const r = (await leadStore.getRun(runId))!
  log('leads.profiled', { runId, status: r.status, profile: JSON.stringify(r.profile ?? {}).slice(0, 400) })
  return r
}

export async function startRun(runId: string): Promise<void> {
  const run = await leadStore.getRun(runId)
  if (!run) return
  log('leads.start', { runId, status: run.status })
  const ac = new AbortController()
  controllers.set(runId, ac)
  void (async () => {
    const r = new LeadRunner(deps(), runId)
    try {
      await r.start()
      await r.loop(ac.signal)
    } catch (e) {
      await failed(runId, e)
    }
    await ended(runId, 'leads')
  })()
}

export async function stopRun(runId: string) {
  controllers.get(runId)?.abort()
  const r = await leadStore.getRun(runId)
  if (r && !['done', 'failed', 'stopped'].includes(r.status)) {
    r.status = 'stopped'
    r.note = 'by_you'
    await leadStore.putRun(r)
  }
  log('run.stopped', { runId })
}

// ---------------------------------------------------------------- stand-ins: Translation model, Survival library

export async function translateTurn(_threadId: string, lines: Array<{ role: string; text: string }>): Promise<string | undefined> {
  const last = [...lines].reverse().find((l) => l.role === 'user')?.text ?? ''
  if (!/translat|перев/i.test(last)) return undefined
  const out = (await askModel({
    system: 'You are a translator. Translate the text the person gives into the language they ask for. Reply with only the translation.',
    user: last,
    maxTokens: 300,
    temperature: 0.2,
  })) as string
  log('translate.standin', { text: last, out })
  return out.trim()
}

const SURVIVAL = [
  'Water: bring clear water to a rolling boil for 1 minute (3 minutes above 2000 m). Cloudy water: let it settle, pour off, filter through cloth, sand and charcoal, then boil. Without fire: solar disinfection — clear PET bottle in full sun for 6 hours (2 days if cloudy); or 2 drops of unscented 5-6% bleach per litre, wait 30 minutes; or iodine/chlorine tablets as directed.',
  'Вода: довести до сильного кипения на 1 минуту (выше 2000 м — 3 минуты). Мутную воду отстоять, слить, процедить через ткань, песок и древесный уголь, затем кипятить. Без огня: солнечная дезинфекция — прозрачная ПЭТ-бутылка на прямом солнце 6 часов (в облачную погоду 2 дня); или 2 капли отбеливателя без запаха (5-6%) на литр, подождать 30 минут; или таблетки для обеззараживания по инструкции.',
  'Fire: tinder (dry grass, birch bark), kindling, then fuel; shelter it from the wind. First aid for a cut: press on it, clean with safe water, cover with a clean cloth.',
]
export async function packContext(ids: string[], question: string): Promise<string | undefined> {
  if (!ids.includes('survival')) return undefined
  log('library.standin', { ids, question })
  return `REFERENCE MATERIAL (from the Survival library):\n${SURVIVAL.map((p, i) => `[${i + 1}] ${p}`).join('\n')}`
}
