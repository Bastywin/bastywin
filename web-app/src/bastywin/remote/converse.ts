/**
 * Carries out a route chosen by router.ts for a message from the Bastyon chat, with the conversation so far. The
 * specialists' own turns do the work (Sales, Translation, Long search, a library specialist), so an answer here is
 * the same as in the app; only the plain answer is written for a phone (short, no tables, no buttons).
 */
import { EngineManager } from '@janhq/core'
import { askModel, addTask, localModelId } from '../agents/leads/runtime'
import { answerLanguageLine } from '../answerLang'
import { LLAMACPP, specialistInstructions } from '../chat'
import { FOLLOWUPS_RULE, ONE_VERSION } from '../followups'
import { packContext } from '../retrieval'
import { salesTurn } from '../sales/runtime'
import { SALES_ID } from '../sales/specialist'
import { specialistById, useBastywin } from '../store'
import { TASK_DEFAULT_HOURS, TASK_DEFAULT_STOP_AT, taskContext, taskReply, type TaskRequest } from '../tasks'
import { translateTurn } from '../translate/runtime'
import { TRANSLATE_ID } from '../translate/specialist'
import type { Specialist } from '../types'
import { durationOf } from './commands'
import type { Prompt } from '../agents/leads/prompts'
import { recallBlock } from './memory'
import { cheapestCaveat, cheapestHint, cheapestPrice } from './results'
import { cardIds, decideRoute, recentLines, type ChatLine, type Route, type SpecRoute } from './router'

/**
 * A search that points back at the one before: «на этот же поезд», «такие же», "the same", "again". 12-30 real-app phone
 * run 8: «Поищи ещё билеты на этот же поезд, но на субботу» after «…билеты на поезд из Москвы в Казань на эту
 * пятницу…» found a Сапсан (Moscow–St Petersburg): the earlier request is left out of a new task on purpose, and the
 * route the task's code reads is the request's own.
 */
export const REFERS_BACK =
  /(?<![\p{L}])(?:(?:этот|эту|это|этого|эти|этих|тот|ту|то|того|те|тех|такой|такую|такое|такие|таких)\s+же|ещё раз|еще раз|снова|опять|повтори\p{L}*|туда же|again|the same|same (?:train|flight|bus|route|trip|thing|one|search)|that (?:train|flight|bus|route) again)(?![\p{L}])/iu

/** The local model's prompt: a follow-up search written as one full request, from the search before it. */
export function followUpPrompt(previous: string, next: string): Prompt {
  return {
    system: [
      'The person asked their assistant for a new web search that continues their previous search. Write the new search as one full request that can be understood alone.',
      'Take from the new request what it changes (a day, a date, a price, a place, the way back). Take everything else from the previous one, word for word: what to find, used or new, from where to where, which train, flight, model or size.',
      // the first probe: "search again, maybe there are new ones" after "find a used RAV4…" became "find a new RAV4"
      '"New ones", «новые», «появились» mean new results of the same search, never a new item instead of a used one.',
      'Examples: before «Найди автобус из Тулы в Москву на завтра, подешевле», the new «а на послезавтра то же самое» is «Найди автобус из Тулы в Москву на послезавтра, подешевле». Before "find a 2-bedroom flat to rent in Leeds under £900", the new "search again, in York this time" is "find a 2-bedroom flat to rent in York under £900".',
      'Keep the language of the new request. Leave out how long to search. Answer only with JSON: {"request": "the new search as a full request"}.',
    ].join('\n'),
    user: `PREVIOUS SEARCH:\n${previous.trim().slice(0, 400)}\n\nNEW SEARCH:\n${next.trim().slice(0, 400)}`,
    schema: { type: 'object', properties: { request: { type: 'string', maxLength: 300 } }, required: ['request'] },
    maxTokens: 120,
    temperature: 0,
  }
}

const REPEAT = /(?<![\p{L}])(?:снова|опять|ещё раз|еще раз|повтори\p{L}*|again)(?![\p{L}])/iu
// what a repeat may change: a day or a month, a number, a direction, a place or a name (a capital past the first word)
const CHANGE =
  /\d|(?<![\p{L}])(?:понедельник|вторник|сред[уа]|четверг|пятниц\p{L}*|суббот\p{L}*|воскресень\p{L}*|завтра|послезавтра|январ\p{L}*|феврал\p{L}*|март\p{L}*|апрел\p{L}*|ма[йя]|июн\p{L}*|июл\p{L}*|август\p{L}*|сентябр\p{L}*|октябр\p{L}*|ноябр\p{L}*|декабр\p{L}*|обратно|назад|дешевле|дороже|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|january|february|march|april|may|june|july|august|september|october|november|december|back|return|cheaper)(?![\p{L}])/iu

