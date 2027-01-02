import { Blocked, blockedLines, withSite, type BlockedSite, type BrowseDeps } from '../engine'
import type { Provider } from '../types'

/**
 * Tutors (and other private specialists) in Belarus and Russia from the catalogues people there use (owner 12-24:
 * "go into the websites, research, look at reviews if necessary, find contact forms"):
 * - minsk.repetitors.info (and brest., gomel., ...): listing cards with name, rating, reviews, prices per subject in
 *   Br, district; profile /repetitor/p/<id>/, reviews /repetitor/p/<id>/reviews/ with grades.
 * - profi-bel.by and profi.ru: the page carries its data as JSON (__NEXT_DATA__): providers (id, name, rating,
 *   reviewsCount, city, badges) inside reviews with grade, price, date and the service ordered.
 *
 * profi-bel.by's Minsk pages mix in Moscow online tutors (prices in ₽, ЕГЭ): only tutors of the person's own city
 * and exam are kept (Belarus: ЦТ/ЦЭ, BYN). Reviews are read; low grades are counted; one or two concrete facts
 * (scores, results) are quoted. Contact: these platforms show no phone; the person writes through the platform's
 * own "Связаться"/"Выбрать" button on the profile (said so, with the link).
 */

export const BY_CITIES: Record<string, { sub: string; ru: string }> = {
  minsk: { sub: 'minsk', ru: 'Минск' },
  brest: { sub: 'brest', ru: 'Брест' },
  gomel: { sub: 'gomel', ru: 'Гомель' },
  grodno: { sub: 'grodno', ru: 'Гродно' },
  vitebsk: { sub: 'vitebsk', ru: 'Витебск' },
  mogilev: { sub: 'mogilev', ru: 'Могилёв' },
}
export const RU_CITIES: Record<string, { host: string; ru: string }> = {
  msk: { host: 'profi.ru', ru: 'Москва' },
  spb: { host: 'spb.profi.ru', ru: 'Санкт-Петербург' },
  kazan: { host: 'kazan.profi.ru', ru: 'Казань' },
  ekb: { host: 'ekb.profi.ru', ru: 'Екатеринбург' },
  nsk: { host: 'nsk.profi.ru', ru: 'Новосибирск' },
  nnov: { host: 'nnov.profi.ru', ru: 'Нижний Новгород' },
}

const low = (s: string) => s.toLowerCase().replace(/ё/g, 'е')

/** The city key from what the person wrote ("в Минске", "Minsk", "Казани"). */
export function cityOf(text: string): { country: 'BY' | 'RU'; key: string } | undefined {
  const t = low(text)
  const by: Array<[RegExp, string]> = [
    [/минск|minsk/, 'minsk'],
    [/брест|brest/, 'brest'],
    [/гомел|gomel|homel/, 'gomel'],
    [/гродн|grodno|hrodna/, 'grodno'],
    [/витебск|vitebsk/, 'vitebsk'],
    [/могил[её]в|mogilev|mahilyow/, 'mogilev'],
  ]
  for (const [re, k] of by) if (re.test(t)) return { country: 'BY', key: k }
  const ru: Array<[RegExp, string]> = [
    // («Москвич» is a car)
    [/москв(?!ич)|moscow/, 'msk'],
    [/петербург|спб|saint petersburg|st\.? petersburg/, 'spb'],
    [/казан|kazan/, 'kazan'],
    [/екатеринбург|yekaterinburg/, 'ekb'],
    [/новосибирск|novosibirsk/, 'nsk'],
    [/нижн\w* новгород|nizhny/, 'nnov'],
  ]
  for (const [re, k] of ru) if (re.test(t)) return { country: 'RU', key: k }
  return undefined
}

/** A subject as the catalogues spell it in their addresses; the exam variant where the person asked for it. */
export function subjectOf(text: string): { slug: string; ctSlug?: string; profiSlug: string; profiCt?: string; name: string } {
  const t = low(text)
  if (/физик|physics/.test(t)) return { slug: 'physics', ctSlug: 'ct-po-fizike', profiSlug: 'physics', profiCt: 'ct/ct-po-fizike', name: 'физика' }
  if (/англ|english/.test(t)) return { slug: 'english', ctSlug: 'ct-po-anglijskomu-jazyku', profiSlug: 'english', name: 'английский' }
  if (/русск\w* язык|russian/.test(t)) return { slug: 'russian', ctSlug: 'ct-po-russkomu-jazyku', profiSlug: 'russian', name: 'русский язык' }
  if (/хими|chemistry/.test(t)) return { slug: 'chemistry', ctSlug: 'ct-po-himii', profiSlug: 'chemistry', name: 'химия' }
  return { slug: 'maths', ctSlug: 'ct-po-matematike', profiSlug: 'maths', profiCt: 'ct/ct-po-matematike', name: 'математика' }
}

