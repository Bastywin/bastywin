/**
 * Long search tasks from the chat (owner 12-22: "have a chat and do immediate, but also add a thing where it says
 * create a task and then the duration of the task ... use best practices"). The chat answers at once as always;
 * under an answer to a question that asks to find something ("find math tutors in Kazan", "where to buy ...",
 * "cheapest tickets ...") a "Create a task" chip offers a long search for a chosen time. The task starts at once
 * with a default (1 hour, stop at 25 good results), shows first results in minutes in a card in the chat, and the
 * person can stop, pause or change the time; it ends with a short "best results" answer and a notification.
 *
 * The chip is only an offer (the person decides), so a plain pattern decides when to show it; nothing starts by
 * itself from words in a message.
 */

/** Questions that ask to find, compare or choose something on the web, in the languages people use most here. */
const FIND_WORDS = new RegExp(
  [
    // English
    String.raw`\b(find|search|look(?:ing)? for|where (?:can|to|do|should) .{0,30}\b(?:buy|get|find|rent|stay|order|study|learn)|best|recommend|cheapest|cheap|compare|options for|list of|suppliers?|vendors?|tutors?|teachers?|coach(?:es)?|doctors?|lawyers?|tickets?|flights?|fares?|hotels?|apartments?|flats?|jobs?|courses?|schools?|how to get from|buy|purchase|for sale|clients?|customers?|buyers?|leads|keep looking)\b`,
    // Russian
    String.raw`(?:^|[^а-яё])(?:найди|найти|найдите|поищи|поиск|ищу|где (?:купить|найти|снять|заказать|учиться)|лучш|посоветуй|подбери|сравни|дешев|список|поставщик|репетитор|учител|преподавател|тренер|врач|юрист|билет|рейс|авиабилет|отел|гостиниц|квартир|ваканси|курс|школ|как добраться|ищи|купить|куплю|клиент|покупател|заказчик)`,
    // German, Spanish, French: the commonest words
    String.raw`\b(finde|suche|beste|günstigste|busca|encuentra|mejor|barato|trouve|cherche|meilleur|moins cher)\b`,
  ].join('|'),
  'i'
)

/** A question worth offering a long search for: it asks to find or compare things, and is not a one-word chat. */
export function taskHint(question: string): boolean {
  const q = question.trim()
  return q.length >= 8 && q.split(/\s+/).length >= 2 && FIND_WORDS.test(q)
}

/** Durations offered (hours) and the default; a quick check, an hour, a working day, a full day. */
export const TASK_HOURS = [0.25, 1, 4, 8, 24]
export const TASK_DEFAULT_HOURS = 1
/** "Stop at N good results" choices (0 = no limit) and the default. */
export const TASK_STOP_AT = [10, 25, 50, 0]
export const TASK_DEFAULT_STOP_AT = 25

/** Every day: at what time, for how many days, how long each day's run searches. */
export type DailyPlan = { at: string; days: number; sessionHours: number }
export const TASK_DAYS = [3, 7, 14, 30]
export const TASK_DEFAULT_DAYS = 7
export const TASK_SESSION_HOURS = [0.25, 0.5, 1]
export const TASK_DEFAULT_SESSION_HOURS = 0.5

/**
 * A task runs once for a time ("one day to find me leads"), or every day at a set time for some days ("every day
 * this week, look for a way to get from X to Y"; owner 12-22). The first daily run starts at once.
 */
export type TaskRequest = {
  text: string
  hours: number
  stopAt: number
  daily?: DailyPlan
  /** find (default): a Long search. leads: the Sales lead search ("Find leads" ready-made task). */
  kind?: 'find' | 'leads'
  /** A price watch (the "Buyer" ready-made task): results are offers, their price is noted every day. */
  watch?: boolean
  /** A price watch: tell the person when an offer is below this (in the currency the pages use). */
  alertBelow?: number
  /** Typed whole in the "+" form: the chat before it is about something else, so it is not used. */
  fromMenu?: boolean
  /** What the chat it came from said before it (place, budget, dates): a task runs in a chat of its own. */
  context?: string
}

const ru = (s: string) => /[А-Яа-яЁё]/.test(s)

export function durationText(hours: number, lang: 'en' | 'ru'): string {
  if (hours < 1) return lang === 'ru' ? `${Math.round(hours * 60)} мин` : `${Math.round(hours * 60)} min`
  return lang === 'ru' ? `${hours} ч` : `${hours} h`
}

function dailyText(d: DailyPlan, lang: 'en' | 'ru'): string {
  return lang === 'ru'
    ? `каждый день в ${d.at}, ${d.days} дн. (по ${durationText(d.sessionHours, 'ru')})`
    : `every day at ${d.at} for ${d.days} days (${durationText(d.sessionHours, 'en')} each)`
}

/** The person's message that starts a task, as the chat shows and keeps it. */
export function taskMessage(t: TaskRequest): string {
  const lang = ru(t.text) ? 'ru' : 'en'
  if (t.kind === 'leads') {
    return `${lang === 'ru' ? 'Найди клиентов' : 'Find leads'}: ${t.text.trim()} · ${durationText(t.hours, lang)}`
  }
  const head = t.watch ? (lang === 'ru' ? 'Следить за ценой' : 'Watch prices') : lang === 'ru' ? 'Задача' : 'Task'
  const alert = t.alertBelow ? (lang === 'ru' ? ` · сообщить, если дешевле ${t.alertBelow}` : ` · tell me below ${t.alertBelow}`) : ''
  if (t.daily) return `${head}: ${t.text.trim()} · ${dailyText(t.daily, lang)}${alert}`
  const stop =
    t.stopAt > 0
      ? lang === 'ru'
        ? ` · до ${t.stopAt} хороших результатов`
        : ` · stop at ${t.stopAt} good results`
      : ''
  return `${head}: ${t.text.trim()} · ${durationText(t.hours, lang)}${stop}${alert}`
}

