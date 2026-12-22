import { describe, expect, it } from 'vitest'
import type { Prompt } from '../agents/leads/prompts'
import { splitBastywinCards } from '../sales/cardBlocks'
import { PIECE, planChunks, quietestPoint, SR } from './chunks'
import { asMediaDetails, asTextDetails, asTranslateAction, fileName, keyLines, looksLikeTextToTranslate, mediaPathIn, mergeGlossary, textToTranslate } from './router'
import { isCredit, MediaRunner, speechPrompt, timeLeft, type MediaDeps } from './runner'
import { MemoryMediaStore } from './store'
import { clock, cuesOf, stamp, toMd, toSrt, toTxt, toVtt, wrap } from './subtitles'
import { batchesOf, checkLine, guessCode, linesOf, mtPrompt, oneLine, strictLines, textPieces, translatePrompt, translateText, withGlossary } from './translator'
import type { MediaJob, Segment } from './types'

const seg = (n: number, t0: number, t1: number, text: string, translation?: string): Segment => ({
  id: `j|${n}`,
  jobId: 'j',
  idx: n,
  t0,
  t1,
  text,
  translation,
})

/** A tone everywhere except silence at the given second ranges. */
function sound(seconds: number, silent: Array<[number, number]>): Float32Array {
  const pcm = new Float32Array(seconds * SR)
  for (let i = 0; i < pcm.length; i++) {
    const t = i / SR
    pcm[i] = silent.some(([a, b]) => t >= a && t < b) ? 0 : 0.3 * Math.sin(i / 7)
  }
  return pcm
}

describe('cutting a long recording', () => {
  it('finds the quiet moment', () => {
    const pcm = sound(10, [[6, 6.5]])
    const at = quietestPoint(pcm) / SR
    expect(at).toBeGreaterThan(6)
    expect(at).toBeLessThan(6.5)
  })

  it('cuts pieces of at most 285 s at pauses, covering the whole recording', async () => {
    const pcm = sound(700, [[270, 270.6], [540, 540.4]])
    const chunks = await planChunks(pcm.length, async (s, n) => pcm.subarray(s, s + n))
    expect(chunks.length).toBe(3)
    expect(chunks[0].start).toBe(0)
    expect(chunks.at(-1)!.end).toBe(pcm.length)
    for (let i = 1; i < chunks.length; i++) expect(chunks[i].start).toBe(chunks[i - 1].end)
    for (const c of chunks) expect(c.end - c.start).toBeLessThanOrEqual(PIECE)
    expect(chunks[0].end / SR).toBeGreaterThan(270)
    expect(chunks[0].end / SR).toBeLessThan(270.6)
    expect(chunks[1].end / SR).toBeGreaterThan(540)
    expect(chunks[1].end / SR).toBeLessThan(540.4)
  })

  it('keeps a short recording whole', async () => {
    const chunks = await planChunks(60 * SR, async () => new Float32Array(0))
    expect(chunks).toEqual([{ start: 0, end: 60 * SR, done: false }])
  })
})

describe('subtitles', () => {
  it('formats times', () => {
    expect(clock(3_723_456)).toBe('01:02:03,456')
    expect(clock(1500, '.')).toBe('00:00:01.500')
    expect(stamp(135_000)).toBe('02:15')
    expect(stamp(3_735_000)).toBe('1:02:15')
  })

  it('wraps at 42 characters and splits a long line into cues of two lines', () => {
    const text = 'Η κυβέρνηση ανακοίνωσε σήμερα νέα μέτρα για την ενίσχυση των νοικοκυριών και των μικρών επιχειρήσεων σε όλη τη χώρα'
    for (const l of wrap(text)) expect(l.length).toBeLessThanOrEqual(42)
    const cues = cuesOf(10_000, 16_000, text)
    expect(cues.length).toBe(2)
    for (const c of cues) expect(c.lines.length).toBeLessThanOrEqual(2)
    expect(cues[0].t0).toBe(10_000)
    expect(cues[0].t1).toBe(cues[1].t0)
    expect(cues.at(-1)!.t1).toBe(16_000)
  })

  it('writes SRT, bilingual SRT, VTT, TXT and Markdown', () => {
    const segs = [seg(0, 0, 2500, 'Καλημέρα σας.', 'Доброе утро.'), seg(1, 2500, 5000, 'Τι κάνετε;', 'Как дела?')]
    expect(toSrt(segs, 'translation')).toBe('1\n00:00:00,000 --> 00:00:02,500\nДоброе утро.\n\n2\n00:00:02,500 --> 00:00:05,000\nКак дела?\n')
    expect(toSrt(segs, 'both').split('\n').slice(2, 4)).toEqual(['Доброе утро.', 'Καλημέρα σας.'])
    expect(toVtt(segs, 'source')).toMatch(/^WEBVTT\n\n00:00:00\.000 --> 00:00:02\.500\nΚαλημέρα σας\.\n/)
    expect(toTxt(segs, 'translation')).toBe('[00:00] Доброе утро.\n[00:02] Как дела?\n')
    expect(toMd(segs, 'news.mp4', 'both')).toContain('**[00:02]** Τι κάνετε;  \n_Как дела?_')
  })
})

