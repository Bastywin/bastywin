import type { TaskRequest } from './tasks'

/**
 * Ready-made tasks (owner 12-22: "we will create some special pre-made tasks, like a buyer that checks prices for a
 * period of time and looks for the best deal, or a searcher that does nonstop work"; specialists can bring their
 * own, Sales brings "Find leads"). A template only fills the task form; the person can change everything.
 */
export type TaskTemplateId = 'search' | 'searcher' | 'daily' | 'watch' | 'leads'

export type TaskTemplate = {
  id: TaskTemplateId
  /** An emoji for the menu: no extra icon set needed. */
  icon: string
  /** The form's first values. */
  defaults: Omit<TaskRequest, 'text'>
  /** Only in this specialist's chats. */
  specialist?: string
}

export const TASK_TEMPLATES: TaskTemplate[] = [
  { id: 'search', icon: '🔎', defaults: { hours: 1, stopAt: 25 } },
  { id: 'searcher', icon: '♾️', defaults: { hours: 24, stopAt: 0 } },
  { id: 'daily', icon: '📅', defaults: { hours: 1, stopAt: 0, daily: { at: '09:00', days: 7, sessionHours: 0.5 } } },
  { id: 'watch', icon: '🏷️', defaults: { hours: 1, stopAt: 0, daily: { at: '09:00', days: 7, sessionHours: 0.25 }, watch: true } },
  { id: 'leads', icon: '🎯', defaults: { hours: 24, stopAt: 0, kind: 'leads' }, specialist: 'sales' },
]

/** Shared templates a specialist puts first in its chats (Buying: the price watch, then a search for offers). */
const FIRST: Record<string, TaskTemplateId[]> = { buying: ['watch', 'search'] }

/** The templates offered in a chat with these specialists (Sales adds "Find leads" first, Buying the price watch). */
export function templatesFor(specialistIds: string[]): TaskTemplate[] {
  const own = TASK_TEMPLATES.filter((t) => t.specialist && specialistIds.includes(t.specialist))
  const first = specialistIds.flatMap((id) => FIRST[id] ?? [])
  const shared = TASK_TEMPLATES.filter((t) => !t.specialist)
  const rank = (t: TaskTemplate) => (first.includes(t.id) ? first.indexOf(t.id) : first.length + shared.indexOf(t))
  return [...own, ...[...shared].sort((x, y) => rank(x) - rank(y))]
}

export function templateById(id: TaskTemplateId): TaskTemplate {
  return TASK_TEMPLATES.find((t) => t.id === id) ?? TASK_TEMPLATES[0]
}

/**
 * The ready-made task that fits a request best, for "Create a task" under an answer (the person can change all of
 * it): every day > nonstop > a price watch (tickets, fares, "watch the price") > clients (not in a Buying chat) > a search.
 */
// pupils, students or patients wanted by the one who teaches or treats them: «Я репетитор по математике в Минске. Найди
// мне учеников» was offered a plain search (owner 12-27); «ищу репетитора для ученика» (a parent) stays a search
const WANTED_PEOPLE =
  /(?<![\p{L}])(?:найди|найдите|найти|нужны|нужно|ищу|привлечь|набрать|find|get|need|looking\s+for)\s+(?:(?:мне|себе|новых|новые|ещё|еще|побольше|me|new|more)\s+){0,2}(?:учени\p{L}*|студент\p{L}*|пациент\p{L}*|students|pupils|patients)(?![\p{L}])/iu

export function suggestTemplate(text: string, specialistIds: string[] = []): TaskTemplateId {
  const q = text.toLowerCase()
  if (/каждый день|ежедневно|every day|each day|\bdaily\b/.test(q)) return 'daily'
  if (/keep looking|non-?stop|around the clock|без остановки|круглосуточно|постоянно ищи/.test(q)) return 'searcher'
  // something to buy cheap, looked for over days (owner 12-24: "I'm looking for a bicycle really cheap, look for me
  // for a week"): the price watch, which searches every day and says when an offer is cheap enough
  if (/дёшев|дешев|недорог|\bcheap|\bbargain/.test(q) && /недел|\bfor (a|one|the|this|next|a whole) week\b|\bfor \d+ days\b|в течение \d+ (дн|дней)/.test(q)) return 'watch'
  if (/билет|авиабилет|\bрейс|\btickets?\b|\bflights?\b|\bfares?\b|(следи|отслеживай|\bwatch|\btrack).{0,30}(цен|price)/.test(q)) return 'watch'
  // a Buying chat is about buying: "for my customers" there is not a lead search
  if (!specialistIds.includes('buying') && (/клиент|покупател|заказчик|\bclients?\b|\bcustomers?\b|\bbuyers?\b|\bleads\b/.test(q) || WANTED_PEOPLE.test(q))) return 'leads'
  return 'search'
}
