import type { Prompt } from '../agents/leads/prompts'
import type { ChatLine } from '../sales/router'
import { convoText, said } from '../sales/router'
import { stripFollowups } from '../followups'
import { guessCode, LANGS } from './translator'
import type { GlossaryEntry } from './types'

/**
 * What a message in a Translation chat asks the app to do: transcribe a video or recording, translate one into
 * subtitles, or just answer (translating text, explaining a phrase, anything else). Read by the model; a job starts
 * only when the model can quote the words that ask for it.
 */

export type TranslateAction = 'answer' | 'transcribe' | 'translate_media' | 'glossary' | 'translate_text'

const obj = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const str = { type: 'string' }

export function translateActionPrompt(lines: ChatLine[], state: string): Prompt {
  return {
    system:
      "You read the end of a chat between a person and their translation assistant and decide what the app does with the person's LAST message. Default is answer.\n" +
      'transcribe: ONLY when it asks to transcribe, write down or get the text of a video, audio, recording, film, podcast or call (a file or a link, now or the one just given).\n' +
      'translate_media: ONLY when it asks to translate a video, audio, recording or film, or to make subtitles for one.\n' +
      'glossary: ONLY when it says how a name or term must be translated in the subtitles ("translate X as Y", "X = Y", "write Kremastinos, not Kremastinós").\n' +
      'translate_text: when it asks to translate a text written in the chat (in this message, the person\'s message before, or your last answer), or the message is only a text in a language other than the person\'s, given to be translated.\n' +
      'answer: everything else: explaining words or idioms, questions about a transcript already made, thanks.\n' +
      'request: copy the exact words of the last message that ask for it (only the asking words, never the text to translate); empty for answer.\n' +
      'Answer with exactly two lines and nothing else:\naction: <answer|transcribe|translate_media|glossary|translate_text>\nrequest: <the words>\n' +
      'Examples: "переведи: Καλημέρα σας" -> translate_text, request "переведи". "translate your answer into Greek" -> translate_text. "transcribe this video" -> transcribe. ' +
      '"translate this Greek film into Russian subtitles" -> translate_media. "переводи ΔΕΘ как Салоникская ярмарка" -> glossary. "what does this idiom at 02:15 mean?" -> answer.',
    user: `${state}\n\nChat:\n${convoText(lines.slice(-6), 2400)}`,
    // plain lines, not JSON: under a JSON grammar a small model sometimes writes only blank space (Gemma E2B, 12-22)
    maxTokens: 120,
    temperature: 0.1,
  }
}

