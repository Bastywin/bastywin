import type { Contact, ContactType } from './types'

/**
 * Contacts read from page text with plain patterns, before (and instead of) asking the model: e-mails, phones,
 * social profiles. Cheap, exact, and works the same on a weak computer.
 */

const EMAIL = /(?:mailto:)?([a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)*\.[a-z]{2,24})/gi
/** Obfuscated forms people use against spam: name [at] site [dot] com, name(at)site.com, имя собака site.ru */
// a plain "." takes no spaces around it: prose such as "start at once. It is" is no address (it12 12-27: off@once.it,
// fuss@all.he and year@university.his read from a Leeds agency's article, and a message was written to the first)
const EMAIL_OBFUSCATED =
  /([a-z0-9][a-z0-9._%+-]{0,63})\s*(?:\[at\]|\(at\)|\{at\}|\sat\s|\[собака\]|\(собака\)|\sсобака\s)\s*([a-z0-9-]{1,63}(?:(?:\s*(?:\[dot\]|\(dot\)|\{dot\})\s*|\sdot\s|\.)[a-z0-9-]{1,63})*(?:\s*(?:\[dot\]|\(dot\)|\{dot\})\s*|\sdot\s|\.)[a-z]{2,24})\b/gi
const PHONE = /(?:tel:|\+|\b00)?\(?\d[\d\s().-]{6,18}\d/g
const PHONE_CONTEXT = /(tel|phone|fon|телефон|тел|call|mobile|моб|whatsapp|позвон|ruf|téléphone|teléfono|\+)/i

const IGNORED_EMAIL_PARTS = [
  'example.com',
  'example.org',
  'domain.com',
  'email.com',
  'yourdomain',
  'sentry.io',
  'wixpress.com',
  'sentry-next',
  // a site builder's own mailbox in its pages' code and footers (it15 12-30 ru-bakery-messages: a Tula bridal salon's
  // letter went to team@tilda.cc)
  '@tilda.cc',
  '@tilda.ws',
  '@wix.com',
  '@squarespace.com',
  '@weebly.com',
  '@jimdo.com',
  '@shopify.com',
  '@nethouse.ru',
  '@taplink.cc',
  '@ukit.com',
  '@flexbe.com',
  '@lpgenerator.ru',
  '@readymag.com',
  // GoDaddy's site builder's placeholder (it15 12-30 en-handyman-messages: filler@godaddy.com for a Leeds letting firm)
  'filler@godaddy.com',
  '@godaddysites.com',
  '@2x',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  // sample addresses in forms and templates
  'jane.doe',
  'john.doe',
  'janedoe',
  'johndoe',
  'yourname',
  'your.name',
  'firstname',
  'first.last',
]

/** "you@", "name@", "e@gmail.com": placeholders, not a real person's mailbox. */
const PLACEHOLDER_LOCAL = /^(?:.|you|your|name|user|test|email|mail|someone|username)@/

const SOCIAL: Array<[ContactType, RegExp]> = [
  ['linkedin', /https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(?:in|company|school)\/[A-Za-z0-9_%.-]+\/?/gi],
  ['facebook', /https?:\/\/(?:www\.|m\.)?facebook\.com\/(?!sharer|share|dialog|plugins|tr\b|login)[A-Za-z0-9_.-]{3,}\/?/gi],
  ['instagram', /https?:\/\/(?:www\.)?instagram\.com\/(?!p\/|explore|accounts)[A-Za-z0-9_.]{2,}\/?/gi],
  ['x', /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/(?!intent|share|home|search|hashtag|i\/)[A-Za-z0-9_]{2,15}\/?/gi],
  ['telegram', /https?:\/\/(?:t\.me|telegram\.me)\/(?!share|joinchat\/?$)[A-Za-z0-9_+]{3,}\/?/gi],
  ['vk', /https?:\/\/(?:www\.|m\.)?vk\.com\/(?!share|away)[A-Za-z0-9_.]{2,}\/?/gi],
  ['whatsapp', /https?:\/\/(?:wa\.me|api\.whatsapp\.com\/send\?phone=)\+?\d{7,15}/gi],
  ['youtube', /https?:\/\/(?:www\.)?youtube\.com\/(?:@|c\/|channel\/|user\/)[A-Za-z0-9_.-]{2,}\/?/gi],
  ['tiktok', /https?:\/\/(?:www\.)?tiktok\.com\/@[A-Za-z0-9_.]{2,}\/?/gi],
]

export function emails(text: string): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(EMAIL)) out.add(m[1].toLowerCase().replace(/\.$/, ''))
  for (const m of text.matchAll(EMAIL_OBFUSCATED)) {
    const domain = m[2].replace(/\s*(?:\[dot\]|\(dot\)|\{dot\}|\sdot\s)\s*/gi, '.').replace(/\s+/g, '')
    out.add(`${m[1]}@${domain}`.toLowerCase())
  }
  return [...out].filter((e) => !IGNORED_EMAIL_PARTS.some((p) => e.includes(p)) && !/^\d+@/.test(e) && !PLACEHOLDER_LOCAL.test(e))
}

