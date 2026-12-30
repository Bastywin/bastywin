/**
 * One assistant in the Bastyon chat (owner 12-27, 13:34 CET, voice: "a built-in orchestrator that will route
 * messages so that the user has audio conversation with one entity without having to point out different ones.
 * And it will route an answer, keeping the proper context, use the best practices for that").
 *
 * The person talks to one Bastywin. Each message is routed to whoever should handle it: a plain answer, a
 * specialist with its library (Survival, Buying...), Translation, Sales (customers for the person's business) or a
 * Long search on the web. How (the usual practice for routing with a small local model):
 * - rules first, for what is unambiguous ("translate ...", a search with a time, "stop", "status");
 * - otherwise the local model picks ONE route from a closed list, under a JSON grammar, seeing the last turns of
 *   the conversation and the route of the previous message (a short follow-up stays where it was);
 * - anything unclear, or a model failure, goes to the plain answer, which never starts a background job;
 * - every route reads and writes the same conversation, so "translate that" or "and the second one?" works
 *   whoever answered before.
 */
import type { Prompt } from '../agents/leads/prompts'
import type { ChatLine } from '../sales/router'
import { taskHint } from '../tasks'
import { durationOf } from './commands'
import { localSourcesLine } from '../sourcesLine'

export type { ChatLine }

/** chat: answered at once; search/leads: background jobs on the web; spec:<id>: a specialist with its library. */
export type Route = 'chat' | 'search' | 'leads' | 'translate' | `spec:${string}`

/** A specialist the router can pick, with what it knows (from its own description). */
export type SpecRoute = { id: string; about: string }

/** The last turns the router and the answers see: enough for follow-ups, small enough for a small model. */
export const CONTEXT_TURNS = 10
export const CONTEXT_CHARS = 6000
const LINE_CHARS = 1200

/** The conversation's latest lines within the budget, newest kept first; long lines cut in the middle. */
export function recentLines(lines: ChatLine[], turns = CONTEXT_TURNS, chars = CONTEXT_CHARS): ChatLine[] {
  const out: ChatLine[] = []
  let used = 0
  for (let i = lines.length - 1; i >= 0 && out.length < turns; i--) {
    const t = lines[i].text.trim()
    if (!t) continue
    const text = t.length > LINE_CHARS ? `${t.slice(0, LINE_CHARS * 0.6)} … ${t.slice(-LINE_CHARS * 0.3)}` : t
    if (used + text.length > chars && out.length) break
    used += text.length
    out.unshift({ role: lines[i].role, text })
  }
  return out
}

const TRANSLATE_START = /^\s*(?:please\s+|пожалуйста,?\s+)?(?:translate|переведи(?:те)?|перевести|перевод)(?=$|[\s:,.!?])/i
// and those who would sell or buy what the person makes: "find shops that would sell my honey" (route eval 12-30: went
// to a Long search for honey); without "my" it is a purchase ("find shops that sell honey")
const LEADS_WORDS =
  /\b(?:find|get|look for|search for)\b.{0,40}\b(?:customers?|clients?|buyers?|leads)\b|(?:найди|найти|поищи|ищи|найдите)[^.!?]{0,40}(?:клиент|покупател|заказчик|клиентк)|\b(?:find|look for|search for)\b.{0,40}\b(?:that|who|which)\b.{0,20}\b(?:sell|stock|buy|carry|resell|distribute|take)\b.{0,12}\b(?:my|our)\b|(?:найди|найти|поищи|найдите)[^.!?]{0,40}(?:котор[а-яё]*|кто)[^.!?]{0,20}(?:продава|продад|брать|возьм|купят|покупа|закупа|взять)[^.!?]{0,15}(?:мо[йюиеёя]|наш)/i

/**
 * The route when rules are sure, else undefined (the model decides). Only what cannot be misread: a request
 * that starts with "translate", a search with a time named ("for 2 hours"), customers for the person's business.
 */
export function ruleRoute(text: string): Route | undefined {
  const t = text.replace(/\s+/g, ' ').trim()
  if (TRANSLATE_START.test(t)) return 'translate'
  if (LEADS_WORDS.test(t)) return 'leads'
  if (durationOf(t).hours !== undefined && taskHint(t)) return 'search'
  return undefined
}

/**
 * «Напиши короткое сообщение первому из найденных клиентов», "write to the top 5": messages to the leads a lead search
 * of this chat found. 12-30 phone run 7: the router's own words ("one message to a person is chat") sent it to a plain
 * answer, which wrote «Меня зовут [Ваше имя]…» to nobody in particular, not to the groups and partners found.
 */
