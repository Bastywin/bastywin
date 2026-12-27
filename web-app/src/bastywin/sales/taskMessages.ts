import type { LeadStore } from '../agents/leads/pipeline'
import type { Prompt } from '../agents/leads/prompts'
import type { Lead, Run } from '../agents/leads/types'
import type { SalesCard, WriteSettings } from './types'
import { channelFor, checkDraft, languageOf, rewritePrompt, writePrompt } from './writer'
import { communityGroup } from '../agents/leads/clients'
import { forOffers } from '../agents/leads/contacts'
import { GENDERED, GENDER_GIVEN, OFFER_STOP, foreignWords, WE, REPLY_WORDS, checkPost, contactLine, inventedNames, offerTwice, postPrompt, wrongPerson } from './posts'

export { checkPost, contactLine, inventedNames, postPrompt } from './posts'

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

const PARTNER = /^(?:партн[её]р|partner)(?![\p{L}])/iu

const invented = (problems: string[]) => problems.some((x) => x.startsWith('invents names'))

/**
 * Writes, checks, rewrites at most twice; a draft that still invents a name is not kept (null), other problems are
 * kept with the draft for the person to see.
 */
async function draft(deps: TaskWriterDeps, prompt: Prompt, check: (d: Written) => string[]): Promise<{ d: Written; problems: string[] } | null | undefined> {
  let best = asWritten(await deps.llm(prompt).catch(() => deps.llm({ ...prompt, maxTokens: prompt.maxTokens + 300 })))
  let problems = check(best)
  // three rounds: it8 12-25 left 9 of 20 letters with a problem the writer was told of (no question at the end,
  // "я увидел" for a sender whose gender is not known, "вы упомянули")
  for (let i = 0; i < 3 && problems.length; i++) {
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

async function post(deps: TaskWriterDeps, run: Run, lead: Lead, earlier: string[] = []): Promise<Lead['message'] | null> {
  const language = languageOf(run.brief.description)
  const sender = senderText(run.brief.description)
  const r = await draft(deps, postPrompt(sender, lead, language, earlier), (d) => [...checkPost(d, sender, lead, run.profile?.offer ?? '', earlier), ...teamVoice(d.body, sender)])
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

const I_SAID = /(?<![\p{L}])(?:я\s+(?:сам[аи]?|\p{L}+л[аи]?|занимаюсь|работаю|предлагаю|могу)|мо[яй]\s+компани\p{L}*)(?![\p{L}])/iu
const I_PAST = /(?<![\p{L}])я\s+(?:\p{L}{2,}л[а]?|сам[а]?)(?![\p{L}])/iu
// the same with «я» left out, as a sentence opens ("Обратила внимание…", "Видел, что вы…"; it8 12-25 bakery: neither was
// flagged), and «рад/рада»: verbs only the sender does, so a following noun is never their subject
const I_BARE =
  /(?:^|[.!?…]\s+|\n\s*)(?:[\p{Lu}][\p{L}-]+,\s+)?(?:у?видел|заметил|обратил|наш[её]л|нашла|прочитал|прочёл|прочла|посмотрел|узнал|решил|хотел|подумал|изучил|заш[её]л|зашла|наткнул)(?:а|ся|ась)?(?![\p{L}])|(?<![\p{L}])(?:буду|был[аи]?(?:\s+бы)?|очень|я)\s+рад[а]?(?![\p{L}])|(?:^|[.!?…]\s+)рад[а]?\s/iu
const ASK = /рекоменд|посовет|передав|переда[тд]|оставить|визитк|партн[её]р|сотруднич|пробн|попробова|recommend|refer|pass (?:on|along)|partner|a trial|try (?:us|it)/i

/**
 * What a task letter gets wrong beyond the sales writer's checks (it6 12-24, Kazan cleaning): a team that wrote «у нас»
 * speaking as «я увидел», «я сам»; a sender of unknown gender in the past tense; "вы упомянули" as if answering; a
 * partner letter ending on "как вы обычно работаете" with no ask.
 */

/**
 * The letter says what the sender sells: one of the offer's own words is in it (it9 12-25 bakery: a letter to a
 * wedding agency offered "чек-листы для подготовки" and never named a cake).
 */
export function namesOffer(body: string, offer: string): boolean {
  const stems = (offer.toLowerCase().replace(/ё/g, 'е').match(/\p{L}{4,}/gu) ?? []).filter((w) => !OFFER_STOP.test(w)).map((w) => w.slice(0, 4))
  if (!stems.length) return true
  const text = body.toLowerCase().replace(/ё/g, 'е')
  return stems.some((s) => text.includes(s))
}

/**
 * A team's post in one person's voice (it10 12-25 Kazan cleaning, three people: «Я представляю небольшую клининговую
 * компанию», «С удовольствием помогу»): letters were held to «мы», posts were not.
 */
export function teamVoice(body: string, sender: string): string[] {
  if (!WE.test(sender)) return []
  return I_SAID.test(body) || I_BARE.test(body) || /(?<![\p{L}])(?:я\s+представляю|помогу|сделаю|приеду|отвечу|подскажу)(?![\p{L}])/iu.test(body)
    ? ['the sender is a team («у нас», «мы»): write «мы» and «поможем», never «я», «помогу» or «моя компания»']
    : []
}

export function checkLetter(body: string, sender: string, partner: boolean, ru: boolean, offer = ''): string[] {
  const problems: string[] = []
  const text = body.replace(/\{\{signature\}\}/g, '')
  if (offer && !namesOffer(text, offer)) problems.push(`it never says what the sender offers (${offer.replace(/[.。]+$/, '').slice(0, 60)}): say it in one plain sentence`)
  const twice = offer ? offerTwice(text, offer) : undefined
  if (twice) problems.push(`it says what the sender offers twice («${twice.slice(0, 80)}»): say it once, in one sentence`)
  if (/политик\p{L}*\s+конфиденциальност|cookies?|privacy\s+policy|пользовательск\p{L}*\s+соглашени/iu.test(text)) problems.push('it is about their privacy policy or cookies: say what you saw about their work, services or news')
  const person = ru ? wrongPerson(text) : undefined
  if (person) problems.push(`«${person}» is not Russian: to «вы» write «порекомендуете ли вы», «попробуете»`)
  if (WE.test(sender) && (I_SAID.test(text) || (ru && I_BARE.test(text)))) problems.push('the sender is a team («у нас», «мы»): write «мы», never «я» or «моя компания»')
  else if (ru && !WE.test(sender) && (I_PAST.test(text) || I_BARE.test(text))) {
    // the words it used, quoted: told «я увидел» as an example, the writer kept «Обратил внимание» three rounds (it11
    // 12-25 bakery: 5 of 10 letters)
    const used = (text.match(I_PAST) ?? text.match(I_BARE))![0]
      .replace(/^[\s.!?…]+/, '')
      .replace(/^[\p{Lu}][\p{L}-]+,\s+/u, '')
      .trim()
    problems.push(`it shows the sender's gender («${used}»), which is not known: change these words to the present tense without «я» («вижу», «обращаю внимание», «нахожу»)`)
  }
  if (REPLY_WORDS.test(text)) problems.push('it reads like a reply: they wrote nothing to the sender, never "вы упомянули", "you mentioned"')
  const latin = ru ? foreignWords(text, sender) : []
  if (latin.length) problems.push(`English words in a Russian letter (${latin.join(', ')}): write them in Russian`)
  // «я готов помочь», «буду рад» for a sender of unknown gender (it10 12-25 bakery: «я готов помочь»; posts were held
  // to it, letters were not)
  if (ru && !WE.test(sender) && !GENDER_GIVEN.test(sender) && GENDERED.test(text) && !problems.some((x) => /gender/.test(x)))
    problems.push("it shows the sender's gender («я готов», «буду рад»), which is not known: write «с удовольствием помогу», «пишите»")
  if (partner) {
    const end = text.trim().split(/\n\s*\n/).filter((x) => x.trim().length > 25).pop() ?? ''
    if (!ASK.test(end)) problems.push('it ends without the ask: close with one plain question, whether they would recommend the sender to their clients or try it once')
    else if (BACKWARD_ASK.test(text)) problems.push('the ask is the wrong way round: ask whether they would recommend the sender to their clients, not whether the sender should recommend them')
    if (ADVICE.test(text)) problems.push('it advises them how to run their own business: say what the sender offers and why it helps their clients, then ask')
  }
  return problems
}

// «чтобы я порекомендовал Квесторию своим знакомым», «рекомендуете мне свои услуги» (it10 12-25 bakery): the partner's
// ask turned around
const BACKWARD_ASK =
  /(?<![\p{L}])(?:чтобы\s+я\s+(?:\p{L}+\s+){0,2}?(?:по)?рекомендовал\p{L}*|(?:по)?рекомендуете\s+мне\s+свои|me\s+to\s+recommend\s+you|I\s+(?:could|can|will)\s+recommend\s+you)(?![\p{L}])/iu
// «возможно, стоит подумать о том, чтобы предложить…», «если вы сможете показать, как ваша работа помогает…» (it10
// 12-25 bakery): advice to a partner about its own trade, no offer
const ADVICE =
  /(?<![\p{L}])(?:(?:вам\s+)?стоит\s+подумать|советую\s+вам|рекомендую\s+вам|если\s+вы\s+сможете\s+показать|вы\s+могли\s+бы\s+предложить\s+(?:им|своим|вашим)|you\s+(?:should|might\s+want\s+to)\s+consider|you\s+could\s+offer\s+your)(?![\p{L}])/iu

/**
 * A partner letter in four short parts, as a top agent writes one (it10 12-25 Tula bakery: 3 of 7 letters lectured the
 * organizer on her own work, asked whether the sender should recommend *them*, or never named a cake).
 */
const PARTNER_PLAN_RU =
  // (it12 12-27: «торт к ремонту», «по случаю переезда» copied from the example occasions into a baker's letters, and
  // «Порекомендуют ли вы» from an ask written of «они»; «раздел о политике конфиденциальности» as what was seen)
  'Получатель — возможный партнёр. Письмо из четырёх частей, по одной-две фразы: 1) что вы увидели на их странице — об их работе, услугах или новостях, не о политике конфиденциальности, cookies или контактах; 2) что делает отправитель — одной фразой и только один раз; 3) по какому поводу их клиентам нужно именно то, что делает отправитель — один повод, который подходит к этому делу; 4) просьба одним вопросом, словами «Порекомендуете ли вы нас своим клиентам или попробуете один раз сами?» (один человек: «меня»). Не советуйте им, как вести их дело, и не предлагайте рекомендовать их.'
const PARTNER_PLAN_EN =
  'The recipient may be a partner. Four short parts, one or two sentences each: 1) what you saw on their page, about their work, services or news, never a privacy policy, cookies or contact page; 2) what the sender does, in one sentence, said once; 3) the one occasion when their clients need exactly what the sender does, an occasion that fits this trade; 4) the ask, one question: "Would you recommend us to your clients, or try us once yourselves?" ("me", "myself" for one person). Never advise them on their own business, never offer to recommend them.'

/** How the sender speaks: a team as «мы»; one person of unknown gender in words that do not show it. */
export function voiceNote(sender: string, ru: boolean): string {
  if (WE.test(sender)) return ru ? 'Отправитель — команда: пишите «мы», «поможем», никогда «я».' : 'The sender is a team: write "we", never "I".'
  if (!ru || GENDER_GIVEN.test(sender)) return ''
  return 'Пол отправителя не указан: пишите в настоящем времени без рода — «вижу», «пеку», «с удовольствием помогу»; никогда «обратил(а)», «готов(а)», «рад(а)», «сам(а)».'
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
  // an offer never goes to hr@ or noreply@, even when it is the firm's only address (it8 12-25: hr@abdev.ru)
  const usable = lead.contacts.filter(forOffers)
  const channel = channelFor({ ...lead, contacts: usable }, 'auto') ?? 'message'
  const settings: WriteSettings = {
    channel: 'auto',
    count: 1,
    kinds: [],
    language,
    note: (ru
      ? ['ABOUT THE SENDER описывает отправителя, а не получателя. Имя отправителя и название его компании не указаны: не придумывайте их, в конце оставьте только {{signature}}.', voiceNote(sender, true), partner ? PARTNER_PLAN_RU : '']
      : ["ABOUT THE SENDER is the sender, not the recipient. The sender's name and business name are not given: write none, end with {{signature}} only.", voiceNote(sender, false), partner ? PARTNER_PLAN_EN : '']
    )
      .filter(Boolean)
      .join(' '),
  }
  // "Здравствуйте, Этажи | Недвижимость" (it6 12-24): the recipient by its own name, not its page's title
  const to = { ...lead, name: shortName(lead.name) }
  const prompt = writePrompt(card, run.profile, to, channel, language, settings, page)
  const known = `${run.brief.description}\n${lead.name}`
  const check = (d: Written) => {
    const p = [...checkDraft(d, { ...to, excerpt: page }, channel, page), ...checkLetter(d.body, sender, partner, ru, run.profile?.offer ?? '')]
    const names = inventedNames(d.body, known, page)
    return names.length ? [...p, `invents names (${names.join(', ')}): the sender's name is not given, leave it out; greet by name only if their page names the person`] : p
  }
  const r = await draft(deps, prompt, check)
  if (!r) return r === null ? null : undefined
  const email = usable.find((c) => c.type === 'email')?.value
  const other = usable.find((c) => ['phone', 'whatsapp', 'telegram', 'vk', 'instagram', 'facebook'].includes(c.type))?.value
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
  // the posts already written, so the next group gets another tip (it12 12-27)
  const earlier = leads.filter((l) => l.message?.channel === 'post').map((l) => l.message!.body)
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
        run.brief.mode === 'find' ? await inquiry(deps, run, lead, page) : lead.kind === 'group' ? await post(deps, run, lead, earlier) : await letter(deps, run, lead, page)
      if (message === null) {
        dropped++
        log(`${lead.kind === 'group' ? 'post' : 'message'} to ${lead.name} not kept: it kept inventing names`)
        continue
      }
      if (!message) continue
      await store.putLead({ ...lead, message })
      if (message.channel === 'post') earlier.push(message.body)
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
