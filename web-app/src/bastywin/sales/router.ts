import type { Prompt } from '../agents/leads/prompts'
import type { LeadKind } from '../agents/leads/types'
import type { SalesCard, WriteSettings } from './types'

/**
 * Decides what a message in a Sales chat asks the app to do: start a lead search, write messages to the leads,
 * or just answer. Read by the model, never by keywords (it must understand "go ahead", "давай", "the top 10
 * only", in any language). Two small steps, so an ordinary question costs only a few seconds on a laptop: the
 * action first (tiny prompt, one word out), the details only when a job starts.
 */

export type SalesAction = 'answer' | 'find_leads' | 'write_messages'

export type ChatLine = {
  role: 'user' | 'assistant'
  text: string
  /** Who answered (an assistant line of the phone chat): the route its turn took; none for a job's report. */
  route?: string
}

const obj = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})
const str = { type: 'string' }

/** The conversation as the router reads it: the last turns, cards as one line, newest kept when trimming. */
export function convoText(lines: ChatLine[], maxChars: number): string {
  const out: string[] = []
  let used = 0
  for (let i = lines.length - 1; i >= 0; i--) {
    const t = lines[i].text
      .replace(/```bastywin-leads[\s\S]*?```/g, '[lead search card]')
      .replace(/```bastywin-drafts[\s\S]*?```/g, '[messages card]')
      .replace(/\s+/g, ' ')
      .trim()
    const line = `${lines[i].role === 'user' ? 'Person' : 'Assistant'}: ${t}`
    if (used + line.length > maxChars && out.length) break
    out.unshift(line.slice(0, maxChars))
    used += line.length
  }
  return out.join('\n')
}

export function actionPrompt(lines: ChatLine[], state: string): Prompt {
  return {
    system:
      'You read the end of a chat between a person and their sales assistant and decide what the app does with ' +
      "the person's LAST message. Default is answer.\n" +
      'find_leads: ONLY when the last message explicitly asks to find or search for leads, clients, customers, ' +
      'buyers, prospects or groups (or "find more"), or agrees ("yes", "go", "start", "давай") right after the ' +
      'assistant offered to start a search.\n' +
      'write_messages: ONLY when the last message explicitly asks to write (or rewrite) e-mails, messages, posts or ' +
      'replies to the leads the search found. A message to one business or person the person names or describes ' +
      'themselves is answer.\n' +
      'answer: everything else: describing the business, giving details, any question (also questions about ' +
      'buyers, leads or messages), advice, thanks.\n' +
      'request: copy the exact words of the last message that ask for the search or the messages; empty for answer.\n' +
      'Examples: "I sell uniforms to hotels in Denver" -> answer. "Which buyers should I call first?" -> answer. ' +
      '"Find me leads" -> find_leads, request "Find me leads". "now write emails to the top 10" -> write_messages. ' +
      '"Write an e-mail to a dental clinic in Denver about our reminders" -> answer.',
    user: `${state}\n\nChat:\n${convoText(lines.slice(-6), 2400)}`,
    schema: obj({ request: str, action: { type: 'string', enum: ['answer', 'find_leads', 'write_messages'] } }),
    maxTokens: 60,
  }
}

export type JobDetails = {
  card: SalesCard
  hours: number
  leads: number
  write: WriteSettings
}

export function detailsPrompt(lines: ChatLine[], known: SalesCard): Prompt {
  return {
    system:
      'You read a chat between a person and their sales assistant and copy out, in the words of the chat, what ' +
      'it says about the business. Use an empty string (or 0) for anything the chat does not say; never invent, ' +
      'never write "0", "none" or "unknown" in a text field.\n' +
      'description: what the person sells and to whom (price range too, if said). website. examples: named good ' +
      'clients, one per line. area: where buyers should be. exclude: who to leave out. difference: what makes them ' +
      'different, or a result they got for a client.\n' +
      'sender: their name. company. signature: only if they gave one. goal: what they want the reader to do ' +
      '(reply, a call, a visit, a quote). tone: only if they asked for one.\n' +
      'hours: how long to search in hours, if said (15 minutes = 0.25); leads: how many leads are enough, if said.',
    user:
      (known.description ? `Known so far: ${JSON.stringify(known)}\n\n` : '') + `Chat:\n${convoText(lines.slice(-16), 5000)}`,
    schema: obj({
      description: str,
      website: str,
      examples: str,
      area: str,
      exclude: str,
      difference: str,
      sender: str,
      company: str,
      signature: str,
      goal: str,
      tone: str,
      hours: { type: 'number', minimum: 0, maximum: 72 },
      leads: { type: 'integer', minimum: 0, maximum: 5000 },
    }),
    maxTokens: 500,
  }
}