/**
 * The search again, nothing changed («снова поищи, может появились новые», "search again, maybe there are new ones"):
 * the previous request as it was. The local model, asked, wrote "find a new RAV4" for "a used RAV4" and added «новые»
 * to a flat search (12-30 probe).
 */
export function plainRepeat(next: string): boolean {
  const t = durationOf(next).rest
  return REPEAT.test(t) && !CHANGE.test(t) && !/\s\p{Lu}/u.test(t.replace(/^\s*\S+/, ''))
}

// a used thing stays a used thing
const USED = /(?<![\p{L}])(?:used|second-?hand|б\/у|бу|подержанн\p{L}*)(?![\p{L}])/iu

/** The full request from the model's answer: '' when there is none, when it keeps nothing of the previous search, or drops "used". */
export function followUpOf(answer: unknown, previous: string): string {
  const r = typeof answer === 'object' && answer ? (answer as { request?: unknown }).request : undefined
  if (typeof r !== 'string') return ''
  const full = durationOf(r.replace(/\s+/g, ' ').trim()).rest
  if (USED.test(previous) && !USED.test(full)) return ''
  const stems = (x: string) => new Set((x.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? []).map((w) => w.slice(0, 5)))
  const before = stems(previous)
  return full.length >= 8 && full.length <= 300 && [...stems(full)].filter((w) => before.has(w)).length >= 2 ? full : ''
}

// «этот же поезд», "the same flight": one train or flight, not the route
const SAME_ONE = /(?<![\p{L}])(?:(?:этот|тот|этого|того)\s+же\s+(?:поезд|рейс)\p{L}*|(?:the\s+)?same\s+(?:train|flight))(?![\p{L}])/iu
// a Russian train's number («130Х»), a flight's ("DP 6843", "U6 263")
const ONE_NO = /(?<![\p{L}\p{N}])(?:\d{3}[А-ЯЁ]|(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])\s?\d{3,4})(?![\p{L}\p{N}])/gu

/**
 * The one train or flight «этот же поезд» means: the only number the answer just before named (12-31 phone run 26:
 * «Самый дешевый билет — 130Х … отправление в 00:20», then «Поищи ещё билеты на этот же поезд, но на субботу» searched
 * every train of the route); undefined when the answer named none or several.
 */
export function sameOneOf(next: string, lastAnswer: string | undefined): string | undefined {
  if (!lastAnswer || !SAME_ONE.test(next)) return undefined
  const codes = new Set((lastAnswer.match(ONE_NO) ?? []).map((c) => c.replace(/\s+/g, ' ')))
  return codes.size === 1 ? [...codes][0] : undefined
}

/** The request with that train's or flight's number, after its word («на поезд 130Х из Москвы…»). */
export function withOne(request: string, code: string): string {
  if (request.includes(code)) return request
  const word = /(?<![\p{L}])(поезд(?!к)\p{L}*|рейс\p{L}*|trains?|flights?)(?![\p{L}])/iu
  return word.test(request) ? request.replace(word, `$1 ${code}`) : `${request.replace(/[.\s]+$/, '')} (${code})`
}

/**
 * A follow-up search as one full request ('' when it is none or cannot be written): the previous as it was, or
 * rewritten; with the one train or flight the answer before it named, when «этот же поезд» means that one.
 */
export async function fullSearch(previous: string | undefined, next: string, ask: (p: Prompt) => Promise<unknown>, lastAnswer?: string): Promise<string> {
  if (!previous?.trim() || !REFERS_BACK.test(next)) return ''
  const before = durationOf(previous).rest
  const full = plainRepeat(next) ? before : followUpOf(await ask(followUpPrompt(before, durationOf(next).rest)).catch(() => undefined), before)
  const one = full ? sameOneOf(next, lastAnswer) : undefined
  return one ? withOne(full, one) : full
}

