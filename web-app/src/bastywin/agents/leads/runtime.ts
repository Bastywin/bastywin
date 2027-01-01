import { create } from 'zustand'
import { foregroundBusy } from '../../foreground'
import { invoke } from '@tauri-apps/api/core'
import { webSearch } from '@janhq/tauri-plugin-websearch-api'
import { useAppState } from '@/hooks/useAppState'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useWebSearchConfig, isPrivateSearch, ALL_PRIVATE_ENGINES } from '@/hooks/useWebSearchConfig'
import { LLAMACPP } from '../../chat'
import { localModelFor } from '../../comms'
import { installedChatModels } from '../../chat'
import { torReady } from '../../tor'
import { IdbStore } from './idbStore'
import { LeadRunner, newRun, type Deps } from './pipeline'
import { leadsDigest } from './digest'
import { FindRunner, resultsSoFar } from '../find/pipeline'
import { minutesLeftOf } from '../../taskAmend'
import type { Prompt } from './prompts'
import type { Brief, Hit, Profile, Run } from './types'
import { readPage } from '../../pageRead'
import { autostartAfterTasks } from '@/bastywin/autostart'
import { answerText, formAnswer, isGemma4, parseModelJson, withJsonRetry } from './llmRetry'
import { taskBrowse } from '../../browse/taskBrowse'
import { nextInTurn, pausedForTurn, resumedDeadline } from './turns'

/**
 * Runs Lead Finder searches inside the app: the person's local model, private search through Tor, storage on
 * this computer. One run works at a time (they share the model); a run marked "running" when the app starts
 * again continues by itself. While a run works, closing the window hides it to the tray instead of quitting.
 */

export const leadStore = new IdbStore()

type AgentState = {
  runs: Run[]
  /** The run whose loop is working now. */
  active?: string
  /** Bumped after every change, so open pages re-read leads and the log. */
  tick: number
  error?: string
}

export const useLeadAgent = create<AgentState>(() => ({ runs: [], tick: 0 }))

let controller: AbortController | null = null
let refreshTimer: ReturnType<typeof setInterval> | undefined

/** Re-reads the runs from storage (a chat card asks when its run is not loaded yet). */
export async function refreshRuns() {
  return refresh()
}

async function refresh() {
  const runs = await leadStore.allRuns()
  useLeadAgent.setState((s) => ({ runs, tick: s.tick + 1 }))
}

/** The local model to ask: the given one when it is installed (the chat's own model), else the default local one. */
export function localModelId(preferred?: string): string | undefined {
  if (preferred && installedChatModels().some((m) => m.id === preferred)) return preferred
  return localModelFor('*')?.id
}

/**
 * Asks the local model for a JSON answer in the given form (llama.cpp turns the schema into a grammar). Hidden
 * thinking is off: these are short structured answers, and on a laptop thinking would cost minutes.
 */
export async function askModel(p: Prompt, modelId?: string, signal?: AbortSignal): Promise<unknown> {
  const id = localModelId(modelId)
  if (!id) throw new Error('no_local_model')
  const { EngineManager } = await import('@janhq/core')
  const engine = EngineManager.instance().get(LLAMACPP) as unknown as (Parameters<typeof answerText>[0] & Parameters<typeof formAnswer>[0]) | undefined
  if (!engine) throw new Error('no_local_model')
  const temperature = p.temperature ?? 0.4
  // Gemma 4: the form from the first token, no thinking can start (llmRetry.ts formAnswer); an engine error (a form it
  // cannot read) falls back to the chat request
  if (p.schema && isGemma4(id)) {
    const text = await formAnswer(engine, { model: id, system: p.system, user: p.user, schema: p.schema, maxTokens: p.maxTokens, temperature }, signal).catch((e) => {
      if (signal?.aborted) throw e
      console.warn('[askModel] plain completion failed, asking by chat:', e)
      return undefined
    })
    if (text !== undefined) return parseModelJson(text)
  }
  // the answer itself, never a hidden thinking section that ate every token (llmRetry.ts answerText)
  const text = await answerText(
    engine,
    {
      model: id,
      messages: [
        { role: 'system', content: p.system },
        { role: 'user', content: p.user },
      ],
      max_tokens: p.maxTokens,
      temperature,
      ...(p.schema ? { response_format: { type: 'json_schema', json_schema: { name: 'answer', schema: p.schema } } } : {}),
      chat_template_kwargs: { enable_thinking: false },
      thinking_budget_tokens: 0,
    },
    signal
  )
  if (!p.schema) return text
  return parseModelJson(text)
}

