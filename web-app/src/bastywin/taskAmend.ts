/**
 * A task's own chat (owner 2027-01-01: "it should be done right in a chat that's created for the task or through the
 * audio, so it's like one separate chat for the task where it can be amended or follow ups can be done"). A message
 * written there, or said on the phone while a search from the phone is going, is one of three things:
 * - change: it changes or adds to what the search looks for («только онлайн и до 1500 за час», "in York this time",
 *   "search again"): the old search stops (what it found stays in its card) and the search starts again with the
 *   request written in full;
 * - ask: a question about the task or what it found ("which is cheapest so far?"): answered from its real results;
 * - other: anything else (thanks, a question about something else, a search for something else): answered as always.
 */
import type { Prompt } from './agents/leads/prompts'
import { durationOf } from './remote/commands'

export type TaskTurn = { kind: 'change'; request: string } | { kind: 'ask' } | { kind: 'other' }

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

/** The local model's prompt: what the message is to the task, and the request written in full when it changes it. */
export function taskTurnPrompt(task: string, message: string): Prompt {
  return {
    system: [
      'A person gave their assistant a web search task. Now they wrote a message in the task\'s chat. Decide what the message is.',
      '"change": it changes or adds to what the search should find: a condition, a day or date, a price limit, a place, a size, a kind, something to leave out, or it asks to search again. Then write the search as one full request that can be understood alone: what the message changes or adds, and everything else from the task word for word (what to find, used or new, from where to where).',
      '"ask": it asks about the task or about what it found: how it is going, which is cheapest or best, whether there is one with something, to show or explain results.',
      '"other": anything else: thanks, a question about something else, or a search for a different thing.',
      'Examples: task «Найди репетитора по математике в Казани», message «только онлайн и до 1500 за час» is change, request «Найди репетитора по математике в Казани, только онлайн, до 1500 рублей за час». Task "find a 2-bedroom flat to rent in Leeds under £900", message "in York this time" is change, request "find a 2-bedroom flat to rent in York under £900". Task "cheapest train from Moscow to Tula on Friday", message "which one is cheapest so far?" is ask. Message «спасибо» is other. Message "also find me a hotel there" is other.',
      'Keep the language of the message. Leave out how long to search. Answer only with JSON: {"kind": "change" or "ask" or "other", "request": "the full request when kind is change, else empty"}.',
    ].join('\n'),
    user: `TASK:\n${task.trim().slice(0, 400)}\n\nMESSAGE:\n${message.trim().slice(0, 400)}`,
    schema: {
      type: 'object',
      properties: { kind: { type: 'string', enum: ['change', 'ask', 'other'] }, request: { type: 'string', maxLength: 300 } },
      required: ['kind', 'request'],
    },
    maxTokens: 140,
    temperature: 0,
  }
}

/**
 * The turn from the model's answer. A change whose request keeps nothing of the task (or drops "used") is the task
 * with the message added, when the message is short enough to be one condition: the request is said back in full, so
 * a wrong guess is seen at once.
 */
export function taskTurnOf(answer: unknown, task: string, message: string): TaskTurn {
  const kind = typeof answer === 'object' && answer ? (answer as { kind?: unknown }).kind : undefined
  if (kind === 'ask') return { kind: 'ask' }
  if (kind !== 'change') return { kind: 'other' }
  const before = durationOf(task).rest
  const full = followUpOf(answer, before)
  if (full) return { kind: 'change', request: full }
  const said = durationOf(message).rest.replace(/\s+/g, ' ').trim()
  if (!said || said.length > 120) return { kind: 'other' }
  return { kind: 'change', request: `${before.replace(/[.!\s]+$/u, '')}, ${said.replace(/^[,;\s]+/u, '')}`.slice(0, 300) }
}

