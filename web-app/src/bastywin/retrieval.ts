import { embedTexts } from '@janhq/core'
import { searchCollection } from '@janhq/tauri-plugin-vector-db-api'
import { useThreads } from '@/hooks/useThreads'
import { RAG_CANDIDATES, RAG_MAX_GAP, RAG_MIN_SCORE, RAG_TOP_K } from './config'
import { ANSWER_LENGTH, MORE_DETAIL } from './chat'
import { useMessages } from '@/hooks/useMessages'
import { answerLanguageLine } from './answerLang'
import { webSearchActive } from './online'
import { specialistById, useBastywin } from './store'
import { passageBody } from './sales/examples'
import type { Prompt } from './agents/leads/prompts'

/** Asks the local model for JSON (agents/leads/runtime askModel); passed in, so this file stays free of the engine. */
export type PassageJudge = (p: Prompt) => Promise<unknown>

/**
 * A writing example or a short craft guide of the Sales library (bastywin-packs-src make_sales_examples.py): its
 * first line is "<channel or Guide> · <language> · ...". The model learns the approach from those and never cites
 * them; every other passage (Sales know-how, Buying, Survival) is reference material to use and cite.
 */
export function isWritingExample(text: string): boolean {
  const body = text.trim().replace(/^\[[^\]\n]*\]\s*/, '')
  return / · (English|Русский)(?=\s|$)/.test(body.split('\n', 1)[0])
}

/** The specialist a chat belongs to (the leading one when several were chosen), if it has any. */
export function specialistIdOfThread(threadId?: string): string | undefined {
  return specialistIdsOfThread(threadId)[0]
}

/**
 * All specialists chosen for a chat, the leading one first. Chosen before the first message and fixed for the
 * chat (owner 12-22). Chats from before 12-22 have one `specialistId`.
 */
export function specialistIdsOfThread(threadId?: string): string[] {
  if (!threadId) return []
  return specialistIdsOfMeta(useThreads.getState().threads[threadId]?.metadata)
}

export function specialistIdsOfMeta(metadata: unknown): string[] {
  const meta = metadata as { bastywin?: { specialistId?: string; specialistIds?: string[] } } | undefined
  const ids = meta?.bastywin?.specialistIds
  if (Array.isArray(ids) && ids.length) return ids
  return meta?.bastywin?.specialistId ? [meta.bastywin.specialistId] : []
}

/**
 * Looks up the knowledge packs of the chat's specialists for the latest question and returns a system-prompt
 * block with the best passages. With several specialists every library is searched, but the passages share one
 * budget (the best ones win), so a small model does not get three times as much to read. Works with every model
 * (no tool calling needed). Returns undefined when no chosen specialist has a library, or nothing relevant is found.
 */
export async function specialistContext(threadId: string | undefined, question: string, judge?: PassageJudge): Promise<string | undefined> {
  return packContext(specialistIdsOfThread(threadId), question, threadId, undefined, judge)
}

/**
 * The check of the passages found before the answer: which of them help with the person's situation. The library is
 * searched by meaning, and a passage that shares the question's words but is about another situation scores as well
 * as the right one (12-30 real-app phone test: "I cut my hand with a knife, it bleeds a lot" got a passage on
 * hand-to-hand fighting, which the answer then named as a source). The local model reads the titles and openings.
 */
export function fitPrompt(question: string, passage: string): Prompt {
  const b = passageBlock(passage)
  return {
    system: [
      'You check a passage found in an offline library before an assistant answers a question with it.',
      // one passage at a time, the person's need named first: with three passages in one answer the app's small model
      // (Gemma 4 E2B) kept «escape principles in fighting» for a deep knife cut and left out the fire-making passages
      // for «как развести огонь без спичек»; this way it was right 11 times of 12 against 9 (12-30 probe on the
      // Survival pack's real passages, rel probe3/judge2-probe.test.ts)
      'First say in a few words what the person needs right now, from the question. Then say in a few words what the passage is about, then whether it gives what the person needs: steps they can follow in their own situation. A passage on another situation, on another place (a house for a night outdoors), on fighting, on buying or packing supplies, or on preventing a problem they already have does not.',
      'Answer only with JSON: {"need": "a few words", "about": "a few words", "helps": true or false}.',
    ].join('\n'),
    user: `QUESTION:\n${question.trim()}\n\nPASSAGE:\n${b.length > 600 ? `${b.slice(0, 600)} …` : b}`,
    schema: {
      type: 'object',
      properties: { need: { type: 'string', maxLength: 80 }, about: { type: 'string', maxLength: 80 }, helps: { type: 'boolean' } },
      required: ['need', 'about', 'helps'],
    },
    maxTokens: 100,
    temperature: 0,
  }
}

