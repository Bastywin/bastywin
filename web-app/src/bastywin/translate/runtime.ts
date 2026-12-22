import { create } from 'zustand'
import { invoke } from '@tauri-apps/api/core'
import { EngineManager } from '@janhq/core'
import { useAppState } from '@/hooks/useAppState'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { getServiceHub } from '@/hooks/useServiceHub'
import { askModel } from '../agents/leads/runtime'
import { installedTranslationModel, LLAMACPP } from '../chat'
import { installVoiceModel, voiceModelInstalled, voicePath, VOICE_FILES } from '../dictation'
import { specialistIdsOfThread } from '../retrieval'
import { linksIn } from '../siteReader'
import type { ChatLine } from '../sales/router'
import { asMediaDetails, asTextDetails, asTranslateAction, fileName, looksLikeTextToTranslate, mediaDetailsPrompt, mediaPathIn, mergeGlossary, textDetailsPrompt, textToTranslate, translateActionPrompt } from './router'
import { hostOf, MediaRunner, type Transcribed } from './runner'
import { TRANSLATE_ID } from './specialist'
import { IdbMediaStore } from './store'
import { stamp } from './subtitles'
import { guessCode, langName, LANGS, translateText } from './translator'
import type { MediaJob } from './types'

/** The Translation specialist in the app: jobs, their cards, and what a chat turn starts. */

export const mediaStore = new IdbMediaStore()

type MediaState = {
  jobs: Record<string, MediaJob>
  active?: string
  tick: number
  /** Download progress of a link, per job (percent). */
  fetchPct: Record<string, number>
  /** The video helpers being downloaded: bytes done / total. */
  tools?: { done: number; total: number }
}
export const useMedia = create<MediaState>(() => ({ jobs: {}, tick: 0, fetchPct: {} }))

let listening = false
async function listenOnce() {
  if (listening) return
  listening = true
  const { listen } = await import('@tauri-apps/api/event')
  await listen<{ job: string; percent: number }>('bw-media-fetch', (e) =>
    useMedia.setState((s) => ({ fetchPct: { ...s.fetchPct, [e.payload.job]: e.payload.percent } }))
  )
  await listen<{ done: number; total: number }>('bw-media-tools', (e) => useMedia.setState({ tools: e.payload }))
}

export type ToolsStatus = { ytdlp: boolean; deno: boolean; download_mb: number; supported: boolean }
export const mediaTools = () => invoke<ToolsStatus>('bw_media_tools')

/** The card's "Download the video helper" button: yt-dlp and Deno, then the job goes on. */
export async function installMediaTools(jobId: string): Promise<void> {
  await listenOnce().catch(() => undefined)
  useMedia.setState({ tools: { done: 0, total: 1 } })
  try {
    await invoke<ToolsStatus>('bw_media_tools_install')
  } finally {
    useMedia.setState({ tools: undefined })
  }
  const job = await mediaStore.getJob(jobId)
  if (!job) return
  await mediaStore.putJob({ ...job, status: 'working', stage: 'download', note: undefined })
  void startMedia(jobId)
}

let controller: AbortController | null = null

export async function loadMedia() {
  const jobs = await mediaStore.allJobs()
  useMedia.setState((s) => ({ jobs: Object.fromEntries(jobs.map((j) => [j.id, j])), tick: s.tick + 1 }))
}

export function isTranslateThread(threadId?: string): boolean {
  return specialistIdsOfThread(threadId).includes(TRANSLATE_ID)
}

export const MEDIA_EXTENSIONS = ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'm4a', 'mp3', 'wav', 'ogg', 'oga', 'opus', 'flac', 'aac']

type Engine = {
  transcribeSegments?: (
    pcm: Float32Array,
    opts: { model: string; vad?: string; language?: string; translate?: boolean; prompt?: string; unload?: boolean }
  ) => Promise<Transcribed & { audio_seconds: number }>
}

async function transcribeOnEngine(pcm: Float32Array, opts: { language: string; prompt?: string; unload?: boolean }): Promise<Transcribed> {
  const engine = EngineManager.instance().get('llamacpp') as Engine | undefined
  if (!engine?.transcribeSegments) throw new Error('This version of the engine cannot transcribe long recordings')
  return engine.transcribeSegments(pcm, {
    model: await voicePath(VOICE_FILES[0].name),
    vad: await voicePath(VOICE_FILES[1].name),
    language: opts.language,
    prompt: opts.prompt,
    unload: opts.unload,
  })
}

