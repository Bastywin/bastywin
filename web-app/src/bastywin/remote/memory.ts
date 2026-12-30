/**
 * Long conversations in the phone chat. The router and the answers see only the last turns (router.ts
 * CONTEXT_TURNS), and one conversation with Bastywin goes on for days: a question about something said an hour
 * and two job reports ago ("remind me what you said about water without fire", "and the RAV4 search: which was
 * the cheapest?") found nothing to go on (12-27 Forta live test: a made-up answer, and a new search started for
 * a question about results already found).
 *
 * The usual remedy, small enough for a local model: recall. Earlier turns outside the recent window are scored
 * against the new message by the words they share (rarer words count more, word endings ignored, so "воду" finds
 * "воды" and "RAV4" finds "RAV"), and the best one or two exchanges go with the message as "earlier in this
 * conversation". Nothing leaves the computer; no embedding model is needed.
 */
import { recentLines, type ChatLine } from './router'

const STOP = new Set(
  (
    'the a an and or but if then of to in on at for from by with about as is are was were be been it its this that these those ' +
    'what which who whom how why when where do does did can could would should will you your yours me my mine we our they them ' +
    'their he she his her i am not no yes so too very just also there here than more most some any all one ones again please ' +
    'и в во на с со к ко о об от до за из у по для что как это этот эта эти тот та те так же ли не нет да но а или если то ' +
    'бы был была были быть есть мне меня мой моя мои ты тебя твой вы вас ваш ваша мы нас наш они их он она его её ее им ' +
    'там тут здесь ещё еще уже только тоже очень можно нужно надо какой какая какие который которая которые кто где когда ' +
    'почему зачем сколько чем тогда теперь сейчас всё все всего'
  ).split(/\s+/)
)

/** The words of a text that carry meaning, lower case, without punctuation. */
export function words(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => (w.length >= 3 || /\d/.test(w)) && !STOP.has(w))
}

/** Same word, other ending: "воду"/"воды", "car"/"cars", "RAV4"/"RAV" (a shared start of 3+ letters, at most 2 letters apart). */
export function sameWord(a: string, b: string): boolean {
  if (a === b) return true
  const n = Math.min(a.length, b.length)
  let p = 0
  while (p < n && a[p] === b[p]) p++
  return p >= 3 && p >= Math.min(a.length, b.length) - 2 && Math.max(a.length, b.length) - p <= 4
}

export const RECALL_LINES = 4
const RECALL_CHARS = 1800
const RECALL_LINE = 700

/**
 * Earlier lines of the conversation (outside the recent window) that the latest message is about: at most two
 * exchanges, oldest first, long ones cut. Empty when nothing older shares enough with it.
 */
export function recall(lines: ChatLine[], recentCount = recentLines(lines).length): ChatLine[] {
  const lastUser = [...lines].reverse().find((l) => l.role === 'user')?.text ?? ''
  const query = [...new Set(words(lastUser))]
  const older = lines.slice(0, Math.max(0, lines.length - recentCount))
  if (!query.length || !older.length) return []
  const bags = older.map((l) => [...new Set(words(l.text))])
  // the same question asked again, and its old answer: not recalled, the answer is made afresh. 12-30 real-app phone
  // run 9: "How do I stay warm at night in the forest if I have no tent?", asked in run 8 too, was answered by copying
  // the old answer as recalled, cut at 700 characters mid-word, «…if you're struggling to maintain y …», with the
  // indoor advice the library check now leaves out
  const repeat = new Set<number>()
  older.forEach((l, i) => {
    if (l.role !== 'user') return
    const b = bags[i]
    const shared = query.filter((q) => b.some((w) => sameWord(q, w))).length
    if (shared >= 0.8 * query.length && shared >= 0.8 * b.length) {
      repeat.add(i)
      if (older[i + 1]?.role === 'assistant') repeat.add(i + 1)
    }
  })
  // a word found in many older lines tells little ("найди", "please"): rarer words weigh more
  const df = (q: string) => bags.filter((b) => b.some((w) => sameWord(q, w))).length
  const weight = new Map(query.map((q) => [q, Math.log(1 + older.length / Math.max(1, df(q)))]))
  const scores = bags.map((b, i) => {
    if (repeat.has(i)) return 0
    let s = 0
    let hits = 0
    for (const q of query) {
      if (b.some((w) => sameWord(q, w))) {
        s += weight.get(q) ?? 0
        hits++
      }
    }
    // one shared word is chance; two, or one rare long word (a name, a model), is a topic
    return hits >= 2 || query.some((q) => q.length >= 4 && /\d/.test(q) && b.some((w) => sameWord(q, w))) ? s : 0
  })
  // an exchange: a person's line with the answer after it, or an answer (a job report) with the question before it
  const picked = new Set<number>()
  const order = scores.map((s, i) => [s, i] as const).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0])
  for (const [, i] of order) {
    if (picked.size >= RECALL_LINES) break
    const pair = older[i].role === 'user' ? [i, i + 1] : i > 0 && older[i - 1].role === 'user' ? [i - 1, i] : [i]
    for (const j of pair) if (j < older.length) picked.add(j)
  }
  const out: ChatLine[] = []
  let used = 0
  for (const i of [...picked].sort((a, b) => a - b).slice(0, RECALL_LINES + 1)) {
    const t = older[i].text.trim()
    const text = t.length > RECALL_LINE ? cutLine(t) : t
    if (used + text.length > RECALL_CHARS) break
    used += text.length
    out.push({ role: older[i].role, text })
  }
  return out
}

/** A long recalled line cut at its last sentence end in the limit, else at a word ("…" then): never mid-word. */
function cutLine(t: string): string {
  const head = t.slice(0, RECALL_LINE)
  const end = Math.max(...['. ', '.\n', '! ', '? ', '\n'].map((m) => head.lastIndexOf(m)))
  return end >= RECALL_LINE / 2 ? head.slice(0, end + 1).trim() : `${head.replace(/\s+\S*$/, '')} …`
}

/** The recalled lines as a block for a prompt. */
export function recallBlock(lines: ChatLine[]): string {
  if (!lines.length) return ''
  return `Earlier in this conversation (recalled because the last message may be about it):\n${lines.map((l) => `${l.role === 'user' ? 'Person' : 'Bastywin'}: ${l.text}`).join('\n')}`
}
