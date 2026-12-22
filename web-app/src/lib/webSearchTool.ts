import { webSearch } from '@janhq/tauri-plugin-websearch-api'
import { useMCPServers } from '@/hooks/useMCPServers'
import { useWebSearchConfig } from '@/hooks/useWebSearchConfig'
import { TRUNCATION_MARKER } from '@/lib/toolPresentation'
import { readPage } from '@/bastywin/pageRead'

export const WEB_TOOL_NAMES = new Set(['web_search', 'web_fetch'])

/**
 * How a call to a built-in web tool name is served. While web search is on the
 * built-in tools are what the model was offered, so they serve the call. While
 * it is off nothing is offered, so an MCP tool of the same name belongs to the
 * user and is an MCP call; with none, the call is refused rather than reaching
 * the provider the user switched off. Any other name is not a web tool.
 */
export function webToolRoute(
  toolName: string,
  webSearchEnabled: boolean,
  mcpToolNames: ReadonlySet<string>
): 'builtin' | 'disabled' | 'other' {
  if (!WEB_TOOL_NAMES.has(toolName)) return 'other'
  if (webSearchEnabled) return 'builtin'
  return mcpToolNames.has(toolName) ? 'other' : 'disabled'
}

/**
 * Bastywin speed and privacy: per question one search (a second only when the first found nothing), the top
 * results only, and at most one page opened. On a laptop every extra search or page costs a minute of reading.
 */
// Owner 12-21: three results and up to three pages read per question (one or two was too little).
export const WEB_BUDGET = { searches: 2, results: 3, pages: 3 } as const

/** A page the model reads is cut to this many characters, so three pages stay affordable on a laptop. */
export const PAGE_MAX_CHARS = 4000

export const WEB_SEARCH_DESCRIPTION =
  'Search the web and return the top results (title, URL, snippet, and optional publish date). Search at most ONCE per question with one well-chosen query; a second search is allowed only if the first found nothing. Answer from the snippets when they are enough; open up to three of the results with web_fetch when you need more. Cite the URLs you rely on.'

export const WEB_SEARCH_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    query: { type: 'string', description: 'The search query.' },
    count: {
      type: 'integer',
      description: `Number of results (at most ${WEB_BUDGET.results}).`,
    },
  },
  required: ['query'],
} as const

export const WEB_FETCH_DESCRIPTION =
  'Fetch a web page by URL and return its readable text content along with the source URL and title. Output is bounded to avoid flooding the context. Use after web_search to read a specific result.'

export const WEB_FETCH_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    url: { type: 'string', description: 'The http(s) URL to fetch.' },
  },
  required: ['url'],
} as const

function faviconFor(url: string): string | undefined {
  try {
    const host = new URL(url).hostname
    return `https://${host}/favicon.ico`
  } catch {
    return undefined
  }
}

/**
 * Bastywin privacy: web_fetch opens only pages a web_search in this session returned, or links the user
 * wrote themselves. Without this a model (or a prompt-injected page) could put chat text into any URL and
 * have it fetched.
 */