/** The short reply above the task's card. */
export function taskReply(t: TaskRequest): string {
  const alert = t.alertBelow
    ? ru(t.text)
      ? ` Сообщу, как только найду дешевле ${t.alertBelow}.`
      : ` I'll tell you as soon as I find one below ${t.alertBelow}.`
    : ''
  if (t.daily) {
    const d = t.daily
    return (ru(t.text)
      ? `Ежедневная задача запущена: первый поиск идёт сейчас, дальше каждый день в ${d.at} в течение ${d.days} дн. Каждый раз ищу заново (цены и предложения меняются) и пишу, что нового. Приложение должно быть открыто (можно свернуть в трей); пропущенный поиск запустится, когда вы его откроете.`
      : `Daily task started: the first search runs now, then every day at ${d.at} for ${d.days} days. Each time I search again (prices and offers change) and write what is new. The app needs to be open (it can sit in the tray); a missed run starts when you open it.`) + alert
  }
  const d = durationText(t.hours, ru(t.text) ? 'ru' : 'en')
  return (ru(t.text)
    ? `Задача запущена: ищу в интернете до ${d} и собираю результаты в карточке ниже. Первые появятся через несколько минут. Можно продолжать разговор, остановить задачу или изменить время в любой момент; в конце напишу лучшие варианты.`
    : `Task started: I'm searching the web for up to ${d} and collecting results in the card below. First results appear in a few minutes. You can keep chatting, stop it or change the time at any moment; at the end I'll write the best options.`) + alert
}

/** The reply above a "Find leads" task's card. */
export function leadsTaskReply(t: TaskRequest): string {
  return ru(t.text)
    ? 'Запускаю поиск клиентов. Сначала определю, кто у вас покупает: проверьте профиль в карточке и нажмите «Начать». Клиенты будут появляться в карточке по мере поиска, а здесь можно продолжать разговор.'
    : 'Starting the lead search. First I work out who buys from you: check the profile in the card and press Start. Leads then appear in the card as they are found, and you can keep chatting here.'
}

/** What the chat said before the request (place, budget, dates), a few lines, for the task's plan. */
const TASK_LINE = /^(Task|Задача|Watch prices|Следить за ценой|Find leads|Найди клиентов):/

export function taskContext(lines: Array<{ role: 'user' | 'assistant'; text: string }>): string {
  return lines
    .slice(-6, -1)
    // an earlier task is its own search, not background for this one (the e2e: a tutor task turned a flight watch
    // into a tutor search)
    .filter((l) => l.role === 'user' && !TASK_LINE.test(l.text.trim()))
    .map((l) => l.text.replace(/```[\s\S]*?```/g, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .slice(-1500)
}

// the words of asking, not of what is asked («найди», "please find")
const ASKING = /^(?:найди|найти|найдите|ищи|ищите|поищи|поищите|подбери|подберите|пожалуйста|мне|нам|please|find|search|look|for|me|us|i|need|want|a|an|the)$/iu

/**
 * A request with something to look for: a word of at least three letters beyond the asking words (real-app run 01-01:
 * «Найди ар», a text cut short, was planned as "art supplies"). "Find a vet" is one.
 */
export function hasSubject(text: string): boolean {
  const words = text.split(/[^\p{L}\p{N}]+/u).filter((w) => w && !ASKING.test(w))
  return words.some((w) => w.length >= 3)
}

export function isTaskRequest(x: unknown): x is TaskRequest {
  const t = x as TaskRequest | undefined
  if (t?.kind !== undefined && t.kind !== 'find' && t.kind !== 'leads') return false
  if (t?.alertBelow !== undefined && !(typeof t.alertBelow === 'number' && t.alertBelow > 0)) return false
  if (t?.context !== undefined && typeof t.context !== 'string') return false
  const d = t?.daily
  const dailyOk = d === undefined || (/^\d{1,2}:\d{2}$/.test(String(d.at)) && d.days >= 1 && d.days <= 60 && d.sessionHours > 0 && d.sessionHours <= 24)
  return Boolean(t && typeof t.text === 'string' && t.text.trim() && typeof t.hours === 'number' && t.hours > 0 && typeof t.stopAt === 'number' && dailyOk)
}

/** The task request carried by the person's last message (set by the "Create a task" form), if any. */
export function taskOf(metadata: unknown): TaskRequest | undefined {
  const t = (metadata as { bastywinTask?: unknown } | undefined)?.bastywinTask
  return isTaskRequest(t) ? t : undefined
}

/** A task started from "+" in a new chat waits here until the chat exists (then it goes with the first message). */
let pendingTask: TaskRequest | undefined

export function setPendingTask(t: TaskRequest | undefined) {
  pendingTask = t
}

export function takePendingTask(): TaskRequest | undefined {
  const t = pendingTask
  pendingTask = undefined
  return t
}
