import type { UIMessageChunk } from 'ai'

/**
 * Follow-up buttons under an answer (owner 12-22: "write one email as requested and offer to write more elaborate
 * as continuation of conversation buttons, like Perplexity"). The model ends its answer with a block
 *
 *     ```followups
 *     Make it more formal
 *     Write a follow-up email
 *     ```
 *
 * which costs no extra model call (a laptop writes ~6 words a second). The block is taken out of the answer while it
 * streams and kept in the message metadata (`bastywinFollowups`); the buttons send the request as the person's next
 * message. "More detail" is always the first button, whatever the model offered.
 */

export const FOLLOWUPS_FENCE = '```followups'

export const ONE_VERSION = {
  en:
    'Give the person exactly what they asked for, right away. If they ask for a text (a letter, an e-mail, a post, a ' +
    'message), write exactly ONE version of that text: no introduction, no variants or options, no tips or analysis ' +
    'after it.',
  ru:
    'Сразу давай ровно то, что просят. Если просят текст (письмо, сообщение, пост), напиши ровно ОДИН вариант этого ' +
    'текста: без вступления, без нескольких вариантов, без советов и разбора после него.',
}

export const FOLLOWUPS_RULE = {
  en:
    'End every answer with 2-3 short requests the person may send you next (at most 6 words each, in the language of ' +
    'the question): after a text, ways to change or continue it (another tone, a subject line, a follow-up message); ' +
    'after an answer, the next questions they would ask. Exactly this block:\n```followups\n<request>\n<request>\n```',
  ru:
    'В конце каждого ответа дай 2–3 коротких запроса, которые человек может отправить тебе следующим (до 6 слов, на ' +
    'языке вопроса): после текста — как его изменить или продолжить (другой тон, тема письма, письмо-напоминание); ' +
    'после ответа — следующие вопросы. Ровно таким блоком:\n```followups\n<запрос>\n<запрос>\n```',
}

/**
 * A reminder after the question, in the outgoing request only: a small model follows a rule next to the question far
 * better than one in the system prompt (Gemma E2B 12-22: three variants and a page of tips with the rule only above).
 */
export function replyTail(question: string): string {
  return /[А-Яа-яЁё]/.test(question)
    ? '\n\n(Правила ответа: один вариант, без вариантов и советов; в конце — блок ```followups с 2–3 следующими запросами.)'
    : '\n\n(Reply rules: one version only, no variants or tips; end with the ```followups block of 2-3 next requests.)'
}

/**
 * The request with the reminder after each of the person's messages (nothing stored changes). Every one, not only the
 * last: earlier turns must go out byte-identical each time, or llama.cpp reads the whole last exchange again.
 */
export function withReplyTail<M extends { role: string; parts: unknown[] }>(messages: M[]): M[] {
  return messages.map((m) => {
    if (m.role !== 'user') return m
    const text = (m.parts as Array<{ type?: string; text?: string }>)
      .map((p) => (p.type === 'text' ? (p.text ?? '') : ''))
      .join(' ')
    return text.trim() ? { ...m, parts: [...m.parts, { type: 'text', text: replyTail(text) }] } : m
  })
}