const fetchable = new Set<string>()
const URL_IN_TEXT = /https?:\/\/[^\s<>"'`)\]]+/gi

function normalizeUrl(raw: string): string | undefined {
  try {
    const u = new URL(raw.trim())
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined
    u.hash = ''
    return u.href.replace(/\/$/, '')
  } catch {
    return undefined
  }
}

function allowUrl(raw: string): void {
  const n = normalizeUrl(raw)
  if (n) fetchable.add(n)
}

/** Links in the user's own message may be opened with web_fetch. */
export function rememberUserUrls(text: string): void {
  for (const m of text.match(URL_IN_TEXT) ?? []) allowUrl(m.replace(/[.,;:!?]+$/, ''))
}

export function isFetchAllowed(url: string): boolean {
  const n = normalizeUrl(url)
  return n !== undefined && fetchable.has(n)
}

/** For tests. */
export function forgetFetchableUrls(): void {
  fetchable.clear()
}

let budget = { key: '', searches: 0, pages: 0, lastEmpty: false }

/**
 * Starts a new budget when a new question is asked (`key` changes); later steps of the same answer keep it.
 * The chat starts one for every question; callers that never start one are not limited.
 */
export function startWebBudget(key: string): void {
  if (budget.key !== key) budget = { key, searches: 0, pages: 0, lastEmpty: false }
}

type WebToolInput = { query?: unknown; count?: unknown; url?: unknown }
type WebToolResult = { content?: unknown; error?: string }

/**
 * The most characters a built-in web result may put into the conversation.
 *
 * A page enters history verbatim and stays there, so a page-sized one can
 * exhaust a small model's window on its own. It is held to what an MCP result
 * is held to: `contextCap`, the budget the model's window affords, and the
 * user's "Max tool output characters" setting - the tighter of the two, and no
 * cap at all when that setting is `0`, which means "keep results whole".
 * Without either, the websearch plugin's own bound still applies.
 */
export function webOutputCap(contextCap?: number): number | undefined {
  const configured = useMCPServers.getState().settings?.maxToolOutputChars
  if (typeof configured !== 'number' || !Number.isFinite(configured)) {
    return contextCap && contextCap > 0 ? contextCap : undefined
  }
  if (configured <= 0) return undefined
  return contextCap && contextCap > 0
    ? Math.min(contextCap, configured)
    : configured
}

/** `text` cut to `max` characters, without splitting a surrogate pair. */
function cutText(text: string, max: number): string {
  if (max <= 0) return ''
  const cut = text.slice(0, max)
  const last = cut.charCodeAt(cut.length - 1)
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut
}

/**
 * Execute a native web tool via the websearch plugin and shape web_search
 * output into the web-citation payload consumed by parseCitationsFromToolOutput.
 */
export async function executeWebTool(
  toolName: string,
  input: WebToolInput,
  options: { maxOutputChars?: number } = {}
): Promise<WebToolResult> {
  const { apiKeys, endpoints, searchProvider, onionSites, searchEngines } = useWebSearchConfig.getState()
  const apiKey = apiKeys[searchProvider] || undefined
  const endpoint = endpoints[searchProvider] || undefined
  try {
    if (toolName === 'web_search') {
      const query = typeof input?.query === 'string' ? input.query : ''
      if (budget.key && (budget.searches >= WEB_BUDGET.searches || (budget.searches >= 1 && !budget.lastEmpty))) {
        return { error: 'Search limit for this question reached: answer now from the results you already have.' }
      }
      const asked = typeof input?.count === 'number' && input.count > 0 ? input.count : WEB_BUDGET.results
      const count = Math.min(asked, WEB_BUDGET.results)
      budget.searches++
      const results = (await webSearch(query, count, apiKey, searchProvider, endpoint, onionSites, searchEngines)).slice(0, count)
      budget.lastEmpty = results.length === 0
      for (const r of results) allowUrl(r.url)
      return {
        content: {
          kind: 'web',
          query,
          results: results.map((r) => ({
            url: r.url,
            title: r.title,
            text: r.snippet,
            published_date: r.published_at,
            favicon: faviconFor(r.url),
          })),
        },
      }
    }
    if (toolName === 'web_fetch') {
      const url = typeof input?.url === 'string' ? input.url : ''
      if (!isFetchAllowed(url)) {
        return {
          error:
            'web_fetch can only open a page that web_search returned in this chat, or a link the user wrote. Search first, then open one of the results.',
        }
      }
      if (budget.key && budget.pages >= WEB_BUDGET.pages) {
        return { error: 'Three pages per question: answer now from what you already have.' }
      }
      budget.pages++
      const page = await readPage(url, { interactive: true, apiKey, provider: searchProvider, endpoint })
      // Three pages fit beside the question only when each is short. A setting of 0 still means the whole page.
      const cap =
        useMCPServers.getState().settings?.maxToolOutputChars === 0
          ? undefined
          : Math.min(webOutputCap(options.maxOutputChars) ?? PAGE_MAX_CHARS, PAGE_MAX_CHARS)
      let title = page.title
      let address = page.url
      let content = page.content
      let truncated = page.truncated
      const render = () =>
        `Title: ${title}\nURL: ${address}\n\n${content}${
          truncated ? TRUNCATION_MARKER : ''
        }`
      const headerLength = () => `Title: ${title}\nURL: ${address}\n\n`.length

      if (cap !== undefined && render().length > cap) {
        // Over budget: cut the page, and say so - the model reads the marker.
        truncated = true
        if (cap - headerLength() - TRUNCATION_MARKER.length < cap / 2) {
          // The title and url come from the page too, and here they would eat
          // the budget. The title is cut; a url that long is left out, because
          // a prefix of it is a different address, and a link built from it
          // would point somewhere else.
          const part = Math.floor(cap / 4)
          title = cutText(title, part)
          if (address.length > part) address = ''
        }
        content = cutText(
          content,
          cap - headerLength() - TRUNCATION_MARKER.length
        )
      }
      const text = render()
      // A budget too small for even the header and the marker: the cap still
      // holds, and what is left says the page was cut - as the whole marker
      // when it fits, which is the form `parseWebFetchOutput` recognises -
      // rather than showing a fragment of a title or an address.
      return {
        content:
          cap !== undefined && text.length > cap
            ? cap >= TRUNCATION_MARKER.length
              ? TRUNCATION_MARKER
              : cutText(TRUNCATION_MARKER.trimStart(), cap)
            : text,
      }
    }
    return { error: `Unknown web tool '${toolName}'` }
  } catch (e) {
    const message =
      e && typeof e === 'object' && 'message' in e
        ? String((e as { message: unknown }).message)
        : String(e)
    return { error: message }
  }
}