/** What the person asked for about the messages, read from their request alone (a small model reads one line best). */
export function settingsPrompt(request: string): Prompt {
  return {
    system:
      'The person asked their assistant to write messages to sales leads. From their words only:\n' +
      'channel: auto, unless they asked ONLY for e-mails (email), ONLY group posts (post), ONLY thread replies ' +
      '(reply) or ONLY LinkedIn notes (linkedin). "messages", "outreach", "write to them" = auto.\n' +
      'count: how many if they said a number ("top 10" = 10; "the first one", «первому», «первой» = 1), else 0.\n' +
      'kinds: only if they named which leads (business = companies, person = people, group = groups), else empty.\n' +
      'language_words: copy the words of the request that name the language the messages must be in, else empty. ' +
      'language: that language, in English, else empty. The language the request itself is written in does not ' +
      'count.\n' +
      'note: any other wish about the messages (tone, length, an offer to mention), else empty.',
    user: request,
    schema: obj({
      channel: { type: 'string', enum: ['auto', 'email', 'post', 'reply', 'linkedin'] },
      count: { type: 'integer', minimum: 0, maximum: 5000 },
      kinds: { type: 'array', maxItems: 3, items: { type: 'string', enum: ['business', 'person', 'group'] } },
      language_words: str,
      language: str,
      note: str,
    }),
    maxTokens: 140,
  }
}

const CARD_FIELDS: Array<keyof SalesCard> = [
  'description', 'website', 'examples', 'area', 'exclude', 'difference', 'sender', 'company', 'signature', 'goal', 'tone',
]

/** Small models write "0", "none" or "N/A" for "not said". */
export function said(v: unknown): string {
  const t = String(v ?? '').trim()
  return /^(0|-+|none|null|n\/?a|unknown|not (said|given|specified|mentioned)|нет|не указан\S*)\.?$/i.test(t) ? '' : t
}

/** What the chat said now on top of what was known: a field said again replaces the old one, silence keeps it. */
export function mergeCard(known: SalesCard, fromChat: Partial<SalesCard>): SalesCard {
  const out: SalesCard = { ...known }
  for (const k of CARD_FIELDS) {
    const v = said(fromChat[k])
    if (v) out[k] = v
  }
  // a placeholder for a name nobody gave, kept from before too (12-30 phone run 11: a letter signed «Person», the
  // sender a model wrote into the card a run before)
  for (const k of ['sender', 'company', 'signature'] as const) if (out[k] && PLACEHOLDER.test(out[k]!.trim())) delete out[k]
  return out
}

const PLACEHOLDER =
  /^(?:person|name|full name|your name|user|client|customer|owner|sender|business|company|me|i|n\/?a|человек|имя|ваше имя|пользователь|клиент|владелец|отправитель|компания|я)$/i

export function asDetails(x: unknown, known: SalesCard, settings?: unknown, request = '', chat?: string): JobDetails {
  const o = { ...((x ?? {}) as Record<string, unknown>) }
  // who sends and from what firm: only as the chat wrote them
  if (chat !== undefined) for (const k of ['sender', 'company', 'signature'] as const) if (said(o[k]) && !inChat(said(o[k]), chat)) delete o[k]
  // the person's website only as they wrote it, kept from before too (12-30 phone run 11: «https://t.me/podsluhano_perm»,
  // a group the search found and the chat listed, became the salon's own website)
  if (chat !== undefined && said(o.website) && !siteInChat(said(o.website), chat)) delete o.website
  if (chat !== undefined && known.website && !siteInChat(known.website, chat)) {
    known = { ...known }
    delete known.website
  }
  const w = (settings ?? {}) as Record<string, unknown>
  const num = (v: unknown) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0)
  // which leads and which way only when the request's own words name them (12-31 phone run 16: «Напиши короткое
  // сообщение первому из найденных клиентов» was read as people only, the 15 groups found were all left out, and the
  // phone got «Сообщения не написаны.»): «клиенты» are the leads found, whatever kind
  const kinds = Array.isArray(w.kinds)
    ? (w.kinds.filter((k: unknown) => (k === 'business' || k === 'person' || k === 'group') && (!request || KIND_WORDS[k].test(request))) as LeadKind[])
    : []
  const channel =
    ['email', 'post', 'reply', 'linkedin'].includes(String(w.channel)) && (!request || CHANNEL_WORDS[w.channel as keyof typeof CHANNEL_WORDS].test(request))
      ? (w.channel as WriteSettings['channel'])
      : 'auto'
  return {
    card: mergeCard(known, o as Partial<SalesCard>),
    // a quarter of an hour is a time too ("ищи пятнадцать минут" was rounded to 0, then the default day)
    hours: Number.isFinite(Number(o.hours)) ? Math.min(72, Math.max(0, Number(o.hours))) : 0,
    leads: num(o.leads),
    write: {
      channel,
      count: num(w.count),
      kinds,
      // a language only when the request names one: writing in Russian to Denver restaurants would be wrong
      language: languageAsked(w, request),
      note: said(w.note) || undefined,
    },
  }
}