/** "key: value" lines of a plain answer as an object (keys lowercased, first value wins). */
export function keyLines(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.replace(/```[a-z]*\n?|```/g, '').split('\n')) {
    const m = raw.match(/^\s*[-*]?\s*\**([a-z_ ]{2,24})\**\s*[:=]\s*(.*)$/i)
    if (!m) continue
    const k = m[1].trim().toLowerCase().replace(/\s+/g, '_')
    if (!(k in out)) out[k] = m[2].trim().replace(/^\**|\**$/g, '').replace(/^["«“'](.*)["»”']$/, '$1').trim()
  }
  return out
}

export function asTranslateAction(x: unknown): { action: TranslateAction; request: string } {
  const o = (typeof x === 'string' ? keyLines(x) : (x ?? {})) as { action?: string; request?: string }
  if (typeof o.action === 'string') o.action = o.action.trim().toLowerCase().replace(/[^a-z_]/g, '')
  const request = said(o.request)
  const action =
    (o.action === 'transcribe' || o.action === 'translate_media' || o.action === 'glossary') && request
      ? o.action
      : o.action === 'translate_text' // a pasted text alone asks for nothing in words
        ? 'translate_text'
        : 'answer'
  return { action, request }
}

/** Where the text to translate is, and into what: read by the model, the text itself cut out by code. */
export function textDetailsPrompt(lines: ChatLine[]): Prompt {
  return {
    system:
      "The person's LAST message asks to translate a text. Say where that text is and copy, exactly as written, its first few words and its last few words.\n" +
      'text_in: this (the text is in the last message), my_previous (in the person\'s message before it), your_previous (in the assistant\'s last answer).\n' +
      'starts_with: the first 3-6 words of the text to translate (not the request words). ends_with: its last 3-6 words.\n' +
      'source_language: the language of that text, as a two-letter code (el, ro, en, ru, ...).\n' +
      'target_language: the language to translate into, in English (Russian, English, ...), if said; empty if not.\n' +
      'Answer with exactly these five lines and nothing else:\ntext_in: ...\nstarts_with: ...\nends_with: ...\nsource_language: ...\ntarget_language: ...',
    user: convoText(lines.slice(-3), 6000),
    maxTokens: 220,
    temperature: 0.1,
  }
}

export type TextDetails = { textIn: 'this' | 'my_previous' | 'your_previous'; startsWith: string; endsWith: string; source?: string; target?: string }

export function asTextDetails(x: unknown): TextDetails {
  const o = (typeof x === 'string' ? keyLines(x) : (x ?? {})) as { text_in?: string; starts_with?: string; ends_with?: string; source_language?: string; target_language?: string }
  const code = said(o.source_language).toLowerCase()
  return {
    textIn: /my_?previous/i.test(o.text_in ?? '') ? 'my_previous' : /your_?previous/i.test(o.text_in ?? '') ? 'your_previous' : 'this',
    startsWith: said(o.starts_with),
    endsWith: said(o.ends_with),
    source: /^[a-z]{2,3}$/.test(code) ? code : undefined,
    // a code ("en") said instead of the name
    target: LANGS[said(o.target_language).toLowerCase()] ?? (said(o.target_language) || undefined),
  }
}

/**
 * A message the router took for a question that is only a text in another language (no words asking anything):
 * in a Translation chat it is there to be translated. Its letters say its language; the person's language is the
 * app's, and that of their message before, if any.
 */
export function looksLikeTextToTranslate(lines: ChatLine[], appLang: string): boolean {
  const users = lines.filter((l) => l.role === 'user')
  const last = users[users.length - 1]?.text.trim() ?? ''
  if (last.split(/\s+/).length < 3 || /\?\s*$/.test(last)) return false
  const code = guessCode(last)
  const before = users[users.length - 2]?.text
  return code !== appLang && code !== 'en' && (!before || guessCode(before) !== code)
}

/** Finds `quote` in `text` ignoring spaces and case; the index in `text`, or -1. */
function looseIndex(text: string, quote: string, last = false): { at: number; end: number } | undefined {
  const words = quote.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!words.length) return undefined
  const re = new RegExp(words.join('\\s+'), 'giu')
  let m: RegExpExecArray | null
  let hit: { at: number; end: number } | undefined
  while ((m = re.exec(text))) {
    hit = { at: m.index, end: m.index + m[0].length }
    if (!last) break
  }
  return hit
}

/**
 * The text to translate, cut out of the chat by code (the model only points at it, so a long text is never
 * rewritten by the small model): between the quoted first and last words; else the message without the request
 * words; else the whole message.
 */
