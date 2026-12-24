import type { Prompt } from '../agents/leads/prompts'
import { contactsIn } from '../agents/leads/contacts'
import type { Contact } from '../agents/leads/types'
import { withSite, type BrowseDeps } from './engine'
import { listingsExtract, toListings } from './recipes/shops'
import type { Shop } from './recipes/shops.data'
import type { Listing, SnapField, SnapLink, Snapshot } from './types'

/**
 * Any site without a recipe: its own search box is found and used, the results are read like a shop's; its
 * contacts page is found and the phones, e-mails, messengers, address and contact form are read; its reviews page
 * is found. Code does the work; the small local model only picks one of a few candidates (a short JSON answer)
 * when code cannot tell. No free browsing loop.
 */

export type Choose = (p: Prompt) => Promise<unknown>

const SEARCH_WORDS = /search|query|поиск|найти|искать|suche|szukaj|recherche|keyword|^q$|^s$|^text$|^term$/i

/** The search box among a page's fields: by type, name, label and placeholder. */
export function searchFields(fields: SnapField[]): SnapField[] {
  return fields
    .filter((f) => f.tag === 'input' && /^(search|text|)$/.test(f.type))
    .map((f) => ({ f, score: (f.type === 'search' ? 3 : 0) + (SEARCH_WORDS.test(f.name) ? 2 : 0) + (SEARCH_WORDS.test(f.label) ? 2 : 0) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.f)
}

/** One choice among a few candidates (the small model), else the first. */
async function pick<T extends { id: number }>(choose: Choose | undefined, what: string, list: T[], label: (x: T) => string): Promise<T | undefined> {
  if (list.length <= 1 || !choose) return list[0]
  try {
    const a = (await choose({
      system: `You pick ${what} on a web page. Answer with the number of the best candidate.`,
      user: list.map((x, i) => `${i + 1}. ${label(x).slice(0, 120)}`).join('\n'),
      schema: { type: 'object', properties: { n: { type: 'integer', minimum: 1, maximum: list.length } }, required: ['n'], additionalProperties: false },
      maxTokens: 20,
      temperature: 0,
    })) as { n?: number }
    return list[(a.n ?? 1) - 1] ?? list[0]
  } catch {
    return list[0]
  }
}

/** Uses a site's own search box: types the words (shown to the person), presses Enter, reads the results. */
export async function siteSearch(deps: BrowseDeps, siteUrl: string, words: string, choose?: Choose): Promise<{ url: string; listings: Listing[]; note?: string }> {
  const host = new URL(siteUrl).hostname.replace(/^www\./, '')
  return withSite(deps, siteUrl, {}, async (w) => {
    const snap = await w.snapshot({ maxText: 500, maxLinks: 20 })
    const box = await pick(choose, 'the site search box', searchFields(snap.fields), (f) => `${f.name} ${f.label}`)
    if (!box) {
      deps.trace.add('note', 'no search box on the page', host, siteUrl)
      return { url: siteUrl, listings: [], note: 'no search box' }
    }
    deps.trace.sent(host, words, siteUrl)
    const r = await w.act({ kind: 'type', id: box.id, value: words, enter: true }, 20_000)
    if (!r.ok) return { url: siteUrl, listings: [], note: r.error }
    const url = await w.url()
    const page = await w.extract(listingsExtract)
    const shop: Shop = { id: host, name: host, host, country: 'EU', kind: 'new', currency: '', live: 'untested', search: () => url }
    const listings = toListings(page.items, shop)
    deps.trace.add('checked', `${listings.length} results`, host, url)
    return { url, listings }
  })
}

export const CONTACT_LINK = /контакт|contact|kontakt|impressum|о нас|о компании|about|связаться|обратная связь|feedback|где купить/i
export const REVIEW_LINK = /отзыв|review|bewertung|opinie|avis|testimonial/i

export type SiteContacts = {
  site: string
  page: string
  contacts: Contact[]
  address?: string
  /** A page with a form to write to them (when there is no public e-mail, or as well). */
  form?: string
  reviews?: string
}

const SOCIAL_HOST = /^https?:\/\/([a-z0-9-]+\.)*(t\.me|telegram\.me|wa\.me|whatsapp\.com|viber\.com|vk\.com|instagram\.com|facebook\.com|linkedin\.com|ok\.ru|youtube\.com|x\.com|twitter\.com|tiktok\.com)\//i

/**
 * Phones, e-mails, messengers and social pages from what a page shows: its text, and of its links only the tel:,
 * mailto: and messenger ones (product numbers in other addresses are not phones). The site's own tel: links first.
 */
export function contactsOnPage(snap: Pick<Snapshot, 'text' | 'links'>, source: string): Contact[] {
  const safe = (h: string) => {
    try {
      return decodeURIComponent(h)
    } catch {
      return h
    }
  }
  const tel = snap.links.filter((l) => /^tel:/i.test(l.href)).map((l) => `tel:${safe(l.href.slice(4)).replace(/\s+/g, '')}`)
  const other = snap.links.filter((l) => /^mailto:/i.test(l.href) || SOCIAL_HOST.test(l.href)).map((l) => safe(l.href.replace(/^mailto:/i, ' ')))
  const seen = new Set<string>()
  return contactsIn(`${tel.join('\n')}\n${other.join('\n')}\n${snap.text}`, source, 'page').filter((c) => {
    const digits = c.value.replace(/\D/g, '')
    // a phone has 9 to 13 digits ("+375 29 302-10-21", "8 (017) 302-10-21"); the same number written twice counts once
    if (c.type === 'phone' && (digits.length < 9 || digits.length > 13)) return false
    const k = c.type === 'phone' ? `phone:${digits.slice(-9)}` : `${c.type}:${c.value.replace(/\s+/g, '').toLowerCase()}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/** A street address in the page text (Russian, Belarusian, English, German forms). */
export function addressIn(text: string): string | undefined {
  const m = /(?:г\.\s*[А-ЯЁ][а-яё-]+,\s*)?(?<!\p{L})(?:ул\.|улица(?!\p{L})|пр-т|проспект(?!\p{L})|пер\.|переулок(?!\p{L})|бул\.|бульвар(?!\p{L})|пл\.|площадь(?!\p{L})|тракт(?!\p{L})|ш\.)\s*[^\n,]{2,40},?\s*(?:д\.\s*)?\d+[а-яА-Я]?(?:[,/ ]\s*(?:корп\.|к\.|оф\.|офис|кв\.)\s*\d+)?|\d+\s+[A-Z][\w ]{2,30}\s(?:Street|St\.|Avenue|Ave\.|Road|Rd\.|Boulevard|Blvd\.)|[A-ZÄÖÜ][\wäöüß-]+(?:straße|strasse|weg|platz|allee)\s+\d+\w?/u.exec(text)
  return m?.[0].replace(/\s+/g, ' ').trim()
}

export const pickLinks = (links: SnapLink[], re: RegExp, host: string) =>
  links.filter((l) => (re.test(l.text) || re.test(l.href)) && /^https?:/.test(l.href) && new URL(l.href).hostname.replace(/^www\./, '').endsWith(host))

/** Finds a site's contacts page and reads how to reach them; notes its reviews page. */
export async function siteContacts(deps: BrowseDeps, siteUrl: string, choose?: Choose): Promise<SiteContacts> {
  const host = new URL(siteUrl).hostname.replace(/^www\./, '')
  const home = await withSite(deps, siteUrl, {}, (w) => w.snapshot({ maxText: 4000, maxLinks: 300 }))
  const out: SiteContacts = { site: host, page: siteUrl, contacts: contactsOnPage(home, siteUrl), address: addressIn(home.text) }
  out.reviews = pickLinks(home.links, REVIEW_LINK, host)[0]?.href
  const link = await pick(choose, 'the link to the contacts page', pickLinks(home.links, CONTACT_LINK, host).slice(0, 6), (l) => `${l.text} ${l.href}`)
  if (link && link.href !== siteUrl) {
    try {
      const page = await withSite(deps, link.href, {}, (w) => w.snapshot({ maxText: 6000, maxLinks: 200 }))
      out.page = link.href
      for (const c of contactsOnPage(page, link.href)) if (!out.contacts.some((x) => x.type === c.type && x.value === c.value)) out.contacts.push(c)
      out.address = addressIn(page.text) ?? out.address
      const hasForm = page.fields.some((f) => f.tag === 'textarea') && page.fields.some((f) => /mail|phone|tel|телефон|почт/i.test(`${f.type} ${f.name} ${f.label}`))
      if (hasForm) out.form = link.href
      deps.trace.add('checked', `contacts page: ${out.contacts.length} contacts${out.form ? ', a contact form' : ''}`, host, link.href)
    } catch (e) {
      deps.trace.add('note', `contacts page not read (${String((e as Error)?.message ?? e).slice(0, 80)})`, host, link.href)
    }
  }
  return out
}

const LABEL: Record<string, [string, string]> = {
  phone: ['Телефон', 'Phone'],
  email: ['Почта', 'E-mail'],
  telegram: ['Telegram', 'Telegram'],
  whatsapp: ['WhatsApp', 'WhatsApp'],
  viber: ['Viber', 'Viber'],
  vk: ['ВКонтакте', 'VK'],
  instagram: ['Instagram', 'Instagram'],
  facebook: ['Facebook', 'Facebook'],
  linkedin: ['LinkedIn', 'LinkedIn'],
}

/** The answer for "contacts of <site>": every contact as the site shows it, the page it is on, the form, the reviews. */
export function contactsAnswer(r: SiteContacts, lang: 'en' | 'ru'): string {
  const ru = lang === 'ru'
  const lines = [ru ? `**${r.site}** — контакты со страницы [${r.page}](${r.page}):` : `**${r.site}** — contacts from [${r.page}](${r.page}):`]
  const order = ['phone', 'email', 'telegram', 'whatsapp', 'viber']
  const list = [...r.contacts].sort((a, b) => (order.indexOf(a.type) + 1 || 99) - (order.indexOf(b.type) + 1 || 99))
  const phones = list.filter((c) => c.type === 'phone')
  // the site's own addresses first (an airline's page also lists its agents abroad)
  const own = (c: Contact) => Number(!c.value.toLowerCase().endsWith(`@${r.site}`))
  const emails = list.filter((c) => c.type === 'email').sort((a, b) => own(a) - own(b))
  const rest = list.filter((c) => c.type !== 'phone' && c.type !== 'email')
  for (const c of [...phones.slice(0, 6), ...emails.slice(0, 6), ...rest.slice(0, 6)]) lines.push(`- ${(LABEL[c.type] ?? [c.type, c.type])[ru ? 0 : 1]}: ${c.value}`)
  const more = Math.max(0, phones.length - 6) + Math.max(0, emails.length - 6)
  if (more) lines.push(ru ? `- и ещё ${more} телефонов и адресов почты на странице` : `- and ${more} more phones and e-mails on the page`)
  if (r.address) lines.push(`- ${ru ? 'Адрес' : 'Address'}: ${r.address}`)
  if (r.form) lines.push(`- ${ru ? 'Форма для сообщения' : 'Contact form'}: [${r.form}](${r.form})`)
  if (r.reviews) lines.push(`- ${ru ? 'Отзывы' : 'Reviews'}: [${r.reviews}](${r.reviews})`)
  if (!list.length && !r.address && !r.form) lines.push(ru ? 'На сайте не нашёл ни телефона, ни почты, ни формы для сообщения.' : 'The site shows no phone, e-mail or contact form.')
  return lines.join('\n')
}
