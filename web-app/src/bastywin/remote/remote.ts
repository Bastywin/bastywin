/**
 * Control Bastywin from Forta Chat (preferred, owner 12-27 in the Claude chat) or the Bastyon chat (owner 12-27, 11:19 CET: "set up a separate Bastyon account ... log in
 * with that browser so that Bastywin can read messages ... I can start controlling my Bastywin through the
 * messages, assuming the computer is open").
 *
 * The person makes a second Bastyon account for this computer and signs in to Bastyon web with it once, in a
 * Bastywin site window (direct, its own login kept in the window's profile). Bastywin keeps that window open
 * off-screen and every few seconds reads the 1:1 chat with the person's own address (and nobody else's).
 *
 * One assistant (owner 12-27, 13:34 CET): a text or voice message (heard by the local speech model) goes into one
 * conversation, the "Bastyon" chat in the app, and router.ts picks who answers it (a plain answer, a specialist with
 * its library, Translation, Sales, a Long search); the answer goes back to the Bastyon chat and stays in the
 * conversation, and so do the results of searches when they end, so follow-ups keep their context. "status" and
 * "stop" work too.
 *
 * Nothing goes through our servers; the key stays in Bastyon web's own page (see bastyonScripts.ts).
 */
import { create } from 'zustand'
import { tauriEngine } from '../browse/tauriEngine'
import { amendTask, askModel, leadStore, localModelId, startRun, stopRun, taskFacts } from '../agents/leads/runtime'
import { askSystem, goingLine, minutesLeftOf, restartAnswer, taskTurn } from '../taskAmend'
import { draftStore, stopDrafts } from '../sales/runtime'
import type { Draft } from '../sales/types'
import { resample, transcribe, voiceModelInstalled } from '../dictation'
import { inForeground } from '../foreground'
import { useThreads } from '@/hooks/useThreads'
import { useMessages } from '@/hooks/useMessages'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { getServiceHub } from '@/hooks/useServiceHub'
import { newAssistantThreadContent, newUserThreadContent } from '@/lib/completion'
import { useChatSessions } from '@/stores/chat-session-store'
import { convertThreadMessagesToUIMessages } from '@/lib/messages'
import { computeActivePath } from '@/lib/message-branching'
import type { ThreadMessage } from '@janhq/core'
import { REFERS_BACK, chatAnswer, chooseRoute, respond } from './converse'
import { recall } from './memory'
import { forPhone, withoutAppLabels, type ChatLine, type Route } from './router'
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
import { FORTA_URL, fortaLeaveScript, fortaPairScript, fortaPollScript, fortaSendScript, fortaSignupScript, fortaTypingScript, type SignupAction } from './fortaScripts'
import { PAIR_MS, PAIR_TRIES, addressOfMatrixId, checkPair, newPairCode, pairCodeIn, pairLink, pairReply, sameCode, type PairCode, type PairRefusal } from './pairing'
import { PHONE_DRAFTS, draftText, durationOf, isRu, jobsAbout, leftText, minutesLeft, readCommand, say, shortText, skippedText, stopChoice, type RemoteCommand } from './commands'

const KEY = 'bw-remote'
const POLL_MS = 12_000
/** While a conversation is going (a message in the last few minutes) the chat is read more often: a spoken exchange
 * should not wait 12 s for each turn. */
const POLL_FAST_MS = 3_000
const FAST_FOR_MS = 180_000
/** A finished task whose summary is still being written gets this long before the results go without it. */
const SUMMARY_WAIT_MS = 120_000
/** Bastyon shows long messages fine, but a phone screen does not: longer answers go in parts. */
const PART = 3500

/** drafts: messages to found leads being written (sent: how many of them went to the phone already). */
type RemoteRun = { runId: string; text: string; ru: boolean; kind?: 'search' | 'leads' | 'drafts'; started?: boolean; reported?: boolean; endedSeenAt?: number; sent?: number }
/** threadId: the conversation in the app; route: who answered the previous message (a short follow-up stays there). */
/** The messenger the computer's account is signed in to: Forta Chat (preferred) or Bastyon web; same network. */
export type RemoteService = 'forta' | 'bastyon'
/** pairedCode: the QR code the person's phone was connected with (pairing.ts); the same text again is answered "ok". */
/** A change to a phone search that waits for "start over" or "continue" (asked when the search still had time). */
type PendingChange = { runId: string; request: string; at: number; hours: number; left: number }
type Saved = { enabled: boolean; owner: string; since: number; runs: RemoteRun[]; threadId?: string; route?: Route; service: RemoteService; pairedCode?: string; change?: PendingChange }

const SERVICE: Record<RemoteService, { url: string; poll: typeof fortaPollScript; send: typeof fortaSendScript; typing?: typeof fortaTypingScript; title: string }> = {
  forta: { url: FORTA_URL, poll: fortaPollScript, send: fortaSendScript, typing: fortaTypingScript, title: 'Forta Chat' },
  bastyon: { url: BASTYON_URL, poll: pollScript, send: sendScript, title: 'Bastyon' },
}
export const serviceTitle = (s: RemoteService) => SERVICE[s].title