function makeDeps(modelId?: string): Deps {
  const cfg = useWebSearchConfig.getState()
  const priv = isPrivateSearch(cfg.searchProvider)
  const apiKey = cfg.apiKeys[cfg.searchProvider] || undefined
  const endpoint = cfg.endpoints[cfg.searchProvider] || undefined
  const llm = withJsonRetry((p) => askModel(p, modelId))
  const plainRead = async (url: string) => {
    const p = await readPage(url, { apiKey, provider: cfg.searchProvider, endpoint })
    // its links too: a list's entries are given their own pages (find/links.ts)
    return { title: p.title ?? '', content: p.content ?? '', links: p.links }
  }
  // every task opens the pages it found in hidden site windows through Tor (browse/taskBrowse.ts); a site that
  // refuses Tor is asked about now when the person is at the app, else reported blocked and asked about later
  const present = () => typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus()
  const tb = taskBrowse({ deps: async (trace, lang, signal) => (await import('../../browse/app')).appDeps(trace, lang, signal, present()), fetch: plainRead, llm, now: () => Date.now() })
  return {
    browse: tb.browse,
    llm,
    search: async (q, engine): Promise<Hit[]> => {
      const r = await webSearch(q, 10, apiKey, cfg.searchProvider, endpoint, false, priv ? [engine] : undefined)
      return r.map((x) => ({ title: x.title, url: x.url, snippet: x.snippet ?? '' }))
    },
    fetch: plainRead,
    // private search: each chosen engine asked on its own, so every lead shows which engine found it
    engines: priv ? (cfg.searchEngines?.length ? cfg.searchEngines : ALL_PRIVATE_ENGINES) : [cfg.searchProvider],
    // each result marked by what its opened page shows (snippet-only results rank below)
    store: tb.store(leadStore),
    now: () => Date.now(),
    sleep: (ms, signal) =>
      new Promise((resolve) => {
        const t = setTimeout(resolve, ms)
        signal?.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true })
      }),
    busy: () => {
      const s = useAppState.getState()
      return Boolean(s.streamingContent) || Object.keys(s.streamingContents ?? {}).length > 0 || foregroundBusy()
    },
    // buying tasks: the shops themselves, in hidden site windows through Tor (browse/recipes/shops.ts)
    shops: async (q, signal, onStep) => {
      const [{ searchShops }, { appDeps }, { Trace, stepLine }] = await Promise.all([import('../../browse/recipes/shops'), import('../../browse/app'), import('../../browse/trace')])
      const lang = /[а-яё]/i.test(q.text) ? 'ru' : 'en'
      const trace = new Trace()
      if (onStep) trace.onStep((st) => onStep(stepLine(st, lang)))
      // the person is at the app (a task just asked for in the chat, or a check while they work): a site that
      // refuses Tor is asked about now; otherwise it is reported blocked and asked about without waiting
      const present = typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus()
      return searchShops(appDeps(trace, lang, signal, present), q)
    },
  }
}

/** Waits for private search to be ready (starts Tor if needed); other providers need no wait. */
async function webReady(signal: AbortSignal): Promise<void> {
  if (!isPrivateSearch(useWebSearchConfig.getState().searchProvider)) return
  while (!signal.aborted) {
    if (await torReady(() => undefined)) return
    await new Promise((r) => setTimeout(r, 3000))
  }
}

async function keepAppResident(on: boolean) {
  try {
    await invoke('set_close_to_tray', { enabled: on || useGeneralSetting.getState().closeToTray })
  } catch {
    /* not in the desktop app (tests) */
  }
}

/** Creates a run and writes its buyer profile; the person checks it before `startRun`. */
export async function createRun(brief: Brief, from?: { threadId?: string; model?: string }): Promise<Run> {
  const run = await addRun(brief, from)
  return profileRun(run.id)
}

/** Stores a new run (status "profiling") and returns it at once, so a chat card can show it. */
export async function addRun(brief: Brief, from?: { threadId?: string; model?: string }): Promise<Run> {
  const run = newRun(brief, Date.now())
  run.threadId = from?.threadId
  run.model = localModelId(from?.model)
  await leadStore.putRun(run)
  await refresh()
  return run
}

