import type { SiteRead } from '../siteReader'
import type { Lead, Profile, Run } from '../agents/leads/types'
import type { JsonSchema, Prompt } from '../agents/leads/prompts'
import type { Channel, Draft, DraftJob, SalesCard, WriteSettings } from './types'
import { copiedFrom, exampleQuery, pickExamples, type LibraryHit } from './examples'
import { NO_QUESTION, askLine, checkLetter, ungendered, withAsk } from './letters'
import { ADVICE, REPLY_WORDS, WE, aboutSender, assemblePost, checkPost, checkTip, contactLine, groupText, inventedNames, otherTongue, postPrompt, repeated, senderAsOther, tidyPost, tipPrompt, wrongPerson } from './posts'

export { repeated }

/**
 * Writes one message per lead (owner 12-22): thoughtful, individual, built on what that lead wrote, never reading
 * like selling. One model call per lead with only that lead's facts (200 leads never share one context), then
 * checks in code; a message that fails them is rewritten once with the exact problems named.
 */

export const SIGNATURE = '{{signature}}'

const str = { type: 'string' }
const obj = (properties: Record<string, unknown>): JsonSchema => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})

/** A thread or a post one can answer in public (it7 12-25: a building firm taken for a person got a "reply" by phone). */
const THREAD = /reddit\.com\/r\/[^/]+\/comments\/|facebook\.com\/groups\/[^/]+\/(?:posts|permalink)\/|\/(?:threads?|topics?|comments?|discussions?|questions?|t)\/|forum|vk\.com\/wall|t\.me\/(?:s\/)?[^/]+\/\d+|showthread|viewtopic/i

/** The channel for a lead: groups get a post, people in a thread a reply, LinkedIn profiles a note, businesses an e-mail. */
export function channelFor(lead: Lead, pref: WriteSettings['channel'] = 'auto'): Channel | undefined {
  const natural: Channel =
    lead.kind === 'group'
      ? 'post'
      : /linkedin\.com\/in\//.test(lead.url)
        ? 'linkedin'
        : lead.kind === 'person' && THREAD.test(lead.url)
          ? 'reply'
          // a person on a directory's page or their own site, no contact found: a message through the page, never a
          // public "reply" (it8 12-25: a wedding tour operator's ruspravochnik page got a reply)
          : lead.kind === 'person' && !lead.contacts.some((c) => c.type === 'email')
            ? 'message'
          : lead.contacts.some((c) => c.type === 'email')
            ? 'email'
            : 'message'
  if (pref === 'auto') return natural
  if (pref === 'email') return natural === 'email' || natural === 'message' ? natural : undefined
  return natural === pref ? natural : undefined
}

/**
 * Why no message was written although the search found leads: the kinds or the way asked for left them all out (the
 * phone said only «Сообщения не написаны.», 12-31 run 16).
 */
export function noneToWrite(settings: WriteSettings, found: number, ru: boolean): string | undefined {
  const KIND: Record<string, [string, string]> = { business: ['компаниям', 'companies'], person: ['людям', 'people'], group: ['группам', 'groups'] }
  const WAY: Record<string, [string, string]> = {
    email: ['по e-mail', 'by e-mail'],
    post: ['постами', 'as posts'],
    reply: ['ответами в обсуждениях', 'as replies in threads'],
    linkedin: ['в LinkedIn', 'on LinkedIn'],
  }
  const i = ru ? 0 : 1
  const kinds = settings.kinds.map((k) => KIND[k]?.[i]).filter(Boolean).join(ru ? ' и ' : ' and ')
  const asked = [kinds && !ru ? `to ${kinds}` : kinds, WAY[settings.channel]?.[i] ?? ''].filter(Boolean).join(' ')
  if (!asked) return undefined
  return ru
    ? `вы просили писать только ${asked}, а среди найденных (${found}) таких нет. Скажите «напиши всем найденным», чтобы писать остальным.`
    : `you asked to write only ${asked}, and none of the ${found} found fit. Say "write to all of them" to write to the others.`
}

/** Which leads get a message, best first. */
export function leadsToWrite(leads: Lead[], settings: WriteSettings): Lead[] {
  const out = leads
    .filter((l) => !settings.kinds.length || settings.kinds.includes(l.kind))
    .filter((l) => channelFor(l, settings.channel))
    .sort((a, b) => b.fit - a.fit || a.foundAt - b.foundAt)
  return settings.count > 0 ? out.slice(0, settings.count) : out
}