export function loadRemote(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Saved>
    return {
      enabled: !!s.enabled, owner: s.owner ?? '', since: s.since ?? 0, runs: s.runs ?? [], threadId: s.threadId, route: s.route,
      service: s.service === 'bastyon' ? 'bastyon' : 'forta', pairedCode: s.pairedCode, change: s.change,
    }
  } catch {
    return { enabled: false, owner: '', since: 0, runs: [], service: 'forta' }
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
  /** The QR code on screen for "connect my phone": what it holds and until when (pairing.ts). */
  pair?: { link: string; until: number }
  /** A phone that sent the code on screen, waiting for Allow or Refuse; `replaces`: the address answered until now. */
  pairAsk?: { address: string; name: string; replaces?: string }
  /**
   * "Connect my phone" under way (connectPhone): Forta opening, the computer's account being made, its captcha
   * (`img`, an SVG picture; `retry`: the last answer was wrong or the coins were refused), or the network registering it.
   */
  /** The phone answered from now on, as the last pairing set it (the card follows it). */
  paired?: string
  setup?: { step: 'opening' | 'working' | 'captcha' | 'registering' | 'error'; img?: string; retry?: 'wrong' | 'coins'; error?: string }
}

export const useRemote = create<RemoteState>(() => ({ status: 'off', handled: 0, windowShown: false }))

let windowId: string | undefined
let timer: ReturnType<typeof setTimeout> | undefined
let lastMessageAt = 0
/** The running poll loop; a loop from before a stop and start ends by itself. */
let loopGen = 0
let ticking = false
/** The code on screen while the person connects a phone, the time the QR was opened, and the phone waiting for Allow. */
let pair: PairCode | undefined
let pairSince = 0
let asking: { address: string; name: string; sender: string; room: string; joined: boolean; ts: number; code: string } | undefined
/** Pairing texts the chat's listener answered already: a QR opened within the minute it looks back does not answer
 * them again (12-31 joint test: the phone's repeat of its code, answered "ok", would have been read as a wrong code). */
const pairAnswered = new Set<string>()
/** "Connect my phone" is under way, and whether the account's creation was started in the window already. */
let connecting = false
let signupStarted = false
const ruApp = () => useGeneralSetting.getState().currentLanguage === 'ru'
/** The person's Matrix id (their chat with the computer is never left), or '' when no phone is connected. */
const ownerId = () => {
  const o = loadRemote().owner
  return o ? matrixIdOf(o) : ''
}

async function ensureWindow(): Promise<string> {
  if (windowId) return windowId
  useRemote.setState({ status: 'opening' })
  const r = await tauriEngine().open(SERVICE[loadRemote().service].url, 'direct')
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
  const gen = ++loopGen
  const loop = async () => {
    await tick()
    // stopped meanwhile (disableRemote cleared the timer), or stopped and started again
    if (!timer || gen !== loopGen) return
    timer = setTimeout(() => void loop(), pair || connecting || Date.now() - lastMessageAt < FAST_FOR_MS ? POLL_FAST_MS : POLL_MS)
  }
  timer = setTimeout(() => void loop(), 0)
}

/** Chooses the messenger; the window of the other one closes (its sign-in stays in its own profile). */
export async function setRemoteService(service: RemoteService) {
  if (loadRemote().service === service) return
  const id = windowId
  windowId = undefined
  if (id) {
    tauriEngine().unkeep(id)
    await tauriEngine().close(id).catch(() => undefined)
  }
  save({ service })
  useRemote.setState({ status: 'off', windowShown: false, room: undefined, me: undefined })
}

/** Turns it on for the person's address; only messages written after this moment count. */
export function enableRemote(owner: string) {
  save({ enabled: true, owner: owner.trim(), since: Date.now() })
  startRemote()
}

export async function disableRemote() {
  save({ enabled: false })
  if (timer) clearTimeout(timer)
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
  await tauriEngine().show(id, show, SERVICE[loadRemote().service].title)
  useRemote.setState({ windowShown: show })
  if (!timer) startRemote()
}