/** What the message is to the task: «снова поищи» is the task as it was; the rest is read by the local model. */
export async function taskTurn(task: string, message: string, ask: (p: Prompt) => Promise<unknown>): Promise<TaskTurn> {
  if (!task.trim() || !message.trim()) return { kind: 'other' }
  if (plainRepeat(message)) return { kind: 'change', request: durationOf(task).rest }
  const answer = await Promise.resolve()
    .then(() => ask(taskTurnPrompt(durationOf(task).rest, durationOf(message).rest)))
    .catch(() => undefined)
  return taskTurnOf(answer, task, message)
}

const ru = (s: string) => /[А-Яа-яЁё]/.test(s)

/**
 * A change read from a message in the task's chat is offered first (owner 2027-01-01: yes to "Update the task with this"
 * under the answer): the answer says the request in full and holds a button; pressing it changes the task. The offer
 * is kept here by its id (the answer holds only ```bastywin-amend <id>```), so the button works after a restart.
 */
export type AmendOffer = { threadId: string; runId: string; request: string; used?: boolean }

/**
 * Minutes a task's search has left, for "start over or keep the time left" (owner 2027-01-01: "ask the user if the
 * task needs to be restarted"): a paused one keeps what it had when it paused; undefined when it ended, has not
 * started, or runs every day (a daily task keeps its days).
 */
export function minutesLeftOf(run: { status: string; deadline?: number; pausedAt?: number; schedule?: unknown }, now = Date.now()): number | undefined {
  if (run.schedule || !run.deadline || !['running', 'paused'].includes(run.status)) return undefined
  const from = run.status === 'paused' && run.pausedAt ? Math.min(run.pausedAt, now) : now
  const m = Math.round((run.deadline - from) / 60_000)
  return m >= 1 ? m : undefined
}

// the answer to "start over or continue?" on the phone: short, in either language
const NO_CHANGE = /^(?:нет|не надо|не нужно|не меняй\p{L}*|отмена|отмени\p{L}*|оставь\p{L}*(?: как (?:есть|было))?|no|nope|cancel|leave it|keep it as it is)(?![\p{L}])/iu
const KEEP_TIME = /(?<![\p{L}])(?:продолж\p{L}*|оставш\p{L}*|continue|keep (?:the )?time|time left|remaining)(?![\p{L}])/iu
const START_OVER = /(?<![\p{L}])(?:заново|сначала|с начала|снова|начни\p{L}*|начать|restart|start over|again|from scratch|да|давай|ок|ok|okay|yes|sure)(?![\p{L}])/iu