// (one-letter words are left out: the "e" of "e-mail" and of "e.g." made a Leeds letting agent Italian, it13 12-27)
const STOPWORDS: Array<[string, RegExp]> = [
  ['German', /(?<![\p{L}-])(und|der|die|das|nicht|mit|für|ist|wir|sie)(?![\p{L}-])/giu],
  ['French', /(?<![\p{L}-])(et|les|des|pour|avec|est|nous|vous|une|dans)(?![\p{L}-])/giu],
  ['Spanish', /(?<![\p{L}-])(los|las|para|con|está|nosotros|una|del|que)(?![\p{L}-])/giu],
  ['Italian', /(?<![\p{L}-])(gli|della|per|con|sono|noi|una|che|nel)(?![\p{L}-])/giu],
  ['English', /(?<![\p{L}-])(the|and|with|for|is|we|you|our|this|that)(?![\p{L}-])/giu],
]

/**
 * The language to write to a lead in: theirs (from their own text), unless the person asked for another one. With
 * `fallback` (the sender's own language), their text must say another language clearly: twice the words of the
 * fallback's and four at least (it13 12-27: a Leeds letting agent's short text read as Italian by one word).
 */
export function languageOf(text0: string, asked?: string, fallback?: string): string {
  if (asked?.trim()) return asked.trim()
  // a page's scripts are no words of it (it15 12-30 ru-cleaning-messages: «…отзывы клиентов ",""),fpm_attr){fpm_attr
  // [prop]=fpm_randomString(10);var regex=new RegExp(…» read as English: a Russian letter got an English ask)
  const text = text0
    .split(/\s+/)
    .filter((w) => !/[{}()[\];=<>\\|$`]|_|\p{Ll}\p{Lu}|^(?:var|let|const|function|return|null|undefined|typeof)$/u.test(w))
    .join(' ')
  const letters = text.replace(/[^\p{L}]/gu, '')
  if (!letters) return fallback ?? 'English'
  const cyr = (letters.match(/[Ѐ-ӿ]/g) ?? []).length
  if (cyr / letters.length > 0.3) return /[іїєґ]/i.test(text) ? 'Ukrainian' : 'Russian'
  // a Russian sender to a page a sixth of it in Cyrillic: no page in another language (12-30 phone run 8: the VK
  // group «Подслушано Пермь | Overheard Perm», its page with the site's English menus, got a post with an English
  // contact line)
  if ((fallback === 'Russian' || fallback === 'Ukrainian') && cyr / letters.length >= 0.15) return fallback
  const counts = new Map(STOPWORDS.map(([lang, re]) => [lang, (text.match(re) ?? []).length]))
  let best = 'English'
  let bestN = 0
  for (const [lang, n] of counts) {
    if (n > bestN) {
      best = lang
      bestN = n
    }
  }
  if (fallback && best !== fallback) {
    // a Russian sender to a Latin-script page: its language when it says one clearly, else the sender's
    const base = counts.get(fallback) ?? 0
    if (bestN < 4 || bestN < base * 2) return fallback
  }
  return best
}

const CHANNEL_RULES: Record<Channel, string> = {
  email:
    'An e-mail. subject: 2-6 words, specific to them, in plain lowercase words (names keep their capitals), no ' +
    'clickbait, never "quick question". body: 60-120 words, greeting with their name if their text names the ' +
    `person, then the message, then ${SIGNATURE} alone on the last line. title: empty.`,
  message:
    'A short note for their contact form or a direct message. body: 50-90 words, then ' +
    `${SIGNATURE} alone on the last line. subject and title: empty.`,
  linkedin:
    `A LinkedIn connection note: at most 280 characters in all, ending with ${SIGNATURE} on its own line. ` +
    'subject and title: empty.',
  reply:
    'A public reply in their forum or Reddit thread. First answer their actual question or problem with real, ' +
    'specific help (2-4 sentences, from what the sender knows). Then at most one honest sentence saying what the ' +
    'sender does and that they are welcome to message if it helps. No link, no price, no pitch, no greeting like ' +
    `"Dear", no signature. body: 60-130 words. subject and title: empty.`,
  post:
    "A post for the group, written to be welcome there: useful to its members on its own (a practical tip, a " +
    'local observation, a short how-to, or a real question that starts a discussion), built on the group\'s topic ' +
    'and members below. Near the end, one sentence on who the sender is and what they do, and an invitation to ask ' +
    'or message, without pressure. title: a natural post title, 4-10 words, no clickbait. body: 90-180 words, no ' +
    'signature, at most two hashtags and only if such groups use them. subject: empty.',
}

const BODY_WORDS: Record<Channel, [number, number]> = {
  email: [45, 150],
  message: [35, 120],
  linkedin: [12, 70],
  reply: [45, 170],
  post: [70, 230],
}

function leadLine(lead: Lead): string {
  if (lead.kind === 'group') return `a group to post in: ${lead.name}${lead.members ? ` (${lead.members})` : ''}`
  if (lead.kind === 'person') return `a private person: ${lead.name}`
  return `a business: ${lead.name}`
}

/** The prompt for one lead's message. Only this lead's facts go in, and only facts may come out. */
export function writePrompt(card: SalesCard, profile: Profile | undefined, lead: Lead, channel: Channel, language: string, settings: WriteSettings, siteText?: string, examples: string[] = []): Prompt {
  const sender = [
    `Sells: ${card.description || profile?.offer || ''}`,
    profile?.offer && card.description ? `In one line: ${profile.offer}` : '',
    card.difference ? `What makes them different / a result for a client: ${card.difference}` : '',
    card.sender || card.company ? `Sender: ${[card.sender, card.company].filter(Boolean).join(', ')}` : '',
    card.website ? `Website: ${card.website}` : '',
    `What the sender would like the reader to do: ${card.goal || 'reply if it is useful to them'}`,
    `Tone: ${card.tone || 'warm, plain, professional'}`,
    settings.note ? `The sender also asks: ${settings.note}` : '',
  ].filter(Boolean)
  const person = lead.people[0]
  const recipient = [
    `Recipient: ${leadLine(lead)}`,
    lead.what ? `Who they are: ${lead.what}` : '',
    lead.location ? `Where: ${lead.location}` : '',
    person ? `Person to address: ${person.name}${person.role ? `, ${person.role}` : ''}` : '',
    lead.whyNow ? `A reason it may matter now: ${lead.whyNow}` : '',
  ].filter(Boolean)
  // their own website read just now (home, About, services or news) when there is one, else what the search kept
  const theirs = siteText?.trim() ? siteText.slice(0, 3600) : (lead.excerpt || `${lead.what}\n${lead.whyNow ?? ''}`).slice(0, 1600)
  return {
    system:
      'You write one message from a real person to one specific recipient. It must not read like selling: it ' +
      'reads like a thoughtful note from someone who actually read what the recipient wrote and has something ' +
      'useful to say.\n' +
      '- Open with something specific from THEIR TEXT (a detail, the question they asked, a problem they ' +
      'mentioned, their news), in your own words. Never generic praise ("great website", "love what you do").\n' +
      '- Give one useful thing for their situation: an idea, an answer, an observation, from what the sender knows.\n' +
      '- Say what the sender does in one plain sentence, only as it relates to them. No prices, no superlatives, ' +
      'no hype words, no exclamation marks.\n' +
      '- End with one easy, low-pressure question or invitation.\n' +
      '- Use only facts from THEIR TEXT and ABOUT THE SENDER. Never invent names, numbers, events, clients or ' +
      'results. Address a person by name only if the text names them.\n' +
      `- Plain words, short sentences, the way a person writes. Write in ${language}.\n` +
      '- hook: the specific detail from their text that the opening is built on, 3-12 words.\n' +
      CHANNEL_RULES[channel],
    user:
      // whole examples first (other senders, other recipients), this lead's own facts last, nearest the answer
      (examples.length
        ? `EXAMPLES OF GOOD MESSAGES from the writing library (other senders, other recipients). Learn the approach: ` +
          `how each opens with the recipient's own detail, gives one useful thing, says plainly what the sender does ` +
          `and ends with an easy question. Never copy their facts, names, numbers or sentences: everything in your ` +
          `message comes from ABOUT THE SENDER and THEIR TEXT below.\n\n${examples.join('\n\n---\n\n')}\n\n` +
          `NOW WRITE YOUR MESSAGE.\n\n`
        : '') +
      `ABOUT THE SENDER\n${sender.join('\n')}\n\n${recipient.join('\n')}\n\nTHEIR TEXT (${siteText?.trim() ? 'their website' : lead.url}):\n${theirs}`,
    schema: obj({ subject: str, title: str, body: str, hook: str }),
    maxTokens: channel === 'post' ? 520 : channel === 'linkedin' ? 200 : 420,
    // a little freedom, so two leads never get the same sentences
    temperature: 0.7,
  }
}