describe('translation checks', () => {
  it('names what is wrong with a line', () => {
    expect(checkLine('Καλημέρα σας', '', 'Russian')).toEqual(['the line is missing'])
    expect(checkLine('Η κυβέρνηση ανακοίνωσε μέτρα', 'Η κυβέρνηση ανακοίνωσε μέτρα', 'Russian')).toContain('it is not translated')
    expect(checkLine('Η κυβέρνηση ανακοίνωσε νέα μέτρα', 'Правительство объявило νέα μέτρα για', 'Russian')).toContain('part of it is not in Russian')
    expect(checkLine('Πήραν 15 ευρώ', 'Они получили 16 евро', 'Russian')).toContain('the numbers differ from the original')
    expect(checkLine('Ναι ναι, εντάξει', 'да да да да да', 'Russian')).toContain('it repeats a word over and over')
    expect(checkLine('Καλημέρα σας, τι κάνετε σήμερα;', 'Доброе утро, как вы сегодня?', 'Russian')).toEqual([])
  })

  it('checks glossary terms, allowing changed endings', () => {
    const g = [{ term: 'ΔΕΘ', translation: 'Салоникская ярмарка' }]
    expect(checkLine('Στη ΔΕΘ μίλησαν σήμερα', 'На ДЕΘ сегодня говорили', 'Russian', g)[0]).toBe('translate "ΔΕΘ" as "Салоникская ярмарка" (glossary)')
    expect(checkLine('Στη ΔΕΘ μίλησαν σήμερα', 'На Салоникской ярмарке сегодня говорили', 'Russian', g)).toEqual([])
    expect(checkLine('Μίλησαν σήμερα', 'Сегодня говорили', 'Russian', g)).toEqual([])
  })

  it('reads thousands written in different ways as one number', () => {
    expect(checkLine('Κόστισε 5.000 ευρώ', 'Это стоило 5 000 евро', 'Russian')).toEqual([])
    expect(checkLine('Costs 2,5 million', 'Стоит 2.5 миллиона', 'Russian')).toEqual([])
    expect(checkLine('Το 2019, 15 άνθρωποι', 'В 2019 году 15 человек', 'Russian')).toEqual([])
  })

  it('puts lines back by number whatever order the model used', () => {
    expect(linesOf({ lines: [{ n: 2, text: 'b' }, { n: 1, text: ' a ' }] }, 3)).toEqual(['a', 'b', ''])
    expect(linesOf({ lines: [{ text: 'x' }, { n: 'bad', text: 'y' }] }, 2)).toEqual(['x', 'y'])
    expect(linesOf(undefined, 2)).toEqual(['', ''])
    // plain answers: numbers, bold numbers, quotes, a wrapped line, a preface and a fence ignored
    expect(linesOf('Here it is:\n```\n1. Доброе утро.\n**2.** «Как дела?»\n3) Это длинная\nстрока.\n```', 3)).toEqual(['Доброе утро.', 'Как дела?', 'Это длинная строка.'])
  })

  it('groups lines into batches the model can handle', () => {
    const segs = Array.from({ length: 60 }, (_, i) => seg(i, i * 1000, i * 1000 + 900, 'λέξη '.repeat(20)))
    const batches = batchesOf(segs)
    expect(batches.flat().length).toBe(60)
    for (const b of batches) {
      expect(b.length).toBeLessThanOrEqual(24)
      expect(b.reduce((n, s) => n + s.text.length, 0)).toBeLessThanOrEqual(1400)
    }
  })

  it('puts the glossary and the lines before into the prompt', () => {
    const p = translatePrompt([seg(0, 0, 1, 'Ο Μητσοτάκης είπε')], {
      source: 'el',
      target: 'Russian',
      glossary: [{ term: 'Μητσοτάκης', translation: 'Мицотакис' }],
      previous: [{ text: 'Καλησπέρα', translation: 'Добрый вечер' }],
    })
    expect(p.system).toContain('from Greek into Russian')
    expect(p.user).toContain('Μητσοτάκης = Мицотакис')
    expect(p.user).toContain('Καλησπέρα\n=> Добрый вечер')
    expect(p.user).toContain('1. Ο Μητσοτάκης είπε')
  })
})

