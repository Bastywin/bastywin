import type { Prompt } from '../agents/leads/prompts'
import type { GlossaryEntry, Segment } from './types'

/**
 * Translation of a transcript, a minute or two at a time. The lines go in numbered and come back numbered, so each
 * translation stays on its own timestamps; the previous lines and the glossary go in too, so names and terms stay
 * the same across the whole video. Code checks every line; a line with a problem is written again once, with the
 * problem named.
 */

export const LANGS: Record<string, string> = {
  en: 'English', ru: 'Russian', el: 'Greek', ro: 'Romanian', uk: 'Ukrainian', de: 'German', fr: 'French',
  es: 'Spanish', it: 'Italian', pt: 'Portuguese', pl: 'Polish', tr: 'Turkish', ar: 'Arabic', zh: 'Chinese',
  ja: 'Japanese', ko: 'Korean', nl: 'Dutch', cs: 'Czech', bg: 'Bulgarian', sr: 'Serbian', he: 'Hebrew',
  hi: 'Hindi', fa: 'Persian', kk: 'Kazakh', be: 'Belarusian', hy: 'Armenian', ka: 'Georgian', sv: 'Swedish',
}

export const langName = (code?: string) => (code ? (LANGS[code] ?? code) : 'the original language')

/** Consecutive segments in groups of about `maxChars` (one to two minutes of speech). */
export function batchesOf(segs: Segment[], maxChars = 1400, maxLines = 24): Segment[][] {
  const out: Segment[][] = []
  let cur: Segment[] = []
  let n = 0
  for (const s of segs) {
    if (cur.length && (n + s.text.length > maxChars || cur.length >= maxLines)) {
      out.push(cur)
      cur = []
      n = 0
    }
    cur.push(s)
    n += s.text.length
  }
  if (cur.length) out.push(cur)
  return out
}

export type TranslateContext = {
  source?: string
  target: string
  glossary: GlossaryEntry[]
  /** The lines just before this batch, with their translations. */
  previous: Array<{ text: string; translation: string }>
}

export function translatePrompt(batch: Segment[], ctx: TranslateContext): Prompt {
  const src = langName(ctx.source)
  const gloss = ctx.glossary.length ? `\nGLOSSARY (always use these):\n${ctx.glossary.map((g) => `${g.term} = ${g.translation}`).join('\n')}\n` : ''
  const prev = ctx.previous.length
    ? `\nJUST BEFORE (for context, do not translate again):\n${ctx.previous.map((p) => `${p.text}\n=> ${p.translation}`).join('\n')}\n`
    : ''
  return {
    system:
      `You are a professional subtitle translator from ${src} into ${ctx.target}. The lines are speech from a video, ` +
      'transcribed by a machine, so a word may be misheard: translate what the speaker most likely said.\n' +
      `- Translate every line into natural spoken ${ctx.target}, one output line per input line, same numbers.\n` +
      '- Do not summarize, shorten, explain, merge or add anything. Keep names, numbers, dates and units exactly.\n' +
      '- Keep the register of the speaker (formal, casual, rude words stay rude).\n' +
      '- Use the glossary terms exactly as given.\n' +
      '- Answer with the translated lines only, each on its own line starting with its number and a dot, as in the input. No other text.',
    user: `${gloss}${prev}\nTRANSLATE (${src} -> ${ctx.target}):\n${batch.map((s, i) => `${i + 1}. ${s.text}`).join('\n')}`,
    // plain numbered lines, not JSON: under a JSON grammar a small model sometimes writes only blank space until
    // its token limit (Gemma E2B, 12-22: 6 of 16 batches), and the lines cost fewer tokens without it
    maxTokens: Math.min(3000, 120 + Math.round(batch.reduce((n, s) => n + s.text.length, 0) * 0.9)),
    temperature: 0.2,
  }
}

/** "1. text" lines of a plain answer; a line without a number continues the one before. */
function numbered(text: string): Array<{ n: number; text: string }> {
  const out: Array<{ n: number; text: string }> = []
  for (const raw of text.split('\n')) {
    const m = raw.match(/^\s*(?:[-*]\s*)?\**(\d{1,3})\**\s*[.):]\**\s*(.*)$/)
    if (m) out.push({ n: Number(m[1]), text: m[2] })
    else if (out.length && raw.trim() && !raw.trim().startsWith('```')) out[out.length - 1].text += ` ${raw.trim()}`
  }
  return out.map((l) => ({ n: l.n, text: l.text.replace(/^\*\*|\*\*$/g, '').trim().replace(/^["«“](.*)["»”]$/, '$1').trim() }))
}