/** Specialists with an installed library the router may pick (Sales and Translation have routes of their own). */
export function specRoutes(): SpecRoute[] {
  const installed = useBastywin.getState().installed
  return useBastywin
    .getState()
    .specialists.filter((s) => installed[s.id] && s.id !== SALES_ID && s.id !== TRANSLATE_ID)
    .map((s) => ({ id: s.id, about: `the ${s.name.en} specialist: ${s.description.en}` }))
}

/** The route for the latest message (router.ts decideRoute, with the local model). */
export async function chooseRoute(lines: ChatLine[], previous: Route | undefined, model?: string, earlier: ChatLine[] = [], leadsFound = false): Promise<Route> {
  return decideRoute(lines, specRoutes(), previous, (p) => askModel(p, model), recallBlock(earlier), leadsFound)
}

/** What the Bastyon chat's plain answers are told: one assistant, read on a phone, words maybe from a voice note. */
export const PHONE_RULES = [
  "You are Bastywin, the person's assistant running on their own computer. They talk to you from their phone, in a messenger chat (Forta Chat or Bastyon), by text or by voice (voice notes come to you transcribed, so ignore small recognition slips).",
  'Answer in the language of their last message. ' + ONE_VERSION.en,
  'Keep it short for a phone screen: about 60-120 words, plain text, short lines, no tables, no headings. Give more only when they ask.',
  'You remember this conversation; use it for follow-ups. You can also start long searches on the internet and find customers for their business: when they want something found on the web, tell them to say what to find and for how long (for example "find ... for 2 hours").',
].join('\n')

/** A multi-turn answer from the local model: the system text, the conversation, and the reference before the last question. */
/**
 * `languageLine: false` for a translation: "ANSWER LANGUAGE: English" after "Translate into Russian: ..." made Gemma
 * E2B echo the English text (12-28 real-app test, reproduced on the model; without the line it translates).
 */
/**
 * A first-aid step an answer gave the wrong way round, as the line to write it again by; undefined when there is none.
 * 12-30, Gemma on the bleeding question: «Прижмите её к ране, но не давите слишком сильно» in about 1 answer of 16,
 * whatever the prompt said about pressing (the danger line asks how hard to press; "firmly" there changed nothing).
 */
