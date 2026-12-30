/**
 * The short commands of the Bastyon chat ("status", "stop", "help") and the time a message names ("for two hours",
 * «на сутки»). Everything else is a message to the assistant: router.ts decides who answers it.
 */
import { TASK_DEFAULT_HOURS, durationText } from '../tasks'
import { withSignature } from '../sales/writer'
import type { Draft } from '../sales/types'

export type RemoteCommand =
  | { kind: 'status' }
  | { kind: 'stop' }
  | { kind: 'help' }
  | { kind: 'task'; text: string; hours: number }

export const isRu = (s: string) => /[А-Яа-яЁё]/.test(s)

/** A request cut for a phone line at a word, with "…" (12-30: «…Ищи 15  — остановлена»). */
export function shortText(text: string, max = 80): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max)
  const at = cut.lastIndexOf(' ')
  return `${(at > max / 2 ? cut.slice(0, at) : cut).replace(/[\s,.;:—-]+$/, '')}…`
}

const NUM: Record<string, number> = {
  one: 1, an: 1, a: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12,
  twenty: 20, thirty: 30, forty: 40, fifteen: 15, half: 0.5,
  один: 1, одну: 1, одна: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9,
  десять: 10, двенадцать: 12, пятнадцать: 15, двадцать: 20, тридцать: 30, сорок: 40,
}
const num = (w: string | undefined): number | undefined => {
  if (!w) return undefined
  const n = Number(w.replace(',', '.'))
  return Number.isFinite(n) ? n : NUM[w.toLowerCase()]
}

/** "for 2 hours", "for half an hour", "for a day", «на 2 часа», «на полчаса», «на сутки», «30 минут». */
const DURATION = new RegExp(
  [
    String.raw`\b(?:for\s+)?(\d+(?:[.,]\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty)\s+(hours?|hrs?|minutes?|mins?|days?)\b`,
    String.raw`\b(?:for\s+)?half\s+an?\s+hour\b`,
    String.raw`(?:^|\s)(?:на\s+)?(\d+(?:[.,]\d+)?|один|одну|одна|два|две|три|четыре|пять|шесть|семь|восемь|девять|десять|двенадцать|пятнадцать|двадцать|тридцать|сорок)\s+(час(?:а|ов)?|минут[уы]?|мин|сут(?:ки|ок)|дн(?:я|ей)|день)(?=$|[\s.,!?;:])`,
    String.raw`(?:^|\s)на\s+(полчаса|час|сутки|день|минутку)(?=$|[\s.,!?;:])`,
  ].join('|'),
  'i'
)

function hoursOf(m: RegExpExecArray): number | undefined {
  const [whole, enN, enU, ruN, ruU, ruOne] = m
  if (/half\s+an?\s+hour/i.test(whole)) return 0.5
  if (ruOne) return { полчаса: 0.5, час: 1, сутки: 24, день: 24, минутку: 0.25 }[ruOne.toLowerCase()]
  const n = num(enN ?? ruN)
  const u = (enU ?? ruU ?? '').toLowerCase()
  if (n === undefined) return undefined
  if (/^(min|минут|мин)/.test(u)) return n / 60
  if (/^(day|сут|дн|день)/.test(u)) return n * 24
  return n
}

/** The time a message asks for, and the message without it ("find a flat for 2 hours" -> 2, "find a flat"). */
export function durationOf(text: string): { hours?: number; rest: string } {
  const m = DURATION.exec(text)
  if (!m) return { rest: text.trim() }
  const h = hoursOf(m)
  if (h === undefined) return { rest: text.trim() }
  const rest = (text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length))
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,.;:]+|[\s,;:]+$/g, '')
    .trim()
  return { hours: Math.min(24, Math.max(0.25, h)), rest: rest || text.trim() }
}