/** The person wants exam preparation: Belarus ЦТ/ЦЭ (centralised testing / exam), Russia ЕГЭ/ОГЭ. */
export const wantsExam = (text: string) => /(?<!\p{L})(цт|цэ|егэ|огэ)(?!\p{L})|централизован|ц\.т\.|экзамен|\bexams?\b/iu.test(text)

// ---- extractors (run inside the page: self-contained)

type RawRep = { id: string; name: string; url: string; rating: number | null; reviews: number | null; subject: string; badges: string[]; prices: string[]; district: string; quote: string; discount: string }

/** repetitors.info listing cards. */
export function repetitorsListExtract(doc: Document, pageUrl?: string): RawRep[] {
  const clean = (s: unknown) =>
    String(s == null ? '' : s)
      .replace(/\s+/g, ' ')
      .trim()
  const out: RawRep[] = []
  for (const card of Array.from(doc.querySelectorAll('.short.master, .short.shadow'))) {
    const a = (card.querySelector('.name a') || card.querySelector('.short_name a') || card.querySelector('a[href*="/repetitor/p/"]')) as HTMLAnchorElement | null
    if (!a) continue
    const href = a.getAttribute('href') || ''
    const m = /\/repetitor\/p\/([^/]+)\//.exec(href)
    if (!m) continue
    const rating = /(\d+[.,]\d+)/.exec(clean(card.querySelector('.avtor_rating')?.textContent))
    const reviews = /(\d+)/.exec(clean(card.querySelector('.open_reviews_list')?.textContent))
    const prices = Array.from(card.querySelectorAll('.hide_list_item')).map((li) => `${clean(li.querySelector('.dt')?.textContent)}: ${clean(li.querySelector('.dd')?.textContent)}`)
    let district = ''
    for (const ib of Array.from(card.querySelectorAll('.info-block'))) {
      if (ib.querySelector('img.l3') || ib.classList.contains('aic'))
        district = String(ib.querySelector('.right')?.textContent || '')
          .split(/\s{2,}|,/)
          .map((x) => x.trim())
          .filter(Boolean)
          .join(', ')
    }
    out.push({
      id: m[1],
      name: clean(a.textContent),
      url: new URL(href, pageUrl || 'https://minsk.repetitors.info/').href,
      rating: rating ? Number(rating[1].replace(',', '.')) : null,
      reviews: reviews ? Number(reviews[1]) : null,
      subject: clean(card.querySelector('.fw300')?.textContent),
      badges: Array.from(card.querySelectorAll('.btn-a')).map((b) => clean(b.textContent)).filter(Boolean),
      prices,
      district,
      quote: clean(card.querySelector('.quote p, .quote')?.textContent).replace(/Все отзывы$/, '').trim(),
      discount: clean(card.querySelector('fieldset')?.textContent),
    })
  }
  return out
}

/** repetitors.info reviews page: each review's grade (1-5) and text. */
export function repetitorsReviewsExtract(doc: Document): Array<{ grade: number | null; text: string }> {
  const clean = (s: unknown) =>
    String(s == null ? '' : s)
      .replace(/\s+/g, ' ')
      .trim()
  return Array.from(doc.querySelectorAll('.items-main-review__item')).map((it) => {
    const body = it.querySelector('.items-main-review__body')
    const g = /^\s*([1-5])\b/.exec(clean(body ? body.textContent : ''))
    return { grade: g ? Number(g[1]) : null, text: clean(it.querySelector('.items-main-review__text')?.textContent) }
  })
}

/**
 * profi.ru / profi-bel.by profile page: the count of every grade over all the reviews (the page's own histogram) and
 * the reviews it shows (grade, text, the service reviewed), from the page's JSON.
 */