/** The translated lines by number (1-based), whatever order or gaps the model returned. */
export function linesOf(x: unknown, count: number): string[] {
  if (typeof x === 'string') return linesOf({ lines: numbered(x) }, count)
  const out = Array<string>(count).fill('')
  const lines = (x as { lines?: Array<{ n?: unknown; text?: unknown }> } | undefined)?.lines ?? []
  lines.forEach((l, i) => {
    const n = Number(l.n)
    const at = Number.isInteger(n) && n >= 1 && n <= count ? n - 1 : i
    if (at < count && !out[at]) out[at] = String(l.text ?? '').trim()
  })
  return out
}

const SCRIPTS: Array<[RegExp, string[]]> = [
  [/[Ѐ-ӿ]/g, ['Russian', 'Ukrainian', 'Bulgarian', 'Serbian', 'Kazakh', 'Belarusian']],
  [/[Ͱ-Ͽἀ-῿]/g, ['Greek']],
  [/[A-Za-zÀ-ɏ]/g, ['English', 'German', 'French', 'Spanish', 'Italian', 'Portuguese', 'Polish', 'Turkish', 'Dutch', 'Czech', 'Romanian', 'Swedish']],
]

function letters(text: string, re: RegExp): number {
  return (text.match(re) ?? []).length
}

/** Whether `text` has every word of `phrase`, allowing changed endings ("ярмарка" -> "ярмарке"). */
export function hasPhrase(text: string, phrase: string): boolean {
  const t = text.toLowerCase()
  return phrase
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => t.includes(w.length > 5 ? w.slice(0, Math.max(4, w.length - 3)) : w))
}