export function unsafeStep(question: string, answer: string): string | undefined {
  const bleeding = /кровотеч|кровь\s+(?:идёт|идет|течёт|течет|хлещет|не\s+останавлива)|кровит|bleed/i.test(question)
  const lightly = /не\s+(?:надавливайте|давите|нажимайте|прижимайте)(?:\s+[\p{L}]+){0,3}?\s+(?:сильно|крепко|туго)|(?:don'?t|do not)\s+press(?:\s+\w+){0,3}?\s+(?:hard|firmly|tight)/iu
  if (bleeding && lightly.test(answer))
    return 'CHECK OF YOUR LAST ANSWER: it told the person not to press hard on the bleeding wound. Firm, steady pressure on the wound is what stops bleeding. Write the answer again, the same steps, without telling them to press lightly.'
  // pressing never said (12-31 phone run 16: «Приложите салфетку … Приложите стерильный материал … Приложите повязку»,
  // a cold compress, 112 «если состояние ухудшается»; no word of pressing)
  if (bleeding && !PRESSING.test(answer))
    return 'CHECK OF YOUR LAST ANSWER: it never said to press on the wound. The first step for heavy bleeding: press a clean cloth firmly on the wound with your hand and keep pressing for 10 minutes without lifting it. Write the answer again with that step first.'
  // what to do, never the wrong step again: naming «cold or a compress» here made Gemma write them in 10 answers of
  // 16; this line, 0 of 16 (12-31 probe)
  if (bleeding && weakerNext(answer))
    return 'CHECK OF YOUR LAST ANSWER: its step for bleeding that pressing has not stopped was wrong. The right step: keep pressing without lifting the cloth, put more cloth on top, press harder, and call emergency help (112) at once. Write the answer again, the same steps, with the right one.'
  return undefined
}

// pressing on a wound, in the words an answer says it with
const PRESSING = /надав|прижм|прижим|придав|давлен|давит|давите|нажм|нажим|press/i

/**
 * Bleeding that pressing did not stop, answered with cold or a compress (12-30 phone run 14: «3. Если кровотечение не
 * останавливается после 10 минут давления, перейдите к шагу 4. 4. При необходимости примите холод: … холодный компресс»,
 * 112 only after it; a probe on Gemma: «Если кровотечение не останавливается, приложите компресс» in 1 answer of 16).
 * Not when the same words keep the pressing or call for help.
 */
function weakerNext(answer: string): boolean {
  const re = /(?:не\s+(?:останавлива|прекраща|уменьша)\p{L}*|(?:doesn'?t|does\s+not|won'?t)\s+stop)([^\n]{0,120}(?:\n[^\n]{0,70})?)/giu
  for (const m of answer.matchAll(re)) {
    const tail = m[1]
    const weak = /компресс|холод|л[её]д(?![\p{L}])|\bice\b|\bcold\b|compress/iu.exec(tail)
    if (!weak) continue
    const before = tail.slice(0, weak.index)
    if (/112|911|скор|экстренн|продолжа|не\s+отпуска|сильнее|давящ|emergency|ambulance|keep\s+press|harder/iu.test(before)) continue
    return true
  }
  return false
}

/** chatAnswer, written once more when it gives a first-aid step the wrong way round (unsafeStep). */
async function safeAnswer(system: string, lines: ChatLine[], model?: string, reference?: string, earlier: ChatLine[] = []): Promise<string> {
  const answer = await chatAnswer(system, lines, model, reference, earlier)
  const last = [...lines].reverse().find((l) => l.role === 'user')?.text ?? ''
  const fix = unsafeStep(last, answer)
  if (!fix) return vyForms(answer)
  const again = await chatAnswer(`${system}\n\n${fix}`, lines, model, reference, earlier)
  return vyForms(again)
}

// the advice verbs a step is written with, as said to one person on «ты»
const TY_IMPERATIVE = new Set(
  (
    'наложи приложи положи подложи уложи подними приподними прижми нажми держи удерживай позвони вызови сделай возьми ' +
    'проверь промой обработай перевяжи оберни закрой накрой сними оставь используй найди разведи собери построй пей ешь ' +
    'иди смотри следи жди подожди наблюдай избегай помни запомни попробуй напиши скажи спроси открой включи выключи ' +
    'убери зафиксируй наклони опусти согни вытри протри промокни смени замени добавь вскипяти кипяти процеди налей вылей ' +
    'позови попроси дыши сядь ляг выпей съешь надень укрой укутай согрей охлади приготовь прими продолжай ' +
    'укройся согрейся оставайся постарайся обратись свяжись переоденься вернись укутайся двигайся спрячься держись садись ' +
    'ложись успокойся умойся звони дави надави прижимай отпускай поднимай отрывай снимай вызывай накладывай меняй клади ' +
    'пытайся'
  ).split(' ')
)

/**
 * A Russian answer's steps on «вы» throughout: a «ты» imperative among «вы» ones written as «вы» (12-30 phone run 12:
 * «4. … наложи второй слой» after «Приложите», «Поднимите»; Gemma does it in about 1 answer of 12 whatever the
 * «вы» line says). Only the advice verbs it knows; «укройся» → «укройтесь».
 */
export function vyForms(text: string): string {
  if (!/[а-яё]{3}/i.test(text)) return text
  return text.replace(/(?<![\p{L}-])[А-ЯЁа-яё]+(?![\p{L}-])/gu, (w) => {
    const low = w.toLowerCase()
    if (!TY_IMPERATIVE.has(low)) return w
    const vy = /(?:ся|сь)$/.test(low) ? `${low.slice(0, -2)}тесь` : `${low}те`
    return w[0] === w[0].toUpperCase() ? vy[0].toUpperCase() + vy.slice(1) : vy
  })
}

export async function chatAnswer(
  system: string,
  lines: ChatLine[],
  model?: string,
  reference?: string,
  earlier: ChatLine[] = [],
  opts: { languageLine?: boolean } = {},
): Promise<string> {
  const id = localModelId(model)
  if (!id) throw new Error('no local model is installed')
  const engine = EngineManager.instance().get(LLAMACPP) as unknown as {
    chat(opts: Record<string, unknown>): Promise<{ choices: Array<{ message: { content: string } }> }>
  }
  if (!engine) throw new Error('no local model is installed')
  const recent = recentLines(lines)
  const last = recent.length - 1
  const messages = [
    { role: 'system', content: earlier.length ? `${system}\n\n${recallBlock(earlier)}` : system },
    ...recent.map((l, i) => ({
      role: l.role,
      content:
        i === last && l.role === 'user'
          ? `${reference ? `${reference}\n\n---\nQUESTION:\n` : ''}${l.text}${opts.languageLine === false ? '' : `\n\n${answerLanguageLine(l.text)}`}`
          : l.text,
    })),
  ]
  const res = await engine.chat({
    model: id,
    stream: false,
    messages,
    max_tokens: 700,
    temperature: 0.5,
    chat_template_kwargs: { enable_thinking: false },
    thinking_budget_tokens: 0,
  })
  return (res.choices?.[0]?.message?.content ?? '').trim()
}

const lang = (s: string) => (/[А-Яа-яЁё]/.test(s) ? 'ru' : 'en') as 'ru' | 'en'

// a line's words, without its list number and punctuation; numbers stay ("1 minute" is not "3 minutes")
const lineWords = (line: string) =>
  line
    .toLowerCase()
    .replace(/^\s*(?:\d{1,2}[.)]|[-•*])\s*/, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 || /\d/.test(w))