/**
 * A follow-up rewritten as a question that stands alone (12-30 real-app phone test: «А если нет огня, как тогда быть?»
 * after a question on making river water safe was looked up and answered as keeping warm, though the previous
 * question was named next to it). The library is searched with it and the answer is asked to answer it.
 */
export function standalonePrompt(previous: string, question: string): Prompt {
  return {
    system: [
      'You rewrite a follow-up question so that it can be understood alone, in the sense of the question before it.',
      `Examples: before "How do I treat a burn on my hand?", the follow-up "and for a child?" is "How do I treat a burn on a child's hand?". Before «Чем кормить собаку после операции?», the follow-up «А если она не ест?» is «Что делать, если собака не ест после операции?».`,
      'Keep the language of the follow-up. Answer only with JSON: {"question": "the follow-up as a full question"}.',
    ].join('\n'),
    user: `QUESTION BEFORE:\n${previous.trim().slice(0, 500)}\n\nFOLLOW-UP:\n${question.trim().slice(0, 500)}`,
    schema: { type: 'object', properties: { question: { type: 'string', maxLength: 400 } }, required: ['question'] },
    maxTokens: 120,
    temperature: 0,
  }
}

/** The rewritten question from the model's answer; '' when there is none to use. */
export function standaloneOf(answer: unknown): string {
  const q = typeof answer === 'object' && answer ? (answer as { question?: unknown }).question : undefined
  return typeof q === 'string' && q.trim().length >= 5 && q.trim().length <= 400 ? q.trim() : ''
}

/** Whether the check kept the passage: only a plain "helps": false leaves it out (no answer or broken JSON keeps it). */
export function fits(answer: unknown): boolean {
  return !(typeof answer === 'object' && answer && (answer as { helps?: unknown }).helps === false)
}

// a person outdoors: in a forest, the mountains, a tent or on a hike
const OUTDOORS =
  /(?<![\p{L}])(?:forest|woods|wilderness|mountains?|tent|hik(?:e|ing)|camping|outdoors|in the wild|лес|лесу|леса|лесом|тайг\p{L}*|гор(?:ах|ы)|палатк\p{L}*|поход\p{L}*|на природе|в поле)(?![\p{L}])/iu
// …unless the question is about a home all the same
const AT_HOME = /(?<![\p{L}])(?:home|house|flat|apartment|indoors?|outage|power cut|blackout|дом\p{L}*|квартир\p{L}*|отключ\p{L}*|электричеств\p{L}*)(?![\p{L}])/iu
// a passage title on a home or a power outage ("off-grid" cooking on a campfire is not one)
const HOME_TITLE = /outage|grid[- ]down|grid collapse|power grid|without power|no power|(?<![\p{L}])(?:home|homes|house|household|indoors?|urban|apartment)(?![\p{L}])/iu

/**
 * A passage on a home or a power outage for a person outdoors, by its title (before the book's name in brackets).
 * 12-30 real-app phone run 8: «How do I stay warm at night in the forest if I have no tent?» kept «Staying warm in a
 * cold-weather outage: sealing drafts and microclimates» through the local model's check (it read "warm"), and the
 * answer told the person what helps "indoors" and cited it; the Survival pack is mostly about homes in a grid-down.
 */
export function homeForOutdoors(question: string, passage: string): boolean {
  if (!OUTDOORS.test(question) || AT_HOME.test(question)) return false
  const m = /^\s*\[([^\]\n]{1,200})\]/.exec(passage)
  const title = m ? m[1].replace(/\s*\([^()]*\)\s*$/, '') : passage.slice(0, 100)
  return HOME_TITLE.test(title)
}

/** The reference block from the libraries of these specialists (those with an installed pack) for a question. */
/**
 * `previous`: the question before this one when the caller knows it belongs to the same topic (the phone chat mixes
 * topics: it passes one only when the previous message went to the same specialist); '' for none. Undefined: the
 * chat's own previous question.
 */
