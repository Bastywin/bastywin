import { create } from 'zustand'
import { downloads, EngineManager, fs, getJanDataFolderPath, joinPath } from '@janhq/core'
import { BW_SERVER } from './config'
import { PACK_TASK_PREFIX } from './packIds'

/**
 * Bastywin dictation: speak instead of typing, in Russian or English.
 *
 * Everything stays on this computer. The microphone is recorded in the app window only while the user
 * dictates; the recording is handed to the local engine (whisper.cpp inside the llama.cpp worker, loopback
 * only) and turned into text there. Nothing is saved and nothing is sent anywhere. The speech model is
 * downloaded once from our own server, checked by SHA-256.
 */

export const VOICE_FILES = [
  {
    name: 'ggml-large-v3-turbo-q5_0.bin',
    sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2',
    size: 574041195,
  },
  {
    name: 'ggml-silero-v6.2.0.bin',
    sha256: '2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987',
    size: 885098,
  },
] as const

/** Total download, for the one-time consent text. */
export const VOICE_DOWNLOAD_MB = Math.round(VOICE_FILES.reduce((n, f) => n + f.size, 0) / 1e6)

const VOICE_DIR = 'bastywin/voice'
const TASK_ID = `${PACK_TASK_PREFIX}voice`
const SAMPLE_RATE = 16000
/** The engine refuses longer recordings; stop a little before. */
export const MAX_SECONDS = 290

export type DictationStatus = 'idle' | 'downloading' | 'recording' | 'transcribing' | 'error'

type DictationState = {
  status: DictationStatus
  /** 0..1 while downloading */
  progress: number
  /** seconds recorded so far */
  seconds: number
  /** 0..1 input level, for the button's meter */
  level: number
  error?: string
}

export const useDictation = create<DictationState>()(() => ({ status: 'idle', progress: 0, seconds: 0, level: 0 }))

const set = (p: Partial<DictationState>) => useDictation.setState(p)

export async function voicePath(name: string): Promise<string> {
  return joinPath([await getJanDataFolderPath(), VOICE_DIR, name])
}

export async function voiceModelInstalled(): Promise<boolean> {
  for (const f of VOICE_FILES) {
    if (!(await fs.existsSync(await voicePath(f.name)).catch(() => false))) return false
  }
  return true
}

/** Downloads the speech model (once). Resumable; the download manager checks size and SHA-256. */
export async function installVoiceModel(): Promise<void> {
  set({ status: 'downloading', progress: 0, error: undefined })
  const total = VOICE_FILES.reduce((n, f) => n + f.size, 0)
  const unsubscribe = await downloads.onDownloadProgress(TASK_ID, (p: { transferred: number }) =>
    set({ progress: Math.min(1, p.transferred / total) })
  )
  try {
    await downloads.downloadFiles(
      VOICE_FILES.map((f) => ({
        url: `${BW_SERVER}/dl/voice/${f.name}`,
        save_path: `${VOICE_DIR}/${f.name}`,
        sha256: f.sha256,
        size: f.size,
        model_id: TASK_ID,
      })),
      TASK_ID,
      {}
    )
    set({ status: 'idle', progress: 1 })
  } catch (e) {
    set({ status: 'error', error: e instanceof Error ? e.message : String(e) })
    throw e
  } finally {
    unsubscribe()
  }
}

/** Deletes the speech model files (Models page, "Remove"). */
export async function removeVoiceModel(): Promise<void> {
  for (const f of VOICE_FILES) {
    const p = await voicePath(f.name)
    if (await fs.existsSync(p).catch(() => false)) await fs.unlinkSync(p).catch(() => undefined)
  }
  set({ status: 'idle', progress: 0 })
}

export async function cancelVoiceDownload(): Promise<void> {
  await downloads.cancelDownload(TASK_ID).catch(() => undefined)
  set({ status: 'idle', progress: 0 })
}

// ---- recording -------------------------------------------------------------------------------------------

type Recording = {
  stream: MediaStream
  ctx: AudioContext
  node: ScriptProcessorNode
  source: MediaStreamAudioSourceNode
  chunks: Float32Array[]
  rate: number
  timer: ReturnType<typeof setInterval>
  started: number
}

let rec: Recording | null = null