async function readSamples(file: string, start: number, count: number): Promise<Float32Array> {
  const buf = await invoke<ArrayBuffer>('bw_media_samples', { file, start, count })
  return new Float32Array(buf instanceof ArrayBuffer ? buf : new Uint8Array(buf as unknown as number[]).buffer)
}

/** A raw completion on the engine (translation models take Google's prompt, not a chat). */
async function completeOnEngine(model: string, prompt: string, maxTokens: number, signal?: AbortSignal): Promise<string> {
  const engine = EngineManager.instance().get(LLAMACPP) as unknown as {
    complete(o: Record<string, unknown>, ac?: AbortController): Promise<{ text: string }>
  }
  if (!engine?.complete) throw new Error('no_local_model')
  const ac = new AbortController()
  if (signal?.aborted) ac.abort()
  else signal?.addEventListener('abort', () => ac.abort(), { once: true })
  const r = await engine.complete({ model, prompt, max_tokens: maxTokens, temperature: 0.2, stop: ['<end_of_turn>'] }, ac)
  return r.text
}

const chatBusy = () => {
  const s = useAppState.getState()
  return Boolean(s.streamingContent) || Object.keys(s.streamingContents ?? {}).length > 0
}

/** Starts (or continues) a media job; one works at a time (the computer has one engine). */
export async function startMedia(jobId: string, modelId?: string): Promise<void> {
  const job = await mediaStore.getJob(jobId)
  if (!job || !job.source) return
  if (job.status !== 'working') await mediaStore.putJob({ ...job, status: 'working', note: undefined })
  controller?.abort()
  const ac = new AbortController()
  controller = ac
  useMedia.setState({ active: jobId })
  await listenOnce().catch(() => undefined)
  await loadMedia()
  const tm = installedTranslationModel()
  const runner = new MediaRunner(
    {
      store: mediaStore,
      speechModel: async () => {
        if (!(await voiceModelInstalled())) await installVoiceModel()
      },
      extract: (path, outName) => invoke('bw_media_audio', { input: path, output: outName }),
      samples: readSamples,
      transcribe: transcribeOnEngine,
      llm: (p, signal) => askModel({ ...p }, modelId ?? job.model, signal),
      mt: tm && { name: tm.name, complete: (prompt, maxTokens, signal) => completeOnEngine(tm.id, prompt, maxTokens, signal) },
      removeAudio: (file) => invoke('bw_media_remove', { file }),
      fetch: (url, job) => invoke('bw_media_fetch', { url, job }),
      now: () => Date.now(),
      sleep: (ms, signal) =>
        new Promise((resolve) => {
          const t = setTimeout(resolve, ms)
          signal?.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true })
        }),
      busy: chatBusy,
      onChange: (j) => useMedia.setState((s) => ({ jobs: { ...s.jobs, [j.id]: j }, tick: s.tick + 1 })),
    },
    jobId
  )
  try {
    await runner.loop(ac.signal)
  } finally {
    if (controller === ac) {
      controller = null
      useMedia.setState({ active: undefined })
    }
    await loadMedia()
  }
}

async function setStatus(jobId: string, status: MediaJob['status']) {
  const job = await mediaStore.getJob(jobId)
  if (!job) return
  await mediaStore.putJob({ ...job, status })
  if (job.stage === 'download') await invoke('bw_media_fetch_cancel', { job: jobId }).catch(() => undefined)
  if (useMedia.getState().active === jobId) controller?.abort()
  await loadMedia()
}
export const pauseMedia = (id: string) => setStatus(id, 'paused')
export const stopMedia = (id: string) => setStatus(id, 'stopped')

/** The card's "Choose a file" button. */
export async function chooseMediaFile(jobId: string): Promise<void> {
  const picked = await getServiceHub()
    .dialog()
    .open({ multiple: false, filters: [{ name: 'Video or audio', extensions: MEDIA_EXTENSIONS }] })
  const path = Array.isArray(picked) ? picked[0] : picked
  if (!path) return
  const job = await mediaStore.getJob(jobId)
  if (!job) return
  await mediaStore.putJob({ ...job, source: { path, name: fileName(path) }, status: 'working', stage: 'speech_model', note: undefined })
  void startMedia(jobId)
}

export async function setGlossary(jobId: string, glossary: MediaJob['glossary']) {
  const job = await mediaStore.getJob(jobId)
  if (job) await mediaStore.putJob({ ...job, glossary })
  await loadMedia()
}

