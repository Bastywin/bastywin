import type { LeadStore } from '../agents/leads/pipeline'
import type { Prompt } from '../agents/leads/prompts'
import type { Lead, Run } from '../agents/leads/types'
import type { SalesCard, WriteSettings } from './types'
import { channelFor, checkDraft, languageOf, rewritePrompt, writePrompt } from './writer'
import { communityGroup } from '../agents/leads/clients'

/**
 * A task that asks for messages or posts ("найди клиентов и напиши им", "write 4 e-mails", "составь пост для
 * каждой группы"): after the search, the asked number is written, each from what was read on that result's own
 * opened page (owner 12-24). Nothing is sent: the person copies them from the result card. The local model writes;
 * the person's words go to it only, never out of the computer.
 */

export type WriteAsk = { count?: number; kind: 'message' | 'post' | 'email' }

const NUMBER_WORDS: Record<string, number> = {
  один: 1, одно: 1, одну: 1, одного: 1, два: 2, две: 2, пару: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9, десять: 10,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
}
const N = String.raw`(\d{1,2}|${Object.keys(NUMBER_WORDS).join('|')})`
const VERB = String.raw`(?:напиш|написа|состав|подготов|сочин|набросай|придумай|отправ|разошл|сделай\s+рассылк|write|draft|compose|prepare|send|reach\s+out)`
const THING = String.raw`(?:сообщени|письм|писем|пост|объявлени|отклик|обращени|приглашени|предложени|текст|рассылк|комментари|message|e-?mail|letter|post|note|pitch|outreach|\bdms?\b|repl(?:y|ies)|comment)`
const TO_THEM = String.raw`(?:им|ему|ей|каждому|каждой|всем|them|each|every)`

const num = (w: string) => (/^\d+$/.test(w) ? Number(w) : NUMBER_WORDS[w.toLowerCase()])

/** The messages or posts a request asks for, and how many (undefined: one for each result). */
export function askedWriting(text: string): WriteAsk | undefined {
  const sentences = text.split(/[.!?\n]+/)
  for (const s of sentences) {
    const thing = new RegExp(`${VERB}[^]{0,80}?${THING}|${THING}[^]{0,40}?${VERB}`, 'iu').exec(s)
    const them = new RegExp(`${VERB}\\S*\\s+(?:\\S+\\s+)?${TO_THEM}(?!\\p{L})`, 'iu').exec(s)
    if (!thing && !them) continue
    const words = (thing ?? them)![0]
    const kind: WriteAsk['kind'] = /пост|объявлени|\bposts?\b/i.test(words) ? 'post' : /письм|писем|e-?mail|letter/i.test(words) ? 'email' : 'message'
    // "4 сообщения", "пять писем", "write 3 posts"
    const counted = new RegExp(`(?<![\\p{L}\\d])${N}\\s+(?:[\\p{L}-]+\\s+){0,2}?${THING}`, 'iu').exec(s)
    if (counted) return { kind, count: num(counted[1]) }
    // "найди 4 клиента и напиши каждому" / "find 5 bakeries and write to each": one per result asked for
    const each = new RegExp(`${TO_THEM}`, 'iu').test(words) || /кажд|each|every/i.test(s)
    const found = new RegExp(`(?:найд|найт|подбер|собер|find|get|list|look\\s+for)\\S*\\s+(?:мне\\s+|me\\s+)?(?:ещё\\s+|more\\s+)?${N}(?![\\d])`, 'iu').exec(text)
    if (each && found) return { kind, count: num(found[1]) }
    return { kind }
  }
  return undefined
}

const rank = (l: Lead) => (l.evidence === 'page' ? 0 : l.evidence === 'snippet' ? 2 : 1)