/**
 * The first draft. A small model sometimes runs out of room mid-answer (broken JSON): once more with twice the room and
 * a steadier hand (as the search's withJsonRetry), then, for a post, without the page text it may have run on with.
 */
async function firstWrite(llm: WriterDeps['llm'], prompt: Prompt, signal?: AbortSignal, bare?: () => Prompt): Promise<{ out: unknown; used: Prompt }> {
  const steady = (p: Prompt): Prompt => ({ ...p, maxTokens: Math.max(p.maxTokens * 2, p.maxTokens + 300), temperature: 0.2 })
  try {
    return { out: await llm(prompt, signal), used: prompt }
  } catch (e) {
    if (signal?.aborted) throw e
    try {
      return { out: await llm(steady(prompt), signal), used: steady(prompt) }
    } catch (e2) {
      if (signal?.aborted || !bare) throw e2
      // the rewrites go on from the prompt that worked, not the one that broke twice
      const used = steady(bare())
      return { out: await llm(used, signal), used }
    }
  }
}

const GENDER_PROBLEM = /shows the sender's gender/

/** A rewrite that failed (cut off mid-answer, the model not reached) is no rewrite: nothing replaces the draft. Stopping still stops. */
function rewriteFailed(e: unknown, signal?: AbortSignal): Record<string, unknown> {
  if (signal?.aborted) throw e
  return {}
}

