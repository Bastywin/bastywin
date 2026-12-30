/**
 * Dates in a request, worked out by code (the small model is bad at calendar sums): "27.12", "27 декабря",
 * "Dec 27", "2026-12-27", "in 2 days", "через 2 дня", "tomorrow", "back 4 days later", "обратно через 4 дня",
 * "на 4 дня", «на эту пятницу», "next Saturday", «обратно в воскресенье». A date already past this year means next year.
 */

export const isoDay = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export const addDays = (d: Date, n: number): Date => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  x.setDate(x.getDate() + n)
  return x
}

const MONTHS: Array<[RegExp, number]> = [
  [/^(jan|янв)/, 0],
  [/^(feb|фев)/, 1],
  [/^(mar|мар)/, 2],
  [/^(apr|апр)/, 3],
  [/^(may|ма[йя])/, 4],
  [/^(jun|июн)/, 5],
  [/^(jul|июл)/, 6],
  [/^(aug|авг)/, 7],
  [/^(sep|сен)/, 8],
  [/^(oct|окт)/, 9],
  [/^(nov|ноя)/, 10],
  [/^(dec|дек)/, 11],
]
const monthOf = (w: string): number | undefined => MONTHS.find(([re]) => re.test(w.toLowerCase()))?.[1]

const WORD_NUM: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, a: 1,
  один: 1, одного: 1, два: 2, двух: 2, три: 3, трёх: 3, трех: 3, четыре: 4, четырёх: 4, четырех: 4, пять: 5, пяти: 5,
  шесть: 6, шести: 6, семь: 7, семи: 7, восемь: 8, десять: 10, неделю: 7, week: 7,
}
const num = (w: string): number | undefined => (/^\d+$/.test(w) ? Number(w) : WORD_NUM[w.toLowerCase()])

function dated(day: number, month: number, year: number | undefined, today: Date): Date | undefined {
  if (day < 1 || day > 31 || month < 0 || month > 11) return undefined
  let d = new Date(year ?? today.getFullYear(), month, day)
  if (year === undefined && d < addDays(today, 0)) d = new Date(today.getFullYear() + 1, month, day)
  return d
}

type Found = { at: number; date: Date; also?: Date[] }