/** A line that is only the block's name: "followups", "**Follow-ups:**", "### followups". */
const BARE_LINE = /^[ \t]*(?:\*\*|#+[ \t]*)?follow-?ups\**[ \t]*:?[ \t]*\**[ \t]*$/im

/**
 * Where the followups block starts: the fence, or a line that is only its name followed by at most four lines up to
 * the end (a small model may drop the backticks: Gemma E4B on Windows, 12-22). -1 when there is none.
 */
export function followupsAt(text: string): number {
  const i = text.indexOf(FOLLOWUPS_FENCE)
  if (i >= 0) return i
  const m = /(?:^|\n)([ \t]*(?:\*\*|#+[ \t]*)?follow-?ups\**[ \t]*:?[ \t]*\**[ \t]*\n(?:[^\n]*(?:\n|$)){1,4})\s*$/i.exec(text)
  return m ? m.index + m[0].indexOf(m[1]) : -1
}

/** The requests in a followups block: 1 to 3 short lines, bullets and quotes removed. */
export function parseFollowups(block: string): string[] {
  const out: string[] = []
  for (const raw of block.replace(/```followups/i, '').replace(BARE_LINE, '').replace(/```/g, '').split('\n')) {
    const line = raw
      .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '')
      .replace(/^["'«“]+|["'»”]+$/g, '')
      .trim()
    if (!line || line.length > 80 || line.startsWith('<') || out.includes(line)) continue
    out.push(line)
    if (out.length === 3) break
  }
  return out
}

/** The answer without its followups block (old messages and copies). */
export function stripFollowups(text: string): string {
  const i = followupsAt(text)
  return i < 0 ? text : text.slice(0, i).trimEnd()
}

/** The followups of an answer: from the metadata, or from a block still in the text (answers saved before). */
export function followupsOf(metadata: unknown, text: string): string[] {
  const saved = (metadata as { bastywinFollowups?: unknown } | undefined)?.bastywinFollowups
  if (Array.isArray(saved)) return saved.filter((s): s is string => typeof s === 'string').slice(0, 3)
  const i = followupsAt(text)
  return i < 0 ? [] : parseFollowups(text.slice(i))
}

/** How much of the end of `text` could be the start of the fence (held back until the next piece decides). */
function fencePrefixAtEnd(text: string): number {
  for (let n = Math.min(FOLLOWUPS_FENCE.length - 1, text.length); n > 0; n--) {
    if (FOLLOWUPS_FENCE.startsWith(text.slice(-n))) return n
  }
  return 0
}

/**
 * Takes the followups block out of a streamed answer: text before it streams on unchanged (a piece that may be the
 * start of the fence waits for the next piece), the block itself never reaches the screen or the saved message,
 * and its requests arrive as message metadata when the text ends.
 */
export function splitFollowups(stream: ReadableStream<UIMessageChunk>): ReadableStream<UIMessageChunk> {
  const held = new Map<string, string>() // text id -> text waiting to be decided
  const block = new Map<string, string>() // text id -> followups block so far
  let sent = false
  return stream.pipeThrough(
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      transform(chunk, ctl) {
        if (chunk.type === 'text-delta') {
          const id = chunk.id
          if (block.has(id)) {
            block.set(id, block.get(id) + chunk.delta)
            return
          }
          const text = (held.get(id) ?? '') + chunk.delta
          const at = text.indexOf(FOLLOWUPS_FENCE)
          if (at >= 0) {
            const before = text.slice(0, at).replace(/\s+$/, '')
            if (before) ctl.enqueue({ ...chunk, delta: before })
            held.delete(id)
            block.set(id, text.slice(at))
            return
          }
          // what may start the fence waits, and so does the space before it (the block's lead-in is dropped)
          let keep = fencePrefixAtEnd(text)
          while (keep < text.length && /\s/.test(text[text.length - keep - 1])) keep++
          const out = text.slice(0, text.length - keep)
          held.set(id, text.slice(text.length - keep))
          if (out) ctl.enqueue({ ...chunk, delta: out })
          return
        }
        if (chunk.type === 'text-end') {
          const rest = held.get(chunk.id)
          if (rest) ctl.enqueue({ type: 'text-delta', id: chunk.id, delta: rest })
          held.delete(chunk.id)
          const b = block.get(chunk.id)
          if (b !== undefined) {
            block.delete(chunk.id)
            const followups = parseFollowups(b)
            ctl.enqueue(chunk)
            if (followups.length && !sent) {
              sent = true
              ctl.enqueue({ type: 'message-metadata', messageMetadata: { bastywinFollowups: followups } })
            }
            return
          }
        }
        ctl.enqueue(chunk)
      },
      flush(ctl) {
        for (const [id, rest] of held) if (rest) ctl.enqueue({ type: 'text-delta', id, delta: rest })
      },
    })
  )
}
