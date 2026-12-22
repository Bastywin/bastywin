import { describe, expect, it } from 'vitest'
import { closeSync, fstatSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs'
import type { Prompt } from '../agents/leads/prompts'
import { MediaRunner, type MediaDeps, type Transcribed } from './runner'
import { MemoryMediaStore } from './store'
import { toSrt, toTxt } from './subtitles'
import { guessCode, hasPhrase, LANGS, translateText } from './translator'
import { asTextDetails, asTranslateAction, looksLikeTextToTranslate, textDetailsPrompt, textToTranslate, translateActionPrompt } from './router'
import type { MediaJob, Segment } from './types'

/**
 * The Translation specialist against the real engine (whisper.cpp in jan-llama-worker) and a real local model.
 * Skipped unless TR_LIVE=1. TR_ENGINE = worker URL (key "test"), TR_LLM = llama-server, TR_AUDIO = 16 kHz mono f32
 * file as the app decodes it, TR_MODELS = the speech model folder as the worker sees it, TR_TARGETS = languages,
 * TR_GLOSSARY = "term=translation;...", TR_OUT = folder for the SRT files, TR_SEGS = a saved transcript to translate,
 * TR_MT = a translation model id in the engine (TranslateGemma) to translate with instead of TR_LLM.
 */
const live = process.env.TR_LIVE === '1'
const engine = process.env.TR_ENGINE ?? 'http://127.0.0.1:18556'
const llmBase = process.env.TR_LLM ?? 'http://127.0.0.1:18080'
const audio = process.env.TR_AUDIO ?? '/tr/long.f32'
const models = process.env.TR_MODELS ?? '/models'
const targets = (process.env.TR_TARGETS ?? 'Russian').split(',')
const glossary = (process.env.TR_GLOSSARY ?? '')
  .split(';')
  .map((g) => g.split('='))
  .filter((g) => g.length === 2)
  .map(([term, translation]) => ({ term: term.trim(), translation: translation.trim() }))
const out = process.env.TR_OUT

let llmCalls = 0
let llmMs = 0
async function llm(p: Prompt): Promise<unknown> {
  llmCalls++
  const t = Date.now()
  const r = await fetch(`${llmBase}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      messages: [
        { role: 'system', content: p.system },
        { role: 'user', content: p.user },
      ],
      max_tokens: p.maxTokens,
      temperature: p.temperature ?? 0.4,
      ...(p.schema ? { response_format: { type: 'json_schema', json_schema: { name: 'answer', schema: p.schema } } } : {}),
      chat_template_kwargs: { enable_thinking: false },
    }),
  })
  const j = (await r.json()) as { choices: Array<{ message: { content: string }; finish_reason?: string }>; usage?: unknown }
  llmMs += Date.now() - t
  const text = j.choices?.[0]?.message?.content ?? ''
  if (!p.schema) {
    if (!/^\s*\d+\./m.test(text)) console.log(`NO NUMBERED LINES (finish ${j.choices?.[0]?.finish_reason}): ${text.slice(0, 300)}`)
    return text
  }
  try {
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
  } catch (e) {
    console.log(`BAD JSON (finish ${j.choices?.[0]?.finish_reason}, max ${p.maxTokens}, usage ${JSON.stringify(j.usage)}): ${text.slice(0, 300)} ... ${text.slice(-200)}`)
    throw e
  }
}

/** TR_MT = a translation model in the engine (TranslateGemma): a raw completion, as the app sends it. */
const mtModel = process.env.TR_MT
async function mt(prompt: string, maxTokens: number): Promise<string> {
  llmCalls++
  const t = Date.now()
  const r = await fetch(`${engine}/v1/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer test' },
    body: JSON.stringify({ model: mtModel, prompt, max_tokens: maxTokens, temperature: 0.2, stop: ['<end_of_turn>'], cache_prompt: true }),
  })
  const j = (await r.json()) as { choices?: Array<{ text?: string }> }
  llmMs += Date.now() - t
  return j.choices?.[0]?.text ?? ''
}