/** Every absolute date in the text, in order. */
function absolute(text: string, today: Date): Found[] {
  const out: Found[] = []
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    out.push({ at: m.index ?? 0, date: new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) })
  }
  for (const m of text.matchAll(/(?<![\d.])(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?(?![\d.]*\d)/g)) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : undefined
    const d = dated(Number(m[1]), Number(m[2]) - 1, y, today)
    if (d) out.push({ at: m.index ?? 0, date: d })
  }
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([A-Za-zА-Яа-яЁё]{3,})/g)) {
    const mo = monthOf(m[2])
    const d = mo === undefined ? undefined : dated(Number(m[1]), mo, undefined, today)
    if (d) out.push({ at: m.index ?? 0, date: d })
  }
  for (const m of text.matchAll(/\b([A-Za-z]{3,})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/g)) {
    const mo = monthOf(m[1])
    const d = mo === undefined ? undefined : dated(Number(m[2]), mo, undefined, today)
    if (d) out.push({ at: m.index ?? 0, date: d })
  }
  // a range of days in one month: "26-30 December", "26–30 декабря", "December 26-30"
  for (const m of text.matchAll(/(?<![\d.])(\d{1,2})\s*[-–—]\s*(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([A-Za-zА-Яа-яЁё]{3,})/g)) {
    const mo = monthOf(m[3])
    const a = mo === undefined ? undefined : dated(Number(m[1]), mo, undefined, today)
    const b = mo === undefined ? undefined : dated(Number(m[2]), mo, undefined, today)
    if (a && b && b > a) out.push({ at: m.index ?? 0, date: a }, { at: (m.index ?? 0) + 1, date: b })
  }
  for (const m of text.matchAll(/\b([A-Za-z]{3,})\.?\s+(\d{1,2})\s*[-–—]\s*(\d{1,2})\b/g)) {
    const mo = monthOf(m[1])
    const a = mo === undefined ? undefined : dated(Number(m[2]), mo, undefined, today)
    const b = mo === undefined ? undefined : dated(Number(m[3]), mo, undefined, today)
    if (a && b && b > a) out.push({ at: m.index ?? 0, date: a }, { at: (m.index ?? 0) + 1, date: b })
  }
  // (12-25, it8 ru-tickets-dbv-milan: «туда 27 или 28 декабря» gave out 28, "28 декабря" alone was read) days joined by
  // "or" are one date with others allowed: the first is the date, the rest are searched too, never read as the return
  const skip: Array<{ from: number; to: number }> = []
  const OR = String.raw`\s*(?:или|либо|or|/)\s*`
  for (const m of text.matchAll(new RegExp(String.raw`(?<![\d.])(\d{1,2})(?:st|nd|rd|th)?((?:${OR}\d{1,2}(?:st|nd|rd|th)?)+)\s+(?:of\s+)?([A-Za-zА-Яа-яЁё]{3,})`, 'g'))) {
    const mo = monthOf(m[3])
    if (mo === undefined) continue
    const first = dated(Number(m[1]), mo, undefined, today)
    const rest = [...m[2].matchAll(/\d{1,2}/g)].map((x) => dated(Number(x[0]), mo, undefined, today)).filter((d): d is Date => !!d)
    if (first && rest.length) {
      out.push({ at: m.index ?? 0, date: first, also: rest })
      skip.push({ from: (m.index ?? 0) + 1, to: (m.index ?? 0) + m[0].length })
    }
  }
  for (const m of text.matchAll(new RegExp(String.raw`\b([A-Za-z]{3,})\.?\s+(\d{1,2})(?:st|nd|rd|th)?((?:${OR}\d{1,2}(?:st|nd|rd|th)?)+)\b`, 'g'))) {
    const mo = monthOf(m[1])
    if (mo === undefined) continue
    const first = dated(Number(m[2]), mo, undefined, today)
    const rest = [...m[3].matchAll(/\d{1,2}/g)].map((x) => dated(Number(x[0]), mo, undefined, today)).filter((d): d is Date => !!d)
    if (first && rest.length) {
      out.unshift({ at: m.index ?? 0, date: first, also: rest })
      skip.push({ from: (m.index ?? 0) + 1, to: (m.index ?? 0) + m[0].length })
    }
  }
  const kept = out.filter((f) => f.also || !skip.some((k) => f.at >= k.from && f.at < k.to))
  // the same day found by two patterns counts once (the one that knows the other days allowed first)
  return kept
    .sort((a, b) => a.at - b.at || Number(!!b.also) - Number(!!a.also))
    .filter((f, i, all) => all.findIndex((g) => g.date.getTime() === f.date.getTime()) === i)
}

export type TripDates = { out?: string; back?: string; /** Other days allowed ("27 или 28 декабря"). */ outAlso?: string[]; backAlso?: string[] }

/**
 * A weekday named as a day to go (or to come back, after `from`): «в пятницу», «на эту пятницу», «в следующую субботу»,
 * "on Friday", "this Friday", "next Saturday". The coming one (today counts); "next"/«следующ…» is a week later. 12-30
 * phone run 7: «билеты на поезд из Москвы в Казань на эту пятницу» had no date, so it was no trip, and «подешевле» sent
 * it to the shops (Ozon, DNS) instead of the ticket sites.
 */