describe('reading the request', () => {
  it('finds file paths but never links', () => {
    expect(mediaPathIn('переведи C:\\Users\\Ivan Petrov\\Videos\\film.mp4 на русский')).toBe('C:\\Users\\Ivan Petrov\\Videos\\film.mp4')
    expect(mediaPathIn('transcribe "D:\\Записи\\Встреча 12.mkv" please')).toBe('D:\\Записи\\Встреча 12.mkv')
    expect(mediaPathIn('subtitles for /home/anna/news.webm')).toBe('/home/anna/news.webm')
    expect(mediaPathIn('see https://example.com/media/clip.mp4')).toBeUndefined()
    expect(mediaPathIn('the file film.mp4')).toBeUndefined()
    expect(fileName('C:\\a\\b c.mp4')).toBe('b c.mp4')
  })

  it('starts a job only with the asking words quoted', () => {
    expect(asTranslateAction({ action: 'transcribe', request: 'transcribe this' }).action).toBe('transcribe')
    expect(asTranslateAction({ action: 'translate_media', request: 'none' }).action).toBe('answer')
    expect(asTranslateAction({ action: 'bogus', request: 'x' }).action).toBe('answer')
  })

  it('reads languages and glossary, never guesses', () => {
    expect(asMediaDetails({ source_language: '0', target_language: 'n/a', glossary: [] })).toEqual({ language: 'auto', target: undefined, glossary: [] })
    const d = asMediaDetails({ source_language: 'EL', target_language: 'Russian', glossary: [{ term: 'ΕΡΤ', translation: 'ЭРТ' }, { term: 'x', translation: '' }] })
    expect(d).toEqual({ language: 'el', target: 'Russian', glossary: [{ term: 'ΕΡΤ', translation: 'ЭРТ' }] })
  })

  it('shows a media card in the answer', () => {
    const parts = splitBastywinCards('Started.\n\n```bastywin-media\nm123abc\n```')
    expect(parts.at(-1)).toEqual({ type: 'card', kind: 'media', id: 'm123abc' })
  })
})

describe('a whole job', () => {
  const job = (over: Partial<MediaJob> = {}): MediaJob => ({
    id: 'j1',
    threadId: 't',
    createdAt: 1,
    status: 'working',
    stage: 'speech_model',
    source: { path: '/v/news.mp4', name: 'news.mp4' },
    language: 'el',
    target: 'Russian',
    glossary: [{ term: 'ΕΡΤ', translation: 'ЭРТ' }],
    chunks: [],
    segments: 0,
    translated: 0,
    ...over,
  })

  function deps(store: MemoryMediaStore, log: string[], opts: { failOnPiece?: number; greekOnce?: boolean } = {}): MediaDeps {
    const pcm = sound(620, [[275, 275.5], [550, 550.3]])
    let pieces = 0
    let greek = opts.greekOnce ?? false
    return {
      store,
      speechModel: async () => void log.push('model'),
      extract: async (_p, out) => (log.push(`extract ${out}`), { seconds: 620, samples: pcm.length }),
      samples: async (_f, s, n) => pcm.subarray(s, s + n),
      transcribe: async (piece, o) => {
        pieces++
        if (pieces === opts.failOnPiece) throw new Error('engine stopped')
        log.push(`asr ${Math.round(piece.length / SR)}s ${o.prompt} unload=${o.unload}`)
        return {
          language: 'el',
          ms: 1000,
          segments: [
            { t0: 0, t1: 4000, text: ` Γραμμή ${pieces}α` },
            { t0: 4000, t1: 9000, text: ' ' },
            { t0: 9000, t1: 12_000, text: ` Γραμμή ${pieces}β` },
          ],
        }
      },
      llm: async (p: Prompt) => {
        const asked = p.user.split('SOME LINES NEED ANOTHER TRY')[0]
        const lines = [...asked.matchAll(/^(\d+)\. Γραμμή (\d)(.)$/gm)].map((m) => ({ n: Number(m[1]), text: `Строка ${m[2]}${m[3] === 'α' ? 'а' : 'б'}` }))
        log.push(`llm ${lines.length}${p.user.includes('ANOTHER TRY') ? ' fix' : ''}`)
        if (greek) {
          greek = false
          return { lines: lines.map((l, i) => (i === 0 ? { ...l, text: 'Γραμμή ένα δύο τρία τέσσερα' } : l)) }
        }
        return { lines }
      },
      removeAudio: async (f) => void log.push(`remove ${f}`),
      now: () => 0,
      sleep: async () => undefined,
    }
  }

  it('transcribes piece by piece, translates, checks and fixes, and keeps the times', async () => {
    const store = new MemoryMediaStore()
    await store.putJob(job())
    const log: string[] = []
    const out = await new MediaRunner(deps(store, log, { greekOnce: true }), 'j1').loop(new AbortController().signal)
    expect(out?.status).toBe('done')
    expect(log.filter((l) => l.startsWith('asr'))).toEqual(['asr 275s ΕΡΤ unload=false', 'asr 275s ΕΡΤ unload=false', 'asr 70s ΕΡΤ unload=true'])
    expect(log).toContain('remove j1.f32')
    expect(log.filter((l) => l.startsWith('llm'))).toEqual(['llm 6', 'llm 6 fix'])
    const segs = await store.segments('j1')
    expect(segs.length).toBe(6) // the empty line is dropped
    expect(segs.map((s) => s.translation)).toEqual(['Строка 1а', 'Строка 1б', 'Строка 2а', 'Строка 2б', 'Строка 3а', 'Строка 3б'])
    expect(segs.every((s) => !s.problems)).toBe(true)
    // the second piece starts where the first was cut, near 275 s
    expect(segs[2].t0).toBeGreaterThan(275_000)
    expect(segs[2].t0).toBeLessThan(276_000)
    expect(out?.detected).toBe('el')
    expect(out?.translated).toBe(6)
  })

  it('continues after a failure without reading a finished piece again', async () => {
    const store = new MemoryMediaStore()
    await store.putJob(job({ target: undefined }))
    const log: string[] = []
    const failed = await new MediaRunner(deps(store, log, { failOnPiece: 2 }), 'j1').loop(new AbortController().signal)
    expect(failed?.status).toBe('failed')
    expect(failed?.note).toBe('engine stopped')
    expect(failed?.chunks.filter((c) => c.done).length).toBe(1)
    expect(timeLeft({ ...failed!, stage: 'transcribe' })).toBeGreaterThan(0)

    await store.putJob({ ...failed!, status: 'working' })
    const log2: string[] = []
    const out = await new MediaRunner(deps(store, log2), 'j1').loop(new AbortController().signal)
    expect(out?.status).toBe('done')
    expect(log2).not.toContain('model')
    expect(log2.filter((l) => l.startsWith('asr')).length).toBe(2)
    expect(log2.some((l) => l.startsWith('llm'))).toBe(false) // a transcript only
    expect((await store.segments('j1')).length).toBe(6)
  })

  it('waits for a file when none was given', async () => {
    const store = new MemoryMediaStore()
    await store.putJob(job({ source: undefined, stage: 'needs_file' }))
    const out = await new MediaRunner(deps(store, []), 'j1').loop(new AbortController().signal)
    expect(out?.status).toBe('needs_file')
  })

  it('drops subtitle credits whisper invents over music, never speech', () => {
    expect(isCredit('Υπότιτλοι AUTHORWAVE')).toBe(true)
    expect(isCredit('Субтитры сделал DimaTorzok')).toBe(true)
    expect(isCredit('Subtitles by the Amara.org community')).toBe(true)
    expect(isCredit('Οι υπότιτλοι της ταινίας ήταν κακοί.')).toBe(false)
    expect(isCredit('Субтитры к этому фильму мы обсуждали весь вечер, и все были недовольны переводом.')).toBe(false)
  })

  it('tells the speech model the glossary terms', () => {
    expect(speechPrompt(job())).toBe('ΕΡΤ')
    expect(speechPrompt(job({ glossary: [] }))).toBeUndefined()
  })
})

