import type { Prompt } from '../agents/leads/prompts'
import { planChunks, SR } from './chunks'
import { batchesOf, checkLine, fixPrompt, langName, linesOf, mtPrompt, oneLine, strictLines, translatePrompt, withGlossary } from './translator'
import type { MediaJob, MediaStore, Segment } from './types'

export type Transcribed = { language: string; segments: Array<{ t0: number; t1: number; text: string }>; ms: number }

export interface MediaDeps {
  store: MediaStore
  /** Makes sure the speech model is on this computer (a one-time download). */
  speechModel: () => Promise<void>
  /** Decodes the file into the media folder; returns its length. */
  extract: (path: string, outName: string) => Promise<{ seconds: number; samples: number }>
  samples: (file: string, start: number, count: number) => Promise<Float32Array>
  transcribe: (pcm: Float32Array, opts: { language: string; prompt?: string; unload?: boolean }) => Promise<Transcribed>
  llm: (p: Prompt, signal?: AbortSignal) => Promise<unknown>
  /**
   * A translation model the person downloaded (TranslateGemma): a raw prompt in, its text out. When there is one,
   * it translates the lines instead of the chat model.
   */
  mt?: { name: string; complete: (prompt: string, maxTokens: number, signal?: AbortSignal) => Promise<string> }
  removeAudio?: (file: string) => Promise<void>
  /** Downloads the sound of a link into the media folder (see core/media/links.rs). */
  fetch?: (url: string, jobId: string) => Promise<{ file: string; path: string; title: string }>
  now: () => number
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>
  /** The person is chatting: the model is theirs first. */
  busy?: () => boolean
  onChange?: (job: MediaJob) => void
}

/**
 * Subtitle credits whisper writes over music or silence (it learned them from subtitled films): "Υπότιτλοι
 * AUTHORWAVE", "Субтитры сделал DimaTorzok", "Subtitles by the Amara.org community". Only short lines that are
 * nothing but such a credit.
 */
const CREDIT = /^(?:υπότιτλοι|υποτιτλισμός|субтитры|редактор субтитров|корректор|subtitles by|subtitled by|transcribed by|sottotitoli|untertitel)(?!\p{L}).{0,48}$|amara\.org/iu
export const isCredit = (text: string) => text.trim().length < 70 && CREDIT.test(text.trim())

/** Errors from core/media/links.rs. */
export const TOOLS_MISSING = 'MEDIA_TOOLS_MISSING'
export const CANCELLED = 'MEDIA_DOWNLOAD_CANCELLED'

export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** Words the speech model should expect: glossary terms, so names come out spelled right. */
export function speechPrompt(job: MediaJob): string | undefined {
  const terms = job.glossary.map((g) => g.term).filter(Boolean)
  return terms.length ? terms.join(', ') : undefined
}

/** Time left in seconds, from the speed so far (undefined until the first piece is done). */
export function timeLeft(job: MediaJob): number | undefined {
  if (job.stage === 'transcribe' && job.asrAudio && job.asrMs) {
    const left = job.chunks.filter((c) => !c.done).reduce((n, c) => n + (c.end - c.start) / SR, 0)
    return (left * job.asrMs) / 1000 / job.asrAudio
  }
  return undefined
}

/**
 * Works a media job from where it stopped: the speech model, the sound, the transcript piece by piece, then the
 * translation batch by batch. Every finished piece and batch is saved at once, so a restart loses nothing done.
 */
export class MediaRunner {
  constructor(
    private deps: MediaDeps,
    private jobId: string
  ) {}

  /**
   * Saves the job; the glossary and a pause or stop belong to the person, so what is stored wins for those (they may
   * change while a piece is being read or a batch translated).
   */
  private async save(next: MediaJob): Promise<MediaJob> {
    const now = await this.deps.store.getJob(next.id)
    const job = now
      ? { ...next, glossary: now.glossary, status: next.status === 'working' && now.status !== 'working' ? now.status : next.status }
      : next
    await this.deps.store.putJob(job)
    this.deps.onChange?.(job)
    return job
  }