export async function packContext(
  ids: string[],
  question: string,
  threadId?: string,
  previous?: string,
  /** The local model, to keep only the passages that fit the situation (fitPrompt); without it all are kept. */
  judge?: PassageJudge
): Promise<string | undefined> {
  const withPacks = ids.filter((id) => useBastywin.getState().installed[id])
  if (!withPacks.length || !question.trim()) return undefined
  const asked = searchText(threadId, question, previous)
  // the follow-up's own question, when it was looked up with the one before (searchText)
  const continues = asked !== question && !/^\s*(?:m|м)\s*$/.test(question) && question.trim() !== MORE_DETAIL.en && question.trim() !== MORE_DETAIL.ru ? asked.slice(0, asked.lastIndexOf('\n')).trim() : ''
  // a follow-up as a full question, by the local model; the joined questions when it gives none
  const full = continues && judge ? standaloneOf(await judge(standalonePrompt(continues, question)).catch(() => undefined)) : ''
  const lookFor = full || asked
  let vectors: number[][]
  try {
    vectors = await embedTexts([lookFor.slice(0, 2000)])
  } catch (e) {
    console.warn('[bastywin] embedding failed, answering without the knowledge pack', e)
    return undefined
  }
  const found = (
    await Promise.all(
      withPacks.map((sid) =>
        searchCollection(useBastywin.getState().installed[sid].collection, vectors[0], RAG_CANDIDATES, RAG_MIN_SCORE, 'linear').catch((e) => {
          console.warn('[bastywin] pack search failed', sid, e)
          return []
        })
      )
    )
  ).flat()
  const hits = sharpest(found)
  if (!hits.length) return undefined
  const name = withPacks
    .map((sid) => specialistById(sid))
    .map((spec, i) => (spec ? `${spec.name.en} / ${spec.name.ru}` : withPacks[i]))
    .join('", "')
  const examples = hits.filter((h) => isWritingExample(h.text))
  let reference = hits.filter((h) => !isWritingExample(h.text))
  const outdoors = reference.filter((h) => !homeForOutdoors(lookFor, h.text))
  if (outdoors.length < reference.length) console.info('[bastywin] home and power-outage passages left out for a question outdoors:', reference.length - outdoors.length)
  reference = outdoors
  if (judge && reference.length) {
    const kept: typeof reference = []
    for (const h of reference) if (fits(await judge(fitPrompt(lookFor, h.text)).catch(() => undefined))) kept.push(h)
    if (kept.length < reference.length) console.info('[bastywin] library passages that do not fit the question left out:', reference.length - kept.length)
    reference = kept
  }
  const out: string[] = []
  // none of the passages fits (the check left them all out): the answer comes from the model's own knowledge, still
  // concrete and still read as the follow-up it is (12-30 real-app phone test: «А если через десять минут кровь всё
  // ещё не останавливается?» lost its sense with no block at all)
  if (!reference.length && !examples.length) {
    if (!judge || !hits.some((h) => !isWritingExample(h.text))) return undefined
    out.push(OWN_KNOWLEDGE, ...dangerLines(`${lookFor}\n${question}`), /[А-Яа-яЁё]/.test(question) ? ANSWER_LENGTH.ru : ANSWER_LENGTH.en, answerLanguageLine(question))
    if (continues) out.push('', continuesLine(continues, full))
    return out.join('\n')
  }
  if (reference.length) {
    out.push(
      `REFERENCE MATERIAL from the "${name}" knowledge ${withPacks.length > 1 ? 'packs' : 'pack'} (offline library). Each passage starts with a "Source:" line naming where it comes from.`,
      ...(webSearchActive()
        ? ['This library is your main source. Use web search only for what these passages do not cover or for current information (news, prices, laws, weather); never instead of the library.']
        : []),
      '',
      reference.map((h) => passageBlock(h.text)).join('\n\n---\n\n'),
      ''
    )
  }
  // how to answer, after the passages, next to the question: the app's small model (Gemma 4 E2B) followed the passage
  // nearest the question and not the rules above the passages (12-30 real-app phone test: a deep cut got «Часто мойте
  // руки с мылом» from a prevention passage with the urgent-steps rule at the top)
  const rules = reference.length
    ? [
        'HOW TO ANSWER:',
        // 12-23 offline test: "the library does not cover it" followed by vague advice helped nobody; a passage that
        // does not fit the situation (an indoor blackout tip for a night outdoors) misled the answer
        'Use a passage only where it fits the person\'s situation. Where none fits, answer from your own knowledge, concretely and correctly, without saying what the library lacks. When something can hurt someone (health, fire, gas, money, the law), name the specific danger and the rule that avoids it. If you used passages, end the answer with one short line "Sources:" listing their titles, each once; do not name sources anywhere else in the answer: nothing in brackets after sentences or list items.',
        ...dangerLines(`${lookFor}\n${question}`),
        // 12-30 real-app phone test: «Кипячение.» with no time, though the passage gives it
        "Keep each step's numbers from the passages (how long, how much, how hot, how far): a step without its number is no instruction.",
      ]
    : []
  if (examples.length) {
    // the Sales writing library: examples and guides to learn from, not sources to cite
    out.push(
      `EXAMPLES AND GUIDES from the "${name}" writing library (offline). When you write a message, learn the approach from them: ` +
        `open with the reader's own detail, give one useful thing, say plainly what the sender does, end with one easy question. ` +
        `Never copy their facts, names, numbers or sentences, and do not mention them or list them as sources.`,
      '',
      examples.map((h) => passageBody(h.text)).join('\n\n---\n\n'),
      ''
    )
  }
  out.push(...rules)
  // a message written from examples keeps its own length (the request says it); an answer from reference keeps the chat's
  if (reference.length) out.push(/[А-Яа-яЁё]/.test(question) ? ANSWER_LENGTH.ru : ANSWER_LENGTH.en)
  // the libraries are mostly American books: «2-4 капли на каждый кварта» (12-30 real-app phone test, Survival)
  if (reference.length && /[А-Яа-яЁё]/.test(question) && US_UNITS.test(reference.map((h) => h.text).join(' ')))
    out.push('В ответе по-русски переведите американские меры из материалов в метрические: кварта ≈ 1 л, галлон ≈ 3,8 л, унция ≈ 30 мл, чашка ≈ 240 мл, фут ≈ 30 см, дюйм ≈ 2,5 см, миля ≈ 1,6 км, фунт ≈ 450 г, градусы Фаренгейта — в градусы Цельсия.')
  out.push(answerLanguageLine(question))
  // last, next to the question: a small model answered «А если нет огня?» after a question on river water with how to
  // keep warm when this line came first, before the passages (12-30 phone tests)
  if (continues) out.push('', continuesLine(continues, full))
  return out.join('\n')
}