describe('changes from the person while a job works', () => {
  const base: MediaJob = {
    id: 'g1', threadId: 't', createdAt: 1, status: 'working', stage: 'translate', source: { path: '/a.mp4', name: 'a.mp4' },
    language: 'el', target: 'Russian', glossary: [], chunks: [{ start: 0, end: 10, done: true }], segments: 4, translated: 0,
  }
  const four = () => [0, 1, 2, 3].map((n) => ({ ...seg(n, n * 1000, n * 1000 + 900, `Γραμμή ${n}α`), id: `g1|${n}`, jobId: 'g1' }))
  const llmDeps = (store: MemoryMediaStore, during?: () => Promise<void>): MediaDeps => ({
    store,
    speechModel: async () => undefined,
    extract: async () => ({ seconds: 0, samples: 0 }),
    samples: async () => new Float32Array(0),
    transcribe: async () => ({ language: 'el', ms: 0, segments: [] }),
    llm: async (p: Prompt) => {
      await during?.()
      const lines = [...p.user.split('SOME LINES')[0].matchAll(/^(\d+)\. Γραμμή (\d)α$/gm)].map((m) => ({ n: Number(m[1]), text: `Строка ${m[2]}` }))
      return { lines }
    },
    now: () => 0,
    sleep: async () => undefined,
  })

  it('keeps a glossary term and a pause given during a batch', async () => {
    const store = new MemoryMediaStore()
    await store.putJob(base)
    await store.putSegments(four())
    let once = true
    const out = await new MediaRunner(
      llmDeps(store, async () => {
        if (!once) return
        once = false
        const j = (await store.getJob('g1'))!
        await store.putJob({ ...j, status: 'paused', glossary: [{ term: 'Γραμμή', translation: 'Линия' }] })
      }),
      'g1'
    ).loop(new AbortController().signal)
    expect(out?.status).toBe('paused')
    expect(out?.glossary).toEqual([{ term: 'Γραμμή', translation: 'Линия' }])
    expect((await store.segments('g1')).every((s) => s.translation)).toBe(true) // the batch itself is kept
  })

  it('translates reopened lines in the middle without redoing the rest', async () => {
    const store = new MemoryMediaStore()
    await store.putJob({ ...base, translated: 3 })
    await store.putSegments(four().map((s, i) => (i === 1 ? s : { ...s, translation: `готово ${i}` })))
    const out = await new MediaRunner(llmDeps(store), 'g1').loop(new AbortController().signal)
    expect(out?.status).toBe('done')
    expect((await store.segments('g1')).map((s) => s.translation)).toEqual(['готово 0', 'Строка 1', 'готово 2', 'готово 3'])
  })

  it('merges glossary terms, the newest translation winning', () => {
    expect(mergeGlossary([{ term: 'ΔΕΘ', translation: 'ДЕТ' }, { term: 'ΕΡΤ', translation: 'ЭРТ' }], [{ term: 'δεθ', translation: 'Салоникская ярмарка' }])).toEqual([
      { term: 'ΕΡΤ', translation: 'ЭРТ' },
      { term: 'δεθ', translation: 'Салоникская ярмарка' },
    ])
    expect(asTranslateAction({ action: 'glossary', request: 'переводи ΔΕΘ как ярмарка' }).action).toBe('glossary')
  })
})