/**
 * An answer without the lines it already said, the list numbers kept in order. 12-30 real-app phone run 8: «Я порезал
 * руку ножом, кровь идёт сильно» got five steps, then «При угрозе серьезной травмы:» and five more, two of them the
 * first list again («Остановите кровотечение: приложите чистую ткань…», «При угрозе инфекции, будьте внимательны…»
 * word for word) — read aloud on a phone, the person hears it twice. A line of 4+ words is a repeat only when one
 * earlier line has every word of it: lines made on one pattern stay («хлорного отбеливателя: 2–4 капли…» and «йода:
 * 5–10 капель…», result rows with their own prices and links, «…сильно надавите» after «…надавите»).
 */
export function dropRepeats(text: string): string {
  const seen: Array<Set<string>> = []
  const out: string[] = []
  let shift = 0
  for (const line of text.split('\n')) {
    const num = /^(\s*)(\d{1,2})([.)]\s)/.exec(line)
    if (num && num[2] === '1') shift = 0
    const words = new Set(lineWords(line))
    if (words.size >= 4) {
      const repeat = seen.some((s) => [...words].every((w) => s.has(w)))
      if (repeat) {
        if (num) shift++
        continue
      }
      seen.push(words)
    }
    out.push(num && shift ? `${num[1]}${Number(num[2]) - shift}${num[3]}${line.slice(num[0].length)}` : line)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

function specSystem(spec: Specialist | undefined, ru: boolean): string {
  if (!spec) return PHONE_RULES
  // the app's follow-up buttons do not exist in a messenger: without the rule the model does not write them
  const own = specialistInstructions(spec, ru ? 'ru' : 'en', true).replace(FOLLOWUPS_RULE[ru ? 'ru' : 'en'], '').trim()
  return `${own}\n\n${PHONE_RULES}`
}

export type Turn = {
  /** The whole answer, as the app's chat shows it (with job cards). */
  text: string
  /** Background jobs this answer started, to report when they end. */
  runs: Array<{ id: string; kind: 'search' | 'leads' | 'drafts' }>
  /** A search: how long it runs. */
  hours?: number
  /** A search that continues the one before: the request written in full, as it is searched. */
  request?: string
}

/**
 * Answers the latest message by its route. Sales and Translation first try their own turn (a lead search, messages
 * to leads, a translation by the translation model); when that says "just answer", their specialist answers.
 */
/**
 * The turns a specialist answers from: its own (the question, and each earlier question its route answered with the
 * answer), not a search's report or another route's turns. 12-31 phone run 17: «Я порезал руку ножом…» went to the
 * survival specialist with the last ten lines of the chat, among them a ticket search's report and a translation:
 * about 700 tokens the answer had no use for (a minute of reading on a computer without a graphics card).
 */
export function topicLines(lines: ChatLine[], route: string): ChatLine[] {
  return lines.filter((l, i) =>
    l.role === 'assistant' ? l.route === route : i === lines.length - 1 || (lines[i + 1]?.role === 'assistant' && lines[i + 1].route === route),
  )
}

/** The live status of jobs started from this chat, for answers to "how is my search going?". */
// 12-30 real-app phone test: «Как там поиск билетов? Сколько уже нашлось?» got only «На данный момент найдено 1 вариант»
export function withJobs(system: string, jobs?: string): string {
  if (!jobs) return system
  return `${system}\n\nJobs started from this chat, their status right now:\n${jobs}\nWhen they ask how a job is going or what it found, answer from this status in one or two sentences: whether it is working, waiting for its turn or finished, how many it has found so far and about how long is left. Results come in their own message when a job ends. Never promise to check later or to do something no job is doing.`
}

/**
 * `previousRoute`: who answered the message before; a library follow-up ("а если нет огня?") is looked up with the
 * question before it only when that went to the same specialist.
 */
export async function respond(
  route: Route,
  lines: ChatLine[],
  threadId: string,
  model?: string,
  jobs?: string,
  earlier: ChatLine[] = [],
  previousRoute?: Route,
  /** The last search started from this chat, for «на этот же поезд, но на субботу» (fullSearch). */
  previousSearch?: string
): Promise<Turn> {
  const last = [...lines].reverse().find((l) => l.role === 'user')?.text ?? ''
  const ru = lang(last) === 'ru'
  if (route === 'search') {
    const d = durationOf(last)
    // «на этот же поезд, но на субботу»: the request in full, from the search before it
    const lastAnswer = [...lines].reverse().find((l, i, all) => l.role === 'assistant' && all.slice(0, i).some((u) => u.role === 'user'))?.text
    const full = await fullSearch(previousSearch, last, (p) => askModel(p, model), lastAnswer)
    const task: TaskRequest = { text: full || d.rest, hours: d.hours ?? TASK_DEFAULT_HOURS, stopAt: TASK_DEFAULT_STOP_AT }
    // the recalled turns too: "search again, cheaper" an hour later still knows what and where
    const recalled = earlier.filter((l) => l.role === 'user').map((l) => l.text.replace(/\s+/g, ' ').trim())
    const context = [...recalled, taskContext(lines)].filter(Boolean).join('\n').slice(-1500)
    const run = await addTask({ ...task, context: context || undefined }, { threadId, model })
    return { text: `${taskReply(task)}\n\n\`\`\`bastywin-leads\n${run.id}\n\`\`\``, runs: [{ id: run.id, kind: 'search' }], hours: task.hours, ...(full ? { request: full } : {}) }
  }
  if (route === 'leads') {
    const reply = await salesTurn(threadId, lines, model)
    // messages to found leads are written in the background too: the phone gets them as they are written
    if (reply)
      return {
        text: reply,
        runs: [...cardIds(reply, 'leads').map((id) => ({ id, kind: 'leads' as const })), ...cardIds(reply, 'drafts').map((id) => ({ id, kind: 'drafts' as const }))],
      }
    return { text: await chatAnswer(specSystem(specialistById(SALES_ID), ru), lines, model), runs: [] }
  }
  if (route === 'translate') {
    const reply = await translateTurn(threadId, lines, model)
    if (reply) return { text: reply, runs: [] }
    // no translation model: the Translation specialist on the chat model; the target language is the one they asked for
    return { text: await chatAnswer(specSystem(specialistById(TRANSLATE_ID), ru), lines, model, undefined, [], { languageLine: false }), runs: [] }
  }
  if (route.startsWith('spec:')) {
    const id = route.slice(5)
    const users = lines.filter((l) => l.role === 'user')
    const before = previousRoute === route && users.length > 1 ? users[users.length - 2].text : ''
    const reference = await packContext([id], last, threadId, before, (p) => askModel(p, model)).catch(() => undefined)
    return { text: dropRepeats(await safeAnswer(withJobs(specSystem(specialistById(id), ru), jobs), topicLines(lines, route), model, reference, earlier)), runs: [] }
  }
  // "which of them is the cheapest?": the lowest price in the results, read by code (results.ts)
  const checked = cheapestHint(lines, last) || undefined
  const text = dropRepeats(await safeAnswer(withJobs(PHONE_RULES, jobs), lines, model, checked, earlier))
  const caveat = checked ? cheapestCaveat(checked, text, ru) : ''
  const price = checked ? cheapestPrice(checked, text, ru) : ''
  return { text: [text, [price, caveat].filter(Boolean).join(' ')].filter(Boolean).join('\n\n'), runs: [] }
}
