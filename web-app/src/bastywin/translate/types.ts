/**
 * The Translation specialist's jobs (owner 12-22): a video or recording in, a transcript with timestamps out, and
 * when asked, its translation as subtitles. Runs on this computer: the sound is decoded by the app, the speech is
 * read by whisper.cpp inside the engine, the translation is written by the local model. Design:
 * docs/TRANSLATION_SPECIALIST.md.
 */

export type MediaStage = 'needs_file' | 'download' | 'speech_model' | 'audio' | 'transcribe' | 'translate' | 'done'
export type MediaStatus = 'working' | 'paused' | 'stopped' | 'done' | 'failed' | 'needs_file' | 'needs_tools'

export type GlossaryEntry = { term: string; translation: string }

export type MediaJob = {
  id: string
  threadId: string
  createdAt: number
  status: MediaStatus
  stage: MediaStage
  note?: string
  /**
   * The file chosen or named in the chat, or downloaded from a link (`url`; `downloaded` = its file name in the
   * media folder, removed once the transcript is done). `path` is empty until a link is downloaded.
   */
  source?: { path: string; name: string; url?: string; downloaded?: string }
  /** The decoded sound: a file name in the app's media folder. */
  audioFile?: string
  seconds?: number
  /** Whisper language code asked for ("el", "ro"), or "auto". */
  language: string
  detected?: string
  /** Language to translate into, in English ("Russian"); none = a transcript only. */
  target?: string
  glossary: GlossaryEntry[]
  /** Pieces of the sound (in samples) the speech model reads one at a time; resumable. */
  chunks: Array<{ start: number; end: number; done: boolean }>
  segments: number
  translated: number
  /** Speech reading speed so far, for the time left: audio seconds read and milliseconds it took. */
  asrAudio?: number
  asrMs?: number
  model?: string
  /** The translation model that translated the lines (TranslateGemma), when one did. */
  translator?: string
}

export type Segment = {
  /** `${jobId}|${idx}`, idx in time order (chunk * 100000 + n). */
  id: string
  jobId: string
  idx: number
  /** Milliseconds from the start of the recording. */
  t0: number
  t1: number
  text: string
  translation?: string
  problems?: string[]
}

export interface MediaStore {
  getJob(id: string): Promise<MediaJob | undefined>
  putJob(job: MediaJob): Promise<void>
  allJobs(): Promise<MediaJob[]>
  segments(jobId: string): Promise<Segment[]>
  putSegments(segs: Segment[]): Promise<void>
}