const STATUS = /^\s*(status|tasks?|what'?s (?:up|running)|статус|задачи|что там|как (?:там|дела)[\s\w]*)\s*[?!.]*\s*$/i
const STOP = /^\s*(stop|stop all|cancel|стоп|останови(?:сь)?|отмена|отмени|прекрати)(?:\s+(?:all|everything|все|всё|задачи|поиск))?\s*[!.]*\s*$/i
const HELP = /^\s*(help|\?|what can you do|помощь|помоги|что ты умеешь|как (?:это )?работает)\s*[?!.]*\s*$/i

/** "Привет! Что ты умеешь?": a greeting before a command does not hide it. */
const GREETING = /^\s*(?:hi|hello|hey|good (?:morning|afternoon|evening)|привет|здравствуй(?:те)?|добрый (?:день|вечер)|доброе утро)(?:\s+(?:bastywin|бастивин))?\s*[!,.]+\s*/i

export function readCommand(message: string): RemoteCommand | undefined {
  const text = message.replace(/\s+/g, ' ').trim()
  if (!text) return undefined
  const bare = text.replace(GREETING, '')
  if (STATUS.test(bare)) return { kind: 'status' }
  if (STOP.test(bare)) return { kind: 'stop' }
  if (HELP.test(bare)) return { kind: 'help' }
  const d = durationOf(text)
  return { kind: 'task', text: d.rest, hours: d.hours ?? TASK_DEFAULT_HOURS }
}

/** Answers sent to the chat (short: they are read on a phone). */
export const say = {
  started: (text: string, hours: number, ru: boolean) =>
    ru
      ? `Принято: «${text}». Ищу до ${durationText(hours, 'ru')} и пришлю лучшее сюда. «статус» — что сейчас идёт, «стоп» — остановить.`
      : `Got it: "${text}". Searching for up to ${durationText(hours, 'en')}; I'll send the best results here. "status" shows what is running, "stop" stops it.`,
  // one search uses the model at a time: starting one pauses the one working (agents/leads/turns.ts); said, so the
  // person knows why the first one is quiet (12-30 phone test: train tickets, then clients)
  oneAtATime: (other: string, ru: boolean) =>
    ru
      ? `Одновременно идёт один поиск: «${other}» подождёт и продолжится сам после этого, со своим временем.`
      : `One search runs at a time: "${other}" waits and goes on by itself after this one, with its own time.`,
  heard: (text: string, ru: boolean) => (ru ? `Услышал: «${text}»` : `Heard: "${text}"`),
  voiceFailed: (ru: boolean) =>
    ru ? 'Не разобрал голосовое сообщение. Напишите, пожалуйста, текстом.' : 'I could not make out the voice message. Could you type it?',
  noVoiceModel: (ru: boolean) =>
    ru
      ? 'Голосовые пока не слушаю: на компьютере нет модели распознавания речи (Bastywin → Модели → Диктовка). Текстом — пожалуйста.'
      : 'I cannot listen to voice messages yet: this computer has no speech model (Bastywin → Models → Dictation). Text works.',
  tooBig: (ru: boolean) => (ru ? 'Голосовое слишком длинное. Пришлите покороче или текстом.' : 'That voice message is too long. Please send a shorter one or type it.'),
  failed: (why: string, ru: boolean) => (ru ? `Не получилось: ${why}` : `That did not work: ${why}`),
  // a lead search from the phone starts by itself (the app's card asks to check the profile first)
  leadsStarted: (ru: boolean) =>
    ru
      ? 'Ищу клиентов: сначала пойму, кто у вас покупает, затем поиск пойдёт на компьютере. Результаты пришлю сюда.'
      : 'Looking for customers: first I work out who buys from you, then the search runs on the computer. I will send the results here.',
  draftsStarted: (n: number, ru: boolean) =>
    ru
      ? `Пишу сообщения найденным клиентам, начиная с лучших. Первые ${n} пришлю сюда по мере готовности, остальные будут в приложении. Сам я ничего не отправляю.`
      : `Writing messages to the leads found, best first. I will send the first ${n} here as they are ready; the rest will be in the app. I never send anything myself.`,
  willReport: (ru: boolean) => (ru ? 'Когда закончу, пришлю результаты сюда. «статус» — что идёт, «стоп» — остановить.' : 'I will send the results here when it is done. "status" shows what is running, "stop" stops it.'),
  noAnswer: (ru: boolean) => (ru ? 'Не получилось ответить. Спросите, пожалуйста, иначе.' : 'I could not answer that. Could you ask another way?'),
  help: (ru: boolean) =>
    ru
      ? 'Говорите или пишите мне как помощнику — я сам решу, кто ответит. Например: «как очистить воду без фильтра?», «переведи на английский: …», «найди самые дешёвые билеты Москва — Казань на выходные, ищи 2 часа», «найди клиентов для моей пекарни в Туле». Долгие поиски идут на компьютере, результаты пришлю сюда. «статус» — что идёт, «стоп» — остановить.'
      : 'Talk or write to me like to an assistant; I decide who answers. For example: "how do I purify water without a filter?", "translate into Spanish: ...", "find the cheapest flights London to Rome next weekend, search for 2 hours", "find customers for my bakery in Leeds". Long searches run on the computer and I send the results here. "status" shows what is running, "stop" stops it.',
  nothing: (ru: boolean) => (ru ? 'Сейчас задач из чата нет.' : 'No tasks from the chat are running.'),
  stopped: (n: number, ru: boolean) => (ru ? `Остановил задач: ${n}.` : `Stopped ${n} task${n === 1 ? '' : 's'}.`),
}

/** Messages to leads that go to the phone, the best leads first; the rest are in the app's card. */
export const PHONE_DRAFTS = 3

/** One written message as the phone shows it: who it is for, where to send it, the text with the signature. */
export function draftText(d: Pick<Draft, 'leadName' | 'to' | 'subject' | 'body' | 'problems'>, signature: string, ru: boolean): string {
  const head = ru ? `Сообщение для «${d.leadName}»` : `Message for "${d.leadName}"`
  const to = d.to ? ` (${d.to})` : ''
  const subject = d.subject?.trim() ? `${ru ? 'Тема' : 'Subject'}: ${d.subject.trim()}\n\n` : ''
  const check = d.problems?.length ? `\n\n${ru ? 'Проверьте' : 'Check'}: ${d.problems.join('; ')}` : ''
  return `${head}${to}:\n\n${subject}${withSignature(d.body, signature)}${check}`
}