const RU_DAY_ACC = ['воскресенье', 'понедельник', 'вторник', 'среду', 'четверг', 'пятницу', 'субботу']
const EN_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const WEEKDAY = new RegExp(
  String.raw`(?:(?<!\p{L})(?:в|во|на)\s+(?:(эт[уо]т?|ближайш\p{L}*|следующ\p{L}*)\s+)?(${RU_DAY_ACC.join('|')})(?!\p{L}))|(?:(?<!\p{L})(?:on\s+)?(?:(this|next|coming)\s+)?(${EN_DAYS.join('|')})(?!\p{L}|'))`,
  'giu'
)
function weekdayDates(t: string, today: Date): Array<{ date: Date; at: number }> {
  const out: Array<{ date: Date; at: number }> = []
  for (const m of t.matchAll(WEEKDAY)) {
    const ru = m[2] ? RU_DAY_ACC.indexOf(m[2]) : -1
    const day = ru >= 0 ? ru : EN_DAYS.indexOf((m[4] ?? '').toLowerCase())
    if (day < 0) continue
    const next = /^(следующ|next)/i.test(m[1] ?? m[3] ?? '')
    const ahead = (day - today.getDay() + 7) % 7
    out.push({ date: addDays(today, ahead + (next ? 7 : 0)), at: m.index ?? 0 })
  }
  return out
}

export function parseDates(text: string, today = new Date()): TripDates {
  const t = text.toLowerCase().replace(/ё/g, 'е')
  const abs = absolute(text, today)
  let out: Date | undefined = abs[0]?.date
  let back: Date | undefined = abs[1]?.date
  // a window that began before today and still runs ("December 26th through December 30th" asked on the 27th): its days
  // ahead this year, not the same days next year (it12 12-27: Kiwi was asked for 2027-12-26 and found nothing; the 30th
  // stayed 2026 and was dropped as "before the way there"). A year written in the request is kept as written.
  if (out && back && out.getFullYear() > today.getFullYear() && !text.includes(String(out.getFullYear()))) {
    const thisYear = new Date(today.getFullYear(), out.getMonth(), out.getDate())
    const start = addDays(today, 0)
    if (back >= start && back.getFullYear() === today.getFullYear() && back.getTime() - thisYear.getTime() < 60 * 864e5) out = start
  }
  const N = String.raw`(\d+|[a-zа-я]+)`
  if (!out) {
    if (/послезавтра|day after tomorrow/.test(t)) out = addDays(today, 2)
    else if (/завтра|tomorrow/.test(t)) out = addDays(today, 1)
    else if (/сегодня|today|tonight/.test(t)) out = today
    else {
      const m = new RegExp(String.raw`(?:через|in)\s+${N}\s+(?:дн|день|day)`).exec(t)
      const n = m ? num(m[1]) : undefined
      if (n !== undefined && !/(обратно|back|return|возвра)[^.]{0,20}$/.test(t.slice(0, m!.index))) out = addDays(today, n)
    }
  }
  // «на эту пятницу … обратно в воскресенье»: the first weekday is the way there, one after a word for the return the way back
  const days = weekdayDates(t, today)
  const isBack = (at: number) => /(обратно|назад|back|return|возвра)[^.]{0,20}$/.test(t.slice(0, at))
  if (!out) out = days.find((d) => !isBack(d.at))?.date
  if (out && !back) {
    const home = days.find((d) => isBack(d.at))
    if (home) back = home.date < out ? addDays(home.date, 7) : home.date
  }
  if (out && !back) {
    // "back 4 days later", "обратно через 4 дня", "return after 4 days", "4 days later", "на 4 дня", "for 4 days"
    const pats = [
      new RegExp(String.raw`(?:обратно|назад|возвращ\w*|back|return\w*)[^.,;]{0,25}?(?:через|in|after)\s+${N}\s+(?:дн|день|day|недел|week)`),
      new RegExp(String.raw`${N}\s+(?:дн\w*|days?)\s+(?:спустя|позже|later|after)`),
      new RegExp(String.raw`(?:на|for)\s+${N}\s+(?:дн|день|day|ноч|night|недел|week)`),
    ]
    if (/(?:на|for a)\s+(?:неделю|week)/.test(t)) back = addDays(out, 7)
    for (const re of back ? [] : pats) {
      const m = re.exec(t)
      const n = m ? num(m[1]) : undefined
      if (n !== undefined) {
        back = addDays(out, /(недел|week)\S*$/.test(m![0]) ? n * 7 : n)
        break
      }
    }
  }
  if (out && back && back < out) back = undefined
  const outAlso = (abs[0]?.date === out ? abs[0]?.also ?? [] : []).map(isoDay)
  const backAlso = (back && abs[1]?.date === back ? abs[1]?.also ?? [] : []).map(isoDay)
  return { out: out ? isoDay(out) : undefined, back: back ? isoDay(back) : undefined, ...(outAlso.length ? { outAlso } : {}), ...(backAlso.length ? { backAlso } : {}) }
}