/** Phone numbers that stand next to a phone word or start with + / 00 / tel:, normalised to digits and +. */
// digits with the country code for countries whose numbers all have one length (or two)
const LENGTHS: Array<[string, number[]]> = [['+380', [12]], ['+375', [12]], ['+44', [11, 12]], ['+7', [11]], ['+1', [11]]]
function fullLength(number: string): boolean {
  if (!number.startsWith('+')) return true
  const n = number.replace(/\D/g, '').length
  const rule = LENGTHS.find(([code]) => number.startsWith(code))
  return !rule || rule[1].includes(n)
}

export function phones(text: string): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(PHONE)) {
    const raw = m[0]
    const at = m.index ?? 0
    const before = text.slice(Math.max(0, at - 30), at)
    const explicit = /^(tel:|\+|00)/.test(raw)
    if (!explicit && !PHONE_CONTEXT.test(before)) continue
    const digits = raw.replace(/^tel:/, '').replace(/[^\d+]/g, '')
    const n = digits.replace(/\D/g, '').length
    if (n < 7 || n > 15) continue
    // written without "+", a number longer than any national one (11 digits) is a document or account number, unless
    // it starts with a country code at that country's length (it12 12-27 Minsk: 3737695040925 and 021025061125 were a
    // social centre's "phones")
    if (!explicit && n > 11 && !LENGTHS.some(([code, lens]) => `+${digits}`.startsWith(code) && lens.includes(n))) continue
    // a directory shows a number cut short until one clicks "show" ("+7 950 911-83-..", it8 12-25: +795091183 was
    // written to): a country whose numbers have one length must have it, and a number followed by dots or xx is cut
    if (!fullLength(digits.startsWith('00') ? '+' + digits.slice(2) : digits)) continue
    if (/^[\s-]*(?:[.…*xхXХ]{2,}|…)/.test(text.slice(at + raw.length, at + raw.length + 4))) continue
    // dates, years and ranges look like numbers too
    if (/^(19|20)\d{2}[-.](19|20)?\d{2}/.test(raw.trim())) continue
    // a day, a month and a year: "08032025", "08.03.2025" (it14 12-30 ru-nails-clients: a firm's "phone" 08032025 next
    // to its real +7 846 number on an employer review page)
    if (!explicit && /^(?:0[1-9]|[12]\d|3[01])[.\-/\s]?(?:0[1-9]|1[0-2])[.\-/\s]?(?:19|20)\d{2}$/.test(raw.trim())) continue
    out.add(digits.startsWith('00') ? '+' + digits.slice(2) : digits)
  }
  return [...out]
}

export function socials(text: string): Array<{ type: ContactType; value: string }> {
  const out: Array<{ type: ContactType; value: string }> = []
  const seen = new Set<string>()
  for (const [type, re] of SOCIAL) {
    for (const m of text.matchAll(re)) {
      const value = m[0].replace(/[).,;]+$/, '').replace(/\/$/, '')
      const key = value.toLowerCase().replace(/^https?:\/\/(www\.|m\.|[a-z]{2}\.)?/, '')
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ type, value })
    }
  }
  return out
}

