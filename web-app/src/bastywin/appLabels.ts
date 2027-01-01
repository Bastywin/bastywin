import type { UIMessageChunk } from 'ai'

/**
 * A line of the app's own labels that the model wrote back as a heading (phone run 9 12-30: «TRANSLATION TARGET:
 * English» above the translation; the specialist's prompt names that line, and on the phone none was added), in any
 * case (12-30 phone run 13: «Translation Target: English» above the translation).
 */
const LABELS = ['TRANSLATION TARGET', 'ANSWER LANGUAGE', 'STATE OF THIS CHAT', 'VIDEOS AND RECORDINGS IN THIS CHAT', 'CHECKED BY CODE']
export const APP_LABEL = new RegExp(
  `^[ \\t]*(?:\\*\\*)?(?:${LABELS.join('|')})\\b[^\\n]{0,60}?:?(?:\\*\\*)?[ \\t]*(?:[\\p{L} ()-]{0,40})[ \\t]*$\\n?`,
  'gimu'
)

/** An answer without the app's own labels the model wrote back as a heading. */
export function withoutAppLabels(text: string): string {
  return text.replace(APP_LABEL, '')
}

/** The longest a label line can be (the pattern above), so a line held back is never held for long. */
const LABEL_LINE_MAX = 200

/** A line begun so far that may still turn out to be one of the labels. */
function mayBeLabel(line: string): boolean {
  const rest = line.replace(/^[ \t]*\*{0,2}/, '').toUpperCase()
  if (!rest) return true
  return LABELS.some((l) => (rest.length <= l.length ? l.startsWith(rest) : rest.startsWith(l))) && line.length <= LABEL_LINE_MAX
}

/**
 * The answer as it streams, without the app's label lines (12-31: the app's own Translation chat gets the same
 * «TRANSLATION TARGET …» line the phone's answers lost in router.ts). A line that may be a label waits until its end;
 * every other line goes on at once.
 */
export function dropAppLabels(stream: ReadableStream<UIMessageChunk>): ReadableStream<UIMessageChunk> {
  // text id -> the start of the current line, held while it may be a label; a line decided to be text is not held
  const held = new Map<string, string>()
  const inText = new Set<string>()
  const label = (line: string) => withoutAppLabels(line) === ''
  return stream.pipeThrough(
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      transform(chunk, ctl) {
        if (chunk.type === 'text-delta') {
          const id = chunk.id
          let text = (held.get(id) ?? '') + chunk.delta
          let out = ''
          held.delete(id)
          while (text) {
            const nl = text.indexOf('\n')
            if (inText.has(id)) {
              // the rest of a line that is text
              if (nl < 0) {
                out += text
                text = ''
              } else {
                out += text.slice(0, nl + 1)
                text = text.slice(nl + 1)
                inText.delete(id)
              }
              continue
            }
            const line = nl < 0 ? text : text.slice(0, nl + 1)
            if (nl >= 0) {
              if (!label(line)) out += line
              text = text.slice(nl + 1)
              continue
            }
            if (mayBeLabel(line)) held.set(id, line)
            else {
              out += line
              inText.add(id)
            }
            text = ''
          }
          if (out) ctl.enqueue({ ...chunk, delta: out })
          return
        }
        if (chunk.type === 'text-end') {
          const rest = held.get(chunk.id)
          if (rest && !label(rest)) ctl.enqueue({ type: 'text-delta', id: chunk.id, delta: rest })
          held.delete(chunk.id)
          inText.delete(chunk.id)
        }
        ctl.enqueue(chunk)
      },
      flush(ctl) {
        for (const [id, rest] of held) if (rest && !label(rest)) ctl.enqueue({ type: 'text-delta', id, delta: rest })
      },
    })
  )
}