  async loop(signal: AbortSignal): Promise<MediaJob | undefined> {
    for (;;) {
      if (signal.aborted) return this.deps.store.getJob(this.jobId)
      let job = await this.deps.store.getJob(this.jobId)
      if (!job || job.status !== 'working') return job
      if (this.deps.busy?.()) {
        await this.deps.sleep(2000, signal)
        continue
      }
      try {
        if (job.stage === 'needs_file' || !job.source) {
          return await this.save({ ...job, status: 'needs_file', stage: 'needs_file' })
        }
        if (job.stage === 'download') {
          if (!job.source.url || !this.deps.fetch) throw new Error('no link to download')
          try {
            const got = await this.deps.fetch(job.source.url, job.id)
            const name = got.title ? `${got.title}${/\.[a-z0-9]{2,4}$/i.test(got.title) ? '' : ` (${hostOf(job.source.url)})`}` : hostOf(job.source.url)
            job = await this.save({ ...job, source: { ...job.source, path: got.path, name, downloaded: got.file }, stage: 'speech_model' })
          } catch (e) {
            if (String(e).includes(TOOLS_MISSING)) return await this.save({ ...job, status: 'needs_tools' })
            if (String(e).includes(CANCELLED)) return this.deps.store.getJob(this.jobId)
            throw e
          }
          continue
        }
        if (job.stage === 'speech_model') {
          await this.deps.speechModel()
          job = await this.save({ ...job, stage: 'audio' })
          continue
        }
        if (job.stage === 'audio') {
          const audioFile = `${job.id}.f32`
          const info = await this.deps.extract(job.source.path, audioFile)
          const chunks = await planChunks(info.samples, (s, n) => this.deps.samples(audioFile, s, n))
          job = await this.save({ ...job, audioFile, seconds: info.seconds, chunks, stage: 'transcribe' })
          continue
        }
        if (job.stage === 'transcribe') {
          const i = job.chunks.findIndex((c) => !c.done)
          if (i < 0) {
            if (job.audioFile) await this.deps.removeAudio?.(job.audioFile).catch(() => undefined)
            if (job.source.downloaded) await this.deps.removeAudio?.(job.source.downloaded).catch(() => undefined)
            job = await this.save({ ...job, stage: job.target ? 'translate' : 'done', status: job.target ? 'working' : 'done' })
            continue
          }
          const c = job.chunks[i]
          const pcm = await this.deps.samples(job.audioFile!, c.start, c.end - c.start)
          const last = job.chunks.filter((x) => !x.done).length === 1
          const r = await this.deps.transcribe(pcm, { language: job.language, prompt: speechPrompt(job), unload: last })
          const offset = (c.start / SR) * 1000
          const segs: Segment[] = r.segments
            .filter((s) => s.text.trim() && !isCredit(s.text))
            .map((s, n) => ({ id: `${job!.id}|${i * 100000 + n}`, jobId: job!.id, idx: i * 100000 + n, t0: Math.round(offset + s.t0), t1: Math.round(offset + s.t1), text: s.text.trim() }))
          await this.deps.store.putSegments(segs)
          const chunks = job.chunks.map((x, k) => (k === i ? { ...x, done: true } : x))
          job = await this.save({
            ...job,
            chunks,
            detected: job.detected ?? r.language,
            segments: job.segments + segs.length,
            asrAudio: (job.asrAudio ?? 0) + pcm.length / SR,
            asrMs: (job.asrMs ?? 0) + r.ms,
          })
          continue
        }
        if (job.stage === 'translate') {
          job = await this.translateNext(job, signal)
          continue
        }
        return await this.save({ ...job, status: 'done', stage: 'done' })
      } catch (e) {
        if (signal.aborted) return this.deps.store.getJob(this.jobId)
        return await this.save({ ...job, status: 'failed', note: String(e).replace(/^Error:\s*/, '').slice(0, 300) })
      }
    }
  }

  /**
   * One model request; a reply with no usable line (empty, cut off, broken) is asked once more, warmer and with
   * more room. Undefined when both fail.
   */
  private async ask(prompt: Prompt, signal: AbortSignal, usable: (raw: unknown) => boolean): Promise<unknown> {
    for (const p of [prompt, { ...prompt, temperature: 0.6, maxTokens: Math.round(prompt.maxTokens * 1.5) }]) {
      try {
        const raw = await this.deps.llm(p, signal)
        if (usable(raw)) return raw
      } catch (e) {
        if (signal.aborted) throw e
      }
    }
    return undefined
  }