async function tick() {
  if (ticking) return
  ticking = true
  try {
    const s = loadRemote()
    const id = await ensureWindow()
    const raw = await tauriEngine().eval(id, SERVICE[s.service].poll(s.owner ? matrixIdOf(s.owner) : '', s.since), 15_000)
    const r = parsePageResult<PollResult>(raw)
    useRemote.setState({ status: r.status, me: r.me || undefined, room: r.room, error: undefined })
    if (s.enabled && s.owner) {
      for (const item of r.out) await handle(item)
      await reportEnded()
    }
    if (connecting && s.service === 'forta') await connectTick(id, r.status, r.me)
    if (pair && s.service === 'forta' && r.status === 'ready') await pairTick(id)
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
  // a pairing text in the person's chat: no request. While a QR code is shown the pairing round reads it; otherwise
  // it is the phone asking again after Allow (its answer lost) or an old code
  if (item.kind === 'text' && pairCodeIn(item.text) !== undefined) {
    if (pair) return
    const code = pairCodeIn(item.text)!
    const again = loadRemote().pairedCode
    pairAnswered.add(item.id)
    return send(again && sameCode(again, code) ? pairReply.ok(ruApp()) : pairReply.no('expired', ruApp()))
  }
  useRemote.setState((st) => ({ handled: st.handled + 1 }))
  lastMessageAt = Date.now()
  // the person waits for this answer: background jobs hold their next step until it is sent (foreground.ts), and the
  // phone shows "typing…" meanwhile
  return inForeground(() => whileTyping(() => answer(item)))
}

/** "typing…" in the person's chat while `work` runs (Forta Chat), renewed before its 20 s run out, off at the end. */
async function whileTyping<T>(work: () => Promise<T>): Promise<T> {
  const s = loadRemote()
  const script = SERVICE[s.service].typing
  const id = windowId
  if (!script || !s.owner || !id) return work()
  const owner = matrixIdOf(s.owner)
  const set = (on: boolean) => tauriEngine().eval(id, script(owner, on), 5_000).catch(() => undefined)
  void set(true)
  const timer = setInterval(() => void set(true), 15_000)
  try {
    return await work()
  } finally {
    clearInterval(timer)
    void set(false)
  }
}

async function answer(item: Extract<PageItem, { kind: 'text' | 'audio' | 'too_big' | 'audio_failed' }>) {
  if (item.kind === 'too_big') return send(say.tooBig(useGeneralSetting.getState().currentLanguage === 'ru'))
  // the chat page could not fetch or decrypt it, twice: the person hears so instead of waiting for nothing
  if (item.kind === 'audio_failed') {
    console.warn('[bastywin] remote voice:', item.text)
    return send(say.voiceFailed(useGeneralSetting.getState().currentLanguage === 'ru'))
  }
  if (item.kind === 'text') {
    const cmd = readCommand(item.text)
    if (cmd) await run(cmd, isRu(item.text), item.text)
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
  if (cmd) await run(cmd, isRu(text), text)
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

async function run(cmd: RemoteCommand, ru: boolean, said: string) {
  if (cmd.kind === 'help') return send(say.help(ru))
  const s = loadRemote()
  if (cmd.kind === 'status') {
    const lines: string[] = []
    // results already sent: shown when asked about, unless a job it names is still going (12-30 phone run 7: the
    // ticket search stopped an hour ago was listed next to the one waiting now, with the same words)
    const sent: string[] = []
    // «как там поиск билетов?»: the jobs it names, also one whose results were sent in the last hour
    const asked = !!cmd.about
    for (const r of jobsAbout(s.runs.slice(-10), cmd.about)) {
      if (r.kind === 'drafts') {
        const job = await draftStore.getJob(r.runId).catch(() => undefined)
        if (job && !r.reported) lines.push(`• ${ru ? 'сообщения клиентам' : 'messages to leads'} — ${statusWord(job.status === 'writing' || job.status === 'waiting' ? 'running' : job.status, ru)}, ${ru ? `написано ${job.written}` : `${job.written} written`}`)
        continue
      }
      const run = await leadStore.getRun(r.runId)
      if (!run) continue
      const st = run.status
      const ended = ['done', 'stopped', 'failed'].includes(st)
      // a finished search whose results were already sent is not news any more, unless they ask about it
      if (ended && r.reported && !(asked && Date.now() - (r.endedSeenAt ?? run.deadline ?? run.createdAt) < 3600_000)) continue
      const left = minutesLeft(run, Date.now())
      const into = ended && r.reported ? sent : lines
      into.push(
        `• ${shortText(r.text)} — ${statusWord(st === 'paused' && run.waiting ? 'waiting' : st, ru)}` +
          (ru ? `, найдено ${run.stats.leads}` : `, ${run.stats.leads} found`) +
          (left ? `, ${leftText(left, ru)}` : '') +
          (ended && r.reported ? (ru ? ', результаты — выше в этом чате' : ', results are above in this chat') : '')
      )
    }
    const all = lines.length ? lines : sent
    return send(all.length ? all.join('\n') : say.nothing(ru))
  }
  if (cmd.kind === 'stop') {
    const active: typeof s.runs = []
    for (const r of s.runs) {
      if (r.kind === 'drafts') {
        const job = await draftStore.getJob(r.runId).catch(() => undefined)
        if (job && ['writing', 'waiting', 'paused'].includes(job.status)) active.push(r)
        continue
      }
      const run = await leadStore.getRun(r.runId)
      if (run && ['profiling', 'running', 'paused', 'scheduled', 'review'].includes(run.status)) active.push(r)
    }
    if (!active.length) return send(say.nothing(ru))
    // «останови поиск билетов»: only the jobs it names; when it names none of them, none (a guess could stop the
    // search they wanted to keep)
    const chosen = cmd.about ? stopChoice(active, cmd.about) : active
    if (!chosen.length) return send(say.noneNamed(active.map((r) => shortText(r.text)), ru))
    for (const r of chosen) await (r.kind === 'drafts' ? stopDrafts(r.runId) : stopRun(r.runId))
    return send(cmd.about ? say.stoppedNamed(chosen.map((r) => shortText(r.text)), ru) : say.stopped(chosen.length, ru))
  }
  await converse(said, ru)
}

/**
 * One turn of the conversation: the message joins the "Bastyon" chat in the app, the router picks who answers, the
 * answer joins the chat and goes back to the phone; a search or a lead search it started is reported when it ends.
 */
async function converse(said: string, ru: boolean) {
  try {
    const threadId = await conversation()
    const model = localModelId()
    addToChat(newUserThreadContent(threadId, said.trim()))
    const lines = transcript(threadId)
    // a search from the phone that is going or ended in the last hour: a message that changes it starts it again with
    // the request in full, a question about it is answered from what it found (owner 2027-01-01: "through the audio")
    if (await changeAnswered(said, threadId, ru)) return
    if (await aboutSearch(said, threadId, lines, model, ru)) return
    // a long conversation: earlier turns the message is about go with it (memory.ts)
    const earlier = recall(lines)
    const previous = loadRemote().route
    // a client search from this chat: "write to the first one found" goes to its leads (router.ts writesToLeads)
    const leadsFound = loadRemote().runs.some((r) => r.kind === 'leads')
    const route = await chooseRoute(lines, previous, model, earlier, leadsFound)
    const previousSearch = [...loadRemote().runs].reverse().find((r) => r.kind === 'search')?.text
    const turn = await respond(route, lines, threadId, model, await jobsState(), earlier, previous, previousSearch)
    // the app's own labels a small model wrote back («TRANSLATION TARGET: English») are no part of the answer
    const reply = newAssistantThreadContent(threadId, withoutAppLabels(turn.text))
    addToChat({ ...reply, metadata: { ...(reply.metadata ?? {}), bastywinRemoteRoute: route } })
    // a continued search keeps its full request: «статус» names it, and the next «то же, но…» builds on it
    const runs = turn.runs.map((r) => ({ runId: r.id, text: (r.kind === 'search' && turn.request ? turn.request : said).trim().slice(0, 200), ru, kind: r.kind }))
    // a search from the phone that is working now waits while the new one runs
    const working = runs.some((r) => r.kind !== 'drafts') ? await workingSearch() : undefined
    save({ route, runs: [...loadRemote().runs, ...runs].slice(-30) })
    const phone = forPhone(turn.text)
    const queue = working ? `\n\n${say.oneAtATime(shortText(working), ru)}` : ''
    // a search that continues the one before is said in full, as it is searched: a wrong guess is seen at once
    if (route === 'search') await send(say.started((turn.request ?? said).trim().slice(0, 160), turn.hours ?? 1, ru, Boolean(durationOf(said).shorter)) + queue)
    else if (runs.some((r) => r.kind === 'leads')) await send(say.leadsStarted(ru) + queue)
    // the app's reply points at its card, which a phone does not have
    else if (runs.some((r) => r.kind === 'drafts')) {
      // how many they asked for: «первому» is one message, not "the first 3"
      const job = await draftStore.getJob(runs.find((r) => r.kind === 'drafts')!.runId).catch(() => undefined)
      await send(say.draftsStarted(PHONE_DRAFTS, ru, job?.settings.count ?? 0))
    }
    else await send(runs.length ? `${phone}\n\n${say.willReport(ru)}` : phone || say.noAnswer(ru))
  } catch (e) {
    await send(say.failed(String((e as Error)?.message ?? e).slice(0, 200), ru))
  }
}

/** The last search from the phone, while it goes or in the hour after it ended. */
async function recentSearch(): Promise<{ r: RemoteRun; text: string; hours: number; shops: boolean; left?: number } | undefined> {
  const r = [...loadRemote().runs].reverse().find((x) => x.kind === 'search')
  if (!r) return undefined
  const run = await leadStore.getRun(r.runId).catch(() => undefined)
  if (!run) return undefined
  const ended = ['done', 'stopped', 'failed'].includes(run.status)
  if (ended && Date.now() - (r.endedSeenAt ?? run.deadline ?? run.createdAt) > 3600_000) return undefined
  return { r, text: run.brief.description, hours: run.brief.hours, shops: Boolean(run.brief.shops), left: minutesLeftOf(run) }
}

/** The search changed: the old one stops (its results are not sent), the new one starts and is said back in full. */
async function changeSearch(runId: string, request: string, keepTime: boolean, threadId: string, ru: boolean) {
  const next = await amendTask(runId, request, keepTime)
  const hours = next.brief.hours
  const reply = newAssistantThreadContent(threadId, `${say.changed(request, hours, ru)}\n\n\`\`\`bastywin-leads\n${next.id}\n\`\`\``)
  addToChat({ ...reply, metadata: { ...(reply.metadata ?? {}), bastywinRemoteRoute: 'search' } })
  const runs = loadRemote().runs.map((x) => (x.runId === runId ? { ...x, reported: true } : x))
  save({ route: 'search', change: undefined, runs: [...runs, { runId: next.id, text: request.slice(0, 200), ru, kind: 'search' as const }].slice(-30) })
  await send(say.changed(request.slice(0, 160), hours, ru))
}

/**
 * The answer to "start over or continue?": the change is made as chosen, or left. Any other message (or one more than
 * 15 minutes later) drops the question and is handled as usual.
 */
async function changeAnswered(said: string, threadId: string, ru: boolean): Promise<boolean> {
  const c = loadRemote().change
  if (!c) return false
  save({ change: undefined })
  const how = Date.now() - c.at < 15 * 60_000 ? restartAnswer(said) : undefined
  if (!how) return false
  if (how === 'no') {
    const text = say.changeKept(ru)
    addToChat(newAssistantThreadContent(threadId, text))
    await send(text)
    return true
  }
  await changeSearch(c.runId, c.request, how === 'keep', threadId, ru)
  return true
}

/**
 * A message about the recent phone search: a change starts it again with the request in full (the old one stops,
 * its results are not sent), a question is answered from what it found. false: the message is about something else.
 */
async function aboutSearch(said: string, threadId: string, lines: ChatLine[], model: string | undefined, ru: boolean): Promise<boolean> {
  // «этот же поезд, но на субботу» is one more search, with the one train the answer named (converse.ts fullSearch)
  if (REFERS_BACK.test(said)) return false
  const recent = await recentSearch()
  if (!recent) return false
  const turn = await taskTurn(recent.text, said, (p) => askModel(p, model))
  if (turn.kind === 'change' && !recent.shops) {
    // the search still has time: asked first, start over or keep the time left; an ended one starts again
    if (recent.left) {
      save({ change: { runId: recent.r.runId, request: turn.request, at: Date.now(), hours: recent.hours, left: recent.left } })
      const text = say.askRestart(turn.request.slice(0, 160), recent.hours, recent.left, ru)
      addToChat(newAssistantThreadContent(threadId, text))
      await send(text)
      return true
    }
    await changeSearch(recent.r.runId, turn.request, false, threadId, ru)
    return true
  }
  if (turn.kind !== 'ask') return false
  const facts = await taskFacts(recent.r.runId)
  if (!facts) return false
  const answer = (await chatAnswer(askSystem(facts, said), lines.slice(-4), model, undefined, [], { languageLine: false })).trim()
  if (!answer) return false
  const run = await leadStore.getRun(recent.r.runId).catch(() => undefined)
  const going = run ? goingLine(run, answer, ru ? 'ru' : 'en') : ''
  const text = going ? `${answer}\n\n${going}` : answer
  const reply = newAssistantThreadContent(threadId, withoutAppLabels(text))
  addToChat({ ...reply, metadata: { ...(reply.metadata ?? {}), bastywinRemoteRoute: 'search' } })
  await send(forPhone(text) || say.noAnswer(ru))
  return true
}

/** What the person asked for in the phone search working now (one search uses the model at a time), if any. */
async function workingSearch(): Promise<string | undefined> {
  for (const r of [...loadRemote().runs].reverse()) {
    if (r.kind === 'drafts' || r.reported) continue
    const run = await leadStore.getRun(r.runId).catch(() => undefined)
    if (run?.status === 'running') return r.text
  }
  return undefined
}

/** The jobs started from the phone that are still going or ended in the last hour, for the answers (in English). */
async function jobsState(): Promise<string | undefined> {
  const lines: string[] = []
  for (const r of loadRemote().runs.slice(-10)) {
    const run = await leadStore.getRun(r.runId)
    if (!run) continue
    const ended = ['done', 'stopped', 'failed'].includes(run.status)
    if (ended && Date.now() - (r.endedSeenAt ?? run.deadline ?? run.createdAt) > 3600_000) continue
    const left = !ended && run.deadline ? Math.max(1, Math.round((run.deadline - Date.now()) / 60_000)) : undefined
    const what = r.kind === 'leads' ? 'customer search' : 'web search'
    lines.push(
      `- ${what} "${r.text.slice(0, 120)}": ${run.status}` +
        (run.status === 'review' || run.status === 'profiling' ? ' (working out who to look for; starts by itself)' : '') +
        (run.status === 'paused' && run.waiting ? ' (waiting while another search runs; goes on by itself after it)' : '') +
        `, ${run.stats.leads} found so far` +
        (left ? `, about ${left} min left` : '') +
        (ended ? (r.reported ? ', results were sent in this chat' : ', results are being sent') : '')
    )
  }
  return lines.length ? lines.join('\n') : undefined
}

/** The conversation's chat in the app: made once, made again when the person deleted it. */
async function conversation(): Promise<string> {
  const s = loadRemote()
  const threads = useThreads.getState()
  if (s.threadId && threads.threads[s.threadId]) {
    if (!useMessages.getState().getMessages(s.threadId).length) {
      // after a restart the chat's messages are loaded only when it is opened: the router needs them now
      const saved = await getServiceHub().messages().fetchMessages(s.threadId).catch(() => [])
      if (saved.length) useMessages.getState().setMessages(s.threadId, saved)
    }
    return s.threadId
  }
  const model = localModelId()
  if (!model) throw new Error('no local model is installed')
  // named after the messenger in use (it was always "Bastyon", also for Forta Chat)
  const thread = await threads.createThread({ id: model, provider: 'llamacpp' }, SERVICE[s.service].title, undefined)
  threads.updateThread(thread.id, { metadata: { ...(thread.metadata ?? {}), bastywin: { remote: true } } })
  save({ threadId: thread.id, route: undefined })
  return thread.id
}

/**
 * A message joins the phone's chat in the app, and the chat shows it now when it is open (12-31 MP3 voice test: the
 * page shows a chat session filled from the saved messages once, so the phone's turns were saved but not shown until
 * Bastywin restarted). A session that is answering in the app itself is left alone; it is shown on its next fill.
 */
function addToChat(message: ThreadMessage) {
  useMessages.getState().addMessage(message)
  const session = useChatSessions.getState().sessions[message.thread_id]
  if (!session || session.isStreaming) return
  const root = (useThreads.getState().threads[message.thread_id]?.metadata as Record<string, unknown> | undefined)?.activeRootId as string | undefined
  session.chat.messages = convertThreadMessagesToUIMessages(computeActivePath(useMessages.getState().getMessages(message.thread_id), root))
}

/** The conversation as lines (text only), oldest first. */
function transcript(threadId: string): ChatLine[] {
  return useMessages
    .getState()
    .getMessages(threadId)
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => {
      const route = m.role === 'assistant' ? (m.metadata as { bastywinRemoteRoute?: unknown } | undefined)?.bastywinRemoteRoute : undefined
      return {
        role: m.role as 'user' | 'assistant',
        text: forPhone((m.content ?? []).map((c) => c?.text?.value ?? '').join('').trim()),
        ...(typeof route === 'string' ? { route } : {}),
      }
    })
    .filter((l) => l.text)
}

function statusWord(st: string, ru: boolean): string {
  const w: Record<string, [string, string]> = {
    profiling: ['планирую', 'planning'],
    review: ['ждёт проверки', 'waiting for review'],
    running: ['идёт', 'running'],
    scheduled: ['по расписанию', 'scheduled'],
    paused: ['на паузе', 'paused'],
    // paused only while another search has the model: goes on by itself after it (agents/leads/turns.ts)
    waiting: ['ждёт очереди, продолжится после текущей', 'waiting its turn, goes on after the current one'],
    done: ['готово', 'done'],
    stopped: ['остановлена', 'stopped'],
    failed: ['не получилось', 'failed'],
  }
  return (w[st] ?? [st, st])[ru ? 0 : 1]
}

/** Sends the results of tasks from the chat that ended since the last look. */
async function reportEnded() {
  const s = loadRemote()
  let changed = false
  for (const r of s.runs) {
    if (r.reported) continue
    if (r.kind === 'drafts') {
      if (await reportDrafts(r)) changed = true
      continue
    }
    const run = await leadStore.getRun(r.runId)
    if (!run) {
      r.reported = true
      changed = true
      continue
    }
    // a lead search waits for the person to check who it will look for; from the phone it starts at once
    if (run.status === 'review' && r.kind === 'leads' && !r.started) {
      r.started = true
      changed = true
      // not awaited: startRun runs the whole search; awaited, no phone message was read until it ended (12-30
      // real-app test: «Как там поиск билетов?» sat unheard for 6+ minutes while the client search worked)
      void startRun(r.runId).catch((e) => console.warn('[bastywin] remote lead search did not start', e))
      continue
    }
    if (!['done', 'stopped', 'failed'].includes(run.status)) continue
    r.endedSeenAt ??= Date.now()
    changed = true
    const waiting = run.status !== 'failed' && !run.summary && run.stats.leads > 0
    if (waiting && Date.now() - r.endedSeenAt < SUMMARY_WAIT_MS) continue
    r.reported = true
    const text = endedText(r, run.status, run.summary, run.note, run.stats.leads)
    // the results join the conversation too, so "and the second one?" has them
    const threadId = loadRemote().threadId
    if (threadId && useThreads.getState().threads[threadId]) addToChat(newAssistantThreadContent(threadId, text))
    await send(text)
  }
  if (changed) save({ runs: s.runs })
}

/** Sends the messages written since the last look (up to PHONE_DRAFTS); true when the run's record changed. */
async function reportDrafts(r: RemoteRun): Promise<boolean> {
  const job = await draftStore.getJob(r.runId).catch(() => undefined)
  if (!job) {
    r.reported = true
    return true
  }
  const drafts = await draftStore.drafts(r.runId).catch(() => [] as Draft[])
  // `sent`: how many of the job's drafts were looked at; a lead not written to is said in one line, never sent as an
  // empty message (12-30 phone run 9: «Сообщение для «Подслушано Пермь»:» with nothing under it)
  const sent = r.sent ?? 0
  const written = (d: Draft) => Boolean(d.body.trim())
  let shown = drafts.slice(0, sent).filter(written).length
  let i = sent
  const threadId = loadRemote().threadId
  for (; i < drafts.length && shown < PHONE_DRAFTS; i++) {
    const d = drafts[i]
    const text = written(d) ? draftText(d, job.signature, r.ru) : skippedText(d, r.ru)
    if (written(d)) shown++
    // in the conversation too: "make the second one shorter" has it
    if (threadId && useThreads.getState().threads[threadId]) addToChat(newAssistantThreadContent(threadId, text))
    await send(text)
  }
  const looked = i > sent
  r.sent = i
  const ended = ['done', 'stopped', 'failed'].includes(job.status)
  if (!ended) return looked
  r.reported = true
  const ru = r.ru
  const total = drafts.filter(written).length
  if (!total) await send(ru ? `Сообщения не написаны${job.note ? `: ${job.note}` : '.'}` : `No messages were written${job.note ? `: ${job.note}` : '.'}`)
  else if (total > shown)
    await send(ru ? `Всего написано сообщений: ${total}. Остальные — в приложении, в чате «${serviceTitle(loadRemote().service)}». Сам я ничего не отправляю.` : `${total} messages written in all. The rest are in the app, in the "${serviceTitle(loadRemote().service)}" chat. I never send anything myself.`)
  return true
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

/** Free names to try for the computer's account (Forta: latin letters, digits, dot, underscore; up to 20). */
export function accountNames(random: () => number = Math.random): string[] {
  const letters = 'abcdefghijkmnpqrstuvwxyz23456789'
  const one = () => Array.from({ length: 6 }, () => letters[Math.floor(random() * letters.length)]).join('')
  return [`bastywin_${one()}`, `bastywin_${one()}`, `bastywin_${one()}`]
}

/**
 * "Connect my phone", the whole way in one press (owner 2027-01-01: "bastywin can create its own account, maybe user
 * enter captcha, then scan qr to connect and that is it. need to radically simplify"): Forta opens in the background;
 * a computer account signed in there is used, otherwise one is made (fortaSignupScript: the person only types the
 * captcha here); once the network has registered it, the QR code goes on screen by itself.
 */
export async function connectPhone() {
  if (loadRemote().service !== 'forta') await setRemoteService('forta')
  connecting = true
  signupStarted = false
  useRemote.setState({ setup: { step: 'opening' } })
  startRemote()
}

/** The captcha's answer, as the person typed it. */
export async function answerCaptcha(text: string) {
  const t = text.trim()
  if (!t || !connecting) return
  useRemote.setState({ setup: { step: 'working' } })
  await signup({ do: 'answer', text: t.slice(0, 40) })
}

/** Another captcha picture. */
export async function newCaptcha() {
  if (!connecting) return
  useRemote.setState({ setup: { step: 'working' } })
  await signup({ do: 'captcha' })
}

/** The person closed it; an account half made stays in Forta's window and is finished next time. */
export function cancelConnect() {
  connecting = false
  useRemote.setState({ setup: undefined })
}

type SignupState = { state: string; img: string; error: string; me: string; pending: boolean; nameTaken: boolean }

async function signup(action: SignupAction): Promise<SignupState | undefined> {
  const id = windowId
  if (!id) return undefined
  const r = parsePageResult<SignupState>(await tauriEngine().eval(id, fortaSignupScript(action), 15_000))
  return r
}

/** One look while connecting: the QR code once the account is ready; otherwise the account's creation, step by step. */
async function connectTick(id: string, status: string, me?: string) {
  if (status === 'ready' && me) {
    connecting = false
    useRemote.setState({ setup: undefined })
    startPairing()
    return
  }
  if (status === 'loading' || status === 'opening' || !windowId || windowId !== id) return
  let r: SignupState | undefined
  if (!signupStarted && status !== 'chat_starting') {
    signupStarted = true
    r = await signup({ do: 'start', names: accountNames(), language: ruApp() ? 'ru' : 'en' })
  } else r = await signup({ do: 'read' })
  if (!r) return
  const setup: RemoteState['setup'] =
    r.state === 'captcha' || r.state === 'captcha_wrong' || r.state === 'funding_failed'
      ? { step: 'captcha', img: r.img, retry: r.state === 'captcha_wrong' ? 'wrong' : r.state === 'funding_failed' ? 'coins' : undefined }
      : r.state === 'registering' || r.state === 'signed_in' || status === 'chat_starting'
        ? { step: 'registering', error: r.nameTaken ? 'name taken' : r.error || undefined }
        : r.state === 'error'
          ? { step: 'error', error: r.error }
          : { step: 'working' }
  // a look while the person types keeps the picture they are reading
  const now = useRemote.getState().setup
  if (now?.step === 'captcha' && setup.step === 'captcha' && now.img === setup.img && now.retry === setup.retry) return
  useRemote.setState({ setup })
}

/**
 * Shows a QR code for "connect my phone" (Forta Chat, the computer's account signed in and its chat running); false
 * when it cannot be shown yet.
 */
export function startPairing(): boolean {
  const st = useRemote.getState()
  if (loadRemote().service !== 'forta' || st.status !== 'ready' || !st.me) return false
  // the server's clock may be a little behind this computer's
  pairSince = Date.now() - 60_000
  asking = undefined
  showCode(undefined)
  startRemote()
  return true
}

function showCode(before: PairCode | undefined) {
  pair = newPairCode(Date.now(), before)
  useRemote.setState({ pair: { link: pairLink(useRemote.getState().me ?? '', pair.code), until: pair.at + PAIR_MS }, pairAsk: undefined })
}

/** A new code on screen (the person asked, or the old one ran out). */
export function renewPairing() {
  if (pair && !asking) showCode(pair)
}

/** The QR code closed: nothing more is joined or read for pairing. */
export function stopPairing() {
  pair = undefined
  asking = undefined
  useRemote.setState({ pair: undefined, pairAsk: undefined })
}

type PairItem = { kind: 'pair'; id: string; ts: number; sender: string; name: string; room: string; joined: boolean; text: string } | { kind: 'error'; text: string }

/** One pairing round: the texts with a code, each checked; a good one waits for Allow on screen. */
async function pairTick(id: string) {
  const r = parsePageResult<{ status: string; out: PairItem[] }>(await tauriEngine().eval(id, fortaPairScript(pairSince), 15_000))
  if (pair && !asking && Date.now() - pair.at > PAIR_MS) showCode(pair)
  for (const item of r.out) {
    if (item.kind !== 'pair') {
      console.warn('[bastywin] pairing:', item.text)
      continue
    }
    if (!pair) return
    const code = pairCodeIn(item.text)
    if (code === undefined || pairAnswered.has(item.id)) continue
    // the connected phone sending its code again while a QR is up (its app restarted): still connected
    const again = loadRemote().pairedCode
    if (item.sender === ownerId() && again && sameCode(again, code)) {
      await sendTo(item.sender, pairReply.ok(ruApp()))
      continue
    }
    // the phone that waits for Allow, asking again
    if (asking && asking.sender === item.sender && sameCode(asking.code, code)) continue
    // received now: a text that took longer than the code's time is told so
    let verdict = checkPair(item.text, pair, Date.now())
    const address = addressOfMatrixId(item.sender)
    if (verdict === 'ok' && !address) verdict = 'wrong'
    if (verdict === 'ok' && address) {
      pair.used = true
      asking = { address, name: item.name, sender: item.sender, room: item.room, joined: item.joined, ts: item.ts, code: code }
      const owner = loadRemote().owner
      // the first phone: the code was on this screen only, just opened by the person, so scanning it is the yes
      // (owner 2027-01-01: "scan qr to connect and that is it"); taking over from a connected phone still asks
      if (!owner) {
        await allowPairing()
        return
      }
      useRemote.setState({ pairAsk: { address, name: item.name, replaces: owner !== address ? owner : undefined } })
      continue
    }
    if (verdict === 'none') continue
    await sendTo(item.sender, pairReply.no(verdict as PairRefusal, ruApp()))
    if (item.joined && item.sender !== ownerId()) await leaveRoom(item.room)
    if (verdict === 'wrong' && ++pair.wrong >= PAIR_TRIES) showCode(pair)
  }
}

/**
 * Allow: the phone's address is the one phone control answers from now on (only its messages after the pairing text
 * count), phone control on, and the phone told it is connected. Returns the address.
 */
export async function allowPairing(): Promise<string | undefined> {
  const a = asking
  if (!a) return undefined
  save({ owner: a.address, enabled: true, since: a.ts + 1, service: 'forta', pairedCode: a.code })
  stopPairing()
  useRemote.setState({ paired: a.address })
  startRemote()
  await sendTo(a.sender, pairReply.ok(ruApp()))
  return a.address
}

/** Refuse: the phone is told so, a room joined for it is left, and a new code goes on screen. */
export async function refusePairing() {
  const a = asking
  if (!a) return
  asking = undefined
  useRemote.setState({ pairAsk: undefined })
  await sendTo(a.sender, pairReply.no('refused', ruApp()))
  if (a.joined && a.sender !== ownerId()) await leaveRoom(a.room)
  if (pair) showCode(pair)
}

/** Disconnect: no phone is answered any more, phone control off. A phone connects again with a new QR code. */
export async function disconnectPhone() {
  save({ owner: '', enabled: false, pairedCode: undefined })
  stopPairing()
  await disableRemote()
}

/** Sends `text` to someone's 1:1 chat with the computer's account (the pairing answers, before they are the owner). */
async function sendTo(sender: string, text: string) {
  const id = windowId
  if (!id) return
  const r = parsePageResult<{ ok: boolean; error?: string }>(await tauriEngine().eval(id, fortaSendScript(sender, text, Math.random().toString(36).slice(2)), 15_000))
  if (!r.ok) useRemote.setState({ error: r.error })
}

async function leaveRoom(room: string) {
  if (windowId) await tauriEngine().eval(windowId, fortaLeaveScript(room), 15_000).catch(() => undefined)
}

async function send(text: string) {
  const s = loadRemote()
  if (!s.owner || !windowId) return
  for (const p of parts(text)) {
    const job = Math.random().toString(36).slice(2)
    const raw = await tauriEngine().eval(windowId, SERVICE[s.service].send(matrixIdOf(s.owner), p, job), 15_000)
    const r = parsePageResult<{ ok: boolean; error?: string }>(raw)
    if (!r.ok) {
      useRemote.setState({ error: r.error })
      return
    }
  }
}