/** Every contact the patterns find in a page or snippet, with where it was seen. */
export function contactsIn(text: string, source: string, confidence: Contact['confidence']): Contact[] {
  return [
    ...emails(text)
      .filter((value) => !platformMail(value, source))
      .map((value) => ({ type: 'email' as const, value, source, confidence })),
    ...phones(text).map((value) => ({ type: 'phone' as const, value, source, confidence })),
    ...socials(text).map((s) => ({ ...s, source, confidence })),
  ]
}

// sites where people and firms have pages of their own: the site's mailboxes there are the site's, not theirs
const PLATFORMS =
  /(?:^|\.)(?:yandex\.[a-z]+|ya\.ru|google\.[a-z.]+|vk\.com|ok\.ru|mail\.ru|avito\.ru|profi\.ru|youdo\.com|2gis\.[a-z]+|zoon\.(?:ru|by)|kufar\.by|onliner\.by|repetit\.ru|facebook\.com|instagram\.com|t\.me|telegram\.org|wildberries\.ru|ozon\.ru|tripadvisor\.[a-z.]+|booking\.com|yell\.com|checkatrade\.com|bark\.com|taskrabbit\.[a-z.]+|gumtree\.com|craigslist\.org|ebay\.[a-z.]+|cian\.ru|domclick\.ru|hh\.ru|superjob\.ru|flamp\.ru|yell\.ru)$/i
/**
 * A mailbox of the platform a person's or firm's page is on (it13 12-27 Minsk maths tutors: a tutor's contact was
 * uslugi@support.yandex.ru, read off her Yandex Uslugi page): the page is on such a site and the mailbox is that
 * site's.
 */
export function platformMail(email: string, pageUrl: string): boolean {
  const host = domainOf(pageUrl)
  const md = email.split('@')[1]?.toLowerCase() ?? ''
  if (!host || !md || !PLATFORMS.test(host)) return false
  const reg = (h: string) => h.split('.').slice(-2).join('.')
  if (reg(md) !== reg(host)) return false
  // a person's own mailbox can be on it too (anna@yandex.ru on a Yandex page): a sub-domain or a service name only
  return md !== reg(md) || /^(?:support|help|helpdesk|feedback|info|hello|team|partners?|ads|reklama|uslugi|service|noreply|no-reply|robot)@/i.test(email)
}

/** Adds contacts that are not there yet (same type and value); a contact read on a page beats a snippet. */
export function mergeContacts(into: Contact[], more: Contact[]): Contact[] {
  const rank = { page: 0, snippet: 1, guess: 2 }
  const out = [...into]
  for (const c of more) {
    const i = out.findIndex((x) => x.type === c.type && x.value.toLowerCase() === c.value.toLowerCase())
    if (i < 0) out.push(c)
    else if (rank[c.confidence] < rank[out[i].confidence]) out[i] = { ...out[i], ...c, name: c.name ?? out[i].name, role: c.role ?? out[i].role }
  }
  return out
}

/** The site's own domain ("www." and ports left out), used to recognise the same business across pages. */
export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return ''
  }
}

/** E-mails on the business's own domain first: those reach the business, not its web designer. */
export function rankEmails(list: Contact[], domain: string): Contact[] {
  const own = (c: Contact) => (c.type === 'email' && domain && c.value.endsWith('@' + domain) ? 0 : 1)
  // a mailbox for job seekers or robots is the last one to write to (it8 12-25: a cleaning offer went to hr@abdev.ru)
  const aside = (c: Contact) => (c.type === 'email' && NOT_FOR_OFFERS.test(c.value) ? 2 : 0)
  return [...list].sort((a, b) => aside(a) - aside(b) || own(a) - own(b))
}
/** A mailbox one may send an offer to: not one for job seekers, robots or the press. */
export const forOffers = (c: Contact) => !(c.type === 'email' && NOT_FOR_OFFERS.test(c.value))
const NOT_FOR_OFFERS = /^(?:hr|jobs?|careers?|resumes?|cv|vacanc[a-z]*|rabota|kadry|personal|recruit[a-z]*|hiring|talents?|no-?reply|do-?not-?reply|mailer-daemon|postmaster|abuse|privacy|gdpr|dpo|legal|press|media)@/i