describe('a model that answers badly', () => {
  it('asks again, then in smaller batches, and never stops the job over one line', async () => {
    const store = new MemoryMediaStore()
    const lines = Array.from({ length: 8 }, (_, n) => ({ ...seg(n, n * 1000, n * 1000 + 900, `Γραμμή ${n}α`), id: `b1|${n}`, jobId: 'b1' }))
    await store.putSegments(lines)
    await store.putJob({
      id: 'b1', threadId: 't', createdAt: 1, status: 'working', stage: 'translate', source: { path: '/a.mp4', name: 'a.mp4' },
      language: 'el', target: 'Russian', glossary: [], chunks: [{ start: 0, end: 1, done: true }], segments: 8, translated: 0,
    })
    const sizes: number[] = []
    const out = await new MediaRunner(
      {
        store,
        speechModel: async () => undefined,
        extract: async () => ({ seconds: 0, samples: 0 }),
        samples: async () => new Float32Array(0),
        transcribe: async () => ({ language: 'el', ms: 0, segments: [] }),
        llm: async (p: Prompt) => {
          const asked = [...p.user.split('SOME LINES')[0].matchAll(/^(\d+)\. Γραμμή (\d)α$/gm)]
          sizes.push(asked.length)
          // more than two lines, or the line 7 alone: blank space, as Gemma E2B does under a JSON grammar
          if (asked.length > 2 || asked.some((m) => m[2] === '7')) throw new SyntaxError('Unexpected end of JSON input')
          return { lines: asked.map((m) => ({ n: Number(m[1]), text: `Строка ${m[2]}` })) }
        },
        now: () => 0,
        sleep: async () => undefined,
      },
      'b1'
    ).loop(new AbortController().signal)
    expect(out?.status).toBe('done')
    const segs = await store.segments('b1')
    expect(segs.slice(0, 7).map((s) => s.translation)).toEqual(['Строка 0', 'Строка 1', 'Строка 2', 'Строка 3', 'Строка 4', 'Строка 5', 'Строка 6'])
    expect(segs[7].translation).toBe('')
    expect(segs[7].problems).toEqual(['the line is missing'])
    // 8 lines (and its retry), 4 (and retry), then 2 that work; the next batch starts with the 6 lines left
    expect(sizes.slice(0, 6)).toEqual([8, 8, 4, 4, 2, 6])
  })
})


