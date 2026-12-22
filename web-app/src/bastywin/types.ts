export type Lang = 'en' | 'ru'
export type L10n = { en: string; ru: string }

export type User = {
  /** null for accounts that sign in with Bastyon (an account has an e-mail OR a Bastyon address, never both) */
  email: string | null
  /** public Bastyon address and profile name, when the account signs in with Bastyon */
  bastyon: { address: string; name: string } | null
  lang: Lang
  notify_updates: boolean
  is_admin: boolean
}

export type BastyonStart = {
  poll_token: string
  code: string
  expires_in: number
  link: string
  qr_svg: string
}

export type BastyonPoll =
  | { status: 'pending'; expires_in: number }
  | { status: 'ok'; token: string; user: User }
  | { status: 'denied' | 'expired' | 'banned' }

export type PackRef = {
  version: number
  url: string
  url_alt: string | null
  size: number
  sha256: string
  chunks: number
  embedding_model: string
  built_at: number
}

export type Specialist = {
  id: string
  icon: string
  name: L10n
  description: L10n
  system_prompt: L10n
  pack: PackRef | null
  /** Not public yet: only test accounts get draft specialists. */
  draft?: boolean
}

export type Quant = { name: string; file: string; size: number; sha256: string; url: string }

export type CatalogModel = {
  id: string
  name: string
  rank: number
  tier: string
  moe: boolean
  kv_gb_32k: number
  context: number
  abliterated: boolean
  source: string
  description: L10n
  default_quant: string
  quants: Quant[]
  /** Translation models only: chat models up to this rank translate worse than this one. */
  better_than_rank?: number
}

export type Catalog = {
  format: number
  updated: string
  embedding: { id: string; name: string; file: string; url: string; pooling: string; size: number; sha256: string }
  models: CatalogModel[]
  /** Translation-only models (TranslateGemma): never offered for chat. */
  translation?: CatalogModel[]
}

export type Banner = {
  id: number
  lang: string
  text: string
  weight: number
  image_url: string | null
  link_url: string
  target_url: string
  ends_at: number | null
  updated_at: number
}

export type Proposal = {
  id: number
  url: string
  title: string
  note: string
  status: 'queued' | 'scanning' | 'blocked' | 'voting' | 'flagged' | 'approved' | 'merged' | 'rejected'
  up: number
  down: number
  my_vote: number
  mine: boolean
  created_at: number
  voting_since: number | null
  detail: string | null
  merged_version: number | null
}

export type InstalledPack = { version: number; collection: string; sha256: string; installedAt: number }