/** What the person answered to "start over or keep the time left?": undefined when the message is about something else. */
export function restartAnswer(text: string): 'restart' | 'keep' | 'no' | undefined {
  const t = text.replace(/[«»"'.!?,]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!t || t.length > 60) return undefined
  if (NO_CHANGE.test(t)) return 'no'
  if (KEEP_TIME.test(t)) return 'keep'
  if (START_OVER.test(t)) return 'restart'
  return undefined
}
const OFFER_KEY = (id: string) => `bw-amend-${id}`

export function saveOffer(offer: AmendOffer, id = `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`): string {
  try {
    localStorage.setItem(OFFER_KEY(id), JSON.stringify(offer))
  } catch {
    /* storage full or off: the button then says the offer is gone */
  }
  return id
}

export function loadOffer(id: string): AmendOffer | undefined {
  try {
    const o = JSON.parse(localStorage.getItem(OFFER_KEY(id)) ?? 'null') as AmendOffer | null
    return o && typeof o.runId === 'string' && typeof o.request === 'string' && typeof o.threadId === 'string' ? o : undefined
  } catch {
    return undefined
  }
}

export function markOfferUsed(id: string) {
  const o = loadOffer(id)
  if (o) saveOffer({ ...o, used: true }, id)
}

/** The answer to a message that would change the task: the request in full, what changing does, the buttons. */
export function offerReply(request: string, message: string, id: string): string {
  const text = ru(message || request)
    ? `Могу изменить задачу так: «${request}». Текущий поиск остановится (найденное им останется в его карточке) и начнётся новый — заново или на оставшееся время, как выберете.`
    : `I can change the task to: "${request}". The current search stops (what it found stays in its card) and a new one starts, over again or for the time left, as you choose.`
  return `${text}\n\n\`\`\`bastywin-amend\n${id}\n\`\`\``
}

/** The change the person's message carries (sent by the "Update the task with this" button), if any. */
export function amendOf(metadata: unknown): { runId: string; request: string; offer?: string; keepTime?: boolean } | undefined {
  const a = (metadata as { bastywinAmend?: { runId?: unknown; request?: unknown; offer?: unknown; keepTime?: unknown } } | undefined)?.bastywinAmend
  return a && typeof a.runId === 'string' && typeof a.request === 'string' && a.request.trim()
    ? { runId: a.runId, request: a.request.trim(), offer: typeof a.offer === 'string' ? a.offer : undefined, ...(a.keepTime === true ? { keepTime: true } : {}) }
    : undefined
}

/** The person's message a button sends, as the chat shows it (with the choice, when there was one). */
export function amendMessage(request: string, how?: 'restart' | 'keep'): string {
  const r = ru(request)
  const tail = how === 'keep' ? (r ? ' · на оставшееся время' : ' · for the time left') : how === 'restart' ? (r ? ' · заново' : ' · start over') : ''
  return (r ? `Обновить задачу: «${request}»` : `Update the task: "${request}"`) + tail
}

/** The reply when the task was changed: the request in full, and that the old search stopped with its results kept. */
export function changedReply(request: string, message: string, minutes?: number): string {
  const r = ru(message || request)
  const time = minutes ? (r ? `, до ${timeText(minutes, 'ru')}` : `, for up to ${timeText(minutes, 'en')}`) : ''
  return r
    ? `Изменил задачу: теперь ищу «${request}»${time}. Прежний поиск остановлен, найденное им осталось в его карточке выше.`
    : `Task changed: I'm now looking for "${request}"${time}. The earlier search is stopped; what it found stays in its card above.`
}

/** 15 min, 1 h, 1.5 h. */
export function timeText(minutes: number, lang: 'en' | 'ru'): string {
  if (minutes < 60) return lang === 'ru' ? `${Math.round(minutes)} мин` : `${Math.round(minutes)} min`
  const h = Math.round(minutes / 30) / 2
  return lang === 'ru' ? `${h} ч` : `${h} h`
}

/**
 * The line after an answer about a task whose search still goes: how long is left and how many it found, written by
 * code (01-01 phone test: «Пока ничего подходящего не найдено.» alone, heard on a phone, sounds like the end).
 * '' when the search ended or the answer already says the time.
 */
export function goingLine(run: { status: string; deadline?: number; pausedAt?: number; schedule?: unknown; stats: { leads: number } }, answer: string, lang: 'en' | 'ru', now = Date.now()): string {
  const left = minutesLeftOf(run, now)
  if (!left || /\d+\s*(?:мин|min)/i.test(answer)) return ''
  const n = run.stats.leads
  return lang === 'ru'
    ? `Поиск ещё идёт: осталось ~${timeText(left, 'ru')}, найдено пока ${n}. Итог пришлю, когда закончу.`
    : `The search is still going: about ${timeText(left, 'en')} left, ${n} found so far. I'll send the results when it ends.`
}

/** The answer's instructions for a question about the task: from its status and results only, nothing invented. */
export function askSystem(facts: string, message: string): string {
  return [
    'You are the assistant of a person who gave you a web search task. Answer their question about the task from the facts below only, in a few short sentences, in the language of the question.',
    'Name offers or results with their price and link exactly as the facts give them. If the facts do not answer the question, say so plainly and say what the search is doing now. Never invent results, prices or links, and never promise to check later or to do something the task is not doing.',
    `The person can change the task by writing what to change in this chat; the search then starts again.`,
    '',
    'FACTS ABOUT THE TASK:',
    facts.trim().slice(0, 6000),
    '',
    ru(message) ? 'Answer in Russian.' : '',
  ]
    .filter((l, i, all) => l || all[i - 1])
    .join('\n')
    .trim()
}
