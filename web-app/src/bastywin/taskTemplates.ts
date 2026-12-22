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

/** The templates offered in a chat with these specialists (Sales adds "Find leads" first). */
export function templatesFor(specialistIds: string[]): TaskTemplate[] {
  const own = TASK_TEMPLATES.filter((t) => t.specialist && specialistIds.includes(t.specialist))
  return [...own, ...TASK_TEMPLATES.filter((t) => !t.specialist)]
}

export function templateById(id: TaskTemplateId): TaskTemplate {
  return TASK_TEMPLATES.find((t) => t.id === id) ?? TASK_TEMPLATES[0]
}

/**
 * The ready-made task that fits a request best, for "Create a task" under an answer (the person can change all of
 * it): every day > nonstop > a price watch (tickets, fares, "watch the price") > clients (Sales) > a search.
 */
export function suggestTemplate(text: string): TaskTemplateId {
  const q = text.toLowerCase()
  if (/каждый день|ежедневно|every day|each day|\bdaily\b/.test(q)) return 'daily'
  if (/keep looking|non-?stop|around the clock|без остановки|круглосуточно|постоянно ищи/.test(q)) return 'searcher'
  if (/билет|авиабилет|\bрейс|\btickets?\b|\bflights?\b|\bfares?\b|(следи|отслеживай|\bwatch|\btrack).{0,30}(цен|price)/.test(q)) return 'watch'
  if (/клиент|покупател|заказчик|\bclients?\b|\bcustomers?\b|\bbuyers?\b|\bleads\b/.test(q)) return 'leads'
  return 'search'
}
