import type { Brief, Hit, Profile } from './types'

/**
 * Prompts and JSON forms for the Lead Finder. Written for small local models (Gemma 4 E2B on 4 CPU cores):
 * short instructions, one job per call, a fixed JSON form (llama.cpp turns the schema into a grammar, so the
 * answer is always valid JSON), trimmed input.
 */

export type JsonSchema = Record<string, unknown>
export type Prompt = { system: string; user: string; schema: JsonSchema; maxTokens: number }

const str = { type: 'string' }
const strs = (maxItems: number) => ({ type: 'array', items: str, maxItems })
const int = { type: 'integer', minimum: 0, maximum: 100 }
const obj = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

/** People write the brief in their own language; the human-readable fields come back in that language. */
const SAME_LANGUAGE = 'Write summary, why, what and location in the same language as the business description.'

export function profilePrompt(brief: Brief, siteText?: string): Prompt {
  const parts = [`Business description:\n${brief.description.trim()}`]
  if (brief.website) parts.push(`Website: ${brief.website}`)
  if (siteText) parts.push(`Text from the website:\n${siteText.slice(0, 2500)}`)
  if (brief.examples?.trim()) parts.push(`Known good clients:\n${brief.examples.trim()}`)
  parts.push(`Area to find buyers in: ${brief.area?.trim() || 'not given: pick the most likely area from the description'}`)
  if (brief.exclude?.trim()) parts.push(`Leave out: ${brief.exclude.trim()}`)
  return {
    system:
      'You are a sales research expert. From a business description you work out exactly who buys from this business, ' +
      'so that others can search the web for those buyers. Buyers may be businesses, organisations or private persons. ' +
      'Be concrete: "dental clinics with 3+ chairs", not "healthcare". ' +
      'offer: what this business sells, one short line. sellerWords: 3-8 short words or phrases that appear in the ' +
      'names or pages of businesses that SELL the same thing (competitors), e.g. for a uniform maker "uniform supplier", ' +
      '"workwear", "uniforms". segments and roles describe BUYERS only, never sellers. ' +
      SAME_LANGUAGE,
    user: parts.join('\n\n'),
    schema: obj({
      offer: str,
      sellerWords: strs(8),
      summary: str,
      buyerKind: { type: 'string', enum: ['business', 'person', 'both'] },
      segments: strs(8),
      roles: strs(8),
      triggers: strs(8),
      areas: strs(6),
      languages: strs(4),
      keywords: strs(12),
      exclude: strs(8),
    }),
    maxTokens: 700,
  }
}