/** For a purchase or a service search: a short inquiry to the seller or provider, from their page. */
export function inquiryPrompt(request: string, lead: Lead, page: string, language: string): Prompt {
  return {
    system:
      'You write one short message from a person to a seller, a business or a person they found, about what the ' +
      'person is looking for (THE REQUEST). Build it on THEIR PAGE: name one specific detail from it (a service, a ' +
      'price, a date, a condition) and ask what the person still needs to know to decide (the price for their case, ' +
      'whether it is available on their date, the terms). Use only facts from THEIR PAGE and THE REQUEST; never ' +
      'invent names, prices, dates or the person\'s own details. Plain and polite, 40-110 words, no exclamation ' +
      `marks, no placeholders like [Name]. Write in ${language}.\n` +
      '- subject: 2-6 words. body: the message, ending with the question. hook: the detail from their page the ' +
      'message is built on, 3-12 words.',
    user: `THE REQUEST: ${request.slice(0, 600)}\n\nRecipient: ${lead.name}${lead.what ? ` — ${lead.what}` : ''}${lead.location ? ` (${lead.location})` : ''}\n\nTHEIR PAGE (${lead.url}):\n${page.slice(0, 3200)}`,
    schema: { type: 'object', properties: { subject: { type: 'string' }, body: { type: 'string' }, hook: { type: 'string' } }, required: ['subject', 'body', 'hook'], additionalProperties: false },
    maxTokens: 400,
    temperature: 0.6,
  }
}

type Written = { subject: string; title: string; body: string; hook: string }
const asWritten = (x: unknown): Written => {
  const o = (x ?? {}) as Record<string, unknown>
  return { subject: String(o.subject ?? '').trim(), title: String(o.title ?? '').trim(), body: String(o.body ?? '').trim(), hook: String(o.hook ?? '').trim() }
}

export type TaskWriterDeps = {
  llm: (p: Prompt) => Promise<unknown>
  now: () => number
  /** The text of a result's opened page, when it was opened in this run. */
  page?: (url: string) => string | undefined
}

/**
 * The person's own words about themselves and their business: the request without the sentences that tell the agent
 * what to do ("Найди заказчиков и подготовь им письма", "Хочу найти клиентов через местные группы: найди …"). A
 * message speaks for the sender from these only (it4 12-24: "Sells: <the whole request>" made the small model write
 * «Я заметила, что вы работаете втроём» to an estate agency, the sender's own three people).
 */
