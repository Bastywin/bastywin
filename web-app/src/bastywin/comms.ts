import { invoke } from '@tauri-apps/api/core'
import { streamText } from 'ai'
import { ModelFactory } from '@/lib/model-factory'
import { useModelProvider } from '@/hooks/useModelProvider'
import { CHAT_SLOT_ID } from '@/constants/models'
import { LLAMACPP, availableChatModels, modelForSpecialist } from './chat'
import { useBastywin } from './store'
import { pick } from './lang'
import type { Lang, Specialist } from './types'

/**
 * Communications: the person's own mailboxes (messengers next), read and answered on this computer.
 *
 * - The app talks straight to the mail server (IMAP/SMTP, always encrypted). Nothing passes through our server.
 * - Passwords stay in the system keychain; the account list in the app's data folder has none.
 * - Mail is only ever given to a model on this computer. Online models never see it.
 * - Nothing is sent without the person pressing Send on text they can see and edit.
 */

export type SmtpTls = 'implicit' | 'starttls'

export type EmailAccount = {
  id: string
  name: string
  address: string
  username: string
  imap_host: string
  imap_port: number
  smtp_host: string
  smtp_port: number
  smtp_tls: SmtpTls
  provider: string | null
  created_at: number
}

export type MessageSummary = {
  uid: number
  from_name: string
  from_address: string
  subject: string
  date: number
  seen: boolean
}

export type Inbox = { total: number; unseen: number; messages: MessageSummary[] }

export type FullMessage = {
  uid: number
  from_name: string
  from_address: string
  reply_to: string
  to: string[]
  cc: string[]
  subject: string
  date: number
  message_id: string | null
  references: string[]
  text: string
}

export type Draft = {
  to: string[]
  cc?: string[]
  subject: string
  body: string
  in_reply_to?: string | null
  references?: string[]
}

export type CommsError = { code: string; detail: string }

export type Preset = {
  id: string
  name: string
  domains: string[]
  imap: [string, number]
  smtp: [string, number, SmtpTls]
  /** Where the person makes the app password this server wants instead of the account password. */
  passwordUrl?: string
  /** Not possible with a password yet (needs the provider's own sign-in). */
  unavailable?: boolean
}

export const PRESETS: Preset[] = [
  {
    id: 'gmail', name: 'Gmail', domains: ['gmail.com', 'googlemail.com'],
    imap: ['imap.gmail.com', 993], smtp: ['smtp.gmail.com', 465, 'implicit'],
    passwordUrl: 'https://myaccount.google.com/apppasswords',
  },
  {
    id: 'yandex', name: 'Яндекс', domains: ['yandex.ru', 'ya.ru', 'yandex.com', 'yandex.by', 'yandex.kz'],
    imap: ['imap.yandex.ru', 993], smtp: ['smtp.yandex.ru', 465, 'implicit'],
    passwordUrl: 'https://id.yandex.ru/security/app-passwords',
  },
  {
    id: 'mailru', name: 'Mail.ru', domains: ['mail.ru', 'inbox.ru', 'list.ru', 'bk.ru', 'internet.ru'],
    imap: ['imap.mail.ru', 993], smtp: ['smtp.mail.ru', 465, 'implicit'],
    passwordUrl: 'https://account.mail.ru/user/2-step-auth/passwords',
  },
  {
    id: 'icloud', name: 'iCloud', domains: ['icloud.com', 'me.com', 'mac.com'],
    imap: ['imap.mail.me.com', 993], smtp: ['smtp.mail.me.com', 587, 'starttls'],
    passwordUrl: 'https://account.apple.com/account/manage',
  },
  {
    id: 'fastmail', name: 'Fastmail', domains: ['fastmail.com', 'fastmail.fm'],
    imap: ['imap.fastmail.com', 993], smtp: ['smtp.fastmail.com', 465, 'implicit'],
    passwordUrl: 'https://app.fastmail.com/settings/security/apps',
  },
  {
    id: 'outlook', name: 'Outlook', domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com'],
    imap: ['outlook.office365.com', 993], smtp: ['smtp-mail.outlook.com', 587, 'starttls'],
    unavailable: true,
  },
]

export const OTHER = 'other'

/** The preset for an address, from its domain; undefined for a company or other domain. */
export function presetFor(address: string): Preset | undefined {
  const domain = address.trim().toLowerCase().split('@')[1]
  return domain ? PRESETS.find((p) => p.domains.includes(domain)) : undefined
}

export const comms = {
  accounts: () => invoke<EmailAccount[]>('comms_list_accounts'),
  addEmail: (account: {
    name: string
    address: string
    username?: string
    password: string
    imap_host: string
    imap_port: number
    smtp_host: string
    smtp_port: number
    smtp_tls: SmtpTls
    provider: string | null
  }) => invoke<EmailAccount>('comms_add_email_account', { account }),
  remove: (id: string) => invoke<void>('comms_remove_account', { id }),
  inbox: (id: string) => invoke<Inbox>('comms_email_inbox', { id }),
  message: (id: string, uid: number) => invoke<FullMessage>('comms_email_message', { id, uid }),
  saveDraft: (id: string, draft: Draft) => invoke<void>('comms_email_save_draft', { id, draft }),
  send: (id: string, draft: Draft) => invoke<void>('comms_email_send', { id, draft }),
}

const KNOWN_CODES = new Set([
  'auth', 'connect', 'tls', 'timeout', 'server', 'no_drafts', 'address', 'exists', 'keychain', 'disk',
  'no_account', 'no_password', 'gone', 'parse', 'send', 'compose', 'no_local_model',
])