export function rewritePrompt(first: Prompt, previous: { subject: string; title: string; body: string; hook: string }, problems: string[]): Prompt {
  return {
    ...first,
    user:
      `${first.user}\n\nYOUR FIRST VERSION:\n${JSON.stringify(previous)}\n\nRewrite it and fix exactly these ` +
      `problems, keeping what was good:\n- ${problems.join('\n- ')}`,
  }
}

const BANNED: Array<[RegExp, string]> = [
  [/i hope (this|my) (e-?mail|message|note) finds you/i, '"I hope this finds you well"'],
  [/i (came|stumbled) across/i, '"I came across"'],
  [/game[- ]?changer|revolutionar|cutting[- ]edge|world[- ]class|best[- ]in[- ]class|state[- ]of[- ]the[- ]art/i, 'hype words'],
  [/\bsynergy|\bleverage\b|\bunlock\b|skyrocket|supercharge|next level/i, 'salesy buzzwords'],
  [/don'?t miss|limited time|act now|hurry|exclusive offer|special offer|free trial|discount/i, 'pushy offer words'],
  [/dear sir|to whom it may concern|valued customer/i, 'impersonal greeting'],
  [/надеюсь,? (это|моё|мое) (письмо|сообщение)|уникальн\S* предложени|лучш\S* на рынке|не упустите|только сегодня|скидк/i, 'шаблонные рекламные слова'],
]

/** What is wrong with a message, in words the model can act on. Empty = good. */

export function checkDraft(d: { subject: string; title: string; body: string; hook: string }, lead: Lead, channel: Channel, siteText = '', examples: string[] = []): string[] {
  const problems: string[] = []
  const body = d.body.replace(SIGNATURE, '').trim()
  const words = body.split(/\s+/).filter(Boolean).length
  const [min, max] = BODY_WORDS[channel]
  if (words < min) problems.push(`too short (${words} words): say a little more that is useful to them`)
  if (words > max) problems.push(`too long (${words} words): cut to the most useful sentences`)
  if (channel === 'linkedin' && body.length > 280) problems.push(`too long for a LinkedIn note (${body.length} characters, limit 280)`)
  for (const [re, what] of BANNED) if (re.test(`${d.subject} ${d.title} ${body}`)) problems.push(`uses ${what}`)
  if ((body.match(/!/g) ?? []).length > 0 || /!/.test(d.subject + d.title)) problems.push('has exclamation marks')
  const again = repeated(body)
  if (again) problems.push(`says the same thing twice («${again.slice(0, 80)}»): say it once and use the room for something useful to them`)
  const person = wrongPerson(body)
  if (person) problems.push(`«${person}» is not Russian: to «вы» write «порекомендуете ли вы», «попробуете»`)
  if (ADVICE.test(body)) problems.push('it advises them how to run their own business: say what the sender does and why it helps them, then ask')
  if (/\[[\p{L} ]{2,30}\]|\{\{(?!signature)[^}]*\}\}|<[A-Z][a-z]+ ?[A-Za-z]*>/u.test(`${d.subject} ${body}`)) {
    problems.push('has a placeholder like [Name]: write real words, or leave it out')
  }
  if (channel === 'email' && !d.subject.trim()) problems.push('the e-mail has no subject')
  if (channel === 'email' && d.subject.split(/\s+/).length > 8) problems.push('the subject is too long: 2-6 words')
  if (channel === 'post' && !d.title.trim()) problems.push('the post has no title')
  // the one easy question at the end is what makes a reply likely (signature and sign-off may follow it)
  if (['email', 'message', 'linkedin'].includes(channel) && body.trim()) {
    const end = body.replace(/\{\{signature\}\}/g, '').trim().split(/\n\s*\n/).filter((p) => p.trim().length > 25).pop() ?? ''
    if (!/[?？]/.test(end)) problems.push(NO_QUESTION)
  }
  const source = `${lead.excerpt ?? ''}\n${siteText}`.trim().toLowerCase()
  if (source && d.hook.trim()) {
    const stems = d.hook.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4).map((w) => w.slice(0, 5))
    if (stems.length && !stems.some((s) => source.includes(s))) {
      problems.push('the opening detail is not in their text: build it on something they actually wrote')
    }
  } else if (source && !d.hook.trim()) problems.push('no hook: open with a specific detail from their text')
  // a business wrote nothing to the sender: what its site says is "на вашем сайте", never "вы упомянули" (it7 12-25)
  if (lead.kind === 'business' && REPLY_WORDS.test(body)) problems.push('it reads like a reply, but they wrote nothing to the sender: say what you read on their site ("на вашем сайте", "your site says")')
  if (copiedFrom(body, examples)) problems.push('it copies sentences from an example: write your own sentences from their text and the sender')
  return problems
}