/** After a restart: continues the job that was working. */
export async function resumeMedia(): Promise<void> {
  const working = (await mediaStore.allJobs()).find((j) => j.status === 'working' && j.source)
  if (working) void startMedia(working.id)
}

const ru = (t: string) => /[А-Яа-яЁё]/.test(t)

const REPLY = {
  start: { en: 'Started. The work shows below; you can keep chatting.', ru: 'Начал. Ход работы — ниже, можно продолжать разговор.' },
  choose: { en: 'Choose the video or recording in the card below.', ru: 'Выберите видео или запись в карточке ниже.' },
  glossary: {
    en: (terms: string, n: number) => `Noted: ${terms}.${n ? ` Translating the ${n} lines with ${n === 1 ? 'it' : 'them'} again.` : ''}`,
    ru: (terms: string, n: number) => `Запомнил: ${terms}.${n ? ` Перевожу заново строки с ними: ${n}.` : ''}`,
  },
  noJob: {
    en: 'Noted. It will be used for the next video or recording you give me.',
    ru: 'Запомнил. Это пойдёт в следующее видео или запись.',
  },
}

function jobIdsOf(threadId: string): string[] {
  return Object.values(useMedia.getState().jobs)
    .filter((j) => j.threadId === threadId)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((j) => j.id)
}

/**
 * A Translation chat turn: a job when the message asks to transcribe or translate a video or recording (a card in
 * the answer), otherwise undefined and the model answers.
 */
export async function translateTurn(threadId: string, lines: ChatLine[], modelId?: string): Promise<string | undefined> {
  const last = [...lines].reverse().find((l) => l.role === 'user')?.text ?? ''
  const lang = ru(last) ? 'ru' : 'en'
  const state = await translateState(threadId, 400) // the router needs the state, not the whole transcript
  const { action, request } = asTranslateAction(await askModel(translateActionPrompt(lines, state), modelId))
  const appLang = useGeneralSetting.getState().currentLanguage === 'ru' ? 'ru' : 'en'
  if (action === 'translate_text' || (action === 'answer' && looksLikeTextToTranslate(lines, appLang)))
    return textTurn(threadId, lines, lang, request, modelId)
  if (action === 'answer') return undefined
  if (action === 'glossary') return glossaryTurn(threadId, lines, lang, modelId)
  const details = asMediaDetails(await askModel(mediaDetailsPrompt(lines), modelId))
  const path = mediaPathIn(last)
  const link = path ? undefined : linksIn(last, 1)[0]
  const job: MediaJob = {
    id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    threadId,
    createdAt: Date.now(),
    status: path || link ? 'working' : 'needs_file',
    stage: path ? 'speech_model' : link ? 'download' : 'needs_file',
    source: path ? { path, name: fileName(path) } : link ? { path: '', name: hostOf(link), url: link } : undefined,
    language: details.language,
    target: action === 'translate_media' ? (details.target ?? (lang === 'ru' ? 'Russian' : 'English')) : undefined,
    glossary: mergeGlossary(pendingGlossary(threadId), details.glossary),
    chunks: [],
    segments: 0,
    translated: 0,
    model: modelId,
  }
  await mediaStore.putJob(job)
  savePending(threadId, [])
  await loadMedia()
  if (path || link) void startMedia(job.id, modelId)
  const text = path || link ? REPLY.start[lang] : REPLY.choose[lang]
  return `${text}\n\n\`\`\`bastywin-media\n${job.id}\n\`\`\``
}

/**
 * A text written in the chat, translated by the translation model the person downloaded (owner 12-22: "if
 * downloaded, it should translate all"). Without one the chat model answers as before (undefined).
 */
async function textTurn(threadId: string, lines: ChatLine[], lang: 'en' | 'ru', request: string, modelId?: string): Promise<string | undefined> {
  const tm = installedTranslationModel()
  if (!tm) return undefined
  const d = asTextDetails(await askModel(textDetailsPrompt(lines), modelId))
  const text = textToTranslate(lines, d, request)
  if (!text) return undefined
  const source = d.source ?? guessCode(text)
  // the person's language: of their request, or of the app when they only pasted the text
  const me = request ? lang : useGeneralSetting.getState().currentLanguage === 'ru' ? 'ru' : 'en'
  const mine = me === 'ru' ? 'Russian' : 'English'
  // not said (a pasted text alone says nothing, whatever the model guessed): into the person's language, or out of
  // it when the text is already in it
  const target = (request ? d.target : undefined) ?? (LANGS[source] === mine ? (me === 'ru' ? 'English' : 'Russian') : mine)
  if (LANGS[source] === target) return undefined
  const id = jobIdsOf(threadId)[0]
  const glossary = (id ? useMedia.getState().jobs[id]?.glossary : undefined) ?? pendingGlossary(threadId)
  const out = await translateText(text, source, target, glossary, (prompt, maxTokens) => completeOnEngine(tm.id, prompt, maxTokens))
  return out ? `${out}\n\n_${tm.name}_` : undefined
}