/** Starts recording from the default microphone. */
export async function startRecording(): Promise<void> {
  if (rec) return
  set({ status: 'recording', seconds: 0, level: 0, error: undefined })
  let stream: MediaStream | undefined
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This window has no microphone access')
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
    const { ctx, source } = openAudio(stream)
    // ScriptProcessor rather than an AudioWorklet: it needs no module URL (CSP) and works in every webview.
    const node = ctx.createScriptProcessor(4096, 1, 1)
    const chunks: Float32Array[] = []
    node.onaudioprocess = (ev) => {
      const data = ev.inputBuffer.getChannelData(0)
      chunks.push(new Float32Array(data))
      let peak = 0
      for (let i = 0; i < data.length; i += 16) peak = Math.max(peak, Math.abs(data[i]))
      useDictation.setState({ level: Math.min(1, peak * 1.5) })
    }
    source.connect(node)
    node.connect(ctx.destination)
    if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined)
    const started = Date.now()
    const timer = setInterval(() => {
      const seconds = (Date.now() - started) / 1000
      set({ seconds })
      if (seconds >= MAX_SECONDS) void stopRecording()
    }, 250)
    rec = { stream, ctx, node, source, chunks, rate: ctx.sampleRate, timer, started }
  } catch (e) {
    // Never leave the microphone on after a failure.
    stream?.getTracks().forEach((t) => t.stop())
    set({ status: 'error', error: micError(e) })
    throw e
  }
}

/**
 * A 16 kHz audio graph when the webview can resample the microphone to it, otherwise the device's own rate
 * (resampled in JS when recording stops). Some engines refuse to connect a stream to a context at another rate.
 */
function openAudio(stream: MediaStream): { ctx: AudioContext; source: MediaStreamAudioSourceNode } {
  try {
    const ctx = new AudioContext({ sampleRate: SAMPLE_RATE })
    try {
      return { ctx, source: ctx.createMediaStreamSource(stream) }
    } catch (e) {
      void ctx.close().catch(() => undefined)
      throw e
    }
  } catch {
    const ctx = new AudioContext()
    return { ctx, source: ctx.createMediaStreamSource(stream) }
  }
}

function micError(e: unknown): string {
  const name = (e as { name?: string })?.name
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'mic-denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'mic-missing'
  return e instanceof Error ? e.message : String(e)
}

function release(r: Recording) {
  clearInterval(r.timer)
  r.node.onaudioprocess = null
  try {
    r.source.disconnect()
    r.node.disconnect()
  } catch {
    /* already disconnected */
  }
  r.stream.getTracks().forEach((t) => t.stop())
  void r.ctx.close().catch(() => undefined)
}

/** Stops without transcribing. */
export function cancelRecording(): void {
  if (!rec) return
  release(rec)
  rec = null
  set({ status: 'idle', seconds: 0, level: 0 })
}

/** Linear resampling to 16 kHz (speech has nothing above 8 kHz worth keeping). */
export function resample(input: Float32Array, from: number, to = SAMPLE_RATE): Float32Array {
  if (from === to) return input
  const ratio = from / to
  const n = Math.floor(input.length / ratio)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const x = i * ratio
    const i0 = Math.floor(x)
    const i1 = Math.min(i0 + 1, input.length - 1)
    const t = x - i0
    out[i] = input[i0] * (1 - t) + input[i1] * t
  }
  return out
}

function concat(chunks: Float32Array[]): Float32Array {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0))
  let o = 0
  for (const c of chunks) {
    out.set(c, o)
    o += c.length
  }
  return out
}

type EngineWithTranscribe = {
  transcribe?: (
    pcm: Float32Array,
    opts: { model: string; vad?: string; language?: string }
  ) => Promise<{ text: string; language: string; ms: number }>
}

/** Stops recording and returns the text (empty when nothing was said). */
export async function stopRecording(): Promise<string> {
  if (!rec) return ''
  const r = rec
  rec = null
  release(r)
  const pcm = resample(concat(r.chunks), r.rate)
  set({ status: 'transcribing', level: 0 })
  try {
    const text = await transcribe(pcm)
    set({ status: 'idle', seconds: 0 })
    return text
  } catch (e) {
    set({ status: 'error', error: e instanceof Error ? e.message : String(e) })
    throw e
  }
}

/** Speech to text on the local engine. */
export async function transcribe(pcm: Float32Array, language = 'auto'): Promise<string> {
  if (pcm.length < SAMPLE_RATE * 0.3) return ''
  const engine = EngineManager.instance().get('llamacpp') as EngineWithTranscribe | undefined
  if (!engine?.transcribe) throw new Error('The local engine cannot transcribe')
  const res = await engine.transcribe(pcm, {
    model: await voicePath(VOICE_FILES[0].name),
    vad: await voicePath(VOICE_FILES[1].name),
    language,
  })
  // how long hearing took, the model's load included (12-30 phone test: a 3 s voice note took 175 s after the model
  // had unloaded, 20-50 s while it stayed loaded): only the time, never the words
  console.info(`[bastywin] speech heard: ${(pcm.length / SAMPLE_RATE).toFixed(1)} s of audio in ${res.ms} ms`)
  return res.text.trim()
}

/** Adds dictated text to what is already typed, with one space between. */
export function appendDictation(current: string, dictated: string): string {
  const d = dictated.trim()
  if (!d) return current
  if (!current.trim()) return d
  return /\s$/.test(current) ? current + d : `${current} ${d}`
}