// (12-25, it9 ru-tickets-watch: avia.tutu.ru/f/ "Икар EO 63 16:10 Шереметьево 17:45 Казань сб": the board lists "дни
// недели, в которые авиакомпании … осуществляют полёты") the weekdays a flight or bus runs on, when a row lists them
// and no calendar date of its own. false = it does not run that day (the day is ruled out); true = the weekday
// matches (the date itself is still not confirmed); undefined = the row lists no weekdays, or its weekday belongs to a
// date it shows ("24 января, вс").
const RU_WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
const EN_WD = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const RU_STEM = ['воскресен', 'понедельн', 'вторн', 'сред', 'четверг', 'пятниц', 'суббот']
const EN_FULL = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const CAL_DATE =
  /\d{4}-\d{2}-\d{2}|(?<![\d:])\d{1,2}[./]\d{1,2}(?![\d:])|(?<!\d)\d{1,2}\s+(?:янв|фев|мар|апр|ма[йя]|июн|июл|авг|сен|окт|ноя|дек|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|(?<!\p{L})(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\p{L}*\.?\s+\d{1,2}(?!\d)/iu

export function runsOn(text: string, isoDate: string): boolean | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate)
  if (!m || !text) return undefined
  if (CAL_DATE.test(text)) return undefined
  const day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()
  if (/(?<!\p{L})(?:ежедневно|каждый день|daily|every day)(?!\p{L})/iu.test(text)) return true
  const days = new Set<number>()
  const tok = String.raw`(?:${RU_WD.join('|')}|${EN_WD.join('|')})`
  // ranges first: "пн-пт", "Mon–Fri"
  let rest = text.replace(new RegExp(String.raw`(?<!\p{L})(${tok})\.?\s*[-–—]\s*(${tok})\.?(?!\p{L})`, 'giu'), (_, a: string, b: string) => {
    const i = (x: string) => Math.max(RU_WD.indexOf(x.toLowerCase()), EN_WD.indexOf(x.toLowerCase()))
    for (let k = i(a), n = 0; n < 7; k = (k + 1) % 7, n++) {
      days.add(k)
      if (k === i(b)) break
    }
    return ' '
  })
  const ru = [...rest.matchAll(new RegExp(String.raw`(?<!\p{L})(${RU_WD.join('|')})\.?(?!\p{L})`, 'giu'))].map((x) => RU_WD.indexOf(x[1].toLowerCase()))
  // an English abbreviation alone may be a name ("Sun Country"): only in a list of two or more
  const en = [...rest.matchAll(new RegExp(String.raw`(?<!\p{L})(${EN_WD.join('|')})\.?(?!\p{L})`, 'giu'))].map((x) => EN_WD.indexOf(x[1].toLowerCase()))
  for (const k of ru) days.add(k)
  if (en.length >= 2) for (const k of en) days.add(k)
  rest = rest.toLowerCase()
  RU_STEM.forEach((s, k) => {
    if (new RegExp(String.raw`(?<!\p{L})по\s+(?:\p{L}+\s+и\s+)?${s}\p{L}*ам|(?<!\p{L})${s}\p{L}*ам(?!\p{L})`, 'u').test(rest)) days.add(k)
  })
  EN_FULL.forEach((s, k) => {
    if (new RegExp(String.raw`(?<!\p{L})(?:on\s+)?${s}s(?!\p{L})`, 'u').test(rest)) days.add(k)
  })
  return days.size ? days.has(day) : undefined
}