  /** Translates the next batch of lines that have no translation yet. */
  private async translateNext(job: MediaJob, signal: AbortSignal): Promise<MediaJob> {
    const all = (await this.deps.store.segments(job.id)).sort((a, b) => a.idx - b.idx)
    const firstOpen = all.findIndex((s) => s.translation === undefined)
    if (firstOpen < 0) return this.save({ ...job, status: 'done', stage: 'done', translated: all.length })
    // the open lines from there (a glossary change can reopen lines in the middle of a finished translation)
    const open: Segment[] = []
    for (const s of all.slice(firstOpen)) {
      if (s.translation !== undefined) break
      open.push(s)
    }
    if (this.deps.mt) return this.translateWithModel(job, all, open, signal)
    let batch = batchesOf(open)[0]
    const previous = all
      .slice(Math.max(0, firstOpen - 3), firstOpen)
      .map((s) => ({ text: s.text, translation: s.translation ?? '' }))
    const ctx = { source: job.detected ?? (job.language === 'auto' ? undefined : job.language), target: job.target!, glossary: job.glossary, previous }
    // no usable answer: a smaller batch, down to one line (that line then shows its problem and the job goes on)
    const usable = (n: number) => (raw: unknown) => linesOf(raw, n).some(Boolean)
    let prompt = translatePrompt(batch, ctx)
    let raw = await this.ask(prompt, signal, usable(batch.length))
    while (raw === undefined && batch.length > 1) {
      batch = batch.slice(0, Math.ceil(batch.length / 2))
      prompt = translatePrompt(batch, ctx)
      raw = await this.ask(prompt, signal, usable(batch.length))
    }
    let got = linesOf(raw, batch.length)
    let problems = batch.map((s, i) => checkLine(s.text, got[i], job.target!, job.glossary))
    if (problems.some((p) => p.length)) {
      const again = linesOf(await this.ask(fixPrompt(prompt, batch, got, problems), signal, usable(batch.length)), batch.length)
      const p2 = batch.map((s, i) => checkLine(s.text, again[i], job.target!, job.glossary))
      // keep, line by line, whichever version has fewer problems
      got = got.map((g, i) => (again[i] && p2[i].length < problems[i].length ? again[i] : g))
      problems = batch.map((s, i) => checkLine(s.text, got[i], job.target!, job.glossary))
    }
    await this.deps.store.putSegments(batch.map((s, i) => ({ ...s, translation: got[i], problems: problems[i].length ? problems[i] : undefined })))
    const translated = all.filter((s) => s.translation !== undefined).length + batch.length
    return this.save({ ...job, translated, note: undefined })
  }

  /**
   * The same with a translation model: 8 lines at a time as one numbered text (some context, few joined lines);
   * lines it did not give back one for one, and lines with a problem, are translated again one at a time, and per
   * line the version with fewer problems is kept.
   */
  private async translateWithModel(job: MediaJob, all: Segment[], open: Segment[], signal: AbortSignal): Promise<MediaJob> {
    const mt = this.deps.mt!
    const batch = batchesOf(open, 900, 8)[0]
    const source = job.detected ?? (job.language === 'auto' ? 'en' : job.language)
    const target = job.target!
    const src = batch.map((s) => withGlossary(s.text, job.glossary))
    const room = (text: string) => Math.min(2000, 60 + Math.round(text.length * 1.2))
    const one = async (i: number) => {
      try {
        return oneLine(await mt.complete(mtPrompt(src[i], source, target), room(src[i]), signal), src[i])
      } catch (e) {
        if (signal.aborted) throw e
        return ''
      }
    }
    const text = src.map((t, i) => `${i + 1}. ${t}`).join('\n')
    let got: string[] | undefined
    try {
      got = strictLines(await mt.complete(mtPrompt(text, source, target), room(text), signal), batch.length)
    } catch (e) {
      if (signal.aborted) throw e
    }
    if (!got) {
      got = []
      for (let i = 0; i < batch.length; i++) got.push(await one(i))
    }
    const check = (i: number, line: string) => checkLine(batch[i].text, line, target, job.glossary)
    const problems = got.map((g, i) => check(i, g))
    for (let i = 0; i < batch.length; i++) {
      if (!problems[i].length) continue
      const again = await one(i)
      const p2 = check(i, again)
      if (again && p2.length < problems[i].length) {
        got[i] = again
        problems[i] = p2
      }
    }
    await this.deps.store.putSegments(batch.map((s, i) => ({ ...s, translation: got![i], problems: problems[i].length ? problems[i] : undefined })))
    const translated = all.filter((s) => s.translation !== undefined).length + batch.length
    return this.save({ ...job, translated, translator: mt.name, note: undefined })
  }
}

export const describe = (job: MediaJob) => `${job.source?.name ?? 'a recording'} (${langName(job.detected ?? job.language)}${job.target ? ` -> ${job.target}` : ''})`