/** The finished message as the person sees it: signature in place (or left out), no trailing blank lines. */
export function withSignature(body: string, signature: string): string {
  const sig = signature.trim()
  return body
    .replace(new RegExp(`\\n*${SIGNATURE.replace(/[{}]/g, '\\$&')}\\s*$`), sig ? `\n\n${sig}` : '')
    .replace(new RegExp(SIGNATURE.replace(/[{}]/g, '\\$&'), 'g'), sig)
    .trim()
}

/** A letter that greets the sender by name: written to them, not from them. Their first name is returned. */
export function writtenToSender(body: string, sender: string): string | undefined {
  const own = sender.trim().split(/\s+/)[0] ?? ''
  if (own.length < 3 || /[^\p{L}-]/u.test(own)) return undefined
  return new RegExp(`^\\s*(?:(?:здравствуйте|добрый день|привет|hello|hi|dear)[,!]?\\s+)?${own}(?:[,!.]|\\s+[—-])`, 'iu').test(body) ? own : undefined
}

const SIGN_OFF = /^(?:с уважением|с наилучшими пожеланиями|всего доброго|всего наилучшего|хорошего дня|best(?: regards| wishes)?|kind regards|regards|warm regards|many thanks|thanks|thank you|cheers|sincerely|yours(?: sincerely| truly)?)[,.!]?$/iu
/**
 * The model's own sign-off taken off: «С уважением, Алина, Чистый дом Казань» above {{signature}} put the name in twice
 * (it12 12-27 ru-cleaning-messages, three letters of four). A sign-off line near the end and what follows it go, or the
 * last lines that are only the sender's name and firm.
 */
export function dropSignOff(body: string, names: string[]): string {
  const lines = body.replace(new RegExp(SIGNATURE.replace(/[{}]/g, '\\$&'), 'g'), '').trimEnd().split('\n')
  for (let i = Math.max(1, lines.length - 5); i < lines.length; i++) {
    const head = lines[i].trim().split(/,\s*/)[0]
    if (SIGN_OFF.test(lines[i].trim()) || (SIGN_OFF.test(`${head},`) && lines[i].trim().length <= 60)) return lines.slice(0, i).join('\n').trimEnd()
  }
  const own = new Set(names.flatMap((n) => n.toLowerCase().replace(/ё/g, 'е').split(/[^\p{L}\p{N}]+/u)).filter((w) => w.length >= 3))
  const words = (x: string) => x.toLowerCase().replace(/ё/g, 'е').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3)
  let end = lines.length
  while (end > 1 && end > lines.length - 4) {
    const l = lines[end - 1].trim()
    if (!l) {
      end--
      continue
    }
    if (own.size && l.length <= 50 && !/[?？]/.test(l) && words(l).length > 0 && words(l).every((w) => own.has(w))) {
      end--
      continue
    }
    break
  }
  return lines.slice(0, end).join('\n').trimEnd()
}

/** E-mails, notes and contact-form messages carry the signature line; replies and posts never do. */
function settleSignature(body: string, channel: Channel, names: string[] = []): string {
  const clean = dropSignOff(body, names).replace(new RegExp(`\\s*${SIGNATURE.replace(/[{}]/g, '\\$&')}\\s*`, 'g'), '\n').trim()
  return channel === 'reply' || channel === 'post' ? clean : `${clean}\n\n${SIGNATURE}`
}

function bestAddress(lead: Lead, channel: Channel): string {
  if (channel === 'email') return lead.contacts.find((c) => c.type === 'email')?.value ?? ''
  if (channel === 'message') {
    const c = lead.contacts.find((x) => ['phone', 'whatsapp', 'telegram', 'facebook', 'instagram', 'linkedin'].includes(x.type))
    return c?.value ?? lead.url
  }
  return lead.url
}

export interface DraftStore {
  getJob(id: string): Promise<DraftJob | undefined>
  putJob(job: DraftJob): Promise<void>
  drafts(jobId: string): Promise<Draft[]>
  putDraft(d: Draft): Promise<void>
}

export type WriterDeps = {
  llm: (p: Prompt, signal?: AbortSignal) => Promise<unknown>
  store: DraftStore
  /** The run and its leads, as the lead search has them now (it may still be finding more). */
  run: (runId: string) => Promise<Run | undefined>
  leads: (runId: string) => Promise<Lead[]>
  now: () => number
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>
  busy?: () => boolean
  /** Reads a business lead's website (through Tor) before its message is written. */
  readSite?: (url: string) => Promise<SiteRead>
  /** Searches the Sales writing library, when it is downloaded, for examples close to this lead. */
  examples?: (query: string) => Promise<LibraryHit[]>
}

type Written = { subject: string; title: string; body: string; hook: string }

function asWritten(x: unknown): Written {
  const o = (x ?? {}) as Record<string, unknown>
  return { subject: String(o.subject ?? '').trim(), title: String(o.title ?? '').trim(), body: String(o.body ?? '').trim(), hook: String(o.hook ?? '').trim() }
}

