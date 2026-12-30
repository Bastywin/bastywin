import type { Profile } from './types'
import { isCountry, peopleSegment, schoolSubject } from './places'

/**
 * Who counts as a client of a business that serves private people (a manicurist, a handyman, a baker).
 *
 * Why (ru14, 12-24): "Я мастер маникюра ... найди клиенток" kept a nail studio's VK group, a forum for nail MASTERS
 * and event agencies; "мастер на час в Воронеже" kept four handyman groups and a handyman's own ad as "clients". The
 * profile's rival names were "любой другой город", so nothing caught them. A top agent knows its own trade: anyone who
 * offers the same service is a competitor, a place where the trade's masters talk is not where clients are, and a
 * business that could send clients is a partner, shown below the clients themselves.
 */

const STOP = new Set(
  (
    'услуг услуги по на в во и для с со от до мой моя мои свой своих частн выезд выездн дому дом доме домашн город район ' +
    'лучш недорог быстр качеств работ клиент клиентк заказ заказчик предлаг оказыв занима делаю принима ' +
    'services service the a an of for at my our in and to with home house city best cheap fast quality private local ' +
    'offer offering provide providing clients client customers customer'
  ).split(' ')
)
const stem = (w: string) => w.toLowerCase().replace(/ё/g, 'е').slice(0, 5)
const words = (s: string) => s.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3)

/** Words that only say "someone who does it" (they mark a provider, they do not say which trade). */
const GENERIC = new Set(['масте', 'специ', 'компа', 'фирма', 'служб', 'maste', 'speci', 'compa', 'firm', 'exper', 'профе', 'profe'])

/**
 * The seller's own trade in word stems: what its offer says it does ("Услуги по маникюру на дому" -> маник), plus the
 * work the request lists ("заменю смеситель, починю кран, соберу мебель" -> смеси, кран, мебел).
 */