function readF32(start: number, count: number): Float32Array {
  const fd = openSync(audio, 'r')
  try {
    const buf = Buffer.alloc(count * 4)
    const n = readSync(fd, buf, 0, buf.length, start * 4)
    return new Float32Array(buf.buffer, buf.byteOffset, Math.floor(n / 4)).slice()
  } finally {
    closeSync(fd)
  }
}

let asrCalls: string[] = []
async function transcribe(pcm: Float32Array, o: { language: string; prompt?: string; unload?: boolean }): Promise<Transcribed> {
  const q = [
    ['model', `${models}/ggml-large-v3-turbo-q5_0.bin`],
    ['vad', `${models}/ggml-silero-v6.2.0.bin`],
    ['language', o.language],
    ['segments', '1'],
    ...(o.prompt ? [['prompt', o.prompt]] : []),
    ...(o.unload ? [['unload', '1']] : []),
  ]
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&')
  const r = await fetch(`${engine}/v1/audio/transcriptions?${q}`, {
    method: 'POST',
    headers: { Authorization: 'Bearer test', 'Content-Type': 'application/octet-stream' },
    body: new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength).slice(),
  })
  const j = (await r.json()) as Transcribed & { error?: { message?: string } }
  if (!r.ok) throw new Error(j.error?.message ?? `engine ${r.status}`)
  asrCalls.push(`${(pcm.length / 16000).toFixed(1)} s audio -> ${j.segments.length} lines in ${(j.ms / 1000).toFixed(1)} s${o.unload ? ' (unloaded)' : ''}`)
  return j
}

function deps(store: MemoryMediaStore, onChange?: (j: MediaJob) => void): MediaDeps {
  return {
    store,
    speechModel: async () => undefined,
    extract: async () => {
      const fd = openSync(audio, 'r')
      const samples = fstatSync(fd).size / 4
      closeSync(fd)
      return { seconds: samples / 16000, samples }
    },
    samples: async (_f, s, n) => readF32(s, n),
    transcribe,
    llm: (p) => llm(p),
    ...(mtModel ? { mt: { name: mtModel, complete: mt } } : {}),
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    onChange,
  }
}

const newJob = (id: string, target?: string): MediaJob => ({
  id,
  threadId: 't',
  createdAt: Date.now(),
  status: 'working',
  stage: 'speech_model',
  source: { path: audio, name: 'ert-rodou.f32' },
  language: 'auto',
  target,
  glossary,
  chunks: [],
  segments: 0,
  translated: 0,
})

