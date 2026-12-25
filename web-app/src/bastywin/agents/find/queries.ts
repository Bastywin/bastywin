import type { Profile } from '../leads/types'

/**
 * Which searches are worth making.
 *
 * Why (owner's ticket task, 12-24: 84 searches in 2 hours, 1 result): the small model's rounds wrote the same search
 * again and again with one word changed ("flight Dubrovnik Tivat December 26-30 deals", "... cheap", "... comparison",
 * "... aggregator") and searched for the tools instead of the thing ("flight comparison sites", "flight search engine
 * comparison", "flight booking forums advice"). A top agent never repeats a search in other words, and when it wants
 * offers it searches for the offers, not for sites about sites.
 */

/** Words that change nothing about what a search finds. */
const FILLER = new Set(
  (
    'a an the of for in on at to and or with best top cheap cheapest low cost budget deal deals offer offers ' +
    'option options price prices specific last minute compare comparison aggregator find search online now today ' +
    'info information list buy book booking sale available good great new latest 2026 2027 ' +
    'дешево дешевые дешевый недорого лучшие лучший цены цена купить найти онлайн сейчас список варианты вариант ' +
    'акции акция скидки скидка выгодно выгодные недорогие'
  ).split(' ')
)
const stem = (w: string) => w.toLowerCase().replace(/ё/g, 'е').slice(0, 5)

/** A search as the set of words that decide what it finds ("flight Dubrovnik Tivat December 26-30 deals" = "... cheap"). */
export function queryKey(text: string): string {
  const ws = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}-]+/u)
    .filter((w) => w && !FILLER.has(w))
    .map(stem)
  return [...new Set(ws)].sort().join(' ')
}

/** Searches for the tools, not the thing: comparison or review sites, search engines, forums asking for advice. */
const META =
  /\b(?:comparison|review|booking|search|travel|aggregator)\s+(?:sites?|engines?|platforms?|websites?|apps?)\b|\bsearch engines?\b|\b(?:forums?|reddit)\b.*\b(?:advice|recommendations?|tips)\b|\b(?:advice|tips)\b.*\bforums?\b|сайты?\s+(?:сравнения|отзывов|бронирования)|агрегатор\p{L}*\s+(?:сайт|билет)/iu

/**
 * A search not worth making for this plan: for offers (a ticket, a used car, a dishwasher), one that looks for sites
 * about sites; for a trip with alternative starts, one that writes two starts side by side as if one were the end.
 */
export function uselessQuery(text: string, p: Profile): string | undefined {
  if (p.resultKind === 'offer' && META.test(text)) return 'searches for sites, not offers'
  const from = p.checks?.trip?.from ?? []
  if (from.length > 1) {
    const low = text.toLowerCase()
    const at = from.map((f) => low.indexOf(stem(f))).filter((i) => i >= 0)
    if (at.length > 1 && !/\b(?:from|to|or)\b|(?:^|\s)(?:из|в|или)\s/.test(low)) return 'two starts as one route'
  }
  return undefined
}

/** Where to look, not what: a search that only swaps these is the same search on another board. */
const PLATFORM = new Set(
  (
    'reddit forum forums group groups community communities discussion classifieds telegram facebook nextdoor vk ' +
    'вконтакте форум форумы группа группы сообщество сообщества обсуждение обсуждения телеграм телеграмм чат чаты ' +
    'объявления отзывы reviews'
  )
    .split(' ')
    .map(stem)
)

/**
 * The topic of a search without the board it names ("ремонт сантехники Воронеж reddit / group / classifieds /
 * группы / сообщество" is one topic): a topic is searched on two boards at most (ru14: 81 searches, most such swaps).
 */
export function topicKey(text: string): string {
  return queryKey(text)
    .split(' ')
    .filter((w) => w && !PLATFORM.has(w))
    .join(' ')
}

/** A bot check's or a block page's words ("DDoS-Guard", "Just a moment...", "Attention Required! | Cloudflare"). */
const BOT_PAGE = /ddos-guard|just a moment|attention required|access denied|доступ (?:запрещ|огранич)|captcha|капча|cloudflare|are you (?:a )?(?:robot|human)|verify you are human|security (?:check|checkpoint)|vercel security|проверка браузера|you have been blocked/i
/** A search made of such words finds nothing (it2 12-24: "DDoS-Guard Samara" from a block page's title). */
export function botPageQuery(text: string): boolean {
  return BOT_PAGE.test(text)
}

const BLOCK_TITLE = /^\s*(?:ddos-guard|just a moment|attention required|access denied|доступ (?:запрещ|огранич)\S*|проверка браузера|вы не робот|are you (?:a )?(?:robot|human)|security check(?:point)?|vercel security checkpoint|captcha|капча|you have been blocked|403 forbidden|forbidden)(?![\p{L}])/iu

/**
 * A page that is a site's block or bot check, not the page asked for: by its title, or by its words when it has
 * little else (it4 12-24: every 2gis.ru page came back as "DDoS-Guard" and was read as a list of businesses, its
 * "names" looked up, one a Moscow atelier). Never read, and its site is not asked again in the run.
 */
const SIGN_IN = /^\s*(?:вход(?![\p{L}])|войти(?![\p{L}])|авторизац\p{L}*|log\s?in(?![\p{L}])|sign\s?in(?![\p{L}])|sign\s?up(?![\p{L}])|регистрац\p{L}*)/iu
export function blockPage(page: { title?: string; content?: string } | undefined): string | undefined {
  if (!page) return undefined
  const title = (page.title ?? '').trim()
  if (BLOCK_TITLE.test(title)) return title.slice(0, 40)
  const body = (page.content ?? '').replace(/\s+/g, ' ').trim()
  // a sign-in wall in place of the page (it8 12-25: six baza.drom.ru lists of Novosibirsk tyres came back as «Вход на
  // сайт или регистрация» and were read in silence); never signed in for the person
  if (SIGN_IN.test(title) && body.length < 3000) return `a sign-in page: ${title}`.slice(0, 60)
  if (body.length < 600 && BOT_PAGE.test(`${title} ${body}`)) return (BOT_PAGE.exec(`${title} ${body}`)?.[0] ?? 'a bot check').slice(0, 40)
  return undefined
}

