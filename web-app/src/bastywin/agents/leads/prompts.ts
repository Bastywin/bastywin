import { peopleSegment, searchPlaces, servesPrivatePeople } from './places'
import { childAudience, communityQueries, districtOf, townOf } from './clients'
import type { Brief, Hit, Profile } from './types'

/**
 * Prompts and JSON forms for the Lead Finder. Written for small local models (Gemma 4 E2B on 4 CPU cores):
 * short instructions, one job per call, a fixed JSON form (llama.cpp turns the schema into a grammar, so the
 * answer is always valid JSON), trimmed input.
 */

export type JsonSchema = Record<string, unknown>
/** A model request; without a schema the answer is plain text (returned as a string). */
export type Prompt = { system: string; user: string; schema?: JsonSchema; maxTokens: number; temperature?: number }

const str = { type: 'string' }
const strs = (maxItems: number) => ({ type: 'array', items: str, maxItems })
const obj = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

/** People write the brief in their own language; the human-readable fields come back in that language. */
const SAME_LANGUAGE = 'Write summary, why, what and location in the same language as the business description.'

export function profilePrompt(brief: Brief, siteText?: string, insist = false, rivals: string[] = []): Prompt {
  // a Russian business is searched for in Russian: small models answer in English unless told first and plainly
  const ru = /[А-Яа-яЁё]/.test(brief.description || siteText || '')
  const lang = ru
    ? `${insist ? 'ВАЖНО: в прошлый раз ответ был по-английски. ' : ''}Пиши все поля по-русски (кроме languages), как пишут люди в России. `
    : ''
  // the last answer named businesses like this one as its buyers (a salon's "buyers" were salon owners)
  const fix = rivals.length
    ? ru
      ? `ВАЖНО: в прошлый раз покупателями названы «${rivals.join('», «')}» — это такие же бизнесы, как этот (конкуренты), они у него не покупают. Назови тех, кто платит этому бизнесу. `
      : `IMPORTANT: last time the buyers named were "${rivals.join('", "')}": businesses like this one (competitors), they do not buy from it. Name who pays this business. `
    : ''
  const parts = [`Business description:\n${brief.description.trim() || 'not given: work it out from the website text below'}`]
  if (brief.website) parts.push(`Website: ${brief.website}`)
  if (siteText) parts.push(`Text from the website:\n${siteText.slice(0, 2500)}`)
  if (brief.examples?.trim()) parts.push(`Known good clients:\n${brief.examples.trim()}`)
  parts.push(`Area to find buyers in: ${brief.area?.trim() || 'not given: pick the most likely area from the description'}`)
  if (brief.exclude?.trim()) parts.push(`Leave out: ${brief.exclude.trim()}`)
  return {
    system:
      lang +
      fix +
      'You are a sales research expert. From a business description you work out exactly who buys from this business, ' +
      'so that others can search the web for those buyers. Buyers may be businesses, organisations or private persons. ' +
      'Be concrete: "dental clinics with 3+ chairs", not "healthcare". ' +
      'offer: what this business sells, one short line. sellerWords: 3-8 short words or phrases that appear in the ' +
      'names or pages of businesses that SELL the same thing (competitors), e.g. for a uniform maker "uniform supplier", ' +
      '"workwear", "uniforms": words only such sellers use, never words of the buyers\' own field. ' +
      'sellerKinds: 2-5 names that businesses of the SAME kind as this one go by (for a beauty salon: "beauty salon", ' +
      '"nail studio", "spa"); they are competitors and are never buyers. ' +
      'segments and roles describe BUYERS only, never sellers and never businesses like this one. When this business ' +
      'serves private people (a salon, a handyman, a tutor, a clinic, a shop), the buyers are those people (buyerKind ' +
      'person or both); as organisations list only those whose OWN customers need this service at the same moment ' +
      'and who would send them on, matched to this trade: home repairs → property managers, homeowners\' associations, ' +
      'estate agents, landlords, furniture and kitchen shops; beauty → bridal salons, photo studios, hairdressers or ' +
      'gyms without that service; tutoring → schools, kindergartens, children\'s centres; cakes and catering → party ' +
      'organisers, cafes without their own desserts; car repair → used-car dealers, insurers; pet care → vets, pet ' +
      'shops. Never builders, developers or manufacturers, and never employers\' HR, unless they hire this very ' +
      'service themselves. Never describe buyers ' +
      'by age, sex or income ("women 25-55", "high-income men"): nobody can be searched for that way; describe private ' +
      'buyers by the need they post about ("people looking for a manicurist in Kazan"). ' +
      'roles: job titles of the people who decide to buy, as they write them on LinkedIn ("retirement plan advisor", ' +
      '"practice owner", "office manager"), never groups or descriptions. ' +
      'areas: PLACES only (cities, regions or countries where the buyers are), never industries or markets; when the ' +
      'business sells across a whole country or online, give that country. ' +
      'keywords: the words buyers use for their need or problem; triggers: moments or problems that make a buyer look ' +
      'for this now, in the buyer\'s words ("opening a second office", "losing clients to bigger firms"). Never put the ' +
      'business\'s own name or product names in segments, roles, keywords or triggers. ' +
      'buyerKind: person when private people buy for themselves or their home (homeowners, parents, patients, ' +
      'tourists, consumers); business when companies or organisations buy; both when both do. ' +
      SAME_LANGUAGE,
    user: parts.join('\n\n'),
    schema: obj({
      offer: str,
      sellerWords: strs(8),
      sellerKinds: strs(5),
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
    system: profile.buyerKind === 'person' ? PERSON_ANGLES : BUSINESS_ANGLES,
    user: parts.join('\n\n'),
    schema: obj({
      queries: {
        type: 'array',
        maxItems: count,
        items: obj({ text: str, angle: { type: 'string', enum: ['segment', 'role', 'linkedin', 'directory', 'trigger', 'forum', 'group', 'lookalike', 'other'] } }),
      },
    }),
    maxTokens: 60 + count * 30,
  }
}

/** Private buyers do not publish contact pages: they show up where people ask and complain in public. */
const PERSON_ANGLES =
  'You plan web searches that find PRIVATE PEOPLE who need what we sell, in places where they write in public: ' +
  'forum threads, reddit, Q&A sites, local community boards, classifieds, review replies. Each search is short ' +
  '(3-8 words) and names the place by its town name. Write it the way such a person writes: asking for a ' +
  'recommendation ("recommend solar installer Austin reddit"), describing the problem ("electric bill too high ' +
  'Austin forum"), asking if it is worth it ("are solar panels worth it Austin"), or a buying moment ("just bought ' +
  'a house Austin reddit"). Add reddit, forum or similar to most searches. About one search in four looks for ' +
  'GROUPS where such people gather, to post in: local subreddits, Facebook groups, neighbourhood forums, Telegram ' +
  'or VK chats, meetups ("Austin homeowners facebook group", "Round Rock neighbors group"). No company lists, no ' +
  '"best of" lists, no LinkedIn. Every search must be clearly different from the others.'

const BUSINESS_ANGLES =
      'You plan web searches that find the BUYERS themselves (not sellers) and their contact details. Each search is ' +
      'short (3-8 words), like a person types into a search engine, in the language people use in that area. ' +
      'NEVER put our product or service words in a search: those find competitors. Search for the buyers: their kind, ' +
      'their place and signs that they need us now. Example for a uniform maker selling to restaurants: good ' +
      '"new restaurant opening Denver 2026", "hotel general manager Denver site:linkedin.com/in"; bad "restaurant ' +
      'uniforms Denver" (finds uniform sellers). Mix angles: ' +
      'segment + place; job title + place with site:linkedin.com/in; directories, associations, member lists, ' +
      'trade show exhibitors, ratings and "top 10" lists; buying moments (opening, hiring, moving, new rules, tenders); ' +
      'forums and posts where people ask for this kind of product; lookalikes of good buyers; GROUPS where buyers ' +
      'gather, to post in (about one search in five): associations, LinkedIn and Facebook groups, subreddits, ' +
      'Telegram chats, professional forums, meetups ("restaurant owners Denver facebook group", "Colorado ' +
      'restaurant association members"). ' +
      'For private persons search where they show the need: forums, local groups, classifieds, reviews. Only in ' +
      'these forum searches the need may be named the way a person asks for it, e.g. "recommend solar installer ' +
      'Austin reddit", "looking for a plumber Denver forum". ' +
      'Every search must be clearly different from the others.'

/** The buyer types a result can match, numbered from 1 (0 = none): segments, and kinds of people when persons buy. */
export function buyerOptions(profile: Profile): string[] {
  const opts = [...profile.segments]
  if (profile.buyerKind !== 'business') opts.push(...profile.roles)
  return opts.slice(0, 12)
}

function optionLines(profile: Profile): string {
  return buyerOptions(profile).map((o, i) => `${i + 1}. ${o}`).join('\n') + '\n0. none of these'
}

/**
 * Small models judge "is this a buyer?" badly (a barbecue restaurant was "not a customer for uniforms"), but
 * answer "which of these types is it?" well. So the model only matches a type; the score is worked out in code.
 */
export function triagePrompt(profile: Profile, hits: Hit[]): Prompt {
  const lines = hits.map((h, i) => `${i}. ${h.title}\n   ${h.url}\n   ${h.snippet.slice(0, 220)}`)
  const n = hits.length
  const m = buyerOptions(profile).length
  return {
    system:
      'For each web search result, in order, answer two things.\n' +
      'kind: business = the own site or profile of ONE business or organisation; person = ONE person, also a ' +
      'forum post, question, review or ad written by one private person; ' +
      'noise = anything else (articles about many, shops, encyclopedias, unrelated).\n' +
      'type: the number of the type below that the business or person IS (0 if none). A business that sells ' +
      `"${profile.offer}" is a competitor: type 0.\n\nTypes:\n${optionLines(profile)}`,
    user: `Results:\n${lines.join('\n')}`,
    schema: obj({
      kinds: { type: 'array', minItems: n, maxItems: n, items: { type: 'string', enum: ['business', 'person', 'noise'] } },
      types: { type: 'array', minItems: n, maxItems: n, items: { type: 'integer', minimum: 0, maximum: m } },
    }),
    maxTokens: 40 + n * 12,
  }
}

export function leadPrompt(profile: Profile, url: string, text: string, kindHint: string): Prompt {
  const m = buyerOptions(profile).length
  return {
    system:
      'You read one web page and describe who it belongs to.\n' +
      'type: the number of the type below that this business or person IS (0 if none of them).\n' +
      `competitor: true only if they sell "${profile.offer}" or the same kind of thing.\n` +
      'single: true if the page is about ONE business, organisation or person; false for lists, directories, news ' +
      'about many, shops selling many brands.\n' +
      'name: their own name exactly as written on the page. what: what they are, a few words. location: their town.\n' +
      'people: named owners, directors, managers or buyers with their role, only if written on the page (max 5).\n' +
      'whyNow: a recent event (opening, new location, growth, hiring, renovation, award) or empty.\n' +
      'asker: if the page is a forum post, question, review or ad where a private person says they need, want or ' +
      `are looking for what we sell ("${profile.offer}") or are in a buying moment, their name or user name exactly ` +
      'as shown; otherwise empty. need: their own words about it, short, or empty.\n' +
      'Never invent names or facts. ' +
      SAME_LANGUAGE +
      `\n\nTypes:\n${optionLines(profile)}`,
    user: `Page (${kindHint}): ${url}\n${text}`,
    schema: obj({
      type: { type: 'integer', minimum: 0, maximum: m },
      competitor: { type: 'boolean' },
      single: { type: 'boolean' },
      kind: { type: 'string', enum: ['business', 'person'] },
      name: str,
      what: str,
      location: str,
      people: { type: 'array', maxItems: 5, items: obj({ name: str, role: str }) },
      whyNow: str,
      asker: str,
      need: str,
    }),
    maxTokens: 320,
  }
}

/** Groups and communities by title and snippet: are their MEMBERS our buyers? The score is worked out in code. */
export function groupTriagePrompt(profile: Profile, hits: Hit[]): Prompt {
  const lines = hits.map((h, i) => `${i}. ${h.title}\n   ${h.url}\n   ${h.snippet.slice(0, 220)}`)
  const n = hits.length
  const m = buyerOptions(profile).length
  return {
    system:
      'Each item below is a group, community, forum or channel. For each, in order, give the number of the type ' +
      'below that most of its MEMBERS are (0 if none, if it is about something unrelated, or if its members mostly ' +
      `sell "${profile.offer}" themselves).\n\nTypes:\n${optionLines(profile)}`,
    user: `Groups:\n${lines.join('\n')}`,
    schema: obj({ types: { type: 'array', minItems: n, maxItems: n, items: { type: 'integer', minimum: 0, maximum: m } } }),
    maxTokens: 20 + n * 6,
  }
}

/** Forum threads by title and snippet: does the writer want what we sell, think about it, or have its problem? */
export function postTriagePrompt(profile: Profile, hits: Hit[]): Prompt {
  const lines = hits.map((h, i) => `${i}. ${h.title}\n   ${h.snippet.slice(0, 260)}`)
  const n = hits.length
  return {
    system:
      `We sell: ${profile.offer}. Buyers: ${profile.summary}\n` +
      'For each forum thread or post below, in order, say what its writer shows: asks = asks for a seller, a ' +
      'recommendation or a quote for what we sell; considering = thinks about buying it or asks if it is worth it; ' +
      'problem = has the problem it solves (as a private person); no = anything else (other products, sellers ' +
      'advertising, news, off topic).',
    user: `Threads:\n${lines.join('\n')}`,
    schema: obj({
      intents: { type: 'array', minItems: n, maxItems: n, items: { type: 'string', enum: ['asks', 'considering', 'problem', 'no'] } },
    }),
    maxTokens: 30 + n * 8,
  }
}

/** A forum thread, Q&A page or review page: the private people on it who need what we sell. */
export function postsPrompt(profile: Profile, url: string, text: string): Prompt {
  return {
    system:
      `We sell: ${profile.offer}. This page is a forum thread, question, review or ad. List the private people on ` +
      'it who say they need, want, are looking for or are considering what we sell, or who describe the problem it ' +
      'solves (for example a high bill, a broken one, a move, a new home). intent: asks (asks for a seller, ' +
      'recommendation or quote), considering, or problem. name: their name or user name exactly as ' +
      'written on the page. words: what they said about it, short, in their words. place: their town if written. ' +
      'Leave out sellers, installers, companies and people who only give advice. At most 6. Never invent people. ' +
      'Empty list if nobody fits.',
    user: `Page: ${url}\n${text}`,
    schema: obj({
      people: { type: 'array', maxItems: 6, items: obj({ name: str, words: str, place: str, intent: { type: 'string', enum: ['asks', 'considering', 'problem'] } }) },
    }),
    maxTokens: 420,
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
// "Restaurants (full-service and casual dining)" -> "Restaurants": searches stay short; "401(k)" keeps its "(k)"
/** The first part of a list-like value; "б/у", "w/o", "24/7" are one word (it4: "б/у велосипеды" was searched as "б"). */
const short = (s: string) =>
  s
    .replace(/\s*\([^)]{4,}\)/g, '')
    .replace(/(?<![\p{L}\d])([\p{L}\d]{1,2})\/([\p{L}\d]{1,2})(?![\p{L}\d])/gu, '$1\u2044$2')
    .split(/[/,;]/)[0]
    .replace(/\u2044/g, '/')
    .replace(/\s+/g, ' ')
    .trim()

/** What private buyers type when they ask in public: their need in their words, never the seller's product name. */
function needOf(profile: Profile, town: string): string {
  return short(profile.keywords[0] ?? profile.segments[0] ?? profile.offer)
    .split(' ')
    .filter((w) => !town || !town.includes(w.toLowerCase()))
    .join(' ')
}

/** A Russian buyer profile: people ask in Russian, on VK and forums, not on reddit (12-23 test). */
const russian = (p: Profile) => /[А-Яа-яЁё]/.test([...p.segments, ...p.keywords, p.offer].join(' '))

/** How private people ask in public, in the profile's language. */
function asks(ru: boolean, need: string, town: string): string[] {
  return ru
    ? [`посоветуйте ${need} ${town}`, `ищу ${need} ${town} отзывы`, `${need} ${town} форум`]
    : [`recommend ${need} ${town} reddit`, `looking for ${need} ${town} forum`, `${need} worth it ${town}`]
}

export function seedQueries(profile: Profile, brief: Brief): Array<{ text: string; angle: string }> {
  const ru = russian(profile)
  // private people are found where they ask (the forum searches below), not by searching for the segment itself
  profile = { ...profile, segments: profile.segments.filter((s) => !peopleSegment(s)).map(short), roles: profile.roles.map(short) }
  // a whole country is searched through its biggest cities (searchPlaces), the first three now, the rest later
  const places = searchPlaces(profile, brief)
  const areas = places.length ? places.slice(0, 3) : ['']
  const out: Array<{ text: string; angle: string }> = []
  for (const area of profile.buyerKind === 'person' ? [] : areas.slice(0, 3)) {
    for (const seg of profile.segments.slice(0, 3)) out.push({ text: `${seg} ${area}`.trim(), angle: 'segment' })
    if (profile.buyerKind !== 'person') {
      for (const role of profile.roles.slice(0, 2)) {
        out.push({ text: `site:linkedin.com/in "${role}" ${area}`.trim(), angle: 'linkedin' })
      }
    }
  }
  // private buyers ask in public: "anyone recommend ...", "looking for ..." on forums
  if (profile.buyerKind !== 'business') {
    const town = areas[0].split(',')[0].trim().toLowerCase()
    const need = needOf(profile, town)
    for (const area of areas.slice(0, 2)) {
      const t = area.split(',')[0].trim()
      for (const q of asks(ru, need, t)) out.push({ text: q.replace(/\s+/g, ' ').trim(), angle: 'forum' })
      for (const tr of profile.triggers.slice(0, 2)) out.push({ text: `${short(tr)} ${t} ${ru ? 'форум' : 'reddit'}`.trim(), angle: 'forum' })
    }
  }
  // a local service for private people: the town's and district's own community groups, where its clients gather and
  // can be written to (ru14: a home manicurist in Kirovsky district got event agencies; a top agent names these groups)
  if (servesPrivatePeople(profile) || profile.buyerKind === 'person') {
    // "Мотовилиха, Пермь": the town is the part that is not the district (it10 12-25)
    const district = districtOf(brief.description, areas[0])
    const town = townOf(areas[0], district)
    for (const text of communityQueries(ru, town, district, childAudience(brief.description))) out.push({ text, angle: 'group' })
  }
  // groups where buyers gather, to post in
  for (const area of areas.slice(0, 1)) {
    const t = area.split(',')[0].trim()
    if (profile.buyerKind !== 'business') {
      // a local service's own name with "вконтакте" finds its rivals' groups (ru14: "ремонт смесителя Воронеж
      // вконтакте" -> another plumber's group at fit 85): its clients are in the community groups above
      if (ru && !servesPrivatePeople(profile)) out.push({ text: `${needOf(profile, t.toLowerCase())} ${t} вконтакте`.trim(), angle: 'group' })
      else if (!ru) out.push({ text: `${t} reddit`.trim(), angle: 'group' })
      // a partner's job title + "группа" finds no buyers (it4: "завуч Ростов-на-Дону группа", 0 of 2 kept)
      if (!servesPrivatePeople(profile)) for (const r of profile.roles.slice(0, 1)) out.push({ text: `${r} ${t} ${ru ? 'группа' : 'facebook group'}`.trim(), angle: 'group' })
    }
    // trade associations gather firms, not a local service's clients or partners (it4: "клиенты association
    // Ростов-на-Дону" for a tutor read associum.ru and Rostov's chamber of commerce members, 0 names)
    if (profile.buyerKind !== 'person' && !servesPrivatePeople(profile)) {
      for (const seg of profile.segments.slice(0, 2)) out.push({ text: `${seg} association ${t}`.trim(), angle: 'group' })
      for (const r of profile.roles.slice(0, 1)) out.push({ text: `${r} group ${t}`.trim(), angle: 'group' })
    }
  }
  for (const ex of (brief.examples ?? '').split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 3)) {
    out.push({ text: `${ex} competitors`, angle: 'lookalike' })
  }
  // a local service for private people: its community groups and the people asking, then the partners who send
  // clients (one town), never LinkedIn job titles. With site windows a run makes only a few searches, so the first
  // ones decide it (it2 12-24: a handyman's run began with "застройщики Воронеж"). Two groups, then an ask: in it3 a
  // manicurist's 25 minutes went on asks that all found salon directories (its rivals), and the district groups,
  // where its clients are and can be written to, never ran.
  if (servesPrivatePeople(profile) || profile.buyerKind === 'person') {
    const town = areas[0].split(',')[0].trim()
    const kept = out.filter((q) => q.angle !== 'linkedin' && (q.angle !== 'segment' || !town || q.text.endsWith(town) || q.text.includes(`${town},`)))
    const groups = kept.filter((q) => q.angle === 'group')
    const asks = kept.filter((q) => q.angle === 'forum')
    const mixed: typeof out = []
    while (groups.length || asks.length) {
      mixed.push(...groups.splice(0, 2))
      mixed.push(...asks.splice(0, 1))
    }
    const rank: Record<string, number> = { segment: 0, lookalike: 1 }
    const rest = kept
      .filter((q) => q.angle !== 'group' && q.angle !== 'forum')
      .map((q, i) => ({ q, i }))
      .sort((a, b) => (rank[a.q.angle] ?? 2) - (rank[b.q.angle] ?? 2) || a.i - b.i)
      .map((x) => x.q)
    return [...mixed, ...rest]
  }
  return out
}

/**
 * The next places of a long search, the same angles as the first searches: buyer types and LinkedIn job titles
 * for businesses, people asking in public for private buyers. Deterministic, so ten hours never run dry.
 */
export function placeQueries(profile: Profile, places: string[]): Array<{ text: string; angle: string }> {
  const ru = russian(profile)
  profile = { ...profile, segments: profile.segments.filter((s) => !peopleSegment(s)).map(short), roles: profile.roles.map(short) }
  const out: Array<{ text: string; angle: string }> = []
  for (const place of places) {
    if (profile.buyerKind !== 'person') {
      for (const seg of profile.segments.slice(0, 3)) out.push({ text: `${seg} ${place}`, angle: 'segment' })
      for (const role of profile.roles.slice(0, 1)) out.push({ text: `site:linkedin.com/in "${role}" ${place}`, angle: 'linkedin' })
    }
    if (profile.buyerKind !== 'business') {
      const town = place.split(',')[0].trim()
      out.push({ text: asks(ru, needOf(profile, town.toLowerCase()), town)[0].replace(/\s+/g, ' ').trim(), angle: 'forum' })
    }
  }
  return out
}