/** Writes one lead's message: write, check, rewrite once if needed, keep the better one. */
export async function writeOne(
  deps: Pick<WriterDeps, 'llm' | 'now' | 'readSite' | 'examples'>,
  job: DraftJob,
  profile: Profile | undefined,
  lead: Lead,
  signal?: AbortSignal,
  earlier: string[] = []
): Promise<Draft | undefined> {
  const channel = channelFor(lead, job.settings.channel)
  if (!channel) return undefined
  // a group gets a post to all its members, never a reply to one post on its page (it7 12-25)
  if (channel === 'post') return writePost(deps, job, profile, lead, signal, earlier)
  // a business is written to from its own site (About, services, news), the way a person would read it first;
  // people and groups from their own post or group page, which the search kept
  const site = lead.kind === 'business' && deps.readSite && /^https?:/.test(lead.url) ? await deps.readSite(lead.url).catch(() => undefined) : undefined
  const siteText = site?.text ?? ''
  const language = languageOf(`${lead.excerpt ?? ''} ${lead.what}`, job.settings.language, languageOf(cardSender(job.card, profile, job.settings.note)))
  const offer = job.card.description || profile?.offer || ''
  const examples = deps.examples
    ? pickExamples(await deps.examples(exampleQuery(lead, channel, language, offer)).catch(() => []), channel, language)
    : []
  const prompt = writePrompt(job.card, profile, lead, channel, language, job.settings, siteText, examples)
  // a small model sometimes runs out of room mid-answer (broken JSON): once more, with more room
  let best = asWritten((await firstWrite(deps.llm, prompt, signal)).out)
  // checked as it will be sent: the model's own sign-off off, the signature put on by code
  const names = [job.card.sender ?? '', job.card.company ?? '', job.signature ?? '']
  const sender = cardSender(job.card, profile, job.settings.note)
  const check = (d: Written) => {
    const body = dropSignOff(d.body, names)
    const p = checkDraft({ ...d, body }, lead, channel, siteText, examples)
    // written to the sender (it12 12-27 ru-bakery-messages: «Марина, я увидел, что вы печете торты…» to an event
    // agency, as if it wrote to her), or of the sender as someone else («Марина печет торты и капкейки на заказ.»)
    const own = writtenToSender(body, job.card.sender ?? '')
    if (own) p.push(`it is written to ${own}, the sender: write from ${own} to ${lead.name}`)
    const other = senderAsOther(body, sender)
    if (other) p.push(`writes of the sender as someone else («${other.slice(0, 60)}»): the sender writes it, so write «я» (or «мы»)`)
    // a team's «мы», a sender's unknown gender, never a reply, what is offered said once (the task writer's letter checks)
    // (by the language the letter is written in)
    for (const x of checkLetter(body, sender, false, /^(?:Russian|Ukrainian)$/.test(languageOf(body, '', language)), offer)) if (!p.includes(x)) p.push(x)
    return p
  }
  let problems = check(best)
  // two rounds: it12 12-27 ru-cleaning-messages kept 3 of 4 letters with no question at the end after one
  for (let i = 0; i < 2 && problems.length; i++) {
    // a rewrite cut off mid-answer (broken JSON) keeps what was written (12-30 phone run 11: «@prm301» lost its post,
    // «could not write: JSON Parse error: Unexpected EOF»)
    const second = asWritten(await deps.llm(rewritePrompt(prompt, best, problems), signal).catch((e) => rewriteFailed(e, signal)))
    const again = check(second)
    if (second.body && again.length <= problems.length) {
      best = second
      problems = again
    }
  }
  if (!best.body) return undefined
  // still the sender's unknown gender after two rewrites (12-30 phone run 11: «я заметила», «я подумала»): the usual
  // phrases in the present tense by code (letters.ts ungendered), kept when that clears it and adds nothing
  if (problems.some((x) => GENDER_PROBLEM.test(x))) {
    const fixed = { ...best, body: ungendered(best.body) }
    const left = check(fixed)
    if (fixed.body !== best.body && !left.some((x) => GENDER_PROBLEM.test(x)) && left.length < problems.length) {
      best = fixed
      problems = left
    }
  }
  // still no question at the end after two rewrites: the ask is put in by code (letters.ts askLine)
  if (problems.includes(NO_QUESTION)) {
    // in the language the letter came out in, not the one asked (it15: a Russian letter ended in an English ask)
    const ru = /^(?:Russian|Ukrainian)$/.test(languageOf(best.body, '', language))
    best = { ...best, body: withAsk(best.body, askLine(ru, /^(?:партн[её]р|partner)(?![\p{L}])/iu.test(lead.why ?? ''), WE.test(sender))) }
    problems = problems.filter((x) => x !== NO_QUESTION)
  }
  return {
    id: `${job.id}|${lead.key}`,
    jobId: job.id,
    runId: job.runId,
    leadKey: lead.key,
    leadName: lead.name,
    leadKind: lead.kind,
    channel,
    to: bestAddress(lead, channel),
    subject: channel === 'email' ? best.subject : '',
    body: settleSignature(best.body, channel, names),
    hook: best.hook,
    source: lead.url,
    language,
    createdAt: deps.now(),
    problems: problems.length ? problems : undefined,
  }
}

