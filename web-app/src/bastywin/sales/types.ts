import type { LeadKind } from '../agents/leads/types'

/**
 * The Sales specialist (owner 12-22): one chat where the person describes their business, asks for leads (a lead
 * search card fills in the chat) and then asks for messages to them (a drafts card fills in the chat). Nothing is
 * sent: the person copies or exports the messages. Design: docs/SALES_SPECIALIST.md.
 */

/** What the chat has told the specialist about the business and the sender, kept with the chat. */
export type SalesCard = {
  /** What they sell and to whom, in their words. */
  description: string
  website?: string
  /** Named good clients, one per line. */
  examples?: string
  area?: string
  exclude?: string
  /** What makes them different, or a result they got for a client: the messages lean on it. */
  difference?: string
  sender?: string
  company?: string
  signature?: string
  /** What the reader should do: reply, a call, a visit, a quote. */
  goal?: string
  tone?: string
}

/** How a message reaches the lead: an e-mail, a contact-form/DM note, a LinkedIn note, a reply in their thread, a group post. */
export type Channel = 'email' | 'message' | 'linkedin' | 'reply' | 'post'

export type WriteSettings = {
  /** 'auto' picks the channel per lead. */
  channel: 'auto' | 'email' | 'post' | 'reply' | 'linkedin'
  /** At most this many messages (0 = one per lead). */
  count: number
  /** Which leads (empty = all kinds). */
  kinds: LeadKind[]
  /** Write in this language instead of the lead's own. */
  language?: string
  /** Any other wish about the messages, in the person's words. */
  note?: string
}

export type DraftJobStatus = 'writing' | 'waiting' | 'paused' | 'done' | 'stopped' | 'failed'

export type DraftJob = {
  id: string
  threadId: string
  runId: string
  createdAt: number
  status: DraftJobStatus
  note?: string
  card: SalesCard
  settings: WriteSettings
  /** Replaces {{signature}} in every message; editable in the card. */
  signature: string
  written: number
}

export type Draft = {
  /** jobId|leadKey */
  id: string
  jobId: string
  runId: string
  leadKey: string
  leadName: string
  leadKind: LeadKind
  channel: Channel
  /** E-mail address, profile, thread or group link. */
  to: string
  subject: string
  body: string
  /** The detail from the lead's own words the message is built on (so the person can check it). */
  hook: string
  /** Where that detail came from. */
  source: string
  language: string
  createdAt: number
  /** Problems the check still saw after the rewrite (shown, never hidden). */
  problems?: string[]
}