/** Writes the buyer profile of a stored run (waits for private search to be ready first). */
export async function profileRun(runId: string): Promise<Run> {
  const run = (await leadStore.getRun(runId))!
  const ac = new AbortController()
  try {
    await webReady(ac.signal)
    await new LeadRunner(makeDeps(run.model), run.id).makeProfile(ac.signal)
  } catch (e) {
    const r = (await leadStore.getRun(run.id))!
    r.status = 'failed'
    r.note = String(e instanceof Error ? e.message : e)
    await leadStore.putRun(r)
  }
  await refresh()
  return (await leadStore.getRun(run.id))!
}

/** Starts (or continues) a run's work; another working run waits for its turn (turns.ts). */
export async function startRun(runId: string, profile?: Profile): Promise<void> {
  if (useLeadAgent.getState().active && useLeadAgent.getState().active !== runId) {
    await pauseForTurn(useLeadAgent.getState().active!)
  }
  const run = await leadStore.getRun(runId)
  if (!run) return
  if (run.waiting || run.pausedAt) {
    // the time it waited is not taken from its own (turns.ts)
    if (run.status === 'paused') run.deadline = resumedDeadline(run, Date.now())
    delete run.waiting
    delete run.pausedAt
    await leadStore.putRun(run)
  }
  const deps = makeDeps(run.model)
  // a Long search task (brief.mode 'find') shares storage, card and controls, with its own pipeline
  const runner = run.brief.mode === 'find' ? new FindRunner(deps, runId) : new LeadRunner(deps, runId)
  if (runner instanceof LeadRunner && (run.status === 'review' || profile)) await runner.start(profile)
  else if (runner instanceof FindRunner && run.schedule && run.status === 'paused' && !run.deadline) {
    // a daily task paused while it waited: Continue means wait for the next day again
    run.status = 'scheduled'
    await leadStore.putRun(run)
    await refresh()
    return
  } else if (runner instanceof FindRunner && run.schedule && (run.status === 'scheduled' || ((run.status === 'done' || run.status === 'stopped') && !run.deadline))) {
    // the next day's run (by the clock, or "Run now"); after the last day, Continue gives one more day
    if (run.status !== 'scheduled' && run.schedule.done >= run.schedule.days) run.schedule.days = run.schedule.done + 1
    await leadStore.putRun(run)
    await runner.startDay()
  } else if (run.status === 'paused' || run.status === 'done' || run.status === 'stopped') {
    run.status = 'running'
    // a leads search's summary is written again when it ends
    if (runner instanceof LeadRunner) delete run.summary
    await leadStore.putRun(run)
  }
  controller?.abort()
  const ac = new AbortController()
  controller = ac
  useLeadAgent.setState({ active: runId, error: undefined })
  await keepAppResident(true)
  clearInterval(refreshTimer)
  refreshTimer = setInterval(() => void refresh(), 4000)
  await refresh()
  try {
    await webReady(ac.signal)
    await runner.loop(ac.signal)
    if (runner instanceof FindRunner) await afterTask(runner, runId)
    else await leadsSummary(runId)
  } catch (e) {
    useLeadAgent.setState({ error: String(e instanceof Error ? e.message : e) })
  } finally {
    if (controller === ac) {
      controller = null
      clearInterval(refreshTimer)
      useLeadAgent.setState({ active: undefined })
      const daily = await hasDailyTasks()
      await keepAppResident(daily)
      void autostartAfterTasks(daily)
    }
    await refresh()
    // a task that a daily run paused for its turn goes on by itself
    if (interrupted && interrupted.by === runId && !useLeadAgent.getState().active) {
      const id = interrupted.id
      interrupted = undefined
      const r = await leadStore.getRun(id)
      if (r?.status === 'paused') void startRun(id)
    } else if (!useLeadAgent.getState().active) {
      // a run that another one paused when it started goes on now
      const ended = await leadStore.getRun(runId)
      const next = nextInTurn(await leadStore.allRuns(), ended && { id: ended.id, status: ended.status })
      if (next) void startRun(next)
    }
  }
}

/** The run a daily task paused to take its turn: continued when that day's run is over. */
let interrupted: { id: string; by: string } | undefined

async function hasDailyTasks(): Promise<boolean> {
  return (await leadStore.allRuns()).some((r) => r.status === 'scheduled')
}