/** The i18n key for a failure, plus the server's own words for the details line. */
export function errorKey(e: unknown): { key: string; detail: string } {
  const err = e as Partial<CommsError> | undefined
  const code = typeof err?.code === 'string' && KNOWN_CODES.has(err.code) ? err.code : 'other'
  const detail = typeof err?.detail === 'string' ? err.detail : e instanceof Error ? e.message : String(e ?? '')
  return { key: `bastywin:comms.err.${code}`, detail }
}

// ------------------------------------------------------------------------------------------------ replies

/** "Re: " once, whatever the language of the earlier replies. */
export function replySubject(subject: string): string {
  const s = subject.trim()
  return /^(re|ответ|aw|sv)\s*:/i.test(s) ? s : `Re: ${s}`
}

const QUOTE_MAX = 4000

/** The reply as it goes out: the person's text, then the message it answers, quoted. */
export function replyDraft(m: FullMessage, body: string, lang: Lang): Draft {
  const when = m.date ? new Date(m.date * 1000).toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-US') : ''
  const who = m.from_name ? `${m.from_name} <${m.from_address}>` : m.from_address
  const head = lang === 'ru' ? `${when}, ${who} пишет:` : `On ${when}, ${who} wrote:`
  const original = m.text.length > QUOTE_MAX ? m.text.slice(0, QUOTE_MAX) + '\n…' : m.text
  const quoted = original.split(/\r?\n/).map((l) => `> ${l}`).join('\n')
  return {
    to: [m.reply_to],
    subject: replySubject(m.subject),
    body: `${body.trim()}\n\n${head}\n${quoted}\n`,
    in_reply_to: m.message_id,
    references: [...m.references, ...(m.message_id ? [m.message_id] : [])],
  }
}

/** A model on this computer: the specialist's own if it is local, else the best local one. Never an online one. */
export function localModelFor(specId: string) {
  const own = modelForSpecialist(specId)
  if (own?.local) return own
  const ranks = new Map((useBastywin.getState().catalog?.models ?? []).map((m) => [m.id, m.rank]))
  return availableChatModels()
    .filter((c) => c.local)
    .sort((a, b) => (ranks.get(b.id) ?? 0) - (ranks.get(a.id) ?? 0))[0]
}

const INCOMING_MAX = 6000

export function replyPrompt(opts: {
  message: FullMessage
  instruction: string
  myName: string
  specialist?: Specialist
  lang: Lang
}): { system: string; user: string } {
  const { message: m, instruction, myName, specialist, lang } = opts
  const role = specialist ? pick(specialist.system_prompt, lang) : ''
  const rules =
    lang === 'ru'
      ? `Ты пишешь ответы на письма от имени пользователя (${myName}). Напиши только текст ответа: обращение, суть, ` +
        `подпись «${myName}». Без темы письма, без пояснений, без заготовок вроде [Ваше имя]. Пиши на языке ` +
        `входящего письма, если не сказано иное. Коротко, вежливо, по делу. Не выдумывай фактов, обещаний и дат, ` +
        `которых нет в письме или в указании пользователя.`
      : `You write e-mail replies on behalf of the user (${myName}). Write only the reply text: greeting, the point, ` +
        `sign-off "${myName}". No subject line, no explanations, no placeholders like [Your name]. Write in the ` +
        `language of the incoming e-mail unless told otherwise. Short, polite, to the point. Do not invent facts, ` +
        `promises or dates that are not in the e-mail or in the user's instruction.`
  const text = m.text.length > INCOMING_MAX ? m.text.slice(0, INCOMING_MAX) + '\n…' : m.text
  const from = m.from_name ? `${m.from_name} <${m.from_address}>` : m.from_address
  const want = instruction.trim() || (lang === 'ru' ? 'подходящий ответ' : 'a suitable reply')
  const user =
    lang === 'ru'
      ? `Входящее письмо от ${from}\nТема: ${m.subject}\n\n${text}\n\n---\nЧто должно быть в моём ответе: ${want}`
      : `Incoming e-mail from ${from}\nSubject: ${m.subject}\n\n${text}\n\n---\nWhat my reply should say: ${want}`
  return { system: [role, rules].filter(Boolean).join('\n\n'), user }
}

/** Drops a reasoning block some models still emit. */
export function cleanDraft(text: string): string {
  return text
    .replace(/<(think|thinking|reasoning|analysis)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/^[\s\S]*<\/(?:think|thinking|reasoning|analysis)>/i, '')
    .replace(/^\s*(subject|тема)\s*:.*\n+/i, '')
    .trim()
}

/** Writes a reply with a local model, streaming the text into `onText`. */
export async function writeReply(opts: {
  accountId: string
  message: FullMessage
  instruction: string
  myName: string
  specialist?: Specialist
  lang: Lang
  onText: (text: string) => void
  signal: AbortSignal
}): Promise<string> {
  const choice = localModelFor(opts.specialist?.id ?? '*')
  if (!choice) throw { code: 'no_local_model', detail: '' } satisfies CommsError
  const provider = useModelProvider.getState().getProviderByName(LLAMACPP)
  if (!provider) throw { code: 'no_local_model', detail: 'engine not ready' } satisfies CommsError
  const model = await ModelFactory.createModel(choice.id, provider, {
    chat_template_kwargs: { enable_thinking: false },
    id_slot: CHAT_SLOT_ID,
    thread_id: `bastywin-comms:${opts.accountId}`,
  })
  const { system, user } = replyPrompt(opts)
  const result = streamText({
    model,
    system,
    messages: [{ role: 'user', content: user }],
    maxOutputTokens: 700,
    temperature: 0.7,
    abortSignal: opts.signal,
  })
  let text = ''
  for await (const part of result.textStream) {
    text += part
    opts.onText(cleanDraft(text))
  }
  return cleanDraft(text)
}