/** What is wrong with one translated line, in words the model can act on. */
export function checkLine(src: string, out: string, target: string, glossary: GlossaryEntry[] = []): string[] {
  const p: string[] = []
  const s = src.trim()
  const o = out.trim()
  if (!o) return s ? ['the line is missing'] : []
  for (const g of glossary) {
    if (hasPhrase(s, g.term) && !hasPhrase(o, g.translation)) p.push(`translate "${g.term}" as "${g.translation}" (glossary)`)
  }
  if (o.toLowerCase() === s.toLowerCase() && /\p{L}{3}/u.test(s) && s.split(' ').length > 2) p.push('it is not translated')
  // most letters must be in the target's script (a Greek or Latin leftover in Russian, for example)
  const script = SCRIPTS.find(([, langs]) => langs.includes(target))
  if (script) {
    const all = letters(o, /\p{L}/gu)
    // a word left in the original non-Latin script (Greek in Russian) is always a leftover; Latin may be a brand name
    const from = SCRIPTS.slice(0, 2).find(([re]) => letters(s, re) > letters(s, /\p{L}/gu) / 2)
    const leftover = from && from !== script && letters(o, from[0]) >= 3
    if (leftover || (all > 8 && letters(o, script[0]) / all < 0.6)) p.push(`part of it is not in ${target}`)
  }
  // "5 000", "5.000" and "5000" are the same number; "2,5" and "2.5" too (only the digits are compared)
  const nums = (t: string) =>
    (t.match(/\d{1,3}(?:[ .,\u00a0\u202f]\d{3})+(?!\d)|\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(/\D/g, '')).sort().join(' ')
  if (nums(s) !== nums(o)) p.push('the numbers differ from the original')
  if (s.length > 25 && (o.length / s.length > 2.8 || o.length / s.length < 0.35)) p.push('its length is far from the original: translate all of it and nothing more')
  // (\b knows only Latin letters in JavaScript, so word edges are written out)
  if (/(?<!\p{L})(\p{L}+)(?:[\s,]+\1(?!\p{L})){3,}/iu.test(o)) p.push('it repeats a word over and over')
  return p
}

export function fixPrompt(first: Prompt, batch: Segment[], got: string[], problems: Array<string[]>): Prompt {
  const bad = batch
    .map((s, i) => (problems[i].length ? `${i + 1}. ${s.text}\n   your line: ${got[i] || '(missing)'}\n   problem: ${problems[i].join('; ')}` : ''))
    .filter(Boolean)
  return {
    ...first,
    user: `${first.user}\n\nSOME LINES NEED ANOTHER TRY. Return ALL lines again, fixing these:\n${bad.join('\n')}`,
  }
}

/**
 * Translation models (TranslateGemma). They take no instructions, only Google's own prompt with a text, so the
 * lines go in numbered as one text; a reply that does not give back exactly lines 1..n (the model joined or split
 * sentences across lines) is not trusted, and those lines are translated one at a time. A glossary cannot be
 * asked for: its terms are written into the original as their translation first, and the model keeps them.
 */
export const langCode = (name: string) => Object.keys(LANGS).find((k) => LANGS[k] === name) ?? name.toLowerCase().slice(0, 2)

/** Google's prompt for TranslateGemma, as its chat template writes it (the template itself takes no plain message). */
export function mtPrompt(text: string, sourceCode: string, target: string): string {
  const src = langName(sourceCode)
  const tc = langCode(target)
  return (
    `<start_of_turn>user\nYou are a professional ${src} (${sourceCode}) to ${target} (${tc}) translator. ` +
    `Your goal is to accurately convey the meaning and nuances of the original ${src} text while adhering to ${target} grammar, ` +
    'vocabulary, and cultural sensitivities.\n' +
    `Produce only the ${target} translation, without any additional explanations or commentary. ` +
    `Please translate the following ${src} text into ${target}:\n\n\n${text.trim()}<end_of_turn>\n<start_of_turn>model\n`
  )
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The original with glossary terms already in the target language ("ΔΕΘ" -> "Салоникская ярмарка"). */
export function withGlossary(text: string, glossary: GlossaryEntry[]): string {
  let out = text
  for (const g of glossary) {
    if (!g.term.trim() || !g.translation.trim()) continue
    // a long word may change its ending in the original too
    const words = g.term.trim().split(/\s+/).map((w) => (w.length > 5 ? `${escapeRe(w.slice(0, Math.max(4, w.length - 3)))}\\p{L}*` : escapeRe(w)))
    out = out.replace(new RegExp(`(?<!\\p{L})${words.join('\\s+')}(?!\\p{L})`, 'giu'), g.translation)
  }
  return out
}

/** Lines 1..count, each exactly once and not empty; undefined when the numbering went astray. */
export function strictLines(text: string, count: number): string[] | undefined {
  const got = numbered(text)
  if (got.length !== count || got.some((l, i) => l.n !== i + 1 || !l.text)) return undefined
  return got.map((l) => l.text)
}

/** One line's reply as one line, without a number the model may have added (kept when the original has one). */
export function oneLine(text: string, src: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return /^\s*\d/.test(src) ? flat : flat.replace(/^\**\d{1,3}\**\s*[.)]\**\s+/, '').trim()
}

/** The language of a text by its letters, when the model did not say: Greek, Cyrillic (Ukrainian letters), else English. */
export function guessCode(text: string): string {
  const all = letters(text, /\p{L}/gu) || 1
  if (letters(text, /[Ͱ-Ͽἀ-῿]/g) / all > 0.4) return 'el'
  if (letters(text, /[Ѐ-ӿ]/g) / all > 0.4) return /[іїєґ]/i.test(text) ? 'uk' : 'ru'
  return 'en'
}

/**
 * Pieces of a text for a translation model, cut between paragraphs (a long paragraph between sentences), each
 * with the separator that followed it, so the translation keeps the layout.
 */
export function textPieces(text: string, max = 1200): Array<{ text: string; sep: string }> {
  const parts = text.split(/(\n+)/)
  const units: Array<{ text: string; sep: string }> = []
  for (let i = 0; i < parts.length; i += 2) {
    const para = parts[i]
    const sep = parts[i + 1] ?? ''
    if (para.length <= max) {
      units.push({ text: para, sep })
      continue
    }
    const sentences = para.split(/(?<=[.!?…;])\s+/)
    let cur = ''
    sentences.forEach((s, k) => {
      if (cur && cur.length + s.length + 1 > max) {
        units.push({ text: cur, sep: ' ' })
        cur = ''
      }
      cur = cur ? `${cur} ${s}` : s
      if (k === sentences.length - 1) units.push({ text: cur, sep })
    })
  }
  const out: Array<{ text: string; sep: string }> = []
  for (const u of units) {
    const prev = out[out.length - 1]
    if (prev && prev.text.length + prev.sep.length + u.text.length <= max && prev.sep !== ' ') {
      prev.text += prev.sep + u.text
      prev.sep = u.sep
    } else out.push({ ...u })
  }
  return out
}

/** A whole text through a translation model, piece by piece; blank pieces and layout kept as they were. */
export async function translateText(
  text: string,
  sourceCode: string,
  target: string,
  glossary: GlossaryEntry[],
  complete: (prompt: string, maxTokens: number) => Promise<string>
): Promise<string> {
  let out = ''
  for (const p of textPieces(text)) {
    const src = withGlossary(p.text, glossary)
    out += (src.trim() ? (await complete(mtPrompt(src, sourceCode, target), Math.min(4000, 80 + Math.round(src.length * 1.3)))).trim() : p.text) + p.sep
  }
  return out.trim()
}