describe('videos from links', () => {
  const linkJob: MediaJob = {
    id: 'l1', threadId: 't', createdAt: 1, status: 'working', stage: 'download',
    source: { path: '', name: 'youtube.com', url: 'https://www.youtube.com/watch?v=WjSR4B_Ll6w' },
    language: 'auto', glossary: [], chunks: [], segments: 0, translated: 0,
  }
  const deps = (store: MemoryMediaStore, log: string[], fetch: MediaDeps['fetch']): MediaDeps => ({
    store,
    speechModel: async () => undefined,
    extract: async (p) => (log.push(`extract ${p}`), { seconds: 10, samples: 10 * SR }),
    samples: async (_f, _s, n) => new Float32Array(n),
    transcribe: async () => ({ language: 'el', ms: 100, segments: [{ t0: 0, t1: 2000, text: 'Καλημέρα' }] }),
    llm: async () => ({ lines: [] }),
    removeAudio: async (f) => void log.push(`remove ${f}`),
    fetch,
    now: () => 0,
    sleep: async () => undefined,
  })

  it('downloads the sound, names the job after the video, and removes the download when done', async () => {
    const store = new MemoryMediaStore()
    await store.putJob(linkJob)
    const log: string[] = []
    const out = await new MediaRunner(
      deps(store, log, async (url, job) => (log.push(`fetch ${url} ${job}`), { file: 'l1.m4a', path: '/data/media/l1.m4a', title: 'Συνέντευξη' })),
      'l1'
    ).loop(new AbortController().signal)
    expect(out?.status).toBe('done')
    expect(out?.source).toEqual({ path: '/data/media/l1.m4a', name: 'Συνέντευξη (youtube.com)', url: linkJob.source!.url, downloaded: 'l1.m4a' })
    expect(log).toEqual(['fetch https://www.youtube.com/watch?v=WjSR4B_Ll6w l1', 'extract /data/media/l1.m4a', 'remove l1.f32', 'remove l1.m4a'])
  })

  it('asks for the video helper when it is not on this computer', async () => {
    const store = new MemoryMediaStore()
    await store.putJob(linkJob)
    const out = await new MediaRunner(deps(store, [], async () => { throw new Error('MEDIA_TOOLS_MISSING') }), 'l1').loop(new AbortController().signal)
    expect(out?.status).toBe('needs_tools')
    expect(out?.stage).toBe('download')
  })

  it('a stopped download leaves the job as the person set it', async () => {
    const store = new MemoryMediaStore()
    await store.putJob(linkJob)
    const out = await new MediaRunner(
      deps(store, [], async () => {
        await store.putJob({ ...linkJob, status: 'paused' })
        throw new Error('MEDIA_DOWNLOAD_CANCELLED')
      }),
      'l1'
    ).loop(new AbortController().signal)
    expect(out?.status).toBe('paused')
  })
})

describe('a translation model (TranslateGemma)', () => {
  it("writes Google's prompt, with the language names and codes", () => {
    const p = mtPrompt('1. Καλημέρα', 'el', 'Russian')
    expect(p.startsWith('<start_of_turn>user\nYou are a professional Greek (el) to Russian (ru) translator.')).toBe(true)
    expect(p).toContain('Please translate the following Greek text into Russian:\n\n\n1. Καλημέρα<end_of_turn>\n<start_of_turn>model\n')
  })

  it('trusts only replies with every line back one for one', () => {
    expect(strictLines('1. Один\n2. Два\n3. Три', 3)).toEqual(['Один', 'Два', 'Три'])
    expect(strictLines('1. Один\n2. Два и три', 3)).toBeUndefined()
    expect(strictLines('1. Один\n3. Три\n2. Два', 3)).toBeUndefined()
    expect(strictLines('1. Один\n2.\n3. Три', 3)).toBeUndefined()
    expect(oneLine('1. Один\nдва', 'Ένα δύο')).toBe('Один два')
    expect(oneLine('2. Mai war es kalt', '2 Μαΐου έκανε κρύο')).toBe('2. Mai war es kalt')
  })

  it('writes glossary terms into the original as their translation, endings included', () => {
    const g = [{ term: 'ΔΕΘ', translation: 'Салоникская ярмарка' }, { term: 'Θεσσαλονίκη', translation: 'Салоники' }]
    expect(withGlossary('Στη ΔΕΘ και στη Θεσσαλονίκης το λιμάνι, όχι ΔΕΘΑ', g)).toBe('Στη Салоникская ярмарка και στη Салоники το λιμάνι, όχι ΔΕΘΑ')
  })

  const lines = ['Πρώτη γραμμή', 'Δεύτερη γραμμή', 'Τρίτη γραμμή', 'Τέταρτη γραμμή', 'Πέμπτη γραμμή', 'Έκτη γραμμή', 'Έβδομη γραμμή', 'Όγδοη γραμμή', 'Ένατη γραμμή', 'Δέκατη γραμμή']
  const ru = ['Первая строка', 'Вторая строка', 'Третья строка', 'Четвёртая строка', 'Пятая строка', 'Шестая строка', 'Седьмая строка', 'Восьмая строка', 'Девятая строка', 'Десятая строка']
  const setup = async () => {
    const store = new MemoryMediaStore()
    await store.putJob({
      id: 'm1', threadId: 't', createdAt: 1, status: 'working', stage: 'translate', source: { path: '/v.mp4', name: 'v.mp4' },
      language: 'el', detected: 'el', target: 'Russian', glossary: [], chunks: [], segments: 10, translated: 0,
    })
    await store.putSegments(lines.map((t, i) => ({ ...seg(i, i * 1000, i * 1000 + 900, t), id: `m1|${i}`, jobId: 'm1' })))
    return store
  }
  const noLlm = async () => {
    throw new Error('the chat model must not be asked')
  }
  const base = (store: MemoryMediaStore, complete: NonNullable<MediaDeps['mt']>['complete']): MediaDeps => ({
    store,
    speechModel: async () => undefined,
    extract: async () => ({ seconds: 0, samples: 0 }),
    samples: async () => new Float32Array(0),
    transcribe: async () => ({ language: 'el', ms: 0, segments: [] }),
    llm: noLlm,
    mt: { name: 'TranslateGemma 4B', complete },
    now: () => 0,
    sleep: async () => undefined,
  })
  const asked = (prompt: string) => prompt.split(':\n\n\n')[1].split('<end_of_turn>')[0]

  it('translates 8 lines at a time, and one at a time where the numbering went astray', async () => {
    const store = await setup()
    const log: string[] = []
    const out = await new MediaRunner(
      base(store, async (prompt) => {
        const text = asked(prompt)
        const nums = [...text.matchAll(/^(\d+)\. (.*)$/gm)]
        if (!nums.length) {
          log.push('one')
          return ru[lines.indexOf(text)]
        }
        log.push(`batch ${nums.length}`)
        // the first batch comes back with lines 2 and 3 joined
        if (nums.length === 8) return '1. Первая строка\n2. Вторая строка, третья строка\n3. Четвёртая строка'
        return nums.map((m, i) => `${i + 1}. ${ru[lines.indexOf(m[2])]}`).join('\n')
      }),
      'm1'
    ).loop(new AbortController().signal)
    expect(out?.status).toBe('done')
    expect(out?.translator).toBe('TranslateGemma 4B')
    expect(log).toEqual(['batch 8', ...Array(8).fill('one'), 'batch 2'])
    const segs = (await store.segments('m1')).sort((a, b) => a.idx - b.idx)
    expect(segs.map((s) => s.translation)).toEqual(ru)
    expect(segs.every((s) => !s.problems)).toBe(true)
  })

  it('translates a line with a problem again on its own and keeps the better version', async () => {
    const store = await setup()
    const out = await new MediaRunner(
      base(store, async (prompt) => {
        const text = asked(prompt)
        const nums = [...text.matchAll(/^(\d+)\. (.*)$/gm)]
        if (!nums.length) return ru[lines.indexOf(text)]
        // line 1 left in Greek in the batch
        return nums.map((m, i) => `${i + 1}. ${m[2] === lines[0] ? 'Πρώτη строка' : ru[lines.indexOf(m[2])]}`).join('\n')
      }),
      'm1'
    ).loop(new AbortController().signal)
    expect(out?.status).toBe('done')
    const segs = (await store.segments('m1')).sort((a, b) => a.idx - b.idx)
    expect(segs[0].translation).toBe('Первая строка')
    expect(segs[0].problems).toBeUndefined()
  })
})