/**
 * Daily tasks (owner 12-22): every minute, a task whose next run is due starts it. Another working run is paused
 * for that time and continued afterwards. A run missed because the app was closed starts when the app opens.
 */
async function tickSchedules() {
  const now = Date.now()
  const due = (await leadStore.allRuns()).find((r) => r.status === 'scheduled' && r.schedule && r.schedule.nextAt > 0 && r.schedule.nextAt <= now)
  if (!due) return
  const active = useLeadAgent.getState().active
  if (active === due.id) return
  if (active) {
    // only one run uses the model at a time
    const other = await leadStore.getRun(active)
    if (other?.schedule) return
    interrupted = { id: active, by: due.id }
    await pauseRun(active)
  }
  void startRun(due.id)
}

let scheduleTimer: ReturnType<typeof setInterval> | undefined

function watchSchedules() {
  if (scheduleTimer) return
  scheduleTimer = setInterval(() => void tickSchedules().catch(() => undefined), 60_000)
}

async function setStatus(runId: string, status: Run['status'], note?: string) {
  const run = await leadStore.getRun(runId)
  if (!run) return
  run.status = status
  if (note) run.note = note
  if (status === 'paused') run.pausedAt = Date.now()
  await leadStore.putRun(run)
  if (useLeadAgent.getState().active === runId) controller?.abort()
  await refresh()
}

/** Pause: keeps everything, continues later from the same place. */
export const pauseRun = (runId: string) => setStatus(runId, 'paused')

/** Paused because another run takes the model: it goes on by itself when that run is over (turns.ts). */
async function pauseForTurn(runId: string) {
  const run = await leadStore.getRun(runId)
  if (!run) return
  const next = pausedForTurn(run.status)
  if (next) {
    Object.assign(run, next, { pausedAt: Date.now() })
    await leadStore.putRun(run)
  }
  if (useLeadAgent.getState().active === runId) controller?.abort()
  await refresh()
}
/** Stop: "that's enough"; the leads found so far stay. */
export async function stopRun(runId: string) {
  await setStatus(runId, 'stopped', 'by_you')
  // the last daily task stopped: "start with the computer" goes off again
  void hasDailyTasks().then(autostartAfterTasks)
}

/** More time or another lead limit for a run, also while it works or after it finished. */
export async function changeLimits(runId: string, hours: number, maxLeads: number) {
  const run = await leadStore.getRun(runId)
  if (!run) return
  run.brief = { ...run.brief, hours, maxLeads }
  if (run.startedAt) run.deadline = run.startedAt + hours * 3600_000
  await leadStore.putRun(run)
  await refresh()
}

export async function deleteRun(runId: string) {
  if (useLeadAgent.getState().active === runId) controller?.abort()
  await leadStore.deleteRun(runId)
  await refresh()
  void hasDailyTasks().then(autostartAfterTasks)
}

/** At app start: lists runs and continues the one that was working when the app closed. */
export async function resumeAgents(): Promise<void> {
  await refresh()
  watchSchedules()
  if (await hasDailyTasks()) await keepAppResident(true)
  const working = useLeadAgent.getState().runs.find((r) => r.status === 'running')
  // nothing was working when the app closed, but a run waited for its turn: it goes on now
  const waiting = working ? undefined : nextInTurn(useLeadAgent.getState().runs, { id: '', status: 'done' })
  if (working && !useLeadAgent.getState().active) void startRun(working.id)
  else if (waiting && !useLeadAgent.getState().active) void startRun(waiting)
  // a task closed while its plan was being written: plan it again (it starts by itself)
  else {
    const planning = useLeadAgent.getState().runs.find((r) => r.status === 'profiling' && r.brief.mode === 'find')
    if (planning) void planTask(planning.id)
  }
}

/**
 * A Long search task from a chat (owner 12-22: "have a chat and do immediate, but also add a thing where it says
 * create a task and then the duration"): stored at once so the chat card shows it, then planned and started
 * without a review step. The person stops, pauses or changes the time in the card.
 */