const PENDING = 'bw-translate-glossary-v1'
/** Terms given in a chat before its first video, for the job that comes next. */
function pendingGlossary(threadId: string): MediaJob['glossary'] {
  try {
    return (JSON.parse(localStorage.getItem(PENDING) ?? '{}') as Record<string, MediaJob['glossary']>)[threadId] ?? []
  } catch {
    return []
  }
}
function savePending(threadId: string, glossary: MediaJob['glossary']) {
  try {
    const all = JSON.parse(localStorage.getItem(PENDING) ?? '{}') as Record<string, MediaJob['glossary']>
    if (glossary.length) all[threadId] = glossary
    else delete all[threadId]
    localStorage.setItem(PENDING, JSON.stringify(all))
  } catch {
    /* storage full or blocked: the terms are still in the chat */
  }
}

/**
 * "Translate X as Y": the term joins the glossary of the chat's latest job, and its lines already translated that
 * contain the term are translated again.
 */
async function glossaryTurn(threadId: string, lines: ChatLine[], lang: 'en' | 'ru', modelId?: string): Promise<string | undefined> {
  const { glossary } = asMediaDetails(await askModel(mediaDetailsPrompt(lines, true), modelId))
  if (!glossary.length) return undefined
  const terms = glossary.map((g) => `${g.term} = ${g.translation}`).join(', ')
  const id = jobIdsOf(threadId)[0]
  const job = id ? await mediaStore.getJob(id) : undefined
  if (!job) {
    savePending(threadId, mergeGlossary(pendingGlossary(threadId), glossary))
    return REPLY.noJob[lang]
  }
  const reopened = (await mediaStore.segments(job.id))
    .filter((s) => s.translation !== undefined && glossary.some((g) => s.text.toLowerCase().includes(g.term.toLowerCase())))
    .map((s) => ({ ...s, translation: undefined, problems: undefined }))
  await mediaStore.putSegments(reopened)
  const again = reopened.length > 0 && job.target !== undefined && (job.stage === 'done' || job.stage === 'translate')
  await mediaStore.putJob({
    ...job,
    glossary: mergeGlossary(job.glossary, glossary),
    ...(again ? { stage: 'translate' as const, status: 'working' as const, translated: job.translated - reopened.length } : {}),
  })
  await loadMedia()
  if (again && useMedia.getState().active !== job.id) void startMedia(job.id, modelId)
  return `${REPLY.glossary[lang](terms, again ? reopened.length : 0)}\n\n\`\`\`bastywin-media\n${job.id}\n\`\`\``
}

/**
 * What the model is told about this chat's transcripts: the state, and the latest transcript itself (so it can
 * answer "what does the phrase at 02:15 mean"). Kept within a budget a small model can read.
 */
export async function translateState(threadId: string, maxChars = 6000, sayNone = true): Promise<string> {
  if (!Object.keys(useMedia.getState().jobs).length) await loadMedia()
  const ids = jobIdsOf(threadId)
  if (!ids.length) return sayNone ? 'No video or recording has been transcribed in this chat yet.' : ''
  const job = useMedia.getState().jobs[ids[0]]
  const segs = await mediaStore.segments(job.id)
  const what = `${job.source?.name ?? 'a recording'}, spoken ${langName(job.detected ?? job.language)}${job.target ? `, translated into ${job.target}` : ''}`
  const head = `The latest job in this chat (${what}) is ${job.status} at the ${job.stage} step: ${segs.length} lines transcribed${job.target ? `, ${job.translated} translated` : ''}.`
  if (!segs.length) return head
  const lines: string[] = []
  let used = 0
  for (const s of segs) {
    const l = `[${stamp(s.t0)}] ${s.text}${s.translation ? ` => ${s.translation}` : ''}`
    if (used + l.length > maxChars) {
      lines.push('[...]')
      break
    }
    lines.push(l)
    used += l.length
  }
  return `${head}\nTRANSCRIPT:\n${lines.join('\n')}`
}
