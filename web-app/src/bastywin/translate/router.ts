import type { Prompt } from '../agents/leads/prompts'
import type { ChatLine } from '../sales/router'
import { convoText, said } from '../sales/router'
import type { GlossaryEntry } from './types'

/**
 * What a message in a Translation chat asks the app to do: transcribe a video or recording, translate one into
 * subtitles, or just answer (translating text, explaining a phrase, anything else). Read by the model; a job starts
 * only when the model can quote the words that ask for it.
 */

export type TranslateAction = 'answer' | 'transcribe' | 'translate_media' | 'glossary'

const obj = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const str = { type: 'string' }

export function translateActionPrompt(lines: ChatLine[], state: string): Prompt {
  return {
    system:
      "You read the end of a chat between a person and their translation assistant and decide what the app does with the person's LAST message. Default is answer.\n" +
      'transcribe: ONLY when it asks to transcribe, write down or get the text of a video, audio, recording, film, podcast or call (a file or a link, now or the one just given).\n' +
      'translate_media: ONLY when it asks to translate a video, audio, recording or film, or to make subtitles for one.\n' +
      'glossary: ONLY when it says how a name or term must be translated in the subtitles ("translate X as Y", "X = Y", "write Kremastinos, not Kremastinós").\n' +
      'answer: everything else: translating text written in the chat, explaining words or idioms, questions about a transcript already made, thanks.\n' +
      'request: copy the exact words of the last message that ask for it; empty for answer.\n' +
      'Examples: "переведи: Καλημέρα σας" -> answer. "transcribe this video" -> transcribe. ' +
      '"translate this Greek film into Russian subtitles" -> translate_media. "переводи ΔΕΘ как Салоникская ярмарка" -> glossary. "what does this idiom at 02:15 mean?" -> answer.',
    user: `${state}\n\nChat:\n${convoText(lines.slice(-6), 2400)}`,
    schema: obj({ request: str, action: { type: 'string', enum: ['answer', 'transcribe', 'translate_media', 'glossary'] } }),
    maxTokens: 60,
  }
}

export function asTranslateAction(x: unknown): { action: TranslateAction; request: string } {
  const o = (x ?? {}) as { action?: string; request?: string }
  const request = said(o.request)
  const action = (o.action === 'transcribe' || o.action === 'translate_media' || o.action === 'glossary') && request ? o.action : 'answer'
  return { action, request }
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