describe('text in the chat with a translation model', () => {
  it('takes a pasted text alone as a text to translate', () => {
    expect(asTranslateAction({ action: 'translate_text', request: '' }).action).toBe('translate_text')
    expect(asTranslateAction({ action: 'transcribe', request: '' }).action).toBe('answer')
  })

  it('cuts the text out of the chat by the quoted first and last words, never rewritten by the model', () => {
    const lines = [
      { role: 'user' as const, text: 'Переведи на русский, пожалуйста:\n\nΚαλημέρα σας.  Σήμερα   είναι Τρίτη!\n\nΕυχαριστώ.' },
    ]
    const d = asTextDetails({ text_in: 'this', starts_with: 'Καλημέρα σας. Σήμερα', ends_with: 'Ευχαριστώ', source_language: 'el', target_language: 'Russian' })
    expect(textToTranslate(lines, d, 'Переведи на русский')).toBe('Καλημέρα σας.  Σήμερα   είναι Τρίτη!\n\nΕυχαριστώ.')
    // quotes the model got wrong: the message without the request words
    const bad = asTextDetails({ text_in: 'this', starts_with: 'Good morning', ends_with: 'thanks', source_language: 'el', target_language: '' })
    expect(textToTranslate(lines, bad, 'Переведи на русский, пожалуйста')).toBe('Καλημέρα σας.  Σήμερα   είναι Τρίτη!\n\nΕυχαριστώ.')
    expect(bad.target).toBeUndefined()
  })

  it("finds a text in the person's message before, or in the last answer without its buttons", () => {
    const lines = [
      { role: 'user' as const, text: 'Bună ziua, ce mai faceți?' },
      { role: 'assistant' as const, text: 'Здравствуйте, как поживаете?\n\n```followups\nЕщё вариант\n```' },
      { role: 'user' as const, text: 'translate this into English' },
    ]
    expect(textToTranslate(lines, asTextDetails({ text_in: 'my_previous', starts_with: '', ends_with: '' }), 'translate this into English')).toBe(
      'Bună ziua, ce mai faceți?'
    )
    expect(textToTranslate(lines, asTextDetails({ text_in: 'your_previous', starts_with: 'Здравствуйте', ends_with: 'поживаете' }), '')).toBe(
      'Здравствуйте, как поживаете?'
    )
    // the request is the whole message and no text is in it: the chat model answers instead
    expect(textToTranslate(lines, asTextDetails({ text_in: 'this', starts_with: '', ends_with: '' }), 'translate this into English')).toBe('')
  })

  it('cuts a long text between paragraphs and keeps the layout in the translation', async () => {
    const para = (n: number) => `Παράγραφος ${n}. ` + 'Λέξη '.repeat(60).trim() + '.'
    const text = [para(1), para(2), para(3), para(4), para(5)].join('\n\n')
    const pieces = textPieces(text, 800)
    expect(pieces.length).toBeGreaterThan(1)
    expect(pieces.map((p) => p.text + p.sep).join('')).toBe(text)
    const long = 'Πρόταση μία. '.repeat(150).trim()
    expect(textPieces(long, 500).every((p) => p.text.length <= 500)).toBe(true)
    const asked: string[] = []
    const out = await translateText('Η ΔΕΘ άνοιξε.\n\nΚαλή συνέχεια.', 'el', 'Russian', [{ term: 'ΔΕΘ', translation: 'Салоникская ярмарка' }], async (prompt) => {
      asked.push(prompt)
      return 'Салоникская ярмарка открылась.\n\nВсего доброго.'
    })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain('Η Салоникская ярмарка άνοιξε.')
    expect(out).toBe('Салоникская ярмарка открылась.\n\nВсего доброго.')
  })

  it('reads plain "key: value" answers (no JSON: a small model sometimes writes only blank space under a grammar)', () => {
    expect(asTranslateAction('action: Translate_Text\nrequest: «переведи»')).toEqual({ action: 'translate_text', request: 'переведи' })
    expect(asTranslateAction('**action:** transcribe\n**request:** transcribe this video')).toEqual({ action: 'transcribe', request: 'transcribe this video' })
    expect(asTranslateAction('blank')).toEqual({ action: 'answer', request: '' })
    expect(keyLines('```\ntext_in: your_previous\nstarts_with: Καλημέρα\n```')).toEqual({ text_in: 'your_previous', starts_with: 'Καλημέρα' })
    const d = asTextDetails('text_in: this (the text is in the last message)\nstarts_with: Bună\nends_with: ziua\nsource_language: ro\ntarget_language: ru')
    expect(d).toEqual({ textIn: 'this', startsWith: 'Bună', endsWith: 'ziua', source: 'ro', target: 'Russian' })
  })

  it('finds the quoted words in another message when the model names the wrong one', () => {
    const lines = [
      { role: 'user' as const, text: 'Как сказать «спасибо» по-гречески?' },
      { role: 'assistant' as const, text: 'По-гречески «спасибо» — «ευχαριστώ».' },
      { role: 'user' as const, text: 'translate your answer into English' },
    ]
    const d = asTextDetails({ text_in: 'this', starts_with: 'По-гречески «спасибо»', ends_with: '«ευχαριστώ»' })
    expect(textToTranslate(lines, d, 'translate your answer into English')).toBe('По-гречески «спасибо» — «ευχαριστώ».')
  })

  it('takes a message that is only a text in another language for a text to translate, never a question', () => {
    const one = (text: string) => [{ role: 'user' as const, text }]
    expect(looksLikeTextToTranslate(one('Η κυβέρνηση ανακοίνωσε νέα μέτρα για τους συνταξιούχους.'), 'ru')).toBe(true)
    expect(looksLikeTextToTranslate(one('Τι σημαίνει αυτή η λέξη;'), 'ru')).toBe(true) // the Greek question mark is ";"
    expect(looksLikeTextToTranslate(one('Что значит слово «φιλότιμο»?'), 'ru')).toBe(false)
    expect(looksLikeTextToTranslate(one('Добрый день всем друзьям'), 'ru')).toBe(false)
    expect(looksLikeTextToTranslate(one('Καλημέρα'), 'ru')).toBe(false)
    // a person who writes Greek all along is talking, not pasting
    expect(
      looksLikeTextToTranslate(
        [
          { role: 'user', text: 'Γεια σας, έχω μια ερώτηση' },
          { role: 'assistant', text: 'Ναι;' },
          { role: 'user', text: 'Πώς λέγεται αυτό στα ρωσικά' },
        ],
        'en'
      )
    ).toBe(false)
  })

  it('guesses the language by its letters when the model did not say', () => {
    expect(guessCode('Καλημέρα σας')).toBe('el')
    expect(guessCode('Добрый день')).toBe('ru')
    expect(guessCode('Добрий день, як справи? Їжак')).toBe('uk')
    expect(guessCode('Bună ziua')).toBe('en')
  })
})