const continuesLine = (previous: string, full = '') =>
  full
    ? `THE QUESTION BELOW CONTINUES the person's previous question «${previous.slice(0, 300)}». In full it asks: «${full}». Answer that.`
    : `THE QUESTION BELOW CONTINUES the person's previous question «${previous.slice(0, 300)}»: answer it in that sense (for example, "and for a child?" after a question on a fever means a child's fever).`

const OWN_KNOWLEDGE =
  'No passage of the offline library fits this question. Answer from your own knowledge, concretely and correctly, without saying what the library lacks and without a "Sources:" line. When something can hurt someone (health, fire, gas, money, the law), name the specific danger and the rule that avoids it.'

// 12-30 real-app phone test: «Я порезал руку ножом, кровь идёт сильно» got «Часто мойте руки с мылом» and «оцените
// ситуацию», and its follow-up only «продолжайте давить» — no raising the hand, no more cloth on top, no tourniquet
const DANGER_NOW =
  'When the person is hurt or in danger right now, give the steps in the order to do them, each with the concrete how (where and how hard to press and for how long, what to raise, cool or cover, what not to do), then the sign that means calling emergency help (112 in Europe and Russia, 911 in North America); leave out advice that does not help at this moment.'

// a body hurt or ill right now: a wound, a burn, a bite, poisoning, breathing, cold injury, pain
const HURT =
  /(?:кров|порез|поранил|(?<![\p{L}])ран(?:а|у|ы|е|ой|ен\p{L}*)(?![\p{L}])|ожог|обж[её]г|ошпар|перелом|слома|вывих|растяж|ушиб|укус|укуси|ужал|отрав|задыха|подавил|не\s+дыш|сознани|обморок|судорог|приступ|инсульт|инфаркт|переохлажд|обмороз|отмороз|дрож|тошн|рвот|(?<![\p{L}])бол(?:ь|ит|ьно|и)(?![\p{L}])|травм|током|аллерги|отёк|отек|температур|bleed|blood|(?<![\p{L}])cut(?![\p{L}])|wound|(?<![\p{L}])burn(?:ed|t|s)?(?![\p{L}])|scald|broke|broken|fractur|sprain|bitten|(?<![\p{L}])bite(?![\p{L}])|sting|stung|poison|chok|breath|unconscious|passed\s+out|faint|seizure|stroke|heart\s+attack|hypotherm|frostbit|shiver|vomit|(?<![\p{L}])pain|hurt|injur|allerg|swell|swollen|fever|dizzy)/iu