/** The card in the sender's own words, for a group post: what they offer, what is different, who they are. */
export function cardSender(card: SalesCard, profile: Profile | undefined, note = ''): string {
  return [card.description || profile?.offer || '', card.difference ?? '', [card.sender, card.company].filter(Boolean).join(', '), card.website ?? '', note]
    .map((x) => x.trim().replace(/[.\s]+$/, ''))
    .filter(Boolean)
    .join('. ')
}

/** A language written in Cyrillic letters. */
const cyrillic = (language: string) => /^(?:Russian|Ukrainian|Belarusian|Bulgarian|Serbian|Macedonian|Kazakh|Kyrgyz|Tajik|Mongolian)$/i.test(language)

/**
 * A group's post, as the task writer writes it (sales/posts.ts): a tip from the sender's trade, who the sender is,
 * how to reach them; rewritten at most twice; one that still invents a name is not kept.
 */
async function writePost(deps: Pick<WriterDeps, 'llm' | 'now'>, job: DraftJob, profile: Profile | undefined, lead: Lead, signal?: AbortSignal, earlier: string[] = []): Promise<Draft | undefined> {
  // the person's wish about the messages is not a fact about them (it14 12-30: «без навязчивой рекламы» became
  // «Мы занимаемся без навязчивой рекламы»)
  const sender = cardSender(job.card, profile)
  // the group's own words; too few of them, the sender's language (it13 12-27: Telegram's page words made a post English)
  // its name too: «Подслушано Пермь | Overheard Perm» (12-30 phone run 8)
  const said = `${lead.name} ${groupText(lead)}`
  const own = languageOf(sender)
  const read = languageOf(said.replace(/[^\p{L}]/gu, '').length >= 30 ? said : sender, job.settings.language, own)
  // a post in another script than the sender's, not asked for, is the page's menus speaking (12-30 phone run 11: «Мамы
  // Перми» on t.me, its page «You can view and join … right away», got an English post, then left out as written in
  // another language than the sender's)
  const language = (job.settings.language?.trim() || cyrillic(read) === cyrillic(own)) ? read : own
  // the model writes the tip; who the sender is comes from the card, their own words (posts.ts aboutSender); a post
  // asked in another language than the card's is written whole by the model, as before
  const split = language === languageOf(sender)
  const prompt = split ? tipPrompt(sender, lead, language, earlier, job.settings.note ?? '') : postPrompt(sender, lead, language, earlier)
  // the trade in the lead search's words too: what it sells and what sellers of it are called
  const trade = [profile?.offer ?? '', ...(profile?.sellerWords ?? []), ...(profile?.sellerKinds ?? [])].filter((w) => w.trim()).join('. ')
  const check = (d: Written) => (split ? checkTip(d, sender, lead, earlier, trade) : checkPost(d, sender, lead, '', earlier))
  const first = await firstWrite(deps.llm, prompt, signal, () =>
    // the last try without the group's own page text (12-30 phone run 13: both «Подслушано Пермь» groups broke off
    // mid-answer twice, «could not write: JSON Parse error: Unexpected EOF»; the next group was written)
    split ? tipPrompt(sender, { ...lead, excerpt: '', what: '' }, language, earlier, job.settings.note ?? '') : postPrompt(sender, { ...lead, excerpt: '', what: '' }, language, earlier)
  )
  let best = asWritten(first.out)
  let problems = check(best)
  for (let i = 0; i < 2 && problems.length; i++) {
    const again = asWritten(await deps.llm(rewritePrompt(first.used, best, problems), signal).catch((e) => rewriteFailed(e, signal)))
    const left = check(again)
    if (again.body && left.length <= problems.length) {
      best = again
      problems = left
    }
  }
  // not kept, with the reason (12-30 phone run 9: «напиши первому» got an empty message, the reason nowhere)
  if (!best.body) return skipped(job, lead, deps.now(), 'skipped: no text')
  const names = inventedNames(`${best.title}\n${best.body}`, `${sender}\n${lead.name}\n${lead.location ?? ''}`)
  if (names.length) return skipped(job, lead, deps.now(), `skipped: invents names (${names.join(', ')})`)
  // what the members read: said once, and never in a language the sender does not write
  best = { ...best, body: tidyPost(best.body, earlier) }
  // the language meant: the sender's, or the one asked («напиши им на английском» is no other tongue)
  if (cyrillic(language) ? otherTongue(best.body, 'я') : otherTongue(best.body, 'I')) return skipped(job, lead, deps.now(), `skipped: written in another language than ${language}`)
  // who the sender is and how to reach them in the language the post came out in (12-30 phone run 8: a Russian tip
  // ended «Message me directly or call [phone].»)
  const ru = /^(?:Russian|Ukrainian)$/.test(languageOf(best.body, '', language))
  const about = aboutSender({ description: job.card.description || profile?.offer, difference: job.card.difference, sender: job.card.sender, company: job.card.company, area: job.card.area }, ru)
  return {
    id: `${job.id}|${lead.key}`,
    jobId: job.id,
    runId: job.runId,
    leadKey: lead.key,
    leadName: lead.name,
    leadKind: lead.kind,
    channel: 'post',
    to: bestAddress(lead, 'post'),
    subject: best.title,
    body: split ? assemblePost(best.body, about, sender, ru) : `${best.body.trim()}\n\n${contactLine(sender, ru)}`,
    hook: '',
    source: lead.url,
    language,
    createdAt: deps.now(),
    problems: problems.length ? problems : undefined,
  }
}

