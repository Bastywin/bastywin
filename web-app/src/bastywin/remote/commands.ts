/**
 * The short commands of the Bastyon chat ("status", "stop", "help") and the time a message names ("for two hours",
 * «на сутки»). Everything else is a message to the assistant: router.ts decides who answers it.
 */
import { TASK_DEFAULT_HOURS, durationText } from '../tasks'
import { withSignature } from '../sales/writer'
import { shortName } from '../sales/taskMessages'
import type { Draft } from '../sales/types'

export type RemoteCommand =
  /** `about`: a question on one job («как там поиск билетов?»): the status of the jobs it names */
  | { kind: 'status'; about?: string }
  /** `about`: a stop that names a job («останови поиск билетов»): only the running jobs it names */
  | { kind: 'stop'; about?: string }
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
/**
 * `shorter`: asked for less than the shortest search (15 min, as the app's own choices: tasks.ts TASK_HOURS), which it
 * runs instead (12-30 phone run 8: «Ищи десять минут» was told «Ищу до 15 мин», no word why).
 */
export function durationOf(text: string): { hours?: number; rest: string; shorter?: boolean } {
  const m = DURATION.exec(text)
  if (!m) return { rest: text.trim() }
  const h = hoursOf(m)
  if (h === undefined) return { rest: text.trim() }
  const rest = (text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length))
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,.;:]+|[\s,;:]+$/g, '')
    // the verb the time went with, left alone at the end: «…подешевле. Ищи.» (12-30 phone run 8)
    .replace(/(^|[.!?])\s*(?:ищи(?:те)?|поищи(?:те)?|search|look)\s*[.!?]?\s*$/iu, '$1')
    .trim()
  return { hours: Math.min(24, Math.max(0.25, h)), rest: rest || text.trim(), ...(h < 0.25 ? { shorter: true } : {}) }
}

