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
    String.raw`\b(find|search|look(?:ing)? for|where (?:can|to|do|should) .{0,30}\b(?:buy|get|find|rent|stay|order|study|learn)|best|recommend|cheapest|cheap|compare|options for|list of|suppliers?|vendors?|tutors?|teachers?|coach(?:es)?|doctors?|lawyers?|tickets?|flights?|hotels?|apartments?|flats?|jobs?|courses?|schools?|how to get from)\b`,
    // Russian
    String.raw`(?:^|[^а-яё])(?:найди|найти|найдите|поищи|поиск|ищу|где (?:купить|найти|снять|заказать|учиться)|лучш|посоветуй|подбери|сравни|дешев|список|поставщик|репетитор|учител|преподавател|тренер|врач|юрист|билет|рейс|авиабилет|отел|гостиниц|квартир|ваканси|курс|школ|как добраться)`,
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

export type TaskRequest = { text: string; hours: number; stopAt: number }

const ru = (s: string) => /[А-Яа-яЁё]/.test(s)

export function durationText(hours: number, lang: 'en' | 'ru'): string {
  if (hours < 1) return lang === 'ru' ? `${Math.round(hours * 60)} мин` : `${Math.round(hours * 60)} min`
  return lang === 'ru' ? `${hours} ч` : `${hours} h`
}

/** The person's message that starts a task, as the chat shows and keeps it. */
export function taskMessage(t: TaskRequest): string {
  const lang = ru(t.text) ? 'ru' : 'en'
  const stop =
    t.stopAt > 0
      ? lang === 'ru'
        ? ` · до ${t.stopAt} хороших результатов`
        : ` · stop at ${t.stopAt} good results`
      : ''
  return `${lang === 'ru' ? 'Задача' : 'Task'}: ${t.text.trim()} · ${durationText(t.hours, lang)}${stop}`
}

/** The short reply above the task's card. */
export function taskReply(t: TaskRequest): string {
  const d = durationText(t.hours, ru(t.text) ? 'ru' : 'en')
  return ru(t.text)
    ? `Задача запущена: ищу в интернете до ${d} и собираю результаты в карточке ниже. Первые появятся через несколько минут. Можно продолжать разговор, остановить задачу или изменить время в любой момент; в конце напишу лучшие варианты.`
    : `Task started: I'm searching the web for up to ${d} and collecting results in the card below. First results appear in a few minutes. You can keep chatting, stop it or change the time at any moment; at the end I'll write the best options.`
}

/** What the chat said before the request (place, budget, dates), a few lines, for the task's plan. */
export function taskContext(lines: Array<{ role: 'user' | 'assistant'; text: string }>): string {
  return lines
    .slice(-6, -1)
    .filter((l) => l.role === 'user')
    .map((l) => l.text.replace(/```[\s\S]*?```/g, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .slice(-1500)
}

export function isTaskRequest(x: unknown): x is TaskRequest {
  const t = x as TaskRequest | undefined
  return Boolean(t && typeof t.text === 'string' && t.text.trim() && typeof t.hours === 'number' && t.hours > 0 && typeof t.stopAt === 'number')
}

/** The task request carried by the person's last message (set by the "Create a task" form), if any. */
export function taskOf(metadata: unknown): TaskRequest | undefined {
  const t = (metadata as { bastywinTask?: unknown } | undefined)?.bastywinTask
  return isTaskRequest(t) ? t : undefined
}