describe.skipIf(!live)('Translation specialist, live', () => {
  it(
    'transcribes a long Greek recording in pieces, survives a stop, and translates it',
    async () => {
      const store = new MemoryMediaStore()
      const t0 = Date.now()
      await store.putJob(newJob('live1', targets[0]))
      // stop after the first piece, as if the app were closed
      const ac = new AbortController()
      await new MediaRunner(
        deps(store, (j) => {
          if (j.stage === 'transcribe' && j.chunks.filter((c) => c.done).length === 1) ac.abort()
        }),
        'live1'
      ).loop(ac.signal)
      const stopped = (await store.getJob('live1'))!
      console.log(`STOPPED after piece 1 of ${stopped.chunks.length}: ${stopped.segments} lines, detected ${stopped.detected}`)
      expect(stopped.chunks.filter((c) => c.done).length).toBe(1)

      const asrBefore = asrCalls.length
      const job = (await new MediaRunner(deps(store), 'live1').loop(new AbortController().signal))!
      console.log('PIECES:\n' + asrCalls.join('\n'))
      console.log(`after the restart the engine read ${asrCalls.length - asrBefore} pieces (of ${job.chunks.length})`)
      expect(asrCalls.length).toBe(job.chunks.length)
      expect(job.status).toBe('done')
      const segs = await store.segments('live1')
      if (out) writeFileSync(`${out}/segments.json`, JSON.stringify(segs.map(({ t0, t1, text }) => ({ t0, t1, text }))))
      const asrS = segs.length
      console.log(`TOTAL ${((Date.now() - t0) / 1000).toFixed(0)} s for ${job.seconds?.toFixed(0)} s of audio; ${asrS} lines; LLM ${llmCalls} calls, ${(llmMs / 1000).toFixed(0)} s`)
      const flagged = segs.filter((s) => s.problems)
      console.log(`lines with problems left: ${flagged.length}`)
      for (const s of flagged.slice(0, 8)) console.log(`  ! ${s.text} => ${s.translation} [${s.problems!.join('; ')}]`)
      // the cut between pieces keeps time order and no line is lost at the cut
      for (let i = 1; i < segs.length; i++) expect(segs[i].t0).toBeGreaterThanOrEqual(segs[i - 1].t0)
      expect(segs.filter((s) => s.translation).length).toBe(segs.length)
      const srt = toSrt(segs, 'translation')
      console.log('SRT (start):\n' + srt.split('\n\n').slice(0, 14).join('\n\n'))
      console.log('AT THE CUT:\n' + toTxt(segs.filter((s) => Math.abs(s.t0 - job.chunks[0].end / 16) < 15_000), 'both'))
      if (out) {
        writeFileSync(`${out}/live.${targets[0].slice(0, 2).toLowerCase()}.srt`, srt)
        writeFileSync(`${out}/live.bilingual.srt`, toSrt(segs, 'both'))
        writeFileSync(`${out}/live.el.srt`, toSrt(segs, 'source'))
      }

      // the same transcript into the other languages, without reading the sound again
      for (const target of targets.slice(1)) {
        const id = `live-${target}`
        await store.putSegments(segs.map((s) => ({ ...s, id: `${id}|${s.idx}`, jobId: id, translation: undefined, problems: undefined })))
        await store.putJob({ ...job, id, target, status: 'working', stage: 'translate', translated: 0 })
        const calls = asrCalls.length
        const t1 = Date.now()
        await new MediaRunner(deps(store), id).loop(new AbortController().signal)
        expect(asrCalls.length).toBe(calls)
        const s2 = await store.segments(id)
        console.log(`${target}: ${((Date.now() - t1) / 1000).toFixed(0)} s, problems left ${s2.filter((s) => s.problems).length}`)
        console.log(toSrt(s2, 'translation').split('\n\n').slice(0, 8).join('\n\n'))
        if (out) writeFileSync(`${out}/live.${target.slice(0, 2).toLowerCase()}.srt`, toSrt(s2, 'translation'))
      }
    },
    60 * 60_000
  )

  it.skipIf(process.env.TR_SEGS === undefined)(
    'translates a saved transcript',
    async () => {
      const saved = JSON.parse(readFileSync(process.env.TR_SEGS!, 'utf8')) as { segments?: Array<{ t0: number; t1: number; text: string }> } | Array<{ t0: number; t1: number; text: string }>
      const rows = (Array.isArray(saved) ? saved : saved.segments ?? []).filter((r) => r.text.trim())
      const limit = Number(process.env.TR_LINES ?? rows.length)
      for (const target of targets) {
        const store = new MemoryMediaStore()
        const id = `saved-${target}`
        await store.putSegments(rows.slice(0, limit).map((r, i) => ({ id: `${id}|${i}`, jobId: id, idx: i, t0: r.t0, t1: r.t1, text: r.text.trim() })))
        await store.putJob({ ...newJob(id, target), stage: 'translate', detected: 'el', segments: Math.min(limit, rows.length), chunks: [{ start: 0, end: 1, done: true }] })
        const t1 = Date.now()
        const c0 = llmCalls
        const job = (await new MediaRunner(deps(store), id).loop(new AbortController().signal))!
        const segs = await store.segments(id)
        const flagged = segs.filter((s) => s.problems)
        console.log(`${target}: ${job.status} ${job.note ?? ''} in ${((Date.now() - t1) / 1000).toFixed(0)} s, ${llmCalls - c0} model calls, ${segs.length} lines, problems left ${flagged.length}`)
        for (const s of flagged.slice(0, 6)) console.log(`  ! ${s.text} => ${s.translation} [${s.problems!.join('; ')}]`)
        console.log(toTxt(segs.slice(0, 16), 'both'))
        if (out) writeFileSync(`${out}/saved.${target.slice(0, 2).toLowerCase()}.srt`, toSrt(segs, 'translation'))
        expect(job.status).toBe('done')
      }
    },
    60 * 60_000
  )

  it(
    'uses the glossary',
    async () => {
      if (!glossary.length) return
      const g = glossary[0]
      const text = `Στη ${g.term} μίλησαν σήμερα για την ανάπτυξη της Ρόδου.`
      // as a job does it: translation, the code check, one fix naming the term
      const run = async (withGlossary: boolean) => {
        const store = new MemoryMediaStore()
        await store.putSegments([{ id: 'g|0', jobId: 'g', idx: 0, t0: 0, t1: 3000, text }])
        await store.putJob({ ...newJob('g', targets[0]), glossary: withGlossary ? glossary : [], stage: 'translate', detected: 'el', segments: 1, chunks: [{ start: 0, end: 1, done: true }] })
        await new MediaRunner(deps(store), 'g').loop(new AbortController().signal)
        return (await store.segments('g'))[0]
      }
      const plain = await run(false)
      const glossed = await run(true)
      console.log(`WITHOUT glossary: ${plain.translation}\nWITH ${g.term} = ${g.translation}: ${glossed.translation} ${glossed.problems ?? ''}`)
      expect(hasPhrase(glossed.translation ?? '', g.translation)).toBe(true)
    },
    5 * 60_000
  )

  it.skipIf(process.env.TR_TEXT !== '1' || !mtModel)(
    'translates text written in the chat with the translation model',
    async () => {
      type L = { role: 'user' | 'assistant'; text: string }
      const cases: Array<{ lines: L[]; want: 'translate_text' | 'answer'; has?: string }> = [
        { lines: [{ role: 'user', text: 'Переведи на английский: Καλημέρα σας, σήμερα είναι μια όμορφη μέρα στη Ρόδο.' }], want: 'translate_text', has: 'Rhodes' },
        {
          lines: [{ role: 'user', text: 'Η κυβέρνηση ανακοίνωσε νέα μέτρα για τους συνταξιούχους.\n\nΟι αλλαγές θα ισχύσουν από τον Ιανουάριο.' }],
          want: 'translate_text',
          has: 'January',
        },
        {
          lines: [
            { role: 'user', text: 'Как сказать по-гречески «спасибо»?' },
            { role: 'assistant', text: 'По-гречески «спасибо» — «ευχαριστώ» (эфхаристо́).' },
            { role: 'user', text: 'translate your answer into English' },
          ],
          want: 'translate_text',
          has: 'Greek',
        },
        { lines: [{ role: 'user', text: 'Что значит греческое слово «φιλότιμο»?' }], want: 'answer' },
        { lines: [{ role: 'user', text: 'Bună ziua! Vă rog să traduceți în rusă: Mâine plecăm la mare cu toată familia.' }], want: 'translate_text', has: 'мор' },
      ]
      let right = 0
      for (const c of cases) {
        const routed = asTranslateAction(await llm(translateActionPrompt(c.lines, 'No video or recording has been transcribed in this chat yet.')))
        const request = routed.request
        // as the app does it, with its language set to Russian
        const action = routed.action === 'answer' && looksLikeTextToTranslate(c.lines, 'ru') ? 'translate_text' : routed.action
        let out = ''
        if (action === 'translate_text') {
          const d = asTextDetails(await llm(textDetailsPrompt(c.lines)))
          const text = textToTranslate(c.lines, d, request)
          const source = d.source ?? guessCode(text)
          const target = d.target ?? (LANGS[source] === 'Russian' ? 'English' : 'Russian')
          const t = Date.now()
          out = text ? await translateText(text, source, target, [], (p, n) => mt(p, n)) : ''
          console.log(`> ${c.lines[c.lines.length - 1].text}\n  action ${action} (request "${request}") ${JSON.stringify(d)} ${source} -> ${target}\n  TEXT: ${text}\n  OUT (${Date.now() - t} ms): ${out}`)
        } else console.log(`> ${c.lines[c.lines.length - 1].text}\n  action ${action}`)
        if (action === c.want && (!c.has || out.includes(c.has))) right++
      }
      console.log(`right ${right} of ${cases.length}`)
      expect(right).toBeGreaterThanOrEqual(cases.length - 1)
    },
    10 * 60_000
  )
})