export function textToTranslate(lines: ChatLine[], d: TextDetails, request: string): string {
  const users = lines.filter((l) => l.role === 'user')
  const tidy = (t?: string) => stripFollowups(t ?? '').replace(/```bastywin-[a-z]+[\s\S]*?```/g, '').trim()
  const lastUser = tidy(users[users.length - 1]?.text)
  const prevUser = tidy(users[users.length - 2]?.text)
  const lastAnswer = tidy([...lines].reverse().find((l) => l.role === 'assistant')?.text)
  const clean = d.textIn === 'my_previous' ? prevUser : d.textIn === 'your_previous' ? lastAnswer : lastUser
  // the quoted words where they are, the message named first (a small model may name the wrong one)
  for (const msg of [clean, lastUser, lastAnswer, prevUser]) {
    const a = d.startsWith ? looseIndex(msg, d.startsWith) : undefined
    const b = d.endsWith ? looseIndex(msg, d.endsWith, true) : undefined
    if (a && b && b.end > a.at) {
      // the closing punctuation belongs to the text ("... the end." quoted as "the end")
      const tail = msg.slice(b.end).match(/^[.!?…»"”')\]]*/)?.[0] ?? ''
      return msg.slice(a.at, b.end + tail.length).trim()
    }
  }
  const trimEdges = (t: string) => t.replace(/^[\s:;,.\-–—"«»“”']+|[\s:;,\-–—"«»“”']+$/g, '').trim()
  if (d.textIn === 'this' && request) {
    const r = looseIndex(clean, request)
    const rest = r ? trimEdges(clean.slice(0, r.at) + ' ' + clean.slice(r.end)) : ''
    if (rest.length > 1) return rest
    // the request words copied with the text: the text after the first colon or line break
    const cut = clean.match(/^[^:\n]{2,120}?[:\n]\s*([\s\S]*\p{L}[\s\S]*)$/u)?.[1]
    if (cut && cut.trim().length > 1) return trimEdges(cut)
    if (r) return ''
  }
  return clean
}

/** The details of a media job from the chat: languages and glossary terms. */
export function mediaDetailsPrompt(lines: ChatLine[], lastOnly = false): Prompt {
  return {
    system:
      'From the chat, copy what the person said about the video or recording to transcribe or translate. Empty when not said; never guess.\n' +
      'source_language: the language spoken in it, as a two-letter code (el, ro, en, ru, ...), if said.\n' +
      'target_language: the language to translate into, in English (Russian, English, ...), if said.\n' +
      'glossary: names or terms with the translation they asked for ("translate X as Y", "X = Y").',
    user: convoText(lastOnly ? lines.filter((l) => l.role === 'user').slice(-1) : lines.slice(-10), 4000),
    schema: obj({
      source_language: str,
      target_language: str,
      glossary: { type: 'array', maxItems: 40, items: obj({ term: str, translation: str }) },
    }),
    maxTokens: 400,
  }
}

export function asMediaDetails(x: unknown): { language: string; target?: string; glossary: GlossaryEntry[] } {
  const o = (x ?? {}) as { source_language?: string; target_language?: string; glossary?: Array<{ term?: string; translation?: string }> }
  const code = said(o.source_language).toLowerCase()
  return {
    language: /^[a-z]{2,3}$/.test(code) ? code : 'auto',
    target: said(o.target_language) || undefined,
    glossary: (o.glossary ?? [])
      .map((g) => ({ term: said(g.term), translation: said(g.translation) }))
      .filter((g) => g.term && g.translation),
  }
}

/** The glossary with new entries: a term given again takes its new translation. */
export function mergeGlossary(old: GlossaryEntry[], add: GlossaryEntry[]): GlossaryEntry[] {
  const key = (t: string) => t.trim().toLowerCase()
  const out = old.filter((g) => !add.some((a) => key(a.term) === key(g.term)))
  return [...out, ...add]
}

const MEDIA_EXT = 'mp4|m4v|mov|mkv|webm|avi|wmv|flv|3gp|ts|mts|m4a|mp3|wav|ogg|oga|opus|flac|aac|wma|amr|aiff?'

/** A file path to a video or recording written in a message (Windows or Unix, quoted or not; never a link). */
export function mediaPathIn(text: string): string | undefined {
  const re = new RegExp(`(?:"([^"\\n]+\\.(?:${MEDIA_EXT}))"|'([^'\\n]+\\.(?:${MEDIA_EXT}))'|(?<![\\p{L}\\p{N}:/\\\\.~])((?:[A-Za-z]:\\\\|\\\\\\\\|/|~/)[^\\n"'<>|?*]*?\\.(?:${MEDIA_EXT})))(?![\\p{L}\\p{N}])`, 'iu')
  const m = text.match(re)
  const p = (m?.[1] ?? m?.[2] ?? m?.[3])?.trim()
  return p && /^(?:[A-Za-z]:\\|\\\\|\/|~\/)/.test(p) ? p : undefined
}

export const fileName = (path: string) => path.split(/[\\/]/).pop() || path