export function profileFields(p: Profile): string {
  return [
    `We sell: ${p.offer}`,
    `Who buys from us: ${p.summary}`,
    `Buyer kind: ${p.buyerKind}`,
    `Segments: ${p.segments.join('; ')}`,
    `Decision makers / people: ${p.roles.join('; ')}`,
    `Buying moments: ${p.triggers.join('; ')}`,
    `Areas: ${p.areas.join('; ')}`,
    p.exclude.length ? `Leave out: ${p.exclude.join('; ')}` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

export function anglesPrompt(opts: {
  profile: Profile
  examples?: string
  recent: string[]
  goodAngles: string[]
  goodLeads: string[]
  round: number
  count: number
}): Prompt {
  const { profile, recent, goodAngles, goodLeads, round, count } = opts
  const parts = [profileFields(profile)]
  if (opts.examples?.trim()) parts.push(`Known good clients (find more like them):\n${opts.examples.trim()}`)
  if (goodLeads.length) parts.push(`Good buyers found so far (find more like them):\n${goodLeads.slice(0, 8).join('\n')}`)
  if (goodAngles.length) parts.push(`Searches that found buyers (try more in this direction):\n${goodAngles.slice(0, 8).join('\n')}`)
  if (recent.length) parts.push(`Already searched (do NOT repeat or rephrase these):\n${recent.slice(-40).join('\n')}`)
  parts.push(`Round ${round + 1}. Write ${count} new web searches.`)
  return {
    system:
      'You plan web searches that find the BUYERS themselves (not sellers) and their contact details. Each search is ' +
      'short (3-8 words), like a person types into a search engine, in the language people use in that area. ' +
      'NEVER put our product or service words in a search: those find competitors. Search for the buyers: their kind, ' +
      'their place and signs that they need us now. Example for a uniform maker selling to restaurants: good ' +
      '"new restaurant opening Denver 2026", "hotel general manager Denver site:linkedin.com/in"; bad "restaurant ' +
      'uniforms Denver" (finds uniform sellers). Mix angles: ' +
      'segment + place; job title + place with site:linkedin.com/in; directories, associations, member lists, ' +
      'trade show exhibitors, ratings and "top 10" lists; buying moments (opening, hiring, moving, new rules, tenders); ' +
      'forums and posts where people ask for this kind of product; lookalikes of good buyers. ' +
      'For private persons search where they show the need: forums, local groups, classifieds, reviews. ' +
      'Every search must be clearly different from the others.',
    user: parts.join('\n\n'),
    schema: obj({
      queries: {
        type: 'array',
        maxItems: count,
        items: obj({ text: str, angle: { type: 'string', enum: ['segment', 'role', 'linkedin', 'directory', 'trigger', 'forum', 'lookalike', 'other'] } }),
      },
    }),
    maxTokens: 60 + count * 30,
  }
}

export function triagePrompt(profile: Profile, hits: Hit[]): Prompt {
  const lines = hits.map((h, i) => `${i}. ${h.title}\n   ${h.url}\n   ${h.snippet.slice(0, 220)}`)
  const n = hits.length
  return {
    system:
      'You sort web search results for a sales researcher who looks for BUYERS of what we sell (see "We sell"). ' +
      'A business that sells the same kind of thing as we do is a competitor: always noise. ' +
      'For each result, in order, give its kind:\n' +
      '- business: the own site or profile of ONE business or organisation that could be a buyer\n' +
      '- person: ONE person who could be a buyer (profile, post, page)\n' +
      '- list: a directory, ranking, guide, member or exhibitor list that NAMES several possible buyers\n' +
      '- noise: anything else (sellers of the same product, competitors, encyclopedias, shops, news, unrelated)\n' +
      'and a score 0-100: for business/person how likely they buy; for a list how many possible buyers it names.',
    user: `${profileFields(profile)}\n\nResults:\n${lines.join('\n')}`,
    // two flat arrays in result order: about 6 tokens per result instead of 25 for an array of objects
    schema: obj({
      kinds: { type: 'array', minItems: n, maxItems: n, items: { type: 'string', enum: ['business', 'person', 'list', 'noise'] } },
      scores: { type: 'array', minItems: n, maxItems: n, items: int },
    }),
    maxTokens: 40 + n * 12,
  }
}

export function leadPrompt(profile: Profile, url: string, text: string, kindHint: string): Prompt {
  return {
    system:
      'You check whether a web page belongs to a possible buyer of what we sell ("We sell"), and describe the buyer. ' +
      'competitor: true if they sell the same kind of thing as we do. isBuyer: true only for ONE real business, ' +
      'organisation or person that could buy from us; false for competitors, directories, lists, media and anything ' +
      'unrelated. name: their own name exactly as written on the page, never a description. ' +
      'fit 0-100: how well the buyer matches. why: one short sentence. people: named people with their role ' +
      '(owners, directors, buyers), at most 5, only if written on the page. whyNow: a recent event that makes now a ' +
      'good moment to contact them (opening, growth, hiring, new project), or empty. Never invent names or facts. ' +
      SAME_LANGUAGE,
    user: `${profileFields(profile)}\n\nPage (${kindHint}): ${url}\n${text}`,
    schema: obj({
      competitor: { type: 'boolean' },
      isBuyer: { type: 'boolean' },
      kind: { type: 'string', enum: ['business', 'person'] },
      name: str,
      what: str,
      location: str,
      fit: int,
      why: str,
      people: { type: 'array', maxItems: 5, items: obj({ name: str, role: str }) },
      whyNow: str,
    }),
    maxTokens: 320,
  }
}

export function listPrompt(profile: Profile, url: string, text: string): Prompt {
  return {
    system:
      'The page lists businesses, organisations or people. Copy out the ones that could be buyers: their name, ' +
      'their website if the page gives it, and their town. At most 25. Never invent entries or websites.',
    user: `${profileFields(profile)}\n\nPage: ${url}\n${text}`,
    schema: obj({
      entries: { type: 'array', maxItems: 25, items: obj({ name: str, website: str, location: str }) },
    }),
    maxTokens: 900,
  }
}

/** Searches that need no model: LinkedIn titles in each area, and each segment in each area. */
export function seedQueries(profile: Profile, brief: Brief): Array<{ text: string; angle: string }> {
  // "Restaurants (full-service and casual dining)" -> "Restaurants": searches stay short
  const short = (s: string) => s.replace(/\(.*?\)/g, '').split(/[/,;]/)[0].replace(/\s+/g, ' ').trim()
  profile = { ...profile, segments: profile.segments.map(short), roles: profile.roles.map(short) }
  const areas = profile.areas.length ? profile.areas : brief.area ? [brief.area] : ['']
  const out: Array<{ text: string; angle: string }> = []
  for (const area of areas.slice(0, 3)) {
    for (const seg of profile.segments.slice(0, 3)) out.push({ text: `${seg} ${area}`.trim(), angle: 'segment' })
    if (profile.buyerKind !== 'person') {
      for (const role of profile.roles.slice(0, 2)) {
        out.push({ text: `site:linkedin.com/in "${role}" ${area}`.trim(), angle: 'linkedin' })
      }
    }
  }
  for (const ex of (brief.examples ?? '').split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 3)) {
    out.push({ text: `${ex} competitors`, angle: 'lookalike' })
  }
  return out
}