const STATUS = /^\s*(status|tasks?|what'?s (?:up|running)|статус|задачи|что там|как (?:там|дела)[\s\w]*)\s*[?!.]*\s*$/i
const STOP = /^\s*(stop|stop all|cancel|стоп|останови(?:сь)?|отмена|отмени|прекрати)(?:\s+(?:all|everything|все|всё|задачи|поиск))?\s*[!.]*\s*$/i
/**
 * «Останови поиск билетов», «Хватит искать клиентов», "stop the ticket search": a stop that names a job. A stop verb
 * first and a job word; a new request in the same message («…и найди клиентов») is no stop.
 */
const STOP_ONE = /^\s*(?:пожалуйста[,\s]+)?(?:стоп|останови(?:те)?|отмени(?:те)?|прекрати(?:те)?|хватит|перестань(?:те)?|заверши(?:те)?|stop|cancel|end)(?=[\s,.!:]|$)/iu
const STOP_JOB = /(?:поиск|искать|ищешь|билет|клиент|задач|сообщени|письм|search|looking|job|task|ticket|lead|customer|messag|writing)/i
export function stopsOne(text: string): boolean {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length <= 120 && STOP_ONE.test(t) && STOP_JOB.test(t) && !NEW_TASK.test(t.replace(/\bthe search for\b/gi, 'the search')) && durationOf(t).hours === undefined
}
const HELP = /^\s*(help|\?|what can you do|помощь|помоги|что ты умеешь|как (?:это )?работает)\s*[?!.]*\s*$/i

/**
 * «Как там поиск билетов? Сколько уже нашлось?», "how is the search going?": a question on a job started from the
 * chat. 12-30 the local model answered it with the count alone («найдено 1 вариант»), not that the search waited for
 * its turn or how long was left: code answers it from the jobs (remote.ts). A new request («найди…») is not one.
 */
const PROGRESS = /(?:как\s+(?:там|идёт|идет|продвигается|успехи)|сколько(?:\s+[^\s?.!]+){0,3}?\s+(?:нашл|найден|нашёл|нашел|набралось)|что(?:\s+[^\s?.!]+){0,2}?\s+(?:нашл|найден)|how(?:'s|\s+is|\s+are)\s+(?:the|my|it|that|those)\b|how many\b.*\b(?:found|so far)|what (?:has|have) (?:it|you) found|any (?:results|luck) yet)/i
const JOB = /(?:поиск|ищешь|ищет|билет|клиент|задач|нашлось|найдено|нашёл|нашел|search|job|task|ticket|lead|customer|found)/i
const NEW_TASK = /(?:^|[\s,.!?])(?:найди|поищи|ищи|подбери|find|search for|look for|look up)(?=$|[\s,.!?:])/i
export function asksProgress(text: string): boolean {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length <= 200 && PROGRESS.test(t) && JOB.test(t) && !NEW_TASK.test(t) && durationOf(t).hours === undefined
}

/** Words that say "how is it going", not which job: «поиск», «нашлось», "search"… (stems of 4-5 letters). */
const STEM_SKIP = new Set(['поиск', 'найди', 'найде', 'нашло', 'нашел', 'нашёл', 'набра', 'сколь', 'какие', 'котор', 'сейча', 'ищешь', 'ищет', 'идёт', 'идет', 'проис', 'продв', 'успех', 'search', 'searc', 'found', 'going', 'statu', 'there', 'where', 'which', 'about', 'tasks', 'task', 'with', 'your', 'from', 'that', 'this', 'have', 'many', 'much', 'what', 'those', 'results', 'resul', 'luck', 'yet'])
const stems = (s: string) =>
  new Set((s.toLowerCase().match(/[a-zа-яё]{4,}/g) ?? []).map((w) => w.slice(0, 5)).filter((w) => !STEM_SKIP.has(w)))

/** The jobs a question names («как там поиск билетов?» -> the train ticket search), or all of them when it names none. */
export function jobsAbout<T extends { text: string }>(runs: T[], about?: string): T[] {
  if (!about) return runs
  const named = jobsNamed(runs, about)
  return named.length ? named : runs
}

/**
 * The running jobs a stop names: by their words, then by kind when it says which («поиск клиентов» is the search, not
 * the messages to the clients it found); none when it names none.
 */
export function stopChoice<T extends { text: string; kind?: string }>(active: T[], about: string): T[] {
  const named = jobsNamed(active, about)
  const drafts = /сообщени|письм|messag|writing|draft/i.test(about)
  const search = /поиск|искать|ищешь|search|looking/i.test(about)
  if (drafts === search) return named
  const kind = named.filter((r) => (r.kind === 'drafts') === drafts)
  return kind.length ? kind : named
}

/** The jobs a message names by their own words; none when it names none. */
export function jobsNamed<T extends { text: string }>(runs: T[], about: string): T[] {
  const asked = stems(about)
  return runs.filter((r) => [...stems(r.text)].some((w) => asked.has(w)))
}

/** Minutes a job has left: a paused one keeps what it had when it paused (agents/leads/turns.ts resumedDeadline). */
export function minutesLeft(run: { status: string; deadline?: number; pausedAt?: number }, now: number): number | undefined {
  if (!run.deadline || ['done', 'stopped', 'failed'].includes(run.status)) return undefined
  const from = run.status === 'paused' && run.pausedAt ? Math.min(run.pausedAt, now) : now
  return Math.max(1, Math.round((run.deadline - from) / 60_000))
}

export function leftText(minutes: number, ru: boolean): string {
  if (minutes < 90) return ru ? `осталось ~${minutes} мин` : `about ${minutes} min left`
  const h = Math.round(minutes / 30) / 2
  return ru ? `осталось ~${h} ч` : `about ${h} h left`
}

/** "Привет! Что ты умеешь?": a greeting before a command does not hide it. */
const GREETING = /^\s*(?:hi|hello|hey|good (?:morning|afternoon|evening)|привет|здравствуй(?:те)?|добрый (?:день|вечер)|доброе утро)(?:\s+(?:bastywin|бастивин))?\s*[!,.]+\s*/i

export function readCommand(message: string): RemoteCommand | undefined {
  const text = message.replace(/\s+/g, ' ').trim()
  if (!text) return undefined
  const bare = text.replace(GREETING, '')
  if (STATUS.test(bare)) return { kind: 'status' }
  if (asksProgress(bare)) return { kind: 'status', about: bare }
  if (STOP.test(bare)) return { kind: 'stop' }
  if (stopsOne(bare)) return { kind: 'stop', about: bare }
  if (HELP.test(bare)) return { kind: 'help' }
  const d = durationOf(text)
  return { kind: 'task', text: d.rest, hours: d.hours ?? TASK_DEFAULT_HOURS }
}

/** Answers sent to the chat (short: they are read on a phone). */
export const say = {
  started: (text: string, hours: number, ru: boolean, shorter = false) =>
    ru
      ? `Принято: «${text}». Ищу до ${durationText(hours, 'ru')}${shorter ? ' (короче поиск не бывает)' : ''} и пришлю лучшее сюда. «статус» — что сейчас идёт, «стоп» — остановить.`
      : `Got it: "${text}". Searching for up to ${durationText(hours, 'en')}${shorter ? ' (the shortest a search can be)' : ''}; I'll send the best results here. "status" shows what is running, "stop" stops it.`,
  // a change to a search that still has time: start over or keep the time left (owner 2027-01-01: "ask the user if
  // the task needs to be restarted")
  askRestart: (text: string, hours: number, left: number, ru: boolean) =>
    ru
      ? `Изменить поиск на «${text}»? Скажите «заново» — начну заново на ${durationText(hours, 'ru')}, или «продолжить» — на оставшиеся ~${left} мин. «Нет» — оставлю как есть.`
      : `Change the search to "${text}"? Say "start over" to search again for ${durationText(hours, 'en')}, or "continue" for the ~${left} min left. "No" leaves it as it is.`,
  changeKept: (ru: boolean) => (ru ? 'Хорошо, поиск идёт как был.' : 'OK, the search goes on as it was.'),
  // a search changed by a message about it (owner 2027-01-01: amended "through the audio"): the request in full
  changed: (text: string, hours: number, ru: boolean) =>
    ru
      ? `Изменил поиск: теперь ищу «${text}», до ${durationText(hours, 'ru')}. Прежний поиск остановлен. Лучшее пришлю сюда.`
      : `Search changed: now looking for "${text}", for up to ${durationText(hours, 'en')}. The earlier search is stopped. I'll send the best results here.`,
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
  // `count`: how many the person asked for (sales/router.ts; «первому» = 1, 0 = all). 12-30 real-app phone run 8:
  // «Напиши короткое сообщение первому из найденных клиентов» was told «Первые 3 пришлю сюда»
  draftsStarted: (n: number, ru: boolean, count = 0) =>
    count === 1
      ? ru
        ? 'Пишу сообщение первому из найденных клиентов и пришлю его сюда, когда будет готово. Сам я ничего не отправляю.'
        : 'Writing a message to the first lead found; I will send it here when it is ready. I never send anything myself.'
      : count > 1 && count <= n
        ? ru
          ? `Пишу ${count} ${messagesRu(count)} лучшим из найденных клиентов и пришлю их сюда по мере готовности. Сам я ничего не отправляю.`
          : `Writing ${count} messages to the best leads found; I will send them here as they are ready. I never send anything myself.`
        : ru
          ? `Пишу ${count > 1 ? `${count} ${messagesRu(count)}` : 'сообщения'} найденным клиентам, начиная с лучших. Первые ${n} пришлю сюда по мере готовности, остальные будут в приложении. Сам я ничего не отправляю.`
          : `Writing ${count > 1 ? `${count} messages` : 'messages'} to the leads found, best first. I will send the first ${n} here as they are ready; the rest will be in the app. I never send anything myself.`,
  willReport: (ru: boolean) => (ru ? 'Когда закончу, пришлю результаты сюда. «статус» — что идёт, «стоп» — остановить.' : 'I will send the results here when it is done. "status" shows what is running, "stop" stops it.'),
  noAnswer: (ru: boolean) => (ru ? 'Не получилось ответить. Спросите, пожалуйста, иначе.' : 'I could not answer that. Could you ask another way?'),
  help: (ru: boolean) =>
    ru
      ? 'Говорите или пишите мне как помощнику — я сам решу, кто ответит. Например: «как очистить воду без фильтра?», «переведи на английский: …», «найди самые дешёвые билеты Москва — Казань на выходные, ищи 2 часа», «найди клиентов для моей пекарни в Туле». Долгие поиски идут на компьютере, результаты пришлю сюда. «статус» — что идёт, «стоп» — остановить.'
      : 'Talk or write to me like to an assistant; I decide who answers. For example: "how do I purify water without a filter?", "translate into Spanish: ...", "find the cheapest flights London to Rome next weekend, search for 2 hours", "find customers for my bakery in Leeds". Long searches run on the computer and I send the results here. "status" shows what is running, "stop" stops it.',
  nothing: (ru: boolean) => (ru ? 'Сейчас задач из чата нет.' : 'No tasks from the chat are running.'),
  stopped: (n: number, ru: boolean) => (ru ? `Остановил задач: ${n}.` : `Stopped ${n} task${n === 1 ? '' : 's'}.`),
  /** A stop that named no running job: nothing stopped, what runs listed (12-31). */
  noneNamed: (running: string[], ru: boolean) =>
    ru
      ? `Не нашёл такой задачи, ничего не остановил. Сейчас идут:\n${running.map((t) => `• ${t}`).join('\n')}\n«стоп» — остановить всё.`
      : `No such task found, nothing stopped. Running now:\n${running.map((t) => `• ${t}`).join('\n')}\n"stop" stops them all.`,
  stoppedNamed: (texts: string[], ru: boolean) => (ru ? `Остановил:\n${texts.map((t) => `• ${t}`).join('\n')}` : `Stopped:\n${texts.map((t) => `• ${t}`).join('\n')}`),
}

/** Messages to leads that go to the phone, the best leads first; the rest are in the app's card. */
export const PHONE_DRAFTS = 3

/** A lead the writer could not write to, in one line for the phone (sales/writer.ts skipped: the reason in English). */
export function skippedText(d: Pick<Draft, 'leadName' | 'problems'>, ru: boolean): string {
  const why = (d.problems ?? []).join(' ')
  const reason = /invents names/i.test(why)
    ? ru ? 'в тексте оказались выдуманные имена' : 'the text had made-up names'
    : /another language/i.test(why)
      ? ru ? 'текст вышел не на том языке' : 'the text came out in another language'
      : /could not write/i.test(why)
        ? ru ? 'модель не ответила' : 'the model did not answer'
        : ru ? 'текст не прошёл проверку' : 'the text did not pass the check'
  return ru ? `Для «${shortName(d.leadName)}» сообщение не получилось: ${reason}.` : `No message for "${shortName(d.leadName)}": ${reason}.`
}

/** «сообщение», «сообщения», «сообщений» for a number. */
function messagesRu(n: number): string {
  const d = n % 10
  const h = n % 100
  return d === 1 && h !== 11 ? 'сообщение' : d >= 2 && d <= 4 && (h < 12 || h > 14) ? 'сообщения' : 'сообщений'
}

/** One written message as the phone shows it: who it is for, where to send it, the text with the signature. */
/**
 * A message to a lead as the phone shows it. 12-30 real-app phone run 8: «Сообщение для «Подслушано Пермь | Overheard
 * Perm | № 4963460462 ПП/OP - это самый молодежный паблик Пермского края. 2026 | ВКонтакте»», «Тема:» over a VK post,
 * and «Проверьте: the first lines are not about the sender's trade: open with…» (the check's words are written for
 * the model, in English). Now: the group by its own name, a subject for an e-mail only, and for a Russian chat the
 * check said in Russian (its details stay in the app).
 */
export function draftText(d: Pick<Draft, 'leadName' | 'to' | 'subject' | 'body' | 'problems'> & { channel?: Draft['channel'] }, signature: string, ru: boolean): string {
  const name = shortName(d.leadName)
  const head = ru ? `Сообщение для «${name}»` : `Message for "${name}"`
  const to = d.to ? ` (${d.to})` : ''
  const subject = d.subject?.trim() && (!d.channel || d.channel === 'email') ? `${ru ? 'Тема' : 'Subject'}: ${d.subject.trim()}\n\n` : ''
  const check = d.problems?.length
    ? ru
      ? '\n\nПрочитайте перед отправкой: проверка нашла недочёты, подробно — в приложении.'
      : `\n\nCheck: ${d.problems.join('; ')}`
    : ''
  return `${head}${to}:\n\n${subject}${withSignature(d.body, signature)}${check}`
}