/**
 * Works through a drafts job: one message per lead, best leads first. While the lead search is still running it
 * waits for new leads and writes to them too; it ends when the search has ended and every lead has a message (or
 * the count is reached). Pauses while the person is chatting (they share the model).
 */
export class DraftRunner {
  constructor(
    private deps: WriterDeps,
    private jobId: string
  ) {}

  async loop(signal: AbortSignal): Promise<DraftJob | undefined> {
    for (;;) {
      if (signal.aborted) return this.deps.store.getJob(this.jobId)
      const job = await this.deps.store.getJob(this.jobId)
      if (!job || job.status === 'paused' || job.status === 'stopped' || job.status === 'done') return job
      if (this.deps.busy?.()) {
        await this.deps.sleep(2000, signal)
        continue
      }
      const run = await this.deps.run(job.runId)
      const drafts = await this.deps.store.drafts(job.id)
      const done = new Set(drafts.map((d) => d.leadKey))
      // a lead that could not be written to is not one of the messages asked for: «напиши первому» goes on to the next
      // (12-30 phone run 9: the first group's post was not kept, and the job ended with no message at all)
      const written = drafts.filter((d) => d.body.trim()).length
      // the posts already written, so the next group gets another tip (it12 12-27)
      const earlier = drafts.filter((d) => d.channel === 'post' && d.body).map((d) => d.body)
      const all = leadsToWrite(await this.deps.leads(job.runId), { ...job.settings, count: 0 })
      const target = job.settings.count > 0 ? Math.min(job.settings.count, all.length) : all.length
      const next = all.find((l) => !done.has(l.key))
      if (!next || written >= (job.settings.count || Infinity)) {
        const searching = run && (run.status === 'running' || run.status === 'profiling' || run.status === 'review')
        if (searching && (job.settings.count === 0 || written < job.settings.count)) {
          if (job.status !== 'waiting') await this.deps.store.putJob({ ...job, status: 'waiting' })
          await this.deps.sleep(20_000, signal)
          continue
        }
        const found = all.length ? 0 : (await this.deps.leads(job.runId)).length
        const note = !drafts.length && found ? noneToWrite(job.settings, found, /[а-яё]/i.test(job.card.description ?? '')) : undefined
        await this.deps.store.putJob({ ...job, status: 'done', written, ...(note ? { note } : {}) })
        return this.deps.store.getJob(this.jobId)
      }
      if (job.status !== 'writing') await this.deps.store.putJob({ ...job, status: 'writing' })
      try {
        const d = await writeOne(this.deps, job, run?.profile, next, signal, earlier)
        if (d) await this.deps.store.putDraft(d)
        else await this.deps.store.putDraft(skipped(job, next, this.deps.now()))
      } catch (e) {
        if (signal.aborted) continue
        await this.deps.store.putDraft({ ...skipped(job, next, this.deps.now()), problems: [`could not write: ${String(e).slice(0, 160)}`] })
      }
      const fresh = (await this.deps.store.getJob(this.jobId)) ?? job
      const now = (await this.deps.store.drafts(job.id)).filter((d) => d.body.trim()).length
      await this.deps.store.putJob({ ...fresh, written: Math.min(target, now) })
    }
  }
}

/** A lead the writer could not write to keeps a marker, so the job moves on instead of trying it forever. */
function skipped(job: DraftJob, lead: Lead, now: number, why = 'skipped'): Draft {
  return {
    id: `${job.id}|${lead.key}`,
    jobId: job.id,
    runId: job.runId,
    leadKey: lead.key,
    leadName: lead.name,
    leadKind: lead.kind,
    channel: channelFor(lead, 'auto') ?? 'message',
    to: lead.url,
    subject: '',
    body: '',
    hook: '',
    source: lead.url,
    language: '',
    createdAt: now,
    problems: [why],
  }
}