const WRITE_TO_FOUND = new RegExp(
  [
    String.raw`(?:напиши|напишите|написать|составь|составьте|подготовь|подготовьте|сочини|(?:отправь|отправьте|пошли|пошлите)(?!\s+(?:мне|нам)(?![\p{L}])))[^.!?]{0,60}?(?:найденн|первому|первой|первым|первых|всем|каждому|клиент|лид|сообществ|групп|партн[её]р)`,
    // "send the first one a short hello" (route eval 12-30); "send me the first one again" is about the answer, not a lead
    String.raw`\b(?:write|draft|compose|(?:send|message|text|e-?mail|contact)(?!\s+(?:me|us)\b))\b[^.!?]{0,60}?\b(?:found|first|top|each|all of them|them|leads?|clients?|customers?|groups?|partners?)\b`,
  ].join('|'),
  'iu'
)

/** A request to write to the leads found (only meaningful when a lead search ran in this chat). */
export function writesToLeads(text: string): boolean {
  return WRITE_TO_FOUND.test(text.replace(/\s+/g, ' '))
}

const ABOUT = {
  chat: 'a plain answer at once: conversation, questions answered from general knowledge, advice, explanations, writing a letter, a post or a message, summarising, follow-ups about earlier answers',
  search: 'a Long search on the internet that runs in the background for an hour or more and sends the best results later: the cheapest offers or prices, tickets and flights, flats, used things for sale, places, services, tutors, suppliers, companies, anything the person wants found or compared on the web',
  leads: "customers for the person's OWN business: find clients, buyers or partners for what they sell or do, or write messages to the leads a lead search found (one message or letter to a seller or a person is chat)",
  translate: 'translate a text into another language (or transcribe and translate a video or a recording)',
}

/** The router's prompt: the closed list of routes, the conversation's last turns, the previous route. */
export function routePrompt(lines: ChatLine[], specs: SpecRoute[], previous?: Route, earlier = ''): Prompt {
  const routes: Array<[string, string]> = [
    ['chat', ABOUT.chat],
    ...specs.map((s): [string, string] => [`spec:${s.id}`, s.about]),
    ['search', ABOUT.search],
    ['leads', ABOUT.leads],
    ['translate', ABOUT.translate],
  ]
  const recent = recentLines(lines, 6, 2500)
  const last = recent.pop()
  const convo = recent.map((l) => `${l.role === 'user' ? 'Person' : 'Bastywin'}: ${l.text}`).join('\n')
  return {
    system: [
      'You route messages in a chat between a person and Bastywin, their assistant on their own computer. Pick who handles the LAST message.',
      'Routes:',
      ...routes.map(([id, about]) => `- ${id}: ${about}`),
      '',
      'Rules:',
      '- "search" and "leads" start long jobs on the internet: pick them only when the person asks to find, look up, compare or watch things on the web, or to find customers. A question that knowledge can answer is not a search.',
      '- A specialist (spec:...) when the question is in its field; it answers from its own library.',
      '- A question about results or answers already in the conversation ("which of them is the cheapest?", "tell me more about the second one", "какой из них лучше?") is chat: the answer is above, nothing new is searched.',
      '- Another follow-up ("shorter", "why?", "and for a dog?") goes where it fits, usually the route of the previous message. A new search only when the person asks to find something new or to search again.',
      '- Greetings, thanks, small talk, and anything unclear: chat.',
      'Answer only with JSON: {"route": "<one route id from the list>"}',
    ].join('\n'),
    user: [
      earlier ? `${earlier}\n` : '',
      convo ? `Conversation so far:\n${convo}\n` : '',
      previous ? `The previous message went to: ${previous}\n` : '',
      `LAST message from the person:\n${last?.text ?? ''}`,
    ]
      .filter(Boolean)
      .join('\n'),
    schema: {
      type: 'object',
      properties: { route: { type: 'string', enum: routes.map(([id]) => id) } },
      required: ['route'],
    },
    maxTokens: 30,
    temperature: 0,
  }
}

/**
 * The check before a long job (search, leads) that the rules did not ask for: a second, yes/no question, because
 * starting an hour of work on a follow-up about results already found ("are there cheaper ones?") is the costly
 * mistake; a plain answer can always offer the search.
 */
export function confirmPrompt(lines: ChatLine[], route: 'search' | 'leads', earlier = ''): Prompt {
  const recent = recentLines(lines, 4, 1800)
  const last = recent.pop()
  const convo = recent.map((l) => `${l.role === 'user' ? 'Person' : 'Bastywin'}: ${l.text}`).join('\n')
  // two named choices, not a yes/no with "NOT" in it: Gemma 4 E2B answered "false" even to a plain search (12-27 eval)
  const job =
    route === 'search'
      ? 'Bastywin can start a long search on the internet that runs in the background for an hour.'
      : "Bastywin can start a long search for customers for the person's own business that runs in the background for hours."
  const fresh =
    route === 'search'
      ? 'find, look up or compare something on the internet that is not in the conversation yet (offers, prices, tickets, flats, places, tutors, suppliers), or search again'
      : 'find customers, clients, buyers or partners for their own business, or write messages to the leads a lead search found'
  return {
    system: [
      `${job} Which of these does the LAST message ask for?`,
      `- new_job: ${fresh}`,
      '- from_conversation: something about results or answers already in the conversation (which one is cheaper or better, more about one of them), or one message, letter or answer to write',
      '- knowledge: a question that advice or general knowledge answers (is it worth buying, what to look for, how to choose, how something works)',
      'Answer only with JSON: {"kind": "new_job"}, {"kind": "from_conversation"} or {"kind": "knowledge"}',
    ].join('\n'),
    user: [earlier ? `${earlier}\n` : '', convo ? `Conversation so far:\n${convo}\n` : '', `LAST message from the person:\n${last?.text ?? ''}`].filter(Boolean).join('\n'),
    schema: { type: 'object', properties: { kind: { type: 'string', enum: ['new_job', 'from_conversation', 'knowledge'] } }, required: ['kind'] },
    maxTokens: 16,
    temperature: 0,
  }
}