export async function addTask(
  request: {
    text: string
    context?: string
    hours: number
    stopAt: number
    daily?: { at: string; days: number; sessionHours: number }
    watch?: boolean
    alertBelow?: number
    /** Buying from the shop list (browsing agent): each run visits the shops themselves. */
    shops?: Run['brief']['shops']
    /** A task changed in its chat: the search this one replaces. */
    amendedFrom?: string
  },
  from?: { threadId?: string; model?: string }
): Promise<Run> {
  const d = request.daily
  const run = newRun(
    {
      description: request.text.trim(),
      context: request.context,
      hours: d ? d.sessionHours : request.hours,
      maxLeads: d ? 0 : request.stopAt,
      mode: 'find',
      watch: request.watch || undefined,
      alertBelow: request.alertBelow && request.alertBelow > 0 ? request.alertBelow : undefined,
      shops: request.shops,
    },
    Date.now()
  )
  run.threadId = from?.threadId
  run.model = localModelId(from?.model)
  if (d) run.schedule = { at: d.at, days: Math.max(1, d.days), sessionHours: d.sessionHours, done: 0, nextAt: 0 }
  if (request.amendedFrom) run.amendedFrom = request.amendedFrom
  await leadStore.putRun(run)
  await refresh()
  watchSchedules()
  void planTask(run.id)
  return run
}

/** A task's search is still going (or waits its turn, or its plan is being written, or it runs every day). */
const GOING = ['profiling', 'running', 'paused', 'scheduled', 'review']

/**
 * A task changed in its own chat (owner 2027-01-01: "one separate chat for the task where it can be amended"): the old
 * search stops, what it found stays in its card, and a new search starts in the same chat with the request written in
 * full and the same limit, days and price alert; over again (its whole time) or for the time the old one had left,
 * as the person chose ("ask the user if the task needs to be restarted").
 */
export async function amendTask(runId: string, request: string, keepTime = false): Promise<Run> {
  const old = await leadStore.getRun(runId)
  if (!old) throw new Error('the task is gone')
  // "keep the time left": the new search gets what the old one had left (a paused one: what it had when it paused)
  const left = keepTime ? minutesLeftOf(old) : undefined
  if (GOING.includes(old.status)) await stopRun(runId)
  const s = old.schedule
  return addTask(
    {
      text: request,
      context: old.brief.context,
      hours: left ? left / 60 : old.brief.hours,
      stopAt: old.brief.maxLeads,
      daily: s ? { at: s.at, days: Math.max(1, s.days - s.done), sessionHours: s.sessionHours } : undefined,
      watch: old.brief.watch,
      alertBelow: old.brief.alertBelow,
      shops: old.brief.shops,
      amendedFrom: old.id,
    },
    { threadId: old.threadId, model: old.model }
  )
}

/** What a task is doing and what it found so far, in English, for a question asked in its chat. */
export async function taskFacts(runId: string): Promise<string | undefined> {
  const run = await leadStore.getRun(runId)
  if (!run) return undefined
  const left = GOING.includes(run.status) && run.deadline ? Math.max(1, Math.round((run.deadline - Date.now()) / 60_000)) : undefined
  const status =
    `Task: "${run.brief.description.slice(0, 300)}". Status: ${run.status}` +
    (run.status === 'paused' && run.waiting ? ' (waiting while another search runs; goes on by itself after it)' : '') +
    (run.status === 'profiling' || run.status === 'review' ? ' (working out what to look for; starts by itself)' : '') +
    `, ${run.stats.leads} found so far, ${run.stats.queries} searches made, ${run.stats.pages} pages read` +
    (left ? `, about ${left} min left.` : '.')
  const results = resultsSoFar(run, await leadStore.leads(runId))
  let facts = results ? `${status}\n\nBest results so far:\n${results}` : status
  // the searches it replaced (changed in its chat): their results are in this chat too, in their cards (01-01
  // real-app test: «кто из найденных пока дешевле всех?» was answered "nothing found yet" while the replaced
  // search's card showed 3 good results)
  let from = run.amendedFrom
  for (let i = 0; from && i < 2; i++) {
    const old = await leadStore.getRun(from)
    if (!old) break
    const found = old.stats.leads > 0 ? resultsSoFar(old, await leadStore.leads(old.id)) : undefined
    if (found)
      facts += `\n\nAn earlier search in this chat, replaced when the task was changed: "${old.brief.description.slice(0, 300)}" (${old.status}, ${old.stats.leads} found). Its best results (they may not meet the changed task):\n${found}`
    from = old.amendedFrom
  }
  return facts
}

/** The latest Long search task started in this chat, if any (a task's own chat, or the phone's conversation). */
export function latestTaskIn(threadId: string): Run | undefined {
  return useLeadAgent
    .getState()
    .runs.filter((r) => r.threadId === threadId && r.brief.mode === 'find')
    .sort((a, b) => b.createdAt - a.createdAt)[0]
}