/** The words that name a kind of lead or a way to write in a request to write messages. */
const KIND_WORDS: Record<LeadKind, RegExp> = {
  business: /компани|фирм|организаци|предприяти|бизнес|магазин|business|compan|firm|shop|store|agenc/iu,
  person: /(?<!\p{L})(?:люд|человек|частн\p{L}*\s+лиц|person|people|individual)/iu,
  group: /групп|сообществ|паблик|(?<!\p{L})(?:чат|канал|форум)|group|communit|channel|forum|(?<!\p{L})chat/iu,
}
const CHANNEL_WORDS = {
  email: /e-?mail|(?<!\p{L})(?:почт|имейл|емейл|мейл|электронн)/iu,
  post: /(?<!\p{L})(?:пост|посты|поста|постов|постом|публикаци\p{L}*|post|posts)(?!\p{L})/iu,
  reply: /(?<!\p{L})(?:ответ|ответы|ответом|коммент\p{L}*|reply|replies|comment\p{L}*)(?!\p{L})/iu,
  linkedin: /linkedin|линкедин/iu,
}

function languageAsked(w: Record<string, unknown>, request: string): string | undefined {
  const words = said(w.language_words).toLowerCase()
  const lang = said(w.language)
  if (!lang) return undefined
  if (!request) return lang
  // the model must quote a short phrase of the request that names it (small models quote the whole line, or answer
  // "English" for any English request)
  const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const q = norm(words)
  const r = norm(request)
  // and the words name a language (phone run 10 12-30: «Напиши короткое сообщение первому из найденных клиентов»
  // gave language English, the quoted words «короткое сообщение»; the post was then written whole by the model)
  return q && q !== r && q.split(' ').length <= 4 && ` ${r} `.includes(` ${q} `) && LANGUAGE_WORD.test(q) ? lang : undefined
}

const LANGUAGE_WORD =
  /english|russian|german|spanish|french|italian|portuguese|chinese|japanese|korean|arabic|turkish|ukrainian|polish|dutch|hebrew|hindi|serbian|croatian|czech|greek|romanian|bulgarian|swedish|finnish|norwegian|danish|hungarian|vietnamese|thai|indonesian|persian|georgian|armenian|kazakh|uzbek|belarusian|latvian|lithuanian|estonian|английск|русск|немецк|испанск|французск|итальянск|португальск|китайск|японск|корейск|арабск|турецк|украинск|польск|голландск|нидерландск|иврит|хинди|сербск|хорватск|чешск|греческ|румынск|болгарск|шведск|финск|норвежск|датск|венгерск|вьетнамск|тайск|индонезийск|персидск|грузинск|армянск|казахск|узбекск|белорусск|латышск|литовск|эстонск|по-\p{L}+ски/iu

/** A name the chat never wrote is the model's ("Person" for a sender nobody named, 12-30 phone run 10). */
/** A website the person wrote: its address without the scheme and "www." in their own words («мой сайт nails-perm.ru»). */
function siteInChat(site: string, chat: string): boolean {
  const bare = (t: string) => t.toLowerCase().replace(/https?:\/\//g, '').replace(/(^|[\s(«"'])www\./g, '$1').replace(/\/+(?=\s|$)/g, '')
  const s = bare(site.trim())
  return s.length > 3 && bare(chat).includes(s)
}

function inChat(value: string, chat: string): boolean {
  // by the first five letters: a name or firm is declined in the chat («салона», «Натальи»)
  const words = (t: string) => (t.toLowerCase().match(/[\p{L}\d]+/gu) ?? []).map((w) => w.slice(0, 5))
  const have = new Set(words(chat))
  const own = words(value)
  return own.length > 0 && own.every((w) => have.has(w))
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

const QUESTION = /\?|^\s*(?:как|что|почему|зачем|когда|где|стоит\s+ли|можно\s+ли|нужно\s+ли|how|what|why|when|where|should|can|could|would|is|are|do|does)(?![\p{L}])/iu

/**
 * The action when the words cannot be misread: a plain request to write to the leads found (not a question about it).
 * 12-30 phone run 12: the phone router sent «Напиши короткое сообщение первому из найденных клиентов» here by this
 * rule, then the model read it as a question to answer («Напишите, пожалуйста, мне имя человека и компанию»).
 */
export function ruleAction(last: string): { action: SalesAction; request: string } | undefined {
  const t = last.replace(/\s+/g, ' ').trim()
  if (t && !QUESTION.test(t) && writesToLeads(t)) return { action: 'write_messages', request: t }
  return undefined
}

/** A job only when the model can quote the words that ask for it: a small model's guess alone never starts hours of work. */
export function asAction(x: unknown): { action: SalesAction; request: string } {
  const o = (x ?? {}) as { action?: string; request?: string }
  const request = said(o.request)
  const action = (o.action === 'find_leads' || o.action === 'write_messages') && request ? o.action : 'answer'
  return { action, request }
}