export function profiProfileExtract(doc: Document): { marks: Array<{ grade: number; count: number }>; reviews: Array<{ grade: number | null; text: string; service: string }>; offers: Array<{ service: string; price: string }> } {
  const marks: Array<{ grade: number; count: number }> = []
  const reviews: Array<{ grade: number | null; text: string; service: string }> = []
  // (it6 12-24: 1 of 5 tutors showed a price) the profile's own price list: one offer per service ("ЦТ по математике", "от 30")
  const offers: Array<{ service: string; price: string }> = []
  for (const sc of Array.from(doc.querySelectorAll('script'))) {
    const t = sc.textContent || ''
    if (!marks.length) {
      const m = /"reviewsMarksHistogram":(\[[^\]]*\])/.exec(t)
      if (m) {
        try {
          for (const x of JSON.parse(m[1]) as Array<{ value: string; count: number }>) marks.push({ grade: Number(x.value), count: Number(x.count) || 0 })
        } catch {
          // not this script
        }
      }
    }
    if (sc.getAttribute('type') === 'application/ld+json' && t.includes('"hasOfferCatalog"') && !offers.length) {
      try {
        const find = (x: unknown): unknown => {
          if (!x || typeof x !== 'object') return undefined
          if ((x as Record<string, unknown>).hasOfferCatalog) return (x as Record<string, unknown>).hasOfferCatalog
          for (const v of Object.values(x as Record<string, unknown>)) {
            const f = find(v)
            if (f) return f
          }
          return undefined
        }
        const cat = find(JSON.parse(t)) as { itemListElement?: Array<{ price?: string; itemOffered?: { name?: string } }> } | undefined
        for (const o of cat?.itemListElement ?? []) {
          const service = String(o.itemOffered?.name ?? '').trim()
          const price = String(o.price ?? '').trim()
          if (service && /\d/.test(price) && !offers.some((x) => x.service === service)) offers.push({ service, price })
        }
      } catch {
        // not JSON
      }
    }
    if (sc.getAttribute('type') === 'application/ld+json' && t.includes('"review"')) {
      try {
        const j = JSON.parse(t) as { review?: Array<{ reviewBody?: string; description?: string; name?: string; reviewRating?: { ratingValue?: string } }> }
        for (const r of j.review ?? []) {
          const g = Number(String(r.reviewRating?.ratingValue ?? '').replace(',', '.'))
          const text = String(r.reviewBody ?? r.description ?? '').replace(/\s+/g, ' ').trim()
          if (text && !reviews.some((x) => x.text === text)) reviews.push({ grade: Number.isFinite(g) && g > 0 ? Math.min(5, Math.round(g)) : null, text, service: String(r.name ?? '') })
        }
      } catch {
        // not JSON
      }
    }
  }
  return { marks, reviews, offers }
}

type RawProfi = {
  id: string
  name: string
  rating: number | null
  reviews: number | null
  city: string
  badges: string[]
  revs: Array<{ grade: number | null; text: string; date: string; service: string; price: string; currency: string }>
}