/** Tasks whose plan is being written now (this app session). */
const planning = new Set<string>()

async function planTask(runId: string): Promise<void> {
  // (real-app run 01-01) the start-up check (resumeAgents, 20 s after the app opens) met a task made in those seconds,
  // still being planned, and planned it again: two plans, two searches, the first thrown away
  if (planning.has(runId)) return
  planning.add(runId)
  const run = (await leadStore.getRun(runId))!
  const ac = new AbortController()
  try {
    await webReady(ac.signal)
    await new FindRunner(makeDeps(run.model), runId).plan(ac.signal)
    // stopped while it was planned: it stays stopped (startRun turns "stopped" into "running": that is Continue)
    if ((await leadStore.getRun(runId))?.status === 'stopped') {
      await refresh()
      return
    }
  } catch (e) {
    const r = (await leadStore.getRun(runId))!
    r.status = 'failed'
    r.note = String(e instanceof Error ? e.message : e)
    await leadStore.putRun(r)
    await refresh()
    return
  } finally {
    planning.delete(runId)
  }
  await startRun(runId)
}

/** A leads search the person stopped: its short summary (a finished one wrote it). */
async function leadsSummary(runId: string) {
  const run = await leadStore.getRun(runId)
  if (!run || run.status !== 'stopped' || run.summary || run.stats.leads === 0) return
  run.summary = leadsDigest(run, await leadStore.leads(runId), /[А-Яа-яЁё]/.test(run.brief.description))
  await leadStore.putRun(run)
  await refresh()
}

/** When a task ends: the short summary if the person stopped it (a finished one has it), and a notification. */
async function afterTask(runner: FindRunner, runId: string) {
  let run = await leadStore.getRun(runId)
  if (!run || (run.status !== 'done' && run.status !== 'stopped' && run.status !== 'scheduled')) return
  if (!run.summary && run.stats.leads > 0 && !run.schedule) {
    await runner.summarize().catch(() => undefined)
    run = (await leadStore.getRun(runId)) ?? run
  }
  await refresh()
  if (run.status === 'done' || run.status === 'scheduled') await notifyTaskDone(run)
}

async function notifyTaskDone(run: Run) {
  try {
    const { isPermissionGranted, requestPermission, sendNotification } = await import('@tauri-apps/plugin-notification')
    if (!(await isPermissionGranted()) && (await requestPermission()) !== 'granted') return
    const ru = /[А-Яа-яЁё]/.test(run.brief.description)
    const item = run.profile?.item ?? run.brief.description.slice(0, 60)
    const s = run.schedule
    // a daily run: the first line of today's summary (what is new or cheaper)
    const first = (run.summary ?? '').split('\n').find((l) => l.trim())?.slice(0, 160)
    // a price watch found an offer below the person's price in this run: that is the news
    const since = s?.sessionStart ?? run.startedAt ?? 0
    const alert = run.alert && run.alert.at >= since ? run.alert : undefined
    sendNotification(
      run.note === 'no_search'
        ? {
            // nothing was searched: no connection (owner 12-23: a ticket task said "completed" at once)
            title: ru ? 'Поиск не отвечал' : 'Web search did not answer',
            body: ru ? `${item}: проверьте подключение к интернету${s && run.status === 'scheduled' ? ', задача попробует снова в следующий раз' : ''}` : `${item}: check the internet connection${s && run.status === 'scheduled' ? '; the task tries again next time' : ''}`,
          }
        : alert
        ? {
            title: ru ? `Дешевле ${run.brief.alertBelow}: ${alert.value}` : `Below ${run.brief.alertBelow}: ${alert.value}`,
            body: `${alert.name} · ${item}`,
          }
        : s
        ? {
            title: ru ? `Ежедневная задача: день ${s.done} из ${s.days}` : `Daily task: day ${s.done} of ${s.days}`,
            body: first || (ru ? `${item}: найдено ${run.stats.leads}` : `${item}: ${run.stats.leads} found`),
          }
        : {
            title: ru ? 'Задача готова' : 'Task finished',
            body: ru ? `${item}: найдено ${run.stats.leads}` : `${item}: ${run.stats.leads} found`,
          }
    )
  } catch {
    /* not in the desktop app, or notifications are off */
  }
}