/**
 * The whole decision for the latest message: rules when sure; else the model picks a route; a long job it picked
 * is checked once more; any failure is a plain answer. `ask` asks the local model for JSON.
 */
export async function decideRoute(
  lines: ChatLine[],
  specs: SpecRoute[],
  previous: Route | undefined,
  ask: (p: Prompt) => Promise<unknown>,
  /** Earlier turns the message may be about (memory.ts recallBlock). */
  earlier = '',
  /** A lead search ran in this chat: "write to the first one" means its leads. */
  leadsFound = false
): Promise<Route> {
  const last = [...lines].reverse().find((l) => l.role === 'user')?.text ?? ''
  const sure = ruleRoute(last)
  if (sure) return sure
  if (leadsFound && writesToLeads(last)) return 'leads'
  let route: Route = 'chat'
  try {
    route = asRoute(await ask(routePrompt(lines, specs, previous, earlier)), specs)
    if (route === 'search' || route === 'leads') {
      const check = (await ask(confirmPrompt(lines, route, earlier))) as { kind?: unknown } | undefined
      if (check?.kind !== 'new_job') route = 'chat'
    }
  } catch (e) {
    console.warn('[bastywin] remote router failed, answering plainly', e)
    return 'chat'
  }
  return route
}

/** The model's answer as a route from the list; anything else is "chat" (never a background job by mistake). */
export function asRoute(x: unknown, specs: SpecRoute[]): Route {
  const r = typeof x === 'object' && x ? String((x as { route?: unknown }).route ?? '') : typeof x === 'string' ? x : ''
  const id = r.trim()
  if (id === 'search' || id === 'leads' || id === 'translate' || id === 'chat') return id
  if (id.startsWith('spec:') && specs.some((s) => `spec:${s.id}` === id)) return id as Route
  return 'chat'
}

/** Removes what only the app shows (job cards, follow-up buttons) from an answer sent to the phone. */
/**
 * A line of the app's own labels that the model wrote back as a heading (phone run 9 12-30: «TRANSLATION TARGET:
 * English» above the translation; the specialist's prompt names that line, and on the phone none was added).
 */
const APP_LABEL = /^[ \t]*(?:\*\*)?(?:TRANSLATION TARGET|ANSWER LANGUAGE|STATE OF THIS CHAT|VIDEOS AND RECORDINGS IN THIS CHAT|CHECKED BY CODE)\b[^\n]{0,60}?:?(?:\*\*)?[ \t]*(?:[\p{L} ()-]{0,40})[ \t]*$\n?/gmu

export function forPhone(text: string): string {
  return (
    // the "Sources:" line in the answer's language, judged on the answer without its buttons
    localSourcesLine(
      text
        .replace(APP_LABEL, '')
        .replace(/```(?:bastywin-[a-z]+|followups)\n[\s\S]*?```/g, '')
        // the same buttons written without the fence or left open by a small model (12-28 real-app test)
        .replace(/(^|\n)[ \t]*(?:```)?[ \t]*followups[ \t]*\n[\s\S]*$/i, '')
    )
      // a messenger shows markdown as typed: list marks become bullets, bold and headings plain text
      .replace(/^[ \t]*[*-][ \t]+/gm, '• ')
      .replace(/^#{1,6}[ \t]+/gm, '')
      .replace(/\*\*([^*\n]+)\*\*/g, '$1')
      // single *italic* marks a small model leaves (12-27 live test); a lone "*" (a footnote, 5*3) stays
      .replace(/(^|[\s(«"])\*([^*\s][^*\n]*?[^*\s]|[^*\s])\*(?=$|[\s.,!?;:)»"])/gm, '$1$2')
      .replace(/__([^_\n]+)__/g, '$1')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  )
}

/** The job ids an answer's cards name ("```bastywin-leads\n<id>\n```"). */
export function cardIds(text: string, kind: 'leads' | 'drafts' | 'media'): string[] {
  return [...text.matchAll(new RegExp('```bastywin-' + kind + '\\n([^\\n`]+)\\n```', 'g'))].map((m) => m[1].trim())
}
