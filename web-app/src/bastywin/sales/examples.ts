import type { Lead } from '../agents/leads/types'
import type { Channel } from './types'

/**
 * The Sales writing library (owner 12-22: "RAG ... 50/50 Russian English to make even the smaller model a decent
 * writer"): example messages for every channel, plus short guides, downloaded like any library. Before each
 * lead's message the writer shows the model the closest one or two WHOLE examples of the same channel and
 * language; a small model copies an approach it can see far better than it follows rules.
 *
 * Every example passage starts with "<channel> · <language> · <recipient>" (bastywin-packs-src
 * tools/make_sales_examples.py writes them so).
 */
const HEAD: Record<'en' | 'ru', Record<Channel, string>> = {
  en: { email: 'E-mail', message: 'Contact form or messenger', linkedin: 'LinkedIn note', reply: 'Reply in a thread', post: 'Group post' },
  ru: { email: 'Письмо', message: 'Форма на сайте или мессенджер', linkedin: 'Заметка в LinkedIn', reply: 'Ответ в обсуждении', post: 'Пост в группе' },
}

export type LibraryHit = { text: string; file_id: string; score?: number }

/** Russian messages learn from the Russian half; every other language from the English half. */
export function exampleLang(language: string): 'en' | 'ru' {
  return /russian|русск/i.test(language) ? 'ru' : 'en'
}

/** A passage without the "[Title]" line the library puts on each one. */
export function passageBody(text: string): string {
  return text.replace(/^\[[^\]\n]*\]\s*\n/, '').trim()
}

/** The search words for a lead: the channel in the examples' own words, who the lead is, what is sold. */
export function exampleQuery(lead: Lead, channel: Channel, language: string, offer: string): string {
  return [HEAD[exampleLang(language)][channel], lead.what, offer].filter((x) => x?.trim()).join('. ').slice(0, 600)
}

/** Up to `max` whole examples of this channel and language, best first, one per library file. */
export function pickExamples(hits: LibraryHit[], channel: Channel, language: string, max = 2): string[] {
  const head = `${HEAD[exampleLang(language)][channel]} · `
  const out: string[] = []
  const seen = new Set<string>()
  for (const h of [...hits].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))) {
    const body = passageBody(h.text)
    if (!body.startsWith(head) || seen.has(h.file_id)) continue
    seen.add(h.file_id)
    out.push(body)
    if (out.length >= max) break
  }
  return out
}

const words = (t: string) => t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)

function grams(w: string[], n: number): Set<string> {
  const out = new Set<string>()
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(' '))
  return out
}

/** A message that took a sentence from an example: seven words in a row shared with one of them. */
export function copiedFrom(body: string, examples: string[], n = 7): boolean {
  if (!examples.length) return false
  const mine = grams(words(body), n)
  return examples.some((e) => [...grams(words(e), n)].some((g) => mine.has(g)))
}