export function tradeStems(profile: Profile, description = ''): string[] {
  // what it does, not whom for: "workwear for restaurants" is workwear ("restaurant" is the buyer)
  const what = (s: string) => s.split(/\s(?:for|to|для|под)\s/i)[0]
  // the request's own sentence: "Я мастер…", "У нас клининговая компания…", "I'm a handyman…" (it7 12-25: "I'm" was
  // not read, so "Flat Pack Assembler" was no rival of a handyman who assembles flat-pack furniture)
  const own = what(description.match(/(?:^|[.!?]\s*)(?:я|мы|у меня|у нас|i|we|my|our)(?:['’](?:m|re|ve))?\s[^.!?]{3,220}/i)?.[0] ?? '')
  const out = new Set<string>()
  // the offer's and the kinds' short words count too ("муж на час"); the request's own sentence only its long ones
  const named = [what(profile.offer ?? ''), ...(profile.sellerKinds ?? [])]
  const short = [...named, ...(profile.rivalNames ?? [])].flatMap((s) => s.split(/[^\p{L}\p{N}]+/u)).filter((w) => w.length === 3)
  // places are no trade ("Самаре", "Перми" for Пермь), nor a partner's words ("магазины одежды" for an atelier: a
  // clothes shop is a partner, "furniture shops" for a handyman)
  const place = new Set((profile.areas ?? []).flatMap(words).map((w) => stem(w).slice(0, 4)))
  const partner = new Set((profile.segments ?? []).filter((x) => !peopleSegment(x)).flatMap(words).map(stem))
  for (const w of [...named.flatMap(words), ...words(own), ...(profile.rivalNames ?? []).flatMap(words), ...short]) {
    const s = stem(w)
    if (s.length < 3 || (s.length < 4 && !short.includes(w)) || STOP.has(s) || STOP.has(w.toLowerCase()) || GENERIC.has(s)) continue
    if (place.has(s.slice(0, 4)) || partner.has(s)) continue
    out.add(s)
  }
  return [...out].slice(0, 16)
}

/**
 * A title that names the seller's own trade by two words of its offer or kinds: "Ремонт одежды в Перми — адреса и
 * телефоны" for an atelier, "Репетиторы английского в Ростове" for an English tutor (it7 12-25: jsprav's atelier lists
 * were mined and their masters looked up by name). One shared word is not enough: "Магазины одежды" are partners.
 */
export function titleOfTrade(title: string, profile: Profile): boolean {
  const placeStems = new Set((profile.areas ?? []).flatMap(words).map(stem))
  const own = new Set(
    [(profile.offer ?? '').split(/\s(?:for|to|для|под)\s/i)[0], ...(profile.sellerKinds ?? [])]
      .flatMap(words)
      .map(stem)
      .filter((x) => x.length >= 4 && !STOP.has(x) && !GENERIC.has(x) && !placeStems.has(x))
  )
  const have = new Set(words(title).map(stem))
  return [...own].filter((x) => have.has(x)).length >= 2
}

/** Says that it offers a service: a studio, a master, prices, booking, call-outs, "I do". */
// (it12 12-27: «Курсы английского для детей и взрослых … Открыт набор в новые группы. Диагностика в подарок», «лидер
// в области корпоративного обучения иностранным языкам» passed as an English tutor's clients)
const PROVIDER =
  /кондитерск|пекарн|связаться со мной|студи|салон|мастер(?!-?класс)|служб|сервис|услуг|выезд|вызов|запис|прайс|цены|стоимост|портфолио|опыт работы|работаем|делаю|выполня|принимаю|предлагаю|гарантия|без посредник|муж на час|(?<![\p{L}])курс(?:ы|ов|ах)?(?![\p{L}])|открыт\p{L}* набор|набор в (?:нов\p{L}* )?групп|обучени\p{L}* (?:иностранн|язык|англ|детей|взросл)|в подарок|пробн\p{L}* (?:заняти|урок)|studio|salon|master|service|repair|book now|booking|appointment|call us|our team|price list|we offer|years of experience|licensed|insured|(?<![\p{L}])courses?(?![\p{L}])|enrol|trial lesson/iu
/**
 * A business whose kind word is a trade that serves people ("Швейное ателье", «Ваш личный портной», a barber's
 * «парикмахерская»): read only when the text does not ask for it (it15 12-30 ru-atelier-district-posts: «Ваш личный
 * портной · Швейное ателье» was listed as one who looks for an atelier; ru-tutor-parent-posts: «Александр Викторович ·
 * Репетитор по математике и физике» as one who looks for an English tutor, «Разговорный клуб английского» and «Языковой
 * клуб» as parents' groups; ru-tutor-students: «Modern English-центр Современного Английского Языка · Учебный центр» as a
 * partner). Only behind a word of the seller's own trade.
 */
const KIND_WORD = /ателье|(?<![\p{L}])портн(?:ой|ого|ые|ых|иха|ихи)(?![\p{L}])|швейн\p{L}*\s+(?:ателье|мастерск|цех|студи)|парикмахерск|автосервис|шиномонтаж|химчистк|(?<![\p{L}])репетитор(?:ы)?(?![\p{L}])|языков\p{L}*\s+(?:клуб|школ|центр|студи)|разговорн\p{L}*\s+клуб|учебн\p{L}*\s+центр|центр\p{L}*\s+(?:современн\p{L}*\s+)?(?:английск|иностранн)|(?<![\p{L}])english[-\s]+(?:центр|школ|клуб)|(?<![\p{L}])(?:atelier|tailors?|tailoring|seamstress|barbershop|tutors?)(?![\p{L}])|(?:language|speaking|conversation)\s+(?:club|school|cent(?:re|er))/iu
/** Mothers', parents', neighbours' groups and flea markets list «кружки, репетиторы» for their members: no rivals. */
const PEOPLE_GROUP = /мам[аыочи]|родител|сосед|подслушано|барахолк|(?<![\p{L}])(?:parents?|moms|mums|mothers|neighbou?rs?|flea)(?![\p{L}])/iu
/** Its own kind in its name or first words ("Швейное ателье", «Репетитор по математике»), not a list of what members ask. */
const ownKind = (text: string) => KIND_WORD.test(text.slice(0, 80)) && !PEOPLE_GROUP.test(text.slice(0, 80))
/** Asks for it: a client, not a seller. */
const ASKS =
  /ищу|ищем|нужен|нужна|нужно|нужны|посоветуйте|подскажите|порекомендуйте|кто (?:может|делает|сделает|знает)|где (?:найти|можно)|looking for|need (?:a|an|someone|help)|recommend|anyone know|who can|can anyone/i
/** A board where clients post jobs for the trade (orders, gigs): a place to find work, not a rival. */
const ORDERS = /подработк|шабашк|заказы|биржа|вакан|ищу мастера|нужен мастер|\bjobs?\b|\bgigs?\b|\btasks?\b|odd jobs/i
/** A place where the trade's own masters talk ("Форум для мастеров маникюра", "Ассоциация мастеров"). */
const GUILD = /для мастеров|мастеров|ассоциац|сообщество мастеров|профессионал|for (?:nail )?(?:techs|technicians|masters|pros|professionals)|association|guild/i

/** A text names the seller's trade. */
// a language tutor's trade said in general words: «иностранным языкам», «языковая школа», "language school" (it12 12-27:
// Big Ben, «лидер в области корпоративного обучения иностранным языкам», as an English tutor's client)
const LANGUAGE_TRADE = /^(?:англи|немец|франц|испан|итали|китай|япон|корей|engli|germa|frenc|spani|itali|chine|japan)/
const LANGUAGES = /иностранн\p{L}*\s+язык|языков\p{L}*\s+(?:школ|центр|курс|клуб)|language\s+(?:school|centre|center|courses?)|foreign\s+languages?/iu
export function namesTrade(text: string, trade: string[]): boolean {
  const have = new Set(words(text).map(stem))
  return trade.some((t) => have.has(t)) || (trade.some((t) => LANGUAGE_TRADE.test(t)) && LANGUAGES.test(text))
}

/**
 * A rival or the trade's own circle, not a client: it names the seller's trade and offers it (or is where its masters
 * gather), and does not ask for it; a board of orders for the trade is kept.
 */
export function rivalText(text: string, trade: string[]): boolean {
  if (!trade.length || !namesTrade(text, trade)) return false
  if (ORDERS.test(text)) return false
  if (ASKS.test(text.slice(0, 400)) && !PROVIDER.test(text.slice(0, 120))) return false
  return PROVIDER.test(text) || ownKind(text) || GUILD.test(text) || forTrade(text.slice(0, 200), trade) || madeToOrder(text.slice(0, 120), trade)
}

/**
 * The trade's thing made to order in a page's name: «Торты на заказ Апатиты» (it12 12-27 ru-bakery-messages, a cake
 * maker's VK group kept as a Tula baker's group), "Custom cakes". An asker's "где заказать торт" has no «на заказ» after it.
 */
function madeToOrder(text: string, trade: string[]): boolean {
  for (const m of text.matchAll(/(?<![\p{L}])([\p{L}-]{4,})\s+(?:на\s+заказ|под\s+заказ|ручной\s+работы)(?![\p{L}])|(?<![\p{L}])(?:custom|bespoke|handmade)\s+([\p{L}-]{4,})/giu))
    if (trade.includes(stem(m[1] ?? m[2]))) return true
  return false
}

/**
 * A group for the trade's own people, by its name: "Пряник | английский для учителей и репетиторов" for an English
 * tutor (it7 12-25), "for nail techs". Only a plural of a trade word after "для"/"for" counts.
 */
function forTrade(text: string, trade: string[]): boolean {
  for (const m of text.matchAll(/(?<![\p{L}])(?:для|for)\s+((?:[\p{L}-]+\s+){0,3}[\p{L}-]+)/giu)) {
    if (words(m[1]).some((w) => /(?:ов|ей|ев|s)$/i.test(w) && trade.includes(stem(w)))) return true
  }
  // "Все репетиторы в Ростове-на-Дону", "All tutors in Leeds": a directory of the trade (it10 12-25)
  for (const m of text.matchAll(/(?<![\p{L}])(?:все|all)\s+([\p{L}-]+)/giu)) {
    if (/(?:ы|и|s)$/i.test(m[1]) && trade.includes(stem(m[1]))) return true
  }
  return false
}

/** A client who asks, not a master who advertises ("Муж на час. ВОРОНЕЖ. ... поменять сантехнику"). */
export function advertises(text: string, trade: string[]): boolean {
  if (!namesTrade(text, trade)) return false
  // an ad says what it offers first ("Муж на час. ВОРОНЕЖ. ... кому нужно поменять сантехнику")
  if (PROVIDER.test(text.slice(0, 120)) && !/^(?:\s*\S+){0,3}\s*(?:ищу|ищем|нужен|нужна|посоветуйте|подскажите|looking for|need)/i.test(text)) return true
  return !ASKS.test(text.slice(0, 300)) && PROVIDER.test(text)
}

/** "партнёр, может присылать клиентов" / "partner who can send clients": shown below the clients themselves. */
export function partnerNote(ru: boolean): string {
  return ru ? 'партнёр: может присылать клиентов' : 'partner: can send clients'
}

/**
 * The district the request names, as people write it in group names: "в Кировском районе" -> "Кировский", "Ленинском"
 * -> "Ленинский", "Промышленном" -> "Промышленный"; "in the Highlands neighborhood" -> "Highlands".
 */
export function districtOf(description: string, area = ''): string | undefined {
  const ru = description.match(/([А-ЯЁ][а-яё]+?)(ом|ой|ем|ий|ый|ая|ом)\s+район/)
  if (ru) {
    const base = ru[1]
    return /[кгхжшщч]$/.test(base) ? `${base}ий` : `${base}ый`
  }
  const en = description.match(/\b(?:in|near)\s+(?:the\s+)?([A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+)?)\s+(?:neighbo(?:u)?rhood|district|area)\b/)
  if (en) return en[1]
  // the plan's area "Мотовилиха, Пермь", the part first: a Russian request names the town first ("в Перми, в
  // Мотовилихе"), so the part it names later is the district (it10 12-25: «Пермь» was taken for the district and
  // «Соседи Мотовилихинский район» ranked as another district's group)
  const first = laterPart(description, area)
  if (first) return first
  // the plan's area "Пермь, Мотовилиха": a part of the town that the request itself names ("в Мотовилихе"; it7 12-25,
  // no group of the district was searched), not a region, a state or a country
  const part = area.split(',')[1]?.trim() ?? ''
  const low = (x: string) => x.toLowerCase().replace(/ё/g, 'е')
  if (!/^[A-ZА-ЯЁ][\p{L}-]+(?:\s[A-ZА-ЯЁ][\p{L}-]+)?$/u.test(part) || /^[A-Z]{2}$/.test(part) || REGION_WORD.test(part) || US_STATE.test(part) || isCountry(part))
    return partAfterTown(description, area.split(',')[0].trim())
  return low(description).includes(low(part).slice(0, Math.max(4, part.length - 2))) ? part : undefined
}

/**
 * A part of the town the request names right after it, when the plan kept the town alone ("в Перми, в Мотовилихе"
 * with the plan's area "Пермь": it8 12-25, again no group of the district searched): in its own form, guessed from
 * the case («Мотовилихе» -> «Мотовилиха», «Сормове» -> «Сормово», «Марьине» -> «Марьино»).
 */
/** Where a place's name first stands in a request, in any case («Перми», «Мотовилихе»); -1 when it is not named. */
function placeAt(description: string, place: string): number {
  const w = place.toLowerCase().replace(/ё/g, 'е').split(/\s+/)[0] ?? ''
  if (w.length < 3) return -1
  const stem = !/[а-я]/.test(w) ? w : w.length > 5 ? w.slice(0, w.length - 2) : w.length > 3 ? w.slice(0, w.length - 1) : w
  return description.toLowerCase().replace(/ё/g, 'е').search(new RegExp(`(?<![\\p{L}])${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u'))
}

const partLike = (x: string) => /^[А-ЯЁ][\p{L}-]+(?:\s[А-ЯЁ][\p{L}-]+)?$/u.test(x) && !REGION_WORD.test(x) && !isCountry(x)

/** "Мотовилиха, Пермь" with a Russian request that names Пермь first: the area's first part is the district. */
function laterPart(description: string, area: string): string | undefined {
  const [a, b] = area.split(',').map((x) => x.trim())
  if (!a || !b || !/[а-яё]/i.test(description) || !partLike(a)) return undefined
  const pa = placeAt(description, a)
  const pb = placeAt(description, b)
  return pa >= 0 && pb >= 0 && pa > pb ? a : undefined
}

/** The town of an area whose district is `district`: its other part ("Мотовилиха, Пермь" -> "Пермь"). */
export function townOf(area: string, district: string | undefined): string {
  const parts = area.split(',').map((x) => x.trim()).filter(Boolean)
  if (!district) return parts[0] ?? ''
  const low = (x: string) => x.toLowerCase().replace(/ё/g, 'е')
  return parts.find((p) => low(p) !== low(district)) ?? parts[0] ?? ''
}

function partAfterTown(description: string, town: string): string | undefined {
  if (town.length < 3) return undefined
  // the town as the request writes it, in any case: its first word's start, then as many words as it has
  const words = town.split(/\s+/)
  const stem = words[0].toLowerCase().replace(/ё/g, 'е').slice(0, Math.max(3, Math.min(4, words[0].length - 1)))
  const at = description.toLowerCase().replace(/ё/g, 'е').search(new RegExp(`(?<![\\p{L}])${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u'))
  if (at < 0) return undefined
  const m = description.slice(at).match(new RegExp(`^(?:[\\p{L}-]+\\s+){${words.length - 1}}[\\p{L}-]+[,\\s]+(?:в|во|на)\\s+([А-ЯЁ][а-яё-]{3,}(?:\\s[А-ЯЁ][а-яё-]+)?)`, 'u'))
  // a region is no part of the town ("в Казани, в Татарстане", "в Чувашии", "в Подмосковье")
  if (!m || REGION_WORD.test(m[1]) || isCountry(m[1]) || /(?:стан[еа]?|ии|ье)$/.test(m[1]) || /^(?:Подмосков|Ленобласт|Кубан|Крым|Урал|Сибир|Поволж|Приморь|Забайкаль)/.test(m[1])) return undefined
  const w = m[1]
  if (/[а-яё]ой$/.test(w)) return w.replace(/ой$/, 'ая')
  if (/(?:ов|ев|ёв|ин|ын)е$/.test(w)) return w.replace(/е$/, 'о')
  if (/е$/.test(w)) return w.replace(/е$/, 'а')
  return w
}
const REGION_WORD = /(?<![\p{L}])(?:област|кра[йя]|республик|округ|region|county|province|oblast|state)/iu
const US_STATE =
  /^(?:alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|ontario|quebec|british columbia|alberta)$/i

/**
 * Another district of the town, by a group's name ("Подслушано Пермь Индустриальный район" for Мотовилиха; it7 12-25):
 * the adjective before "район" that is not the asked district's ("Мотовилихинский" is Мотовилиха's own).
 */
export function otherDistrict(name: string, district: string | undefined, places = ''): string | undefined {
  if (!district) return undefined
  const low = (x: string) => x.toLowerCase().replace(/ё/g, 'е')
  const d = low(district).slice(0, Math.max(4, district.length - 3))
  for (const m of name.matchAll(/([А-ЯЁ][а-яё]+(?:ий|ый|ой))\s+(?:район|р-н)/gu)) if (!low(m[1]).startsWith(d)) return m[1]
  // a district in a handle's Latin letters (it12 12-27: «Telegram: View @sverdlovskiy_perm» kept for an atelier in
  // Motovilikha); the town's own adjective ("permskiy") and the district's are not another district
  const own = [district, ...places.split(/[\s,]+/)].filter((x) => x.length >= 4).map((x) => latin(x).slice(0, 4))
  for (const h of name.matchAll(/(?:@|t\.me\/(?:s\/)?|vk\.(?:com|ru)\/)([A-Za-z0-9_.-]{4,})/g))
    for (const w of h[1].toLowerCase().split(/[^a-z]+/))
      if (/^[a-z]{4,}(?:skiy|skij|skii|sky|skoy|skoi)$/.test(w) && !own.some((o) => w.startsWith(o))) return w
  return undefined
}
const LATIN: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' }
const latin = (s: string) => [...s.toLowerCase()].map((ch) => LATIN[ch] ?? ch).join('').replace(/[^a-z]/g, '')

/**
 * An authority's own channel or page, by its name and description: "Глава Администрации Кировского района" (it8
 * 12-25: @admkir63 ranked first among Samara residents' groups for a nail salon). Its readers live there, but it
 * posts the authority's news: no place for a seller's post. Read on the head of the page only: a residents' group's
 * posts quote the administration often.
 */
const OFFICIAL =
  /(?<![\p{L}])(?:глав[аы]\s+(?:администрации|района|города|округа|муниципал\p{L}*)|администраци[яи]\s+(?:[\p{L}.-]+\s+){0,3}?(?:район\p{L}*|город\p{L}*|округ\p{L}*|поселени\p{L}*|г\.\s*о\.|г\.)|официальн\p{L}*\s+(?:канал|групп\p{L}*|страниц\p{L}*|сообществ\p{L}*|аккаунт)\s+(?:[\p{L}.-]+\s+){0,2}?(?:администрац|мэри|правительств|департамент|министерств|дум[аы]|управ|префектур|главы)|official\s+(?:channel|page|group|account)\s+(?:of|for)\s+(?:the\s+)?(?:[\p{L}.-]+\s+){0,3}?(?:council|government|municipality|mayor|borough|county|ministry|department)|(?:city|borough|county|district|town|parish)\s+council(?:'s)?\s+official)/iu
// a school's or kindergarten's own channel (it9 12-25: "МБОУ Школа 40 города Ростова-на-Дону" got a tutor's post);
// a parents' chat of the school is where parents talk and stays ("Общешкольный родительский чат МБОУ СОШ №6")
const INSTITUTION = /(?<![\p{L}])(?:МБОУ|МАОУ|ГБОУ|МКОУ|МОУ|МБДОУ|МАДОУ|ГБДОУ|ГБПОУ|ГАПОУ)(?![\p{L}])|(?:школ[аы]|гимнази[яи]|лице[йя]|детск\p{L}*\s+сад)\s*(?:№|N|#)\s*\d+/iu
const PARENTS_CHAT =
  /родительск\p{L}*\s+(?:чат|комитет|сообществ|групп|клуб)|(?:чат|групп\p{L}*|сообществ\p{L}*)\s+(?:для\s+)?родител|родкомитет|parents?['’]?\s+(?:chat|group|association|forum)|(?<![\p{L}])PTA(?![\p{L}])/iu
export function officialChannel(head: string): boolean {
  return OFFICIAL.test(head.slice(0, 500)) || institutionChannel(head)
}

/** A school's or kindergarten's own channel, not its parents' chat. */
export function institutionChannel(head: string): boolean {
  const h = head.slice(0, 500)
  return INSTITUTION.test(h) && !PARENTS_CHAT.test(h)
}

// a shop's own group: its mall and floor, its sizes, its new collection (it9 12-25: «ПЕРМЬ • 42-56 размеры • МАЛИБУ |
// ПЛАТЬЯ … ТЦ КВАРТЕТ, 2 этаж» got an atelier's post)
const SHOP_GROUP =
  /(?<![\p{L}])(?:ТЦ|ТРЦ|ТРК)(?![\p{L}])\s*[«"]?\p{L}|(?<![\p{L}\d])\d{2}\s*[-–]\s*\d{2}\s*размер|размер\p{L}*\s*\d{2}\s*[-–]\s*\d{2}|нов\p{L}*\s+коллекци|в наличии|шоу-?рум|новости компании|крупнейш\p{L}*\s+(?:агентств|компани|сет)|(?<![\p{L}])сайт:\s*\S+\.[a-zа-я]{2,}|(?<![\p{L}])(?:new collection|in stock|showroom|our company)(?![\p{L}])/iu
/** A shop's or a company's own group or channel, where it posts its goods and news; not a town's community. */
export function shopGroup(head: string): boolean {
  const h = head.slice(0, 300)
  return SHOP_GROUP.test(h) && !COMMUNITY.test(h)
}

/** Where a local service's clients gather and can be written to: the town's and district's own community groups. */
/** A town's or district's own community: its neighbours, parents, flea market, residents' chat. */
const COMMUNITY =
  /подслушано|соседи|мам[аыо]|мамочк|родител|барахолк|жител|микрорайон|(?<![\p{L}])район|(?<![\p{L}])жк(?![\p{L}])|типичн|neighbo|\bmoms?\b|\bmums?\b|parents|residents|community|buy\s*(?:and|&|\/)\s*sell|swap/iu
export function communityGroup(text: string): boolean {
  return COMMUNITY.test(text)
}

const SCHOOL = /(?<![\p{L}])(?:школьник\p{L}*|школ[аеуы]|класс\p{L}*|егэ|огэ|ЦТ|ЦЭ|school\p{L}*|pupils?|grades?|gcse)(?![\p{L}])/iu
const KIDS = /(?<![\p{L}])(?:дет(?:и|ей|ям|ьми|ск\p{L}*)|ребён\p{L}*|ребен\p{L}*|малыш\p{L}*|родител\p{L}*|kids?|children|child|toddlers?|parents?)(?![\p{L}])/iu

/** Whose parents a request's service is for, by its own words: school pupils, younger children, or neither. */
export function childAudience(request: string): 'school' | 'kids' | undefined {
  // a school subject's tutor teaches school pupils, their age unsaid (it12 12-27 Minsk: no parents' groups searched)
  if (!KIDS.test(request) && !/школьник|pupil/i.test(request)) return schoolSubject(request) ? 'school' : undefined
  return SCHOOL.test(request) ? 'school' : 'kids'
}

/**
 * The searches for a town's community groups. A children's service's clients are the parents: their own groups come
 * first (it6 12-24: "группы ВКонтакте и чаты в Telegram для родителей школьников" got one "мамы ... чат" search and
 * two parents' groups; a top agent searches the parents' groups and chats by name).
 */
export function communityQueries(ru: boolean, town: string, district?: string, audience?: 'school' | 'kids'): string[] {
  if (!town) return []
  const parents = !audience
    ? []
    : ru
      ? audience === 'school'
        ? [`родители школьников ${town} вконтакте`, `родительский чат школа ${town} telegram`]
        : [`родители ${town} вконтакте`, `мамы малышей ${town} telegram`]
      : audience === 'school'
        ? [`${town} school parents facebook group`, `${town} parents group`]
        : [`${town} parents facebook group`, `${town} toddler parents group`]
  return ru
    ? [
        ...parents,
        // "Кировский район", or a district named by its own name ("Мотовилиха": «подслушано Мотовилиха»)
        ...(!district
          ? []
          : /(?:ий|ый|ой)$/.test(district)
            ? [`${district} район ${town} группа`, `подслушано ${district} ${town}`, `соседи ${district} район ${town}`]
            : [`подслушано ${district}`, `${district} ${town} группа вконтакте`, `${district} чат telegram`]),
        `подслушано ${town}`,
        `мамы ${town} чат`,
        // a flea market is where neighbours sell things; parents look for a children's service in their own groups
        // (it12 12-27 Minsk: 7 of a maths tutor's 17 groups were flea markets, one for mobile phones)
        ...(audience ? [] : [`барахолка ${town} вконтакте`]),
      ]
    : [...parents, ...(district ? [`${district} ${town} neighbors facebook group`, `${district} ${town} community group`] : []), `${town} moms facebook group`, `${town} community facebook group`]
}

/**
 * About how many whole years ago a Reddit post was made, by its id (ids grow with time: "w30g4o" mid-2022, "17hjv35"
 * late 2023), for a thread read only from its search snippet, which shows no date (it7 12-25: a 2023 "recommended
 * handyman" thread as a client asking now). Approximate marks, a quarter year of slack.
 */
const REDDIT_MARKS: Array<[string, number]> = [['7mjw12', 2018], ['ejwv9s', 2020], ['kndt4q', 2021], ['rtbmzt', 2022], ['1000000', 2022.95], ['18v0000', 2024], ['1hq0000', 2025]]
export function redditAge(url: string, now: number): number | undefined {
  const m = url.match(/reddit\.com\/r\/[^/]+\/comments\/([a-z0-9]{5,8})(?:\/|$)/i)
  if (!m) return undefined
  const v = parseInt(m[1].toLowerCase(), 36)
  const pts = REDDIT_MARKS.map(([id, y]) => [parseInt(id, 36), y] as const)
  let i = pts.findIndex(([x]) => v <= x)
  if (i <= 0) i = i === 0 ? 1 : pts.length - 1
  const [a, ya] = pts[i - 1]
  const [b, yb] = pts[i]
  const year = ya + ((v - a) / (b - a)) * (yb - ya)
  const nowYear = 1970 + now / (365.25 * 24 * 3600 * 1000)
  return Math.max(0, Math.floor(nowYear - year - 0.25))
}

/**
 * A local service's client asks for the trade itself: their words or the thread name one of its words (it7 12-25:
 * four people in Leeds short-let threads kept as a handyman's clients). No trade words known: no judgement.
 */
export function asksForTrade(text: string, profile: Profile, description = ''): boolean {
  const trade = tradeStems(profile, description)
  return !trade.length || namesTrade(text, trade)
}

/**
 * How old a post is, in years, by the date written near its author's name ("12.03.2015", "March 2019", "5 лет назад",
 * "3 yr. ago"); undefined when the page shows none. Why (ru14 12-24): the handyman's "clients" were people who asked
 * on forumhouse and otvet.mail.ru years ago; a top agent writes only to people who asked recently.
 */
export function postAge(text: string, asker: string, now: number): number | undefined {
  const at = asker ? text.toLowerCase().indexOf(asker.toLowerCase().slice(0, 12)) : -1
  const near = (at >= 0 ? text.slice(Math.max(0, at - 200), at + 400) : text.slice(0, 600))
    // a profile's "member since 2012" or a page's "© 2015–2026" is not when the post was written
    .replace(/(?:member since|joined|registered|since|регистрац\p{L}*|зарегистрирован\p{L}*|на форуме с|с нами с|©)[^\n]{0,25}/giu, ' ')
  const ago = near.match(/(\d{1,2})\s*(?:лет|года?|years?|yrs?\.?)\s*(?:назад|ago)/i)
  if (ago) return Number(ago[1])
  if (/(?:год|year|yr\.?)\s*(?:назад|ago)/i.test(near)) return 1
  const year = new Date(now).getUTCFullYear()
  const years = [...near.matchAll(/(?<!\d)(20[0-3]\d)(?!\d)/g)].map((m) => Number(m[1])).filter((y) => y <= year)
  if (!years.length) return undefined
  return year - Math.max(...years)
}
