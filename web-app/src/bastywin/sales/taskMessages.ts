import type { LeadStore } from '../agents/leads/pipeline'
import type { Prompt } from '../agents/leads/prompts'
import type { Lead, Run } from '../agents/leads/types'
import type { DraftJob } from './types'
import { checkDraft, languageOf, rewritePrompt, withSignature, writeOne } from './writer'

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

async function inquiry(deps: TaskWriterDeps, run: Run, lead: Lead, page: string): Promise<Lead['message']> {
  const language = languageOf(run.brief.description)
  const prompt = inquiryPrompt(run.brief.description, lead, page, language)
  let best = asWritten(await deps.llm(prompt))
  const check = (d: Written) => checkDraft(d, { ...lead, excerpt: page }, 'message', page).filter((p) => !/signature/.test(p))
  let problems = check(best)
  if (problems.length) {
    const again = asWritten(await deps.llm(rewritePrompt(prompt, best, problems)))
    const left = check(again)
    if (again.body && left.length <= problems.length) {
      best = again
      problems = left
    }
  }
  if (!best.body) return undefined
  const email = lead.contacts.find((c) => c.type === 'email')?.value
  const other = lead.contacts.find((c) => ['phone', 'whatsapp', 'telegram', 'vk', 'instagram', 'facebook'].includes(c.type))?.value
  return { channel: email ? 'email' : 'message', to: email ?? other ?? lead.url, subject: best.subject, body: best.body.replace(/\{\{signature\}\}/g, '').trim(), hook: best.hook, problems: problems.length ? problems : undefined }
}

/**
 * Writes the messages the request asked for to the run's best results (opened pages first), each from that
 * result's page, and stores each with its result. Results that have one already keep it (a daily task).
 */
export async function writeTaskMessages(deps: TaskWriterDeps, run: Run, store: LeadStore, ask: WriteAsk, log: (line: string) => void, signal?: AbortSignal): Promise<number> {
  const leads = await store.leads(run.id)
  const have = leads.filter((l) => l.message).length
  const want = ask.count ?? Math.min(10, leads.length)
  const todo = leads.filter((l) => !l.message).sort((a, b) => rank(a) - rank(b) || b.fit - a.fit)
  let written = 0
  const job: DraftJob = {
    id: `task-${run.id}`,
    threadId: '',
    runId: run.id,
    createdAt: deps.now(),
    status: 'writing',
    card: { description: run.brief.description, website: run.brief.website },
    settings: { channel: 'auto', count: want, kinds: [] },
    signature: '',
    written: 0,
  }
  for (const lead of todo) {
    if (have + written >= want || signal?.aborted) break
    const page = deps.page?.(lead.url) ?? lead.excerpt ?? ''
    try {
      let message: Lead['message']
      if (run.brief.mode === 'find') message = await inquiry(deps, run, lead, page)
      else {
        const site = page ? { url: lead.url, title: lead.name, text: page, pages: [lead.url] } : undefined
        const d = await writeOne({ llm: deps.llm, now: deps.now, readSite: site ? async () => site : undefined }, job, run.profile, { ...lead, excerpt: page || lead.excerpt })
        if (d) message = { channel: d.channel, to: d.to, subject: d.subject, body: withSignature(d.body, ''), hook: d.hook, problems: d.problems }
      }
      if (!message) continue
      await store.putLead({ ...lead, message })
      written++
      log(`wrote a ${ask.kind === 'post' && lead.kind === 'group' ? 'post' : 'message'} to ${lead.name} (from ${lead.url})`)
    } catch (e) {
      log(`message to ${lead.name} not written: ${String((e as Error)?.message ?? e).slice(0, 100)}`)
    }
  }
  const short = want - have - written
  log(`messages written: ${have + written} of ${want} asked${short > 0 ? (leads.length < want ? ` (only ${leads.length} results found)` : ` (${short} could not be written)`) : ''}`)
  return written
}