export function senderText(request: string): string {
  const own = request
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .filter((x) => !ASK_AGENT.test(x.trim()))
    .join(' ')
    .trim()
  return own || request.trim()
}
const ASK_AGENT =
  /^(?:пожалуйста,?\s+)?(?:найди|найти|подбери|подготовь|напиши|составь|сочини|помоги|хочу найти|хочу привлечь|где найти|как найти|ищу (?:клиент|заказчик|учеников|покупател)|find|write|draft|prepare|compose|help me|i want to find|i'?m looking for (?:clients|customers))(?![\p{L}])/iu

/** A group lead one can post in: not a bot, not a person's contact page (it4: a post to t.me/motoviliha25_bot). */
export function postable(l: Lead): boolean {
  return l.kind === 'group' && !/t\.me\/(?:s\/)?\w+_bot\b/i.test(l.url) && !/^telegram:\s*(?:launch|contact)\b/i.test(l.name.trim())
}

const REPLY_WORDS = /вы упомянули|вы писали|вы обсуждали|вы спрашивали|мне запомнилось|как вы (?:сказали|написали)|в вашем (?:тексте|посте|сообщении)|you mentioned|you wrote|you asked|as you said|in your post/i
const CAP = String.raw`[A-ZА-ЯЁ][\p{L}-]{2,}`
const stemOf = (w: string) => w.toLowerCase().replace(/ё/g, 'е').slice(0, Math.max(4, Math.min(5, w.length - 1)))

/**
 * Names a draft gives that nothing it was written from gives: a «quoted» business name, "Я Ольга" / "меня зовут",
 * a signature line, a greeting to a name their page does not name (it4 12-24: «ателье «Иголка»», «Наталья», «Я Ольга»,
 * «Алина / Чистый дом Казань», «Здравствуйте, Алина» to an estate agency). The small model fills a missing name with
 * an invented one; a placeholder ([имя]) is what it should write.
 */
export function inventedNames(text: string, known: string, theirs = ''): string[] {
  const k = known.toLowerCase().replace(/ё/g, 'е')
  const t = `${known}\n${theirs}`.toLowerCase().replace(/ё/g, 'е')
  const given = (name: string, where = k) =>
    name
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length >= 3)
      .every((w) => where.includes(stemOf(w)))
  const out = new Set<string>()
  for (const m of text.matchAll(new RegExp(`[«"„“](${CAP}[^»"“”]{0,40})[»"“”]`, 'gu'))) if (!given(m[1], t)) out.add(`«${m[1].trim()}»`)
  // case matters: "Я Ольга" is a name, "Я помогаю" is not
  for (const m of text.matchAll(new RegExp(`(?:^|[.!?\\n,]\\s*)(?:[Яя]|[Мм]еня зовут|[Ээ]то|I'?m|I am|[Mm]y name is|[Tt]his is)\\s+(${CAP})(?=[\\s,.!—-]|$)`, 'gu'))) {
    if (!/^(?:репетитор|мастер|швея|тренер|учитель|няня|сантехник|электрик|фотограф|tutor|teacher)/i.test(m[1]) && !given(m[1])) out.add(m[1])
  }
  // a signature: the lines after a sign-off ("С уважением,"), or a last line that is one or two capitalised words
  const lines = text.replace(/\{\{signature\}\}/g, '').trim().split('\n').map((x) => x.trim()).filter(Boolean)
  const off = lines.findIndex((x) => /^(?:с уважением|с наилучшими|всего доброго|спасибо|best|regards|kind regards|thanks|cheers|sincerely)(?![\p{L}])/iu.test(x))
  const sig = off >= 0 ? lines.slice(off + 1, off + 3) : lines.slice(-1).filter((x) => new RegExp(`^${CAP}(?:\\s+${CAP})?$`, 'u').test(x))
  for (const line of sig) {
    if (line.length > 40 || /\[/.test(line) || /[?:!]$/.test(line) || /@|\d{3}/.test(line)) continue
    if (new RegExp(`^${CAP}`, 'u').test(line) && !given(line)) out.add(line)
  }
  const greet = new RegExp(`^\\s*(?:[Зз]дравствуйте|[Дд]обрый (?:день|вечер)|[Пп]ривет|[Hh]ello|[Hh]i|[Dd]ear|[Gg]ood (?:morning|afternoon))[,!]?\\s+(${CAP})`, 'u').exec(text)
  if (greet && !given(greet[1], theirs.toLowerCase().replace(/ё/g, 'е')) && !/^(?:коллеги|соседи|друзья|все|team|everyone|there)$/i.test(greet[1])) out.add(greet[1])
  return [...out]
}

const PARTNER = /^(?:партн[её]р|partner)(?![\p{L}])/iu
/**
 * How to reach the sender, written by code at the end of a post: the model wrote "связаться со мной по адресу [имя]"
 * (it6 12-24). The person fills in the placeholders.
 */
export function contactLine(sender: string, ru: boolean): string {
  const phone = sender.match(/(?:\+?\d[\d\s()-]{8,}\d)/)?.[0]
  return ru ? `Пишите в личные сообщения${phone ? ` или звоните: ${phone}` : ' или звоните: [телефон]'}.` : `Message me directly${phone ? ` or call ${phone}` : ' or call [phone]'}.`
}

/** The trade words of the sender's own text: its content words, places (capitalised) and the agent ask aside. */
function tradeWords(sender: string): string[] {
  return [
    ...new Set(
      (sender.match(/[\p{L}-]{4,}/gu) ?? [])
        .filter((w) => !/^[A-ZА-ЯЁ]/.test(w) || /^[A-ZА-ЯЁ]{2,}$/.test(w))
        .map((w) => w.toLowerCase().replace(/ё/g, 'е').slice(0, 5))
        .filter((w) => !TRADE_STOP.has(w))
    ),
  ]
}
const TRADE_STOP = new Set(['котор', 'чтобы', 'хочу', 'нужно', 'очень', 'всего', 'можно', 'через', 'местн', 'групп', 'клиен', 'наход', 'which', 'would', 'their', 'there', 'about', 'local', 'group', 'clien', 'find', 'with', 'from', 'that', 'this', 'для', 'мене', 'меня'])

const GREETING_TITLE = /^(?:добро пожаловать|привет|здравствуйте|всем привет|welcome|hello|hi\b|greetings)/i
const GENDERED = /(?<![\p{L}])(?:буду\s+рад[аы]?|рад[аы]?\s+(?:помочь|познаком)|я\s+(?:готов[аы]?|рад[аы]?)|готов[аы]?\s+помочь)(?![\p{L}])/iu
const GENDER_GIVEN = /(?<![\p{L}])(?:рад|рада|готов|готова|работал[а]?|сделал[а]?|сама|сам|мастерица|швея|няня|мама|папа)(?![\p{L}])/iu

/** A post for a local group, to its members: one useful line from the trade, who the sender is; facts from the request only. */
export function postPrompt(sender: string, group: Lead, language: string): Prompt {
  const ru = language === 'Russian' || language === 'Ukrainian'
  const about = (group.excerpt || group.what || '').replace(/\s+/g, ' ').slice(0, 400)
  const trade = tradeWords(sender).slice(0, 6)
  return {
    system:
      "You write one post for a local online group (a VK group, a Telegram chat), from the person in ABOUT THE SENDER " +
      "to the group's members (neighbours, parents, residents of the area). It must be welcome there, not an ad.\n" +
      "- Start with one practical tip these members can use, about the sender's own trade (what ABOUT THE SENDER does), " +
      'never about weather, heating, colds or holidays.\n' +
      '- Then who the sender is and what they offer, in one or two sentences, only from ABOUT THE SENDER.\n' +
      '- Do not write how to reach the sender: the app adds that line.\n' +
      '- Never invent a name, a business name, an address, a price or an offer that ABOUT THE SENDER does not give.\n' +
      '- It is a post to everyone, not a reply: never "you mentioned", "вы упомянули", "вы писали"; never address one person.\n' +
      (ru ? "- The sender's gender is not known: never «рад/рада», «готов/готова»; write «с удовольствием помогу», «пишите».\n" : '') +
      `- 50-110 words, plain and friendly, no exclamation marks, no hashtags. Write in ${language}.\n` +
      '- title: 3-8 words naming the tip or the offer, never a greeting or "welcome".',
    user:
      `ABOUT THE SENDER: ${sender.slice(0, 600)}\n\nTHE GROUP: ${group.name}${group.location ? ` (${group.location})` : ''}${group.members ? `, ${group.members}` : ''}${about ? `\nWhat it is: ${about}` : ''}` +
      (trade.length ? `\n\nThe tip is about: ${trade.join(', ')}…` : ''),
    schema: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string' } }, required: ['title', 'body'], additionalProperties: false },
    maxTokens: 450,
    temperature: 0.6,
  }
}

/** What is wrong with a group post, in words the model can act on. */
export function checkPost(d: { title: string; body: string }, sender: string, group: Lead): string[] {
  const problems: string[] = []
  const words = d.body.split(/\s+/).filter(Boolean).length
  if (words < 40) problems.push(`too short (${words} words): 50-110 words`)
  if (words > 140) problems.push(`too long (${words} words): 50-110 words`)
  if (REPLY_WORDS.test(d.body)) problems.push('it reads like a reply to someone: write a post to all the members, never "you mentioned"')
  if (/!/.test(d.body + d.title)) problems.push('has exclamation marks')
  const names = inventedNames(`${d.title}\n${d.body}`, `${sender}\n${group.name}\n${group.location ?? ''}`)
  if (names.length) problems.push(`invents names the sender did not give (${names.join(', ')}): leave every name out`)
  // it6 12-24: every post opened with a heating, colds or holiday tip
  const trade = tradeWords(sender)
  const opening = d.body
    .replace(/^\s*(?:всем привет|привет(?:ствую)?(?: всем)?|здравствуйте|добрый (?:день|вечер)|hello everyone|hi (?:all|everyone)|hello)[^.\n]*[.\n]\s*/i, '')
    .split(/(?<=[.?])\s+/)[0]
  const openStems = new Set((opening.match(/[\p{L}-]{4,}/gu) ?? []).map((w) => w.toLowerCase().replace(/ё/g, 'е').slice(0, 5)))
  if (trade.length && !trade.some((w) => openStems.has(w))) problems.push(`the first lines are not about the sender's trade: open with a practical tip about ${trade.slice(0, 4).join(', ')}`)
  if (GREETING_TITLE.test(d.title.trim())) problems.push('the title is a greeting: name the tip or the offer')
  if (GENDERED.test(d.body) && !GENDER_GIVEN.test(sender)) problems.push("it says the sender's gender («рад», «готов»), which is not known: write «с удовольствием помогу», «пишите»")
  if (/\[(?:имя|телефон|адрес|name|phone|address)\]/i.test(d.body)) problems.push('it writes contact details: leave them out, the app adds them')
  return problems
}

const invented = (problems: string[]) => problems.some((x) => x.startsWith('invents names'))

/**
 * Writes, checks, rewrites at most twice; a draft that still invents a name is not kept (null), other problems are
 * kept with the draft for the person to see.
 */
async function draft(deps: TaskWriterDeps, prompt: Prompt, check: (d: Written) => string[]): Promise<{ d: Written; problems: string[] } | null | undefined> {
  let best = asWritten(await deps.llm(prompt).catch(() => deps.llm({ ...prompt, maxTokens: prompt.maxTokens + 300 })))
  let problems = check(best)
  for (let i = 0; i < 2 && problems.length; i++) {
    const again = asWritten(await deps.llm(rewritePrompt(prompt, best, problems)))
    const left = check(again)
    if (again.body && (left.length <= problems.length || (invented(problems) && !invented(left)))) {
      best = again
      problems = left
    }
  }
  if (!best.body) return undefined
  if (invented(problems)) return null
  return { d: best, problems }
}

async function inquiry(deps: TaskWriterDeps, run: Run, lead: Lead, page: string): Promise<Lead['message'] | null> {
  const language = languageOf(run.brief.description)
  const prompt = inquiryPrompt(run.brief.description, lead, page, language)
  const known = `${run.brief.description}\n${lead.name}`
  const check = (d: Written) => {
    const p = checkDraft(d, { ...lead, excerpt: page }, 'message', page).filter((x) => !/signature/.test(x))
    const names = inventedNames(d.body, known, page)
    return names.length ? [...p, `invents names (${names.join(', ')}): use only names from their page and the request`] : p
  }
  const r = await draft(deps, prompt, check)
  if (!r) return r === null ? null : undefined
  const email = lead.contacts.find((c) => c.type === 'email')?.value
  const other = lead.contacts.find((c) => ['phone', 'whatsapp', 'telegram', 'vk', 'instagram', 'facebook'].includes(c.type))?.value
  return { channel: email ? 'email' : 'message', to: email ?? other ?? lead.url, subject: r.d.subject, body: r.d.body.replace(/\{\{signature\}\}/g, '').trim(), hook: r.d.hook, problems: r.problems.length ? r.problems : undefined }
}

async function post(deps: TaskWriterDeps, run: Run, lead: Lead): Promise<Lead['message'] | null> {
  const language = languageOf(run.brief.description)
  const sender = senderText(run.brief.description)
  const r = await draft(deps, postPrompt(sender, lead, language), (d) => checkPost(d, sender, lead))
  if (!r) return r === null ? null : undefined
  const ru = language === 'Russian' || language === 'Ukrainian'
  const body = `${r.d.body.trim()}\n\n${contactLine(sender, ru)}`
  return { channel: 'post', to: lead.url, subject: r.d.title, body, hook: '', problems: r.problems.length ? r.problems : undefined }
}

/** A recipient by its own name: "Этажи | Недвижимость" -> "Этажи", "Telegram: View @kazan2" -> "kazan2". */
export function shortName(name: string): string {
  const n = name
    .replace(/^Telegram:\s*(?:View|Launch|Contact)\s*@?/i, '')
    .split(/\s+[|•·]\s+|\s+[—–-]\s+(?=ВКонтакте|VK\b|Telegram|Facebook|Instagram|Одноклассники|Яндекс|2ГИС|Flamp)/i)[0]
    .trim()
  return n || name
}

const WE = /(?<![\p{L}])(?:у нас|мы|наша|наш|нашей|our|we)(?![\p{L}])/iu
const I_SAID = /(?<![\p{L}])(?:я\s+(?:сам[аи]?|\p{L}+л[аи]?|занимаюсь|работаю|предлагаю|могу)|мо[яй]\s+компани\p{L}*)(?![\p{L}])/iu
const I_PAST = /(?<![\p{L}])я\s+(?:\p{L}{2,}л[а]?|сам[а]?)(?![\p{L}])/iu
const ASK = /рекоменд|посовет|передав|переда[тд]|оставить|визитк|партн[её]р|сотруднич|пробн|попробова|recommend|refer|pass (?:on|along)|partner|a trial|try (?:us|it)/i

/**
 * What a task letter gets wrong beyond the sales writer's checks (it6 12-24, Kazan cleaning): a team that wrote «у нас»
 * speaking as «я увидел», «я сам»; a sender of unknown gender in the past tense; "вы упомянули" as if answering; a
 * partner letter ending on "как вы обычно работаете" with no ask.
 */
export function checkLetter(body: string, sender: string, partner: boolean, ru: boolean): string[] {
  const problems: string[] = []
  const text = body.replace(/\{\{signature\}\}/g, '')
  if (WE.test(sender) && I_SAID.test(text)) problems.push('the sender is a team («у нас», «мы»): write «мы», never «я» or «моя компания»')
  else if (ru && !WE.test(sender) && I_PAST.test(text)) problems.push("it shows the sender's gender («я увидел», «я сам»), which is not known: write «вижу», «обратили внимание»")
  if (REPLY_WORDS.test(text)) problems.push('it reads like a reply: they wrote nothing to the sender, never "вы упомянули", "you mentioned"')
  if (partner) {
    const end = text.trim().split(/\n\s*\n/).filter((x) => x.trim().length > 25).pop() ?? ''
    if (!ASK.test(end)) problems.push('it ends without the ask: close with one plain question, whether they would recommend the sender to their clients or try it once')
  }
  return problems
}

/** A letter to a business or a person: for a partner, why it gains and a plain ask (it4: no ask, roles mixed up). */
async function letter(deps: TaskWriterDeps, run: Run, lead: Lead, page: string): Promise<Lead['message'] | null> {
  const language = languageOf(run.brief.description)
  const ru = language === 'Russian' || language === 'Ukrainian'
  const sender = senderText(run.brief.description)
  const partner = PARTNER.test(lead.why ?? '')
  const card: SalesCard = {
    description: sender,
    website: run.brief.website,
    goal: partner
      ? ru
        ? 'чтобы они рекомендовали отправителя своим клиентам, которым это нужно (после покупки, переезда, ремонта, по случаю), или попробовали один раз сами'
        : 'that they recommend the sender to their own clients who need it (after a sale, a move, a renovation), or try it once themselves'
      : undefined,
  }
  const channel = channelFor(lead, 'auto') ?? 'message'
  const settings: WriteSettings = {
    channel: 'auto',
    count: 1,
    kinds: [],
    language,
    note: ru
      ? 'ABOUT THE SENDER описывает отправителя, а не получателя. Имя отправителя и название его компании не указаны: не придумывайте их, в конце оставьте только {{signature}}.' +
        (partner ? ' Получатель — возможный партнёр: скажите, чем это выгодно ему и его клиентам, и о чём конкретно вы просите.' : '')
      : 'ABOUT THE SENDER is the sender, not the recipient. The sender\'s name and business name are not given: write none, end with {{signature}} only.' +
        (partner ? ' The recipient may be a partner: say why it helps them and their clients, and what exactly you ask.' : ''),
  }
  // "Здравствуйте, Этажи | Недвижимость" (it6 12-24): the recipient by its own name, not its page's title
  const to = { ...lead, name: shortName(lead.name) }
  const prompt = writePrompt(card, run.profile, to, channel, language, settings, page)
  const known = `${run.brief.description}\n${lead.name}`
  const check = (d: Written) => {
    const p = [...checkDraft(d, { ...to, excerpt: page }, channel, page), ...checkLetter(d.body, sender, partner, ru)]
    const names = inventedNames(d.body, known, page)
    return names.length ? [...p, `invents names (${names.join(', ')}): the sender's name is not given, leave it out; greet by name only if their page names the person`] : p
  }
  const r = await draft(deps, prompt, check)
  if (!r) return r === null ? null : undefined
  const email = lead.contacts.find((c) => c.type === 'email')?.value
  const other = lead.contacts.find((c) => ['phone', 'whatsapp', 'telegram', 'vk', 'instagram', 'facebook'].includes(c.type))?.value
  return {
    channel,
    to: channel === 'email' && email ? email : other ?? email ?? lead.url,
    subject: channel === 'email' ? r.d.subject : '',
    body: r.d.body.replace(/\n*\{\{signature\}\}\s*$/g, '').replace(/\{\{signature\}\}/g, '').trim(),
    hook: r.d.hook,
    problems: r.problems.length ? r.problems : undefined,
  }
}

/**
 * Writes the messages the request asked for to the run's best results (opened pages first), each from that
 * result's page, and stores each with its result. Results that have one already keep it (a daily task).
 * Asked for posts, every group one can post in gets one first (it4 12-24: 8 of 10 drafts went to schools while the
 * request asked for a post in each parents' group).
 */
/**
 * One organisation, however a directory wrote it: "Этажи | Недвижимость", "ООО "ЭТАЖИ - Казань"" and "Этажи" got three
 * letters (it6 12-24). Its first word without legal forms, places and quotes, with the numbers it has ("школа 3").
 */
export function orgKey(name: string, places: string[] = []): string {
  const placeStems = places.flatMap((p) => p.toLowerCase().split(/[^\p{L}]+/u)).filter((w) => w.length >= 3).map((w) => w.slice(0, 5))
  const words = shortName(name)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[«»"'“”„]/g, ' ')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !/^(?:ооо|оао|зао|пао|ао|ип|мкп|муп|мбоу|моу|гбоу|мадоу|мбдоу|чоу|ано|нко|llc|ltd|inc|gmbh|компания|группа)$/.test(w))
    .filter((w) => !placeStems.includes(w.slice(0, 5)))
  const first = words.find((w) => /\p{L}/u.test(w)) ?? ''
  const nums = words.filter((w) => /^\d+$/.test(w))
  return [first, ...nums].join(' ')
}

/** A business's own group (a salon's, a shop's) is a partner to write to, not a community to post in (it6: a wedding salon's VK group got a post). */
const BUSINESS_GROUP = /салон|студи[яи]|магазин|агентств|ателье|клиник|компани|бутик|(?<![\p{L}])(?:ооо|ип)(?![\p{L}])|shop|store|salon|studio|agency|boutique/iu

export async function writeTaskMessages(deps: TaskWriterDeps, run: Run, store: LeadStore, ask: WriteAsk, log: (line: string) => void, signal?: AbortSignal): Promise<number> {
  const leads = (await store.leads(run.id)).filter((l) => l.kind !== 'group' || postable(l))
  const have = leads.filter((l) => l.message).length
  const groups = leads.filter((l) => l.kind === 'group')
  const posts = ask.kind === 'post' && groups.length > 0 && run.brief.mode !== 'find'
  const pool = posts ? groups : leads
  const want = ask.count ?? (posts ? Math.min(12, groups.length) : Math.min(10, leads.length))
  const todo = pool.filter((l) => !l.message).sort((a, b) => rank(a) - rank(b) || b.fit - a.fit)
  const areas = run.profile?.areas ?? []
  // a group by its whole name ("Подслушано Мотовилиха" is not "Подслушано Пермь"), an organisation by orgKey
  const keyOf = (l: Lead) => (l.kind === 'group' ? `group:${shortName(l.name).toLowerCase().replace(/\s+/g, ' ').trim()}` : orgKey(l.name, areas))
  const done = new Map(leads.filter((l) => l.message).map((l) => [keyOf(l), l.name] as const))
  let written = 0
  let dropped = 0
  for (const lead of todo) {
    if (have + written >= want || signal?.aborted) break
    const key = keyOf(lead)
    if (key && done.has(key)) {
      log(`no second message to ${lead.name}: the same organisation as ${done.get(key)}`)
      continue
    }
    if (lead.kind === 'group' && BUSINESS_GROUP.test(lead.name) && !communityGroup(lead.name)) {
      log(`no post to ${lead.name}: a business's own group, not a community`)
      continue
    }
    const page = deps.page?.(lead.url) ?? lead.excerpt ?? ''
    try {
      const message =
        run.brief.mode === 'find' ? await inquiry(deps, run, lead, page) : lead.kind === 'group' ? await post(deps, run, lead) : await letter(deps, run, lead, page)
      if (message === null) {
        dropped++
        log(`${lead.kind === 'group' ? 'post' : 'message'} to ${lead.name} not kept: it kept inventing names`)
        continue
      }
      if (!message) continue
      await store.putLead({ ...lead, message })
      if (key) done.set(key, lead.name)
      written++
      log(`wrote a ${lead.kind === 'group' ? 'post' : 'message'} to ${lead.name} (from ${lead.url})`)
    } catch (e) {
      log(`message to ${lead.name} not written: ${String((e as Error)?.message ?? e).slice(0, 100)}`)
    }
  }
  const short = want - have - written
  log(`messages written: ${have + written} of ${want} asked${short > 0 ? (pool.length < want ? ` (only ${pool.length} results found)` : ` (${short} could not be written${dropped ? `, ${dropped} dropped` : ''})`) : ''}`)
  return written
}
