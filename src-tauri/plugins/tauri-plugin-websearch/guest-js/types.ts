export interface SearchResult {
  title: string
  url: string
  snippet: string
  published_at?: string
}

export interface FetchedPage {
  url: string
  title: string
  content: string
  truncated: boolean
  /** Private reads: links to other pages of the same site, with their text. */
  links?: Array<{ url: string; text: string }>
}