/** profi.ru / profi-bel.by: providers and their reviews from the page's own JSON (and profile links in the page). */
export function profiExtract(doc: Document): RawProfi[] {
  const byId: Record<string, RawProfi> = {}
  const add = (p: Record<string, unknown> | null | undefined): RawProfi | undefined => {
    if (!p || typeof p.id !== 'string') return undefined
    const name = String(p.name || p.abbreviatedName || '')
    const cur = byId[p.id] || (byId[p.id] = { id: p.id, name, rating: null, reviews: null, city: '', badges: [], revs: [] })
    if (!cur.name && name) cur.name = name
    if (p.rank != null && cur.rating == null) {
      const r = Number(String(p.rank).replace(',', '.'))
      if (!Number.isNaN(r)) cur.rating = r
    }
    if (typeof p.reviewsCount === 'number' && cur.reviews == null) cur.reviews = p.reviewsCount
    const gc = p.geoCity as { id?: string } | undefined
    if (gc && gc.id && !cur.city) cur.city = gc.id
    for (const b of ([] as Array<{ text?: string }>).concat((p.trustBadges as never) || [], (p.badges as never) || [])) {
      if (b && b.text && !cur.badges.includes(b.text)) cur.badges.push(b.text)
    }
    return cur
  }
  const walk = (o: unknown, depth: number) => {
    if (!o || depth > 12) return
    if (Array.isArray(o)) {
      for (const x of o) walk(x, depth + 1)
      return
    }
    if (typeof o !== 'object') return
    const r = o as Record<string, unknown>
    if (r.provider && typeof r.text === 'string') {
      const p = add(r.provider as Record<string, unknown>)
      const order = (r.order || {}) as { description?: string; services?: Array<{ name?: string }>; currency?: { code?: string }; receivdPretty?: { relativeDate?: string } }
      const date = ((r.prettyDateReceived as { relativeDate?: string }) || order.receivdPretty || {}).relativeDate || ''
      if (p)
        p.revs.push({
          grade: r.profiMark != null ? Number(r.profiMark) : null,
          text: String(r.text).replace(/\s+/g, ' ').trim(),
          date,
          service: order.description || (order.services || []).map((s) => s.name).filter(Boolean).join(', '),
          price: r.price != null ? String(r.price) : '',
          currency: (order.currency && order.currency.code) || '',
        })
    } else if (r.profile && typeof (r.profile as { id?: unknown }).id === 'string' && 'reviewsCount' in (r.profile as object)) {
      add(r.profile as Record<string, unknown>)
    }
    for (const k of Object.keys(r)) if (k !== 'provider') walk(r[k], depth + 1)
  }
  const data = doc.getElementById('__NEXT_DATA__')
  if (data) {
    try {
      walk(JSON.parse(data.textContent || '{}'), 0)
    } catch {
      // no JSON: the links below still name the tutors
    }
  }
  for (const a of Array.from(doc.querySelectorAll('a[href*="/profile/"]'))) {
    const m = /\/profile\/([^/?#]+)\/?/.exec(a.getAttribute('href') || '')
    const name = String(a.textContent || '').replace(/\s+/g, ' ').trim()
    if (m && name.length > 3 && name.length < 60) add({ id: m[1], name })
  }
  return Object.values(byId)
}

// ---- combining, judging, answering

const priceFrom = (prices: string[]): { value?: number; currency?: string } => {
  let best: number | undefined
  let currency: string | undefined
  for (const p of prices) {
    const m = /(\d+(?:[.,]\d+)?)\s*(?:—|-|–)?\s*(?:\d+(?:[.,]\d+)?)?\s*(Br|BYN|руб|₽|р\.)/i.exec(p)
    if (!m) continue
    const v = Number(m[1].replace(',', '.'))
    if (best === undefined || v < best) {
      best = v
      currency = /br|byn/i.test(m[2]) ? 'BYN' : 'RUB'
    }
  }
  return { value: best, currency }
}

const SUBJECT_WORDS = ['математ', 'физик', 'хими', 'биолог', 'англ', 'немец', 'русск', 'белорус', 'истор', 'обществ', 'информат', 'географ', 'литератур', 'франц', 'испан', 'китай', 'toefl', 'ielts', 'english', 'музык', 'рисован']

/** The word stem that names the subject in prices and reviews ("математика" -> "математ"). */
export const subjectStem = (name: string): string => SUBJECT_WORDS.find((w) => name.toLowerCase().startsWith(w.slice(0, 4))) ?? name.toLowerCase().slice(0, 5)

/** Says another subject and not ours ("цт физика у нас 94" for a maths request). */
const otherSubject = (s: string, stem?: string) => {
  if (!stem) return false
  const t = s.toLowerCase()
  return !t.includes(stem) && SUBJECT_WORDS.some((w) => w !== stem && t.includes(w))
}

/**
 * One or two concrete facts from reviews: scores, results, before/after ("РТ 52→87→99", "сдал ЦТ на 92"). With the
 * subject's stem, facts naming the subject come first and facts about another subject are skipped.
 */
export function reviewFacts(texts: string[], max = 2, stem?: string): string[] {
  const hits: string[] = []
  for (const t of texts) {
    for (const s of t.split(/(?<=[.!?])\s+/)) {
      if (s.length < 20 || s.length > 260 || otherSubject(s, stem)) continue
      if (/(\d{2,3}\s*(?:→|->|—>|до|на)\s*\d{2,3})|(\d{2,3}\s*балл)|((цт|цэ|рт|егэ|огэ)[^.]{0,40}\d{2,3})|(\d{2,3}[^.]{0,20}(цт|цэ|рт|егэ))|(с\s+\d\s+на\s+\d)/i.test(s)) {
        if (!hits.includes(s.trim())) hits.push(s.trim())
      }
    }
  }
  const named = stem ? hits.filter((s) => s.toLowerCase().includes(stem)) : []
  return [...named, ...hits.filter((s) => !named.includes(s))].slice(0, max)
}

/** "81 отзыв", "53 отзыва", "90 отзывов". */
export const otzyvy = (n: number) => {
  const d = n % 10
  const dd = n % 100
  return `${n} ${d === 1 && dd !== 11 ? 'отзыв' : d >= 2 && d <= 4 && (dd < 12 || dd > 14) ? 'отзыва' : 'отзывов'}`
}

export type TutorQuery = { text: string; country: 'BY' | 'RU'; city: string; subject: ReturnType<typeof subjectOf>; exam: boolean; maxPrice?: number }

/** Keeps a provider only for the person's city and exam (profi-bel.by Minsk pages list Moscow tutors too). */
export function fitsPlace(p: Provider, q: TutorQuery): string | undefined {
  if (p.city && p.city !== q.city) return `another city (${p.city})`
  if (q.country === 'BY' && p.currency === 'RUB') return 'prices in roubles (a Russian online tutor)'
  if (q.country === 'BY' && q.exam) {
    const said = low(`${p.subjects.join(' ')} ${p.prices.join(' ')} ${p.reviewList.map((r) => r.service ?? '').join(' ')}`)
    if (/егэ|огэ/.test(said) && !/(?<!\p{L})(цт|цэ)(?!\p{L})|централиз/u.test(said) && p.site.includes('profi')) return 'prepares for ЕГЭ/ОГЭ (Russian exams), not ЦТ/ЦЭ'
  }
  if (q.maxPrice && p.priceFrom && p.priceFrom > q.maxPrice) return `from ${p.priceFrom} ${p.currency ?? ''} (over your ${q.maxPrice})`
  return undefined
}

/**
 * A company or a school, not a private tutor (it6 12-24: «ООО «Центр развивающего мышления»» came second among
 * tutors): listed after the tutors, and said so. An ИП is a person.
 */
export const isOrg = (name: string) =>
  /(?<!\p{L})(ооо|одо|оао|зао|чуп|чтуп|уп|llc|ltd|inc|gmbh)(?!\p{L})|(?<!\p{L})(центр\p{L}*|школ[аы]|студи[яи]|академи[яи]|курсы|агентств\p{L}*|клуб)(?!\p{L})|[«"]/iu.test(name)

export function rankScore(p: Provider): number {
  const r = p.rating ?? 4
  const n = p.reviews ?? 0
  const lowGrades = p.reviewList.filter((x) => (x.grade ?? 5) <= 3).length
  return r * 10 + Math.log2(1 + n) * 3 - lowGrades * 4 + (p.badges.some((b) => /хвал|сертиф/i.test(b)) ? 2 : 0)
}

export type TutorResult = { query: TutorQuery; providers: Provider[]; rejected: Array<{ name: string; why: string }>; blocked: BlockedSite[]; pages: string[] }

function fromRep(r: RawRep, site: string): Provider {
  const pf = priceFrom(r.prices)
  return {
    site,
    id: r.id,
    name: r.name,
    url: r.url,
    rating: r.rating ?? undefined,
    reviews: r.reviews ?? undefined,
    prices: r.prices,
    priceFrom: pf.value,
    currency: pf.currency,
    badges: r.badges,
    district: r.district || undefined,
    subjects: [r.subject, ...r.prices.map((p) => p.split(':')[0])].filter(Boolean),
    about: r.quote || undefined,
    reviewList: r.quote ? [{ text: r.quote }] : [],
    contact: [],
  }
}

function fromProfi(r: RawProfi, host: string): Provider {
  const prices = r.revs.filter((x) => x.price).map((x) => `${x.service || 'занятие'}: ${x.price} ${x.currency === 'BYN' ? 'Br' : x.currency === 'RUB' ? '₽' : x.currency}`)
  const currency = r.revs.find((x) => x.currency)?.currency || undefined
  return {
    site: host,
    id: r.id,
    name: r.name,
    url: `https://${host}/profile/${r.id}/`,
    rating: r.rating ?? undefined,
    reviews: r.reviews ?? undefined,
    city: r.city || undefined,
    prices,
    priceFrom: priceFrom(prices).value,
    currency,
    badges: r.badges,
    subjects: r.revs.map((x) => x.service).filter(Boolean),
    reviewList: r.revs.map((x) => ({ grade: x.grade ?? undefined, text: x.text, date: x.date || undefined, service: x.service || undefined })),
    contact: [],
  }
}

/** Merges the same tutor from two catalogues (repetitors.info and profi-bel.by share profile ids). */
function merge(list: Provider[]): Provider[] {
  const by = new Map<string, Provider>()
  for (const p of list) {
    const k = p.id.toLowerCase()
    const o = by.get(k)
    if (!o) {
      by.set(k, p)
      continue
    }
    o.reviewList.push(...p.reviewList.filter((r) => !o.reviewList.some((x) => x.text === r.text)))
    o.prices = [...new Set([...o.prices, ...p.prices])]
    o.badges = [...new Set([...o.badges, ...p.badges])]
    o.rating = o.rating ?? p.rating
    o.reviews = Math.max(o.reviews ?? 0, p.reviews ?? 0) || undefined
    o.city = o.city ?? p.city
    o.district = o.district ?? p.district
    if (o.priceFrom === undefined) {
      o.priceFrom = p.priceFrom
      o.currency = p.currency
    }
    o.subjects = [...new Set([...o.subjects, ...p.subjects])]
    if (p.site !== o.site) o.contact.push(p.url)
  }
  return [...by.values()]
}

/** The catalogue pages for a query, in the order they are read. */
export function tutorPages(q: TutorQuery): string[] {
  if (q.country === 'BY') {
    const sub = BY_CITIES[q.city]?.sub ?? 'minsk'
    const pages = [`https://${sub}.repetitors.info/repetitor/${q.exam && q.subject.ctSlug ? q.subject.ctSlug : q.subject.slug}/`]
    if (q.city === 'minsk') pages.push(`https://profi-bel.by/repetitor/${q.exam && q.subject.profiCt ? q.subject.profiCt : q.subject.profiSlug}/`)
    return pages
  }
  const host = RU_CITIES[q.city]?.host ?? 'profi.ru'
  return [`https://${host}/repetitor/${q.subject.profiSlug === 'maths' ? 'math' : q.subject.profiSlug}/`]
}

export async function searchTutors(deps: BrowseDeps, q: TutorQuery, opts: { top?: number } = {}): Promise<TutorResult> {
  const found: Provider[] = []
  const blocked: TutorResult['blocked'] = []
  const pages = tutorPages(q)
  for (const url of pages) {
    const site = new URL(url).hostname.replace(/^www\./, '')
    deps.trace.sent(site, `${q.subject.name}${q.exam ? (q.country === 'BY' ? ', ЦТ/ЦЭ' : ', ЕГЭ') : ''}, ${(q.country === 'BY' ? BY_CITIES[q.city]?.ru : RU_CITIES[q.city]?.ru) ?? q.city}`, url)
    try {
      const read = (u: string) =>
        withSite(deps, u, { waitFor: site.includes('repetitors') ? '.short' : 'a[href*="/profile/"]', waitMs: 20_000 }, async (w) =>
          site.includes('repetitors') ? (await w.extract(repetitorsListExtract)).map((r) => fromRep(r, site)) : (await w.extract(profiExtract)).map((r) => fromProfi(r, site))
        )
      let got = await read(url)
      deps.trace.add('checked', `${got.length} tutors listed`, site, url)
      // (it5 12-24) profi-bel.by's ЦТ page opened on its order form with no tutors; the page's own tutors tab lists them
      if (!got.length && /(^|\.)profi(-bel)?\.(ru|by)$/.test(site)) {
        const tab = `${url}${url.includes('?') ? '&' : '?'}seamless=1&tabName=PROFILES`
        deps.trace.add('note', 'no tutors on the first view: opening the page\'s tutors tab', site, tab)
        got = await read(tab)
        deps.trace.add('checked', `${got.length} tutors listed`, site, tab)
      }
      found.push(...got)
    } catch (e) {
      const why = e instanceof Blocked ? e.why : String((e as Error)?.message ?? e).slice(0, 140)
      blocked.push({ site, why, url })
      deps.trace.add('blocked', why, site, url)
    }
  }
  const rejected: TutorResult['rejected'] = []
  const kept: Provider[] = []
  for (const p of merge(found)) {
    const why = fitsPlace(p, q)
    if (why) {
      rejected.push({ name: p.name, why })
      deps.trace.add('rejected', `${p.name}: ${why}`, p.site)
    } else kept.push(p)
  }
  kept.sort((a, b) => Number(isOrg(a.name)) - Number(isOrg(b.name)) || rankScore(b) - rankScore(a))
  // the best few: their reviews page (repetitors.info), low grades counted, facts quoted
  const top = kept.slice(0, opts.top ?? 4)
  for (const p of top) {
    const sub = BY_CITIES[q.city]?.sub
    const x = p as Provider & { gradesRead?: number; lowGrades?: number }
    if (/(^|\.)profi(-bel)?\.(ru|by)$/.test(p.site) && /\/profile\//.test(p.url)) {
      // profi.ru / profi-bel.by: the profile page counts every grade given, and shows the latest reviews
      try {
        const pr = await withSite(deps, p.url, { waitFor: '[data-testid="profile_reviews_block"], script[type="application/ld+json"]', waitMs: 15_000 }, (w) => w.extract(profiProfileExtract))
        x.gradesRead = pr.marks.reduce((a, m) => a + m.count, 0) || undefined
        x.lowGrades = pr.marks.filter((m) => m.grade <= 3).reduce((a, m) => a + m.count, 0)
        for (const r of pr.reviews) if (!p.reviewList.some((y) => y.text === r.text)) p.reviewList.push({ grade: r.grade ?? undefined, text: r.text, service: r.service })
        // the profile's price list where the catalogue showed none (profi-bel.by asks Belarusian roubles, whatever its data says)
        if (!p.prices.some((x) => /\d/.test(x)) && pr.offers.length) {
          const cur = /\.by$/.test(p.site) ? 'BYN' : 'RUB'
          p.prices = pr.offers.map((o) => `${o.service}: ${o.price} ${cur === 'BYN' ? 'Br' : '₽'}`)
          const ns = pr.offers.map((o) => Number(/\d+(?:[.,]\d+)?/.exec(o.price)?.[0].replace(',', '.'))).filter((n) => n > 0)
          if (ns.length) {
            p.priceFrom = Math.min(...ns)
            p.currency = cur
          }
        }
        deps.trace.add('checked', `${p.name}: grades of ${x.gradesRead ?? 0} reviews counted, ${x.lowGrades} of 3 or lower; ${pr.reviews.length} reviews read`, p.site, p.url)
      } catch (e) {
        deps.trace.add('note', `${p.name}: profile not read (${String((e as Error)?.message ?? e).slice(0, 80)})`, p.site, p.url)
      }
    }
    if (q.country !== 'BY' || !sub || !/repetitors\.info$/.test(p.site)) {
      p.contact.unshift(`${p.url} (${q.country === 'BY' ? 'кнопка «Выбрать»/«Связаться» на странице' : 'кнопка «Связаться» на странице'})`)
      deps.trace.add('found', `${p.name} — ${p.rating ?? '?'}★, ${p.reviews ?? 0} reviews, from ${p.priceFrom ?? '?'} ${p.currency ?? ''}`, p.site, p.url)
      continue
    }
    const url = `https://${sub}.repetitors.info/repetitor/p/${p.id}/reviews/`
    try {
      const revs = await withSite(deps, url, { waitFor: '.items-main-review__item', waitMs: 15_000 }, (w) => w.extract(repetitorsReviewsExtract))
      const withText = revs.filter((r) => r.text)
      p.reviewList.push(...withText.map((r) => ({ grade: r.grade ?? undefined, text: r.text })))
      const lowN = revs.filter((r) => r.grade !== null && r.grade <= 3).length
      deps.trace.add('checked', `${p.name}: ${revs.length} reviews read, ${lowN} with a grade of 3 or lower`, 'repetitors.info', url)
      ;(p as Provider & { gradesRead?: number; lowGrades?: number }).gradesRead = revs.filter((r) => r.grade !== null).length
      ;(p as Provider & { gradesRead?: number; lowGrades?: number }).lowGrades = lowN
    } catch (e) {
      deps.trace.add('note', `${p.name}: reviews page not read (${String((e as Error)?.message ?? e).slice(0, 80)})`, 'repetitors.info', url)
    }
    p.contact.unshift(`${p.url} (${q.country === 'BY' ? 'кнопка «Выбрать»/«Связаться» на странице' : 'кнопка «Связаться» на странице'})`)
    deps.trace.add('found', `${p.name} — ${p.rating ?? '?'}★, ${p.reviews ?? 0} reviews, from ${p.priceFrom ?? '?'} ${p.currency ?? ''}`, p.site, p.url)
  }
  kept.sort((a, b) => Number(isOrg(a.name)) - Number(isOrg(b.name)) || rankScore(b) - rankScore(a))
  return { query: q, providers: kept, rejected, blocked, pages }
}

export function tutorAnswer(r: TutorResult, lang: 'en' | 'ru', show = 5): string {
  const ru = lang === 'ru'
  const q = r.query
  const city = (q.country === 'BY' ? BY_CITIES[q.city]?.ru : RU_CITIES[q.city]?.ru) ?? q.city
  const lines: string[] = []
  const exam = q.exam ? (q.country === 'BY' ? (ru ? ', подготовка к ЦТ/ЦЭ' : ', ЦТ/ЦЭ preparation') : ru ? ', подготовка к ЕГЭ' : ', exam preparation') : ''
  lines.push(`**${ru ? 'Репетиторы' : 'Tutors'}: ${q.subject.name}${exam}, ${city}** — ${ru ? `проверено на ${r.pages.map((u) => new URL(u).hostname).join(', ')}` : `checked on ${r.pages.map((u) => new URL(u).hostname).join(', ')}`}`)
  lines.push('')
  r.providers.slice(0, show).forEach((p, i) => {
    const x = p as Provider & { gradesRead?: number; lowGrades?: number }
    const rating = p.rating ? `${String(p.rating).replace('.', ',')}★` : ''
    const reviews = p.reviews ? (ru ? otzyvy(p.reviews) : `${p.reviews} reviews`) : ''
    const org = isOrg(p.name) ? (ru ? ' (организация, не частный репетитор)' : ' (a company, not a private tutor)') : ''
    lines.push(`${i + 1}. **${p.name}**${org} — ${[rating, reviews].filter(Boolean).join(', ')}`)
    const stem = subjectStem(q.subject.name)
    const isExam = (s: string) => /(?<!\p{L})(цт|цэ|егэ|огэ)(?!\p{L})|экзам/iu.test(s)
    const ours = p.prices.filter((s) => s.toLowerCase().includes(stem))
    // a price for another subject ("TOEFL: 2000 ₽" for a maths search) is not shown
    const examPrice = (q.exam ? ours.find(isExam) : undefined) ?? ours[0] ?? p.prices.find((s) => !otherSubject(s, stem))
    if (examPrice) lines.push(`   - ${ru ? 'Цена' : 'Price'}: ${examPrice}${p.priceFrom && !examPrice.includes(String(p.priceFrom)) ? (ru ? ` (от ${p.priceFrom} ${p.currency === 'BYN' ? 'Br' : '₽'})` : ` (from ${p.priceFrom} ${p.currency})`) : ''}`)
    if (p.district) lines.push(`   - ${ru ? 'Где' : 'Where'}: ${p.district}`)
    // repetitors.info: every review read; profi: the site's own count of every grade, and its latest reviews read
    const counted = /profi/.test(p.site)
    if (x.gradesRead)
      lines.push(
        `   - ${
          ru
            ? `Отзывы: ${counted ? `оценки всех ${x.gradesRead} посчитаны` : `прочитал ${x.gradesRead}`}, оценок 3 и ниже: ${x.lowGrades}`
            : `Reviews: ${counted ? `grades of all ${x.gradesRead} counted` : `read ${x.gradesRead}`}, grades of 3 or lower: ${x.lowGrades}`
        }`
      )
    const facts = reviewFacts(p.reviewList.map((rv) => rv.text), 2, stem)
    for (const f of facts) lines.push(`   - ${ru ? 'Из отзыва' : 'From a review'}: «${f}»`)
    const badges = p.badges.filter((b) => !/паспорт/i.test(b)).slice(0, 2)
    if (badges.length) lines.push(`   - ${badges.join(', ')}`)
    lines.push(`   - ${ru ? 'Связаться' : 'Contact'}: ${ru ? 'телефон на сайте не показан, только через кнопку «Выбрать»/«Связаться» на странице' : 'no phone shown; only through the page\'s «Выбрать»/«Связаться» button'} — ${p.url}`)
  })
  if (!r.providers.length) lines.push(ru ? 'Подходящих репетиторов на этих страницах не нашлось.' : 'No matching tutors on these pages.')
  if (r.rejected.length) {
    const sample = r.rejected.slice(0, 3).map((x) => `${x.name} (${x.why})`).join('; ')
    lines.push('', ru ? `Отсеял ${r.rejected.length}: ${sample}${r.rejected.length > 3 ? '…' : ''}` : `Left out ${r.rejected.length}: ${sample}${r.rejected.length > 3 ? '…' : ''}`)
  }
  // each site that did not open, with the page tried, to open by hand
  if (r.blocked.length) lines.push('', ...blockedLines(r.blocked, lang))
  return lines.join('\n')
}