/**
 * The urgent-steps line, for a question on a body hurt or ill right now. 12-31 probe on Gemma, «How do I stay warm at
 * night in the forest if I have no tent?» with no passage fitting: fire in 8 answers of 16 with the line, 13 of 16
 * without it («leave out advice that does not help at this moment»); 12-30 phone run 14 said no fire at all.
 */
export function dangerLines(question: string): string[] {
  return HURT.test(question) ? [DANGER_NOW] : []
}

/**
 * A library passage as the model reads it: "Source: <title>" on its own line, then the text. Packs store a
 * passage as "[Title] text"; numbered and bracketed, small models copied that shape into the answer as
 * "[[2] [Title]]" (12-21 test, Russian answer), so the model gets no brackets and no numbers to copy.
 */
export function passageBlock(text: string): string {
  const t = text.trim()
  const m = /^\[([^\]\n]{1,200})\]\s*/.exec(t)
  return m ? `Source: ${m[1].trim()}\n${t.slice(m[0].length)}` : t
}

const US_UNITS = /\b(?:quarts?|gallons?|ounces?|oz|cups?|feet|foot|ft|inch(?:es)?|miles?|pounds?|lbs?|°F|degrees F(?:ahrenheit)?)\b/i

const FOLLOW_START = /^\s*(?:а|и|но|или|ну|and|but|or|so|also|what about|how about|what if)(?=[\s,.!?]|$)/iu
const POINTING =
  /(?<![\p{L}])(?:это|этого|этому|этим|эти|его|её|ее|их|ним|ней|там|тогда|такой|такие|такого|it|its|that|this|them|those|these|there|then)(?![\p{L}])/iu

/**
 * A follow-up that means little without the question before it: "А если нет огня?", "and for a child?", "how long
 * does it keep?". Looked up alone, «нет огня» finds passages on making fire, not on water without fire.
 */
export function isFollowUp(question: string): boolean {
  const n = question.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length
  if (!n) return false
  return n <= 3 || (n <= 12 && (FOLLOW_START.test(question) || POINTING.test(question)))
}

/** The previous question of the chat, before this one. */
function previousQuestion(threadId: string | undefined, question: string): string | undefined {
  const texts = (threadId ? useMessages.getState().getMessages(threadId) : [])
    .filter((m) => m.role === 'user')
    .map((m) => (m.content ?? []).map((c) => c?.text?.value ?? '').join('').trim())
    .filter((t) => t && t !== MORE_DETAIL.en && t !== MORE_DETAIL.ru)
  // the question itself may already be in the chat
  if (texts.length && texts[texts.length - 1] === question.trim()) texts.pop()
  return texts[texts.length - 1]
}

/**
 * The text to look up in the library: a "More detail" follow-up means the previous question; another short
 * follow-up is looked up together with it.
 */
export function searchText(threadId: string | undefined, question: string, previous?: string): string {
  const q = question.trim()
  const prev = previous ?? previousQuestion(threadId, q)
  if (q === MORE_DETAIL.en || q === MORE_DETAIL.ru) return prev || question
  if (prev && isFollowUp(q)) return `${prev}\n${q}`
  return question
}

/**
 * The few passages worth reading: the best one, plus others that score nearly as well (within RAG_MAX_GAP),
 * at most RAG_TOP_K. A weak passage costs the model reading time and pulls the answer off topic.
 */
export function sharpest<T extends { score?: number }>(hits: T[]): T[] {
  if (!hits.length) return []
  const scored = [...hits].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
  const best = scored[0].score ?? 0
  return scored.filter((h) => (h.score ?? 0) >= best - RAG_MAX_GAP).slice(0, RAG_TOP_K)
}

/**
 * Puts the reference block in front of the latest user message (request copy only, nothing is saved).
 * Keeping it out of the system prompt leaves the earlier conversation byte-identical between turns, so
 * llama.cpp reuses its cache instead of re-reading the whole chat on every question.
 */
export function withReference<M extends { role: string; parts: unknown[] }>(messages: M[], reference?: string): M[] {
  if (!reference) return messages
  let last = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      last = i
      break
    }
  }
  if (last < 0) return messages
  const out = [...messages]
  out[last] = {
    ...messages[last],
    parts: [{ type: 'text', text: `${reference}\n\n---\nQUESTION:\n` }, ...messages[last].parts],
  }
  return out
}
