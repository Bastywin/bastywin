import type { Brief, Profile } from './types'

/**
 * Where to search (owner 12-22: "the quality and quantity of searches" matter most). A small model filled the
 * "places to search" with industries ("Financial services technology") when the website named no city, and the
 * searches became "<buyer type> Financial services technology". Places are places: cities, regions, countries.
 * A business that sells across a whole country is searched city by city through that country's biggest cities,
 * which keeps a long search busy with good, different searches for hours.
 */

const COUNTRIES: Array<{ names: RegExp; cities: string[] }> = [
  {
    names: /^(the )?(united states( of america)?|usa|u\.?s\.?a?\.?|america|nationwide|сша)$/i,
    cities: [
      'New York, NY', 'Los Angeles, CA', 'Chicago, IL', 'Houston, TX', 'Phoenix, AZ', 'Philadelphia, PA', 'San Antonio, TX',
      'San Diego, CA', 'Dallas, TX', 'Austin, TX', 'Jacksonville, FL', 'San Jose, CA', 'Columbus, OH', 'Charlotte, NC',
      'Indianapolis, IN', 'San Francisco, CA', 'Seattle, WA', 'Denver, CO', 'Washington, DC', 'Nashville, TN',
      'Oklahoma City, OK', 'Boston, MA', 'Las Vegas, NV', 'Portland, OR', 'Detroit, MI', 'Louisville, KY', 'Memphis, TN',
      'Baltimore, MD', 'Milwaukee, WI', 'Albuquerque, NM', 'Tucson, AZ', 'Sacramento, CA', 'Kansas City, MO', 'Atlanta, GA',
      'Miami, FL', 'Raleigh, NC', 'Omaha, NE', 'Minneapolis, MN', 'Tulsa, OK', 'Cleveland, OH', 'Tampa, FL',
      'New Orleans, LA', 'Pittsburgh, PA', 'Cincinnati, OH', 'St. Louis, MO', 'Orlando, FL', 'Salt Lake City, UT',
      'Richmond, VA', 'Hartford, CT', 'Birmingham, AL', 'Buffalo, NY', 'Grand Rapids, MI', 'Boise, ID', 'Des Moines, IA',
      'Charleston, SC', 'Madison, WI', 'Fort Worth, TX', 'Irvine, CA', 'Scottsdale, AZ', 'Stamford, CT',
    ],
  },
  {
    names: /^(the )?(united kingdom|uk|u\.k\.|great britain|britain|england)$/i,
    cities: [
      'London', 'Manchester', 'Birmingham', 'Leeds', 'Glasgow', 'Liverpool', 'Bristol', 'Sheffield', 'Edinburgh',
      'Leicester', 'Nottingham', 'Newcastle', 'Cardiff', 'Belfast', 'Southampton', 'Brighton', 'Reading', 'Cambridge',
      'Oxford', 'Aberdeen',
    ],
  },
  {
    names: /^canada$/i,
    cities: ['Toronto', 'Montreal', 'Vancouver', 'Calgary', 'Edmonton', 'Ottawa', 'Winnipeg', 'Quebec City', 'Hamilton', 'Kitchener', 'Victoria', 'Halifax', 'Saskatoon', 'Regina', 'London, Ontario'],
  },
  {
    names: /^australia$/i,
    cities: ['Sydney', 'Melbourne', 'Brisbane', 'Perth', 'Adelaide', 'Gold Coast', 'Canberra', 'Newcastle NSW', 'Hobart', 'Darwin'],
  },
  {
    names: /^(germany|deutschland|германия)$/i,
    cities: ['Berlin', 'Hamburg', 'München', 'Köln', 'Frankfurt', 'Stuttgart', 'Düsseldorf', 'Leipzig', 'Dortmund', 'Essen', 'Bremen', 'Dresden', 'Hannover', 'Nürnberg'],
  },
  {
    names: /^(france|франция)$/i,
    cities: ['Paris', 'Marseille', 'Lyon', 'Toulouse', 'Nice', 'Nantes', 'Strasbourg', 'Montpellier', 'Bordeaux', 'Lille'],
  },
  {
    names: /^(spain|españa|испания)$/i,
    cities: ['Madrid', 'Barcelona', 'Valencia', 'Sevilla', 'Zaragoza', 'Málaga', 'Murcia', 'Palma', 'Bilbao', 'Alicante'],
  },
  {
    names: /^(italy|italia|италия)$/i,
    cities: ['Roma', 'Milano', 'Napoli', 'Torino', 'Palermo', 'Genova', 'Bologna', 'Firenze', 'Bari', 'Verona'],
  },
  {
    names: /^(russia|россия|рф|российская федерация|по всей россии)$/i,
    cities: [
      'Москва', 'Санкт-Петербург', 'Новосибирск', 'Екатеринбург', 'Казань', 'Нижний Новгород', 'Челябинск', 'Красноярск',
      'Самара', 'Уфа', 'Ростов-на-Дону', 'Омск', 'Краснодар', 'Воронеж', 'Пермь', 'Волгоград', 'Саратов', 'Тюмень',
      'Тольятти', 'Ижевск', 'Барнаул', 'Ульяновск', 'Иркутск', 'Хабаровск', 'Ярославль', 'Владивосток', 'Томск',
      'Оренбург', 'Кемерово', 'Калининград',
    ],
  },
  {
    names: /^(kazakhstan|казахстан)$/i,
    cities: ['Алматы', 'Астана', 'Шымкент', 'Караганда', 'Актобе'],
  },
  {
    names: /^(belarus|беларусь|белоруссия)$/i,
    cities: ['Минск', 'Гомель', 'Могилёв', 'Витебск', 'Гродно', 'Брест'],
  },
  // the rest of Europe and nearby, for small businesses anywhere (owner 12-23: "in Russia, in Europe, anywhere")
  { names: /^(the )?(netherlands|holland|nederland|нидерланды|голландия)$/i, cities: ['Amsterdam', 'Rotterdam', 'Den Haag', 'Utrecht', 'Eindhoven', 'Groningen', 'Tilburg', 'Almere', 'Breda', 'Nijmegen'] },
  { names: /^(belgium|belgië|belgique|бельгия)$/i, cities: ['Brussels', 'Antwerpen', 'Gent', 'Charleroi', 'Liège', 'Brugge', 'Leuven', 'Namur'] },
  { names: /^(austria|österreich|австрия)$/i, cities: ['Wien', 'Graz', 'Linz', 'Salzburg', 'Innsbruck', 'Klagenfurt'] },
  { names: /^(switzerland|schweiz|suisse|швейцария)$/i, cities: ['Zürich', 'Genève', 'Basel', 'Bern', 'Lausanne', 'Luzern', 'Winterthur', 'Lugano'] },
  { names: /^(ireland|republic of ireland|éire|ирландия)$/i, cities: ['Dublin', 'Cork', 'Limerick', 'Galway', 'Waterford'] },
  { names: /^(poland|polska|польша)$/i, cities: ['Warszawa', 'Kraków', 'Wrocław', 'Łódź', 'Poznań', 'Gdańsk', 'Szczecin', 'Lublin', 'Katowice', 'Bydgoszcz'] },
  { names: /^(czechia|czech republic|česko|чехия)$/i, cities: ['Praha', 'Brno', 'Ostrava', 'Plzeň', 'Liberec', 'Olomouc'] },
  { names: /^(portugal|португалия)$/i, cities: ['Lisboa', 'Porto', 'Braga', 'Coimbra', 'Faro', 'Funchal'] },
  { names: /^(sweden|sverige|швеция)$/i, cities: ['Stockholm', 'Göteborg', 'Malmö', 'Uppsala', 'Västerås', 'Örebro'] },
  { names: /^(denmark|danmark|дания)$/i, cities: ['København', 'Aarhus', 'Odense', 'Aalborg'] },
  { names: /^(norway|norge|норвегия)$/i, cities: ['Oslo', 'Bergen', 'Trondheim', 'Stavanger'] },
  { names: /^(finland|suomi|финляндия)$/i, cities: ['Helsinki', 'Espoo', 'Tampere', 'Turku', 'Oulu'] },
  { names: /^(greece|hellas|греция)$/i, cities: ['Athens', 'Thessaloniki', 'Patras', 'Heraklion', 'Larissa'] },
  { names: /^(serbia|srbija|сербия)$/i, cities: ['Beograd', 'Novi Sad', 'Niš', 'Kragujevac', 'Subotica'] },
  { names: /^(turkey|türkiye|турция)$/i, cities: ['İstanbul', 'Ankara', 'İzmir', 'Bursa', 'Antalya', 'Adana', 'Konya'] },
  { names: /^(the )?(uae|united arab emirates|emirates|оаэ|эмираты)$/i, cities: ['Dubai', 'Abu Dhabi', 'Sharjah', 'Ajman'] },
  // "Georgia" alone is also a US state: the country only by its Russian or own name
  { names: /^(грузия|sakartvelo)$/i, cities: ['Тбилиси', 'Батуми', 'Кутаиси'] },
  { names: /^(armenia|армения)$/i, cities: ['Ереван', 'Гюмри', 'Ванадзор'] },
  { names: /^(uzbekistan|узбекистан)$/i, cities: ['Ташкент', 'Самарканд', 'Бухара', 'Наманган', 'Андижан'] },
  { names: /^(kyrgyzstan|кыргызстан|киргизия)$/i, cities: ['Бишкек', 'Ош'] },
  { names: /^(kenya|кения)$/i, cities: ['Nairobi', 'Mombasa', 'Kisumu', 'Nakuru', 'Eldoret'] },
  {
    names: /^(europe|the eu|eu|european union|европа|евросоюз|ес)$/i,
    cities: ['Berlin', 'Paris', 'Madrid', 'Roma', 'Amsterdam', 'Wien', 'Warszawa', 'Praha', 'Brussels', 'Milano', 'Barcelona', 'München', 'Stockholm', 'Lisboa', 'Dublin', 'København', 'Hamburg', 'Lyon'],
  },
]

/** Markets a request names that have no city list here ("export to China"). */
const OTHER_COUNTRIES =
  /^(?:china|japan|india|mexico|brazil|(?:south )?korea|israel|asia|africa|latin america|middle east|scandinavia|китай|япония|индия|мексика|бразилия|корея|израиль|азия|африка|латинская америка|ближний восток|скандинавия)$/i

/** A country or a market ("US", "the UK", "EU", "США", "Европа"): a place, never the name of a thing or a firm. */
export function isCountry(text: string): boolean {
  const t = text.trim().replace(/\s+/g, ' ')
  return Boolean(t) && (OTHER_COUNTRIES.test(t) || COUNTRIES.some((c) => c.names.test(t)))
}

/** A big city a text names ("ул. Ленина 5, Тольятти" -> Тольятти), from the countries' city lists. */
export function knownCity(text: string): string | undefined {
  for (const c of COUNTRIES) for (const city of c.cities) if (namesPlace(text, city)) return city
  return undefined
}

/** The biggest cities of a whole country (a long search goes through them one by one), else undefined. */
export function citiesOf(area: string): string[] | undefined {
  const a = area.replace(/\(.*?\)/g, '').trim()
  return COUNTRIES.find((c) => c.names.test(a))?.cities
}

// markets and industries are not places ("Financial services technology", "HR Technology", "B2B SaaS")
const NOT_A_PLACE =
  /technolog|software|industr|services|\bservice\b|market|sector|\btools?\b|platform|enablement|fintech|finance|financial|consult|healthcare|\bb2b\b|\bb2c\b|saas|retail|e-?commerce|online|digital|segment|niche|vertical|enterprise|small business|smb|отрасл|рынок|сфера|технолог|сервис|услуг|онлайн/i

/** A place: a city, region or country, not an industry, and short. */
export function isPlace(area: string): boolean {
  const a = area.trim()
  return a.length > 1 && a.split(/\s+/).length <= 5 && !NOT_A_PLACE.test(a)
}

/** The business's own name and product names: searching for them finds the seller, never a buyer. */
export function brandWords(brief: Brief, profile: Profile): string[] {
  const out = new Set<string>()
  try {
    const host = new URL(/^https?:\/\//.test(brief.website ?? '') ? brief.website! : `https://${brief.website}`).hostname
    const stem = host.replace(/^www\./, '').split('.')[0]
    if (stem.length >= 4) out.add(stem.toLowerCase())
  } catch {
    // no website
  }
  // product names are written like names: 401kAI, HubSpot, iPhone (mixed case inside one word)
  for (const t of `${profile.offer} ${profile.keywords.join(' ')} ${brief.description}`.split(/[^\p{L}\p{N}]+/u)) {
    if (/\p{Ll}\p{Lu}/u.test(t) && t.length >= 4) out.add(t.toLowerCase())
  }
  return [...out]
}

/**
 * The profile as the search needs it: places only (an industry in "areas" becomes nothing), and no buyer type,
 * job title, keyword or buying moment that names the business itself.
 */
const stem5 = (w: string) => w.toLowerCase().slice(0, 5)
const wordsOf = (s: string) => s.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3)

/**
 * A text naming a business of the seller's own kind (the task test set: for a beauty salon the model listed "local
 * beauty salons" as buyers): every word of one of the seller's kinds is in it ("Салон красоты DeVille").
 */
export function competitorText(text: string, kinds: string[] | undefined): boolean {
  const have = new Set(wordsOf(text).map(stem5))
  return (kinds ?? []).some((k) => {
    const need = wordsOf(k).map(stem5)
    return need.length > 0 && need.every((w) => have.has(w))
  })
}

/**
 * A buyer described by age, sex or income ("женщины 25-55 лет", "high-income women"): not searchable, and the task
 * test set saw it turn into lists of the richest women and their names. Such segments are dropped.
 */
const DEMOGRAPHIC = /\b\d{2}\s*[-–]\s*\d{2}\b|\b(?:women|men|males?|females?|girls|boys|income|wealthy|affluent|millennials)\b|женщин|мужчин|девушк|возраст|доход|состоятельн|обеспеченн/i

/** Every buyer the model named is a business like the seller: the profile is the seller's rivals, not its clients. */
export function onlyRivals(profile: Profile): boolean {
  return profile.segments.length > 0 && profile.segments.every((s) => competitorText(s, profile.sellerKinds))
}

/**
 * Who sends clients to a business that serves private people, when the model twice named only its rivals: those
 * who buy it for their people or send their own clients to it (the task test set: a Kazan salon's buyers were
 * "владельцы салонов красоты" in every answer of the smallest model). The person sees and can change them.
 */
export function partnerSegments(ru: boolean, health = false, trade = ''): string[] {
  // a clinic's patients come through employers' health plans, schools and brokers, not wedding agencies (12-23 test)
  if (health)
    return ru
      ? ['компании: ДМС и льготы сотрудникам', 'школы и детские сады', 'страховые брокеры', 'спортивные клубы', 'сообщества жителей района']
      : ['employers: staff health benefits', 'schools and daycares', 'HR and benefits brokers', 'community groups', 'gyms and sports clubs']
  const t = tradeOf(trade)
  if (t) return ru ? t.ru : t.en
  return ru
    ? ['компании: подарки и льготы сотрудникам', 'свадебные и event-агентства', 'гостиницы', 'фитнес-клубы', 'фотостудии']
    : ['employers: staff perks and gift cards', 'wedding and event agencies', 'hotels', 'fitness clubs', 'schools and daycares']
}

/**
 * Who sends clients to each trade that serves private people: those whose own customers need it at the same moment
 * (it3 12-24: an English tutor in Krasnodar got the salon's partners, wedding agencies and hotels; a handyman got
 * developers). A salon's, and any other trade's, stay the list above.
 */
const TRADES: Array<{ re: RegExp; not?: RegExp; ru: string[]; en: string[]; rolesRu: string[]; rolesEn: string[] }> = [
  {
    re: /репетитор|учител|преподава|подготовк\S* к (?:егэ|огэ|цт|экзам)|tutor|teacher|lessons?\b/i,
    ru: ['школы', 'детские сады', 'детские центры и кружки', 'родительские сообщества района'],
    en: ['schools', 'daycares and kindergartens', "children's centres and clubs", 'parent groups of the area'],
    rolesRu: ['завуч', 'классный руководитель', 'администратор детского центра'],
    rolesEn: ['school administrator', 'class teacher', "children's centre manager"],
  },
  {
    re: /уборк|клининг|cleaning|\bmaids?\b|housekeep/i,
    ru: ['агентства недвижимости', 'хозяева квартир посуточно', 'управляющие компании и ТСЖ', 'ремонтные бригады: уборка после ремонта'],
    en: ['estate agents', 'short-term rental hosts', 'property managers and HOAs', 'renovation crews: after-build cleaning'],
    rolesRu: ['риелтор', 'управляющий домом', 'прораб'],
    rolesEn: ['estate agent', 'property manager', 'site foreman'],
  },
  {
    re: /мастер на час|сантехн|электрик|мелк\S* ремонт|бытов\S* ремонт|сборк\S* мебел|ремонт квартир|handyman|plumb|electrician|odd jobs|furniture assembl/i,
    ru: ['управляющие компании и ТСЖ', 'агентства недвижимости', 'хозяева квартир посуточно', 'мебельные и кухонные магазины'],
    en: ['property managers and HOAs', 'estate agents', 'short-term rental hosts', 'furniture and kitchen shops'],
    rolesRu: ['управляющий домом', 'риелтор', 'администратор мебельного магазина'],
    rolesEn: ['property manager', 'estate agent', 'furniture store manager'],
  },
  {
    re: /торт|кондитер|выпечк|пекар|десерт|кейтеринг|\bcakes?\b|baker|pastr|dessert|cater/i,
    ru: ['организаторы праздников', 'кафе без своих десертов', 'свадебные агентства', 'детские аниматоры'],
    en: ['party planners', 'cafes without their own desserts', 'wedding agencies', "children's party hosts"],
    rolesRu: ['организатор праздников', 'управляющий кафе', 'свадебный организатор'],
    rolesEn: ['party planner', 'cafe manager', 'wedding planner'],
  },
  {
    re: /ателье|портн|швея|пошив|подгонк|tailor|alteration|seamstress/i,
    ru: ['свадебные салоны', 'магазины одежды без подгонки', 'театры и танцевальные студии'],
    en: ['bridal shops', 'clothing stores without alterations', 'theatres and dance studios'],
    rolesRu: ['администратор свадебного салона', 'управляющий магазином одежды'],
    rolesEn: ['bridal shop manager', 'clothing store manager'],
  },
  {
    re: /автосервис|авторемонт|шиномонтаж|car repair|auto repair|mechanic/i,
    ru: ['автосалоны с пробегом', 'страховые агенты', 'такси и каршеринг'],
    en: ['used-car dealers', 'insurance agents', 'taxi and car-sharing firms'],
    rolesRu: ['менеджер автосалона', 'страховой агент'],
    rolesEn: ['used-car dealer', 'insurance agent'],
  },
  {
    re: /груминг|выгул|передержк|кинолог|dog walk|groom|pet sitt/i,
    ru: ['ветклиники', 'зоомагазины', 'кинологические клубы'],
    en: ['vets', 'pet shops', 'dog training clubs'],
    rolesRu: ['администратор ветклиники', 'управляющий зоомагазином'],
    rolesEn: ['vet clinic manager', 'pet shop manager'],
  },
  {
    // a home manicurist got "компании: подарки и льготы сотрудникам" and a metrology firm as a partner (it6 12-24):
    // those whose own clients get ready for a day out send a beauty master clients; a salon (gift cards for staff,
    // hotel guests) keeps the list above
    re: /маникюр|педикюр|ногт|нейл|бров|ресниц|визаж|макияж|парикмах|стилист|наращиван|manicure|pedicure|\bnails?\b|\bbrows?\b|lash|make-?up|hairdress|hair stylist/i,
    not: /салон|(?<![\p{L}])спа(?![\p{L}])|\bsalon|\bspa\b/iu,
    ru: ['свадебные салоны', 'фотостудии', 'фитнес-клубы и студии танцев', 'магазины косметики'],
    en: ['bridal shops', 'photo studios', 'gyms and dance studios', 'beauty supply shops'],
    rolesRu: ['администратор свадебного салона', 'администратор фотостудии', 'администратор фитнес-клуба'],
    rolesEn: ['bridal shop manager', 'photo studio manager', 'gym manager'],
  },
]
const tradeOf = (text: string) => (text.trim() ? TRADES.find((t) => t.re.test(text) && !t.not?.test(text)) : undefined)
/** The words a profile says its trade in. */
export const tradeText = (p: Profile) => [p.offer, ...(p.sellerKinds ?? []), ...(p.sellerWords ?? []), ...(p.keywords ?? []).slice(0, 4)].join(' ')

/** A clinic, a dentist, a doctor: those who send it clients are other organisations than a salon's. */
const HEALTH_KIND = /стоматолог|клиник|врач|медицин|ортодонт|педиатр|\bdent|clinic|doctor|medical|orthodont|pediatric|physio|chiropract/i

export function healthBusiness(profile: Profile): boolean {
  return HEALTH_KIND.test([...(profile.sellerKinds ?? []), profile.offer].join(' '))
}

/** Buyers named as private people by their need ("клиенты, ищущие уход за лицом", "patients looking for a dentist"). */
const PEOPLE_SEGMENT = /клиент|ищущ|нуждающ|люди|жител|пациент|покупател|физическ\S* лиц|частн\S* (?:лиц|владельц|клиент)|владельц\S* (?:квартир|жиль|дом)|родител|people|clients?|customers?|patients?|looking for|seeking|residents|locals|homeowners|households|parents|private individuals/i

/**
 * A business that serves private people (a salon, a clinic, a tutor) whose profile names only those people (or its
 * rivals): searched as such, the smallest model looked for "клиенты Казань". Those who send it clients are added.
 */
export function onlyPeopleBuyers(profile: Profile): boolean {
  const people = (s: string) => PEOPLE_SEGMENT.test(s) || competitorText(s, profile.sellerKinds)
  const kinds = profile.sellerKinds ?? []
  // job titles alone say nothing of who buys: enough for a salon, a clinic, a tutor (12-23 test: only
  // "менеджеры по маркетингу"), never for a firm that sells to firms (its buyers may well be "HR managers")
  const servesPeople = profile.segments.some(people) || PEOPLE_KIND.test(kinds.join(' '))
  return (
    profile.buyerKind !== 'business' &&
    kinds.length > 0 &&
    profile.segments.length > 0 &&
    servesPeople &&
    profile.segments.every((s) => people(s) || staffSegment(s))
  )
}

/** Kinds of organisation, someone to reach (a hotel, an agency, a school): not a person, not a job title. */
const ORG_SEGMENT =
  /компани|организац|агентств|гостиниц|отел|клуб|школ(?!ьни)|детск|фирм|предприят|офис|магазин|студи|работодател|брокер|сообществ|employer|compan|agenc|hotel|club|school|daycare|firm|office|store|shop|studio|venue|broker|communit|\bgyms?\b/i
/**
 * A segment of private people ("клиенты, ищущие уход за лицом"): found where they ask, not by a search for the segment
 * itself (12-23 test: cut at its comma, it was searched as "клиенты Казань" and gave client-manager job lists).
 */
const KIND_FILLER = /^(?:компа|услуг|подар|льгот|сотру|район|групп|сообщ|employ|staff|perks|gift|cards|servi|group|commu|their|other|witho|кроме|своих|этой|своей)$/
/**
 * A list entry that may send a local service clients: its name names one of the kinds of organisation the profile
 * looks for (a wedding agency, a photo studio, a school). Why (it3 12-24): a salon page's "salons nearby" became
 * name searches for rival salons ("Студия красоты Winner"), each costing a search.
 */
export function partnerName(name: string, profile: Profile): boolean {
  const kinds = profile.segments.filter((s) => !peopleSegment(s) && !PEOPLE_SEGMENT.test(s))
  const want = new Set(kinds.flatMap((k) => wordsOf(k).filter((w) => w.length >= 4).map(stem5)).filter((w) => !KIND_FILLER.test(w)))
  return wordsOf(name).some((w) => w.length >= 4 && want.has(stem5(w)))
}

export function peopleSegment(s: string): boolean {
  // "клиенты, ищущие помощь ... для школьников" is people whatever its tail names (it4: "школ" in "школьников" made
  // it a segment to search, "клиенты association Ростов-на-Дону")
  const head = s.split(/[,(:;—–]| - /)[0]
  if (head !== s && PEOPLE_SEGMENT.test(head) && !ORG_SEGMENT.test(head)) return true
  return PEOPLE_SEGMENT.test(s) && !ORG_SEGMENT.test(s)
}

/** People named by what they want ("клиенты, ищущие маникюр", "people looking for a dentist"). */
const NEED = /ищущ|ищут|нужен|нужна|нужно|looking for|seeking|\bneed/i
/** A seller to businesses: a wholesaler or a maker of cosmetics sells to salons, it does not serve private people. */
const WHOLESALE = /\bопт|wholesal|distribut|дистрибь|поставщ|supplier|производ|manufactur/i

/**
 * A business whose clients are private people (a salon, a clinic, a tutor), by its kind or by the buyers named; never
 * one that sells to firms or wholesale.
 */
export function servesPrivatePeople(profile: Profile): boolean {
  if (profile.buyerKind === 'business') return false
  const own = [...(profile.sellerKinds ?? []), profile.offer].join(' ')
  if (WHOLESALE.test(own)) return false
  return ((profile.sellerKinds ?? []).length > 0 && PEOPLE_KIND.test(own)) || onlyPeopleBuyers(profile)
}

/**
 * The buyers of a business that serves private people, built the same way every time. Asked who buys from a Kazan
 * salon, the smallest model gave a new mix in every run (12-22/23: salon owners, "менеджер по маркетингу", "владельцы
 * частных клиник", "организации, ищущие партнерские услуги"), and the search followed it to rivals and strangers. Now:
 * people looking for what it does (found where they ask: forums, groups), the organisations the model named, then
 * those who send such a business clients. Rivals, job titles and vague wishes are left out; the person still sees and
 * can change it all before the search starts.
 */
export function privatePeopleProfile(profile: Profile, ru: boolean, description = ''): Profile {
  const groupsOnly = asksGroupsOnly(description)
  // a school pupils' service: kindergartens send it no one, the added partner kinds included (it9 12-25: 9
  // kindergartens were partners of a tutor for grades 5-11 and adults after cleanProfile had dropped them)
  const preschoolOff = (SCHOOL_AGE.test(description) || schoolSubject(description)) && !PRESCHOOL.test(description)
  const usable = (s: string) => !competitorText(s, profile.sellerKinds) && !staffSegment(s) && !(preschoolOff && PRESCHOOL.test(s))
  const asking = profile.segments.filter((s) => usable(s) && NEED.test(s) && !ORG_SEGMENT.test(s))
  const orgs = profile.segments.filter((s) => usable(s) && ORG_SEGMENT.test(s) && !PEOPLE_SEGMENT.test(s))
  const want = (profile.offer || profile.sellerKinds?.[0] || '').replace(/[.。]+$/, '').trim().slice(0, 70)
  const generated = `${ru ? 'клиенты, ищущие' : 'people looking for'} ${want.charAt(0).toLowerCase()}${want.slice(1)}`
  const people = asking.length || !want ? asking.slice(0, 2) : [generated]
  const health = healthBusiness(profile)
  // groups and chats asked for, no partners: the people and where they gather, no businesses to send clients (it9 12-25)
  const gather = profile.segments.filter((s) => usable(s) && !people.includes(s) && /сообществ|групп|чат|форум|паблик|communit|groups?|chats?|forums?/iu.test(s))
  const segments = groupsOnly
    ? [...new Set([...people, ...gather])].slice(0, 8)
    : [...new Set([...people, ...orgs.slice(0, 3), ...partnerSegments(ru, health, tradeText(profile)).filter(usable)])].slice(0, 8)
  // people ask for the kind of place ("посоветуйте салон красоты Казань"), not for "уход за лицом": it leads the asks
  const kind = profile.sellerKinds?.[0]?.trim()
  const keywords = kind ? [kind, ...profile.keywords.filter((k) => k.toLowerCase() !== kind.toLowerCase())] : profile.keywords
  // what the model said to leave out for such a business is what it does itself ("массаж", "маникюр"): a business
  // NAMED so is a rival too, not only a "салон красоты" (12-22 soak: "Массажный салон Playboy" was a lead). Names
  // only: a wedding agency that writes "маникюр невесты" in what it does still sends clients.
  // a kind the profile looks for as a partner is no rival, whatever else the model said (it4: a tutor's "школы" were
  // both a segment and a rival name, and every school list was skipped as "businesses like ours")
  const rivalNames = profile.exclude.slice(0, 8).filter((r) => !segments.some((s) => competitorText(s, [r])))
  return { ...profile, rivalNames, segments, keywords, roles: groupsOnly ? [] : partnerRoles(ru, health, tradeText(profile)), buyerKind: 'both' }
}

/** Kinds of business whose clients are private people: a salon, a clinic, a tutor, a cafe. */
/**
 * The trade the request's own sentence names, when it is one that serves private people ("I'm a handyman in Leeds",
 * "Я мастер маникюра", "У нас небольшая клининговая компания"): it8 12-25, the model's profile said the handyman sells
 * to firms and the run looked for property managers and landlords' names instead of local people and groups.
 */
export function peopleTrade(description: string): string | undefined {
  const m = description.match(
    /(?:^|[.!?]\s*)(?:i['’]m\s+an?|i\s+am\s+an?|we\s+are\s+an?|we['’]re\s+an?|я|мы|у\s+меня|у\s+нас)\s+([^.,:;!?\n]{3,60}?)(?=\s+(?:in|at|from|based|в|во|на|из)\s|[.,:;!?\n]|$)/iu
  )
  const trade = m?.[1]?.trim()
  return trade && PEOPLE_KIND.test(trade) && !WHOLESALE.test(trade) ? trade : undefined
}

const PEOPLE_KIND =
  /салон|студи|клиник|стоматолог|парикмахер|барбер|маникюр|косметолог|массаж|фитнес|\bспа\b|кафе|ресторан|репетитор|автосервис|химчистк|ателье|мастер на час|сантехн|электрик|мелк\S* ремонт|бытов\S* ремонт|сборк\S* мебел|уборк|клининг|кондитер|торт|груминг|выгул|няня|\bsalon|\bspa\b|clinic|dentist|dental|studio|\bgym\b|fitness|cafe|restaurant|tutor|barber|\bnail|massage|handyman|plumb|electrician|house ?clean|\bmaids?\b|cakes?\b|dog walk|groom|nanny|tailor/i

/**
 * A "segment" that is only a job title with no kind of business ("менеджер по маркетингу", "marketing manager"): the
 * 12-22 overnight soak's salon profile gave it beside private people, it kept the salon from being seen as one that
 * serves private people, and the search went to massage parlours and spas (its rivals). Such a title names nobody to
 * find: it does not count as a buyer business. So does an owner's title for a business that serves private people
 * (12-23 test: a dental clinic's "buyers" were "practice owner" and "office manager", its own staff).
 */
const STAFF_RU = /^(?:менеджер|директор|руководител|специалист|маркетолог|управляющ|владел)\S*(?:\s+(?:по|отдела)\s+\S+(?:\s+\S+){0,2}|\s+\S+)?$/i
const STAFF_EN = /^(?:[a-z-]+\s+){0,2}(?:manager|director|marketer|specialist|owner)s?$/i

export function staffSegment(s: string): boolean {
  return STAFF_RU.test(s.trim()) || STAFF_EN.test(s.trim())
}

export function partnerRoles(ru: boolean, health = false, trade = ''): string[] {
  if (health) return ru ? ['HR-менеджер', 'менеджер по ДМС', 'директор школы'] : ['HR manager', 'benefits manager', 'school principal']
  const t = tradeOf(trade)
  if (t) return ru ? t.rolesRu : t.rolesEn
  return ru ? ['HR-менеджер', 'менеджер по персоналу', 'организатор свадеб'] : ['HR manager', 'office manager', 'event planner']
}

export function demographicSegment(s: string): boolean {
  return DEMOGRAPHIC.test(s)
}

const GROUPS_ASK =
  /(?:найд\p{L}*|найти|подбер\p{L}*|поищи|find|look for|search for|list)\s+(?:[\p{L}-]+\s+){0,5}?(?:групп|чат|сообществ|паблик|канал|groups?|chats?|communit|forums?|channels?)/iu
const PARTNER_ASK = /партн[её]р|сотруднич|partners?(?![\p{L}])|referr|collaborat/iu
/** The request asks for groups and chats to post in, and no partners. */
export function asksGroupsOnly(description: string): boolean {
  return GROUPS_ASK.test(description) && !PARTNER_ASK.test(description)
}
// the people who would buy, or where they gather: what stays of a groups-only plan
const GATHER_SEGMENT =
  /клиент|ищущ|ищут|нуждающ|жител|сосед|родител|мам[ыа]?(?![\p{L}])|сообществ|групп|чат|форум|паблик|people|residents|neighbou?rs?|parents|families|communit|groups?|chats?|forums?|looking|need/iu
const SCHOOL_AGE = /школьник|(?<![\p{L}])\d{1,2}\s*[–-]\s*\d{1,2}\s*класс|(?<![\p{L}])класс\p{L}*|егэ|огэ|school\s*(?:kids|children|pupils|students)|pupils|grades?\s*\d|gcse|a-levels?/iu
const PRESCHOOL = /дошкол|детск\p{L}* сад|детсад|(?<![\p{L}])ясл|малыш|раннего развития|(?<![\p{L}])бэби|preschool|kindergarten|toddler|nurser(?:y|ies)|early\s+years|(?<![\p{L}])bab(?:y|ies)(?![\p{L}])/iu
/**
 * A school subject taught for school: its pupils are school children, though no age is said (it12 12-27 Minsk: «Я
 * репетитор по математике в Минске. Найди мне учеников.» got kindergartens as its first partners and no parents'
 * groups). Adults or students named: not school.
 */
const SCHOOL_SUBJECT =
  /(?<![\p{L}])(?:математик\p{L}*|алгебр\p{L}*|геометри\p{L}*|физик[аеуи]?|хими[яиюей]|биологи\p{L}*|информатик\p{L}*|обществознани\p{L}*|maths?|mathematics|algebra|geometry|physics|chemistry|biology)(?![\p{L}])/iu
/** A service for school pupils (a school subject or grades), the request naming no small children. */
export function schoolPupilsOnly(description: string): boolean {
  return (SCHOOL_AGE.test(description) || schoolSubject(description)) && !PRESCHOOL.test(description)
}

/** A place for small children: a kindergarten, a preschool or early-years centre. */
export function preschoolPlace(text: string): boolean {
  return PRESCHOOL.test(text)
}

export function schoolSubject(text: string): boolean {
  return SCHOOL_SUBJECT.test(text) && !/взросл|студент|(?<![\p{L}])вуз|adults?|university|college/iu.test(text)
}

export function cleanProfile(profile: Profile, brief: Brief): Profile {
  const brands = brandWords(brief, profile)
  const free = (s: string) => !brands.some((b) => s.toLowerCase().includes(b))
  // businesses like the seller are competitors; if the model named nothing else, its list stays (the person checks it)
  // a school pupils' service: kindergartens send it no one (it7 12-25: 19 kindergartens as partners of a tutor for
  // grades 5-11 and adults), unless the request names small children too
  const preschoolOff = schoolPupilsOnly(brief.description)
  // groups and chats asked for, no partners: the businesses that could send clients are not searched (it9 12-25: an
  // atelier asking for its district's groups had 8 of 19 searches spent on clothes shops and wedding salons, a tutor
  // asking for parents' chats got three copies of a school as partners)
  const groupsOnly = asksGroupsOnly(brief.description)
  const notRivals = profile.segments.filter(
    (s) => !competitorText(s, profile.sellerKinds) && !demographicSegment(s) && !(preschoolOff && PRESCHOOL.test(s)) && !(groupsOnly && !GATHER_SEGMENT.test(s))
  )
  const buyer = {
    ...profile,
    areas: profile.areas.filter(isPlace),
    segments: (notRivals.length ? notRivals : profile.segments).filter(free),
    roles: profile.roles.filter(free),
    keywords: profile.keywords.filter(free),
    triggers: profile.triggers.filter(free),
  }
  return { ...buyer, sellerWords: sellerOnly(buyer, brands) }
}

const stem = (w: string) => w.toLowerCase().replace(/(ies|es|s)$/, '')

/**
 * Seller words that the buyers also use are no sign of a seller. A small model gave "retirement plans" as a seller
 * word for a 401(k) prospecting tool, and advisers who write "retirement plans" on every page were skipped as
 * competitors (12-22 test: Beacon Pointe, Cammack Retirement). A word stays only if the buyer side does not use it.
 */
export function sellerOnly(profile: Profile, brands: string[] = []): string[] {
  const buyer = [...profile.segments, ...profile.roles, ...profile.keywords, ...profile.triggers, profile.summary].join(' ')
  const words = new Set(buyer.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3).map(stem))
  return profile.sellerWords.filter((sw) => {
    // the business's own name always marks the seller
    if (brands.some((b) => sw.toLowerCase().includes(b))) return true
    const own = sw.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3).map(stem)
    return own.length > 0 && !own.every((w) => words.has(w))
  })
}

/**
 * Makers of software, platforms and apps, and insurance companies: vendors to the buyers, not buyers, unless the
 * buyers are such firms (12-23 Windows run for 401kAI: Principal Life, Lincoln National Life and Cigna came as
 * "retirement plan administrators").
 */
const VENDOR =
  /platform|software|\bsaas\b|technolog|\bapps?\b|insurance compan|\binsurer\b|платформ|программн|софт|приложени|страхов\S* компани/i

/** A found business that is a vendor (Zendesk, PensionPro, "Schwab Retirement Technologies"), not a buyer. */
export function vendorLead(nameAndWhat: string, profile: Profile): boolean {
  return VENDOR.test(nameAndWhat) && !VENDOR.test([...profile.segments, ...profile.roles].join(' '))
}

/** Every place a long search can go through, in order: the given areas, then the cities of whole countries. */
export function searchPlaces(profile: Profile, brief: Brief): string[] {
  const given = [brief.area ?? '', ...profile.areas].map((a) => a.trim()).filter(Boolean)
  // several countries take turns (Germany and the Netherlands: Berlin, Amsterdam, Hamburg, ...), so the first
  // searches already cover every place asked
  const lists = given.map((a) => citiesOf(a) ?? [a])
  const out: string[] = []
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) {
    for (const l of lists) if (i < l.length) out.push(l[i])
  }
  return [...new Set(out)]
}

/**
 * A text names the place: each word of the place by its stem, so declined forms count ("в Перми", "в Нижнем
 * Новгороде", "Ростове-на-Дону"; it4: an atelier in Perm got partners in Izhevsk and Moscow, "Перми" was not "пермь").
 */
export function namesPlace(text: string, place: string): boolean {
  const t = text.toLowerCase().replace(/ё/g, 'е')
  const words = place
    .toLowerCase()
    .replace(/ё/g, 'е')
    .split(',')[0]
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3)
  if (!words.length) return false
  const stem = (w: string) => (!/[а-я]/.test(w) ? w : w.length > 5 ? w.slice(0, w.length - 2) : w.length > 3 ? w.slice(0, w.length - 1) : w)
  return words.every((w) => t.split(/[^\p{L}\p{N}]+/u).some((x) => x.startsWith(stem(w))))
}

/**
 * A text in the area, as group names and handles write it (it12 12-27: «Подслушано в Туле», «Мамы Ростова на дону»,
 * «Мамы Перми», @rostov_for_kids, @znaika_rnd, vk.com/mamapermi were all "not in the area", and vladmama.net, a
 * Vladivostok forum, ranked beside them): a place's words in their case forms («Туле», «Ростова», «пермский»,
 * «Мотовилихинский»), in a handle's Latin letters, or by the town's usual short form (rnd, spb, prm).
 */
export function textInArea(text: string, areas: string[]): boolean {
  // «Краснодарский край», «Пермская область» name the region, not the town (it13 12-27 ru-tutor-students: school chats
  // of Timashevsk, Krymsk and Afipsky "(Краснодарский край)" were placed in Krasnodar at the town's fit)
  const low = text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[\p{L}-]+ск(?:ий|ая|ой|ого|ом|ому|ую)\s+(?:кра[йяюе]|област\p{L}*|обл\.?)(?![\p{L}])/gu, ' ')
  const words = low.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const latinTokens = (low.match(/[a-z]+/g) ?? []).filter((w) => w.length >= 2)
  return areas.some((area) =>
    area
      .toLowerCase()
      .replace(/ё/g, 'е')
      .split(',')
      .map((x) => x.trim())
      .filter((x) => x.length > 1)
      .some((part) => {
        if (` ${words.join(' ')} `.includes(` ${part.split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `)) return true
        const own = part.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3)
        if (!own.length) return false
        // a Latin place inside a handle ("leedsplace")
        if (!/[а-я]/.test(part)) return own.some((w) => w.length >= 5 && /^[a-z]+$/.test(w) && latinTokens.some((t) => t.includes(w)))
        // every word of the place in a case form
        if (own.every((w) => words.some((x) => caseForm(x, w)))) return true
        // in Latin letters: the first word (the town), whole in a token, or a known short form
        const short = SHORT[part] ?? []
        // whole, or at a handle's end or start for three letters and more ("podslukzn", "shabashkavrn", "krdmama")
        if (latinTokens.some((t) => short.some((x) => t === x || (x.length >= 3 && (t.endsWith(x) || t.startsWith(x)))))) return true
        // a short stem only as the whole token with an ending ("permyaky", "pdstula", "mamapermi"), never "permanent", "tulip"
        return latinOf(own[0]).some((l) =>
          latinTokens.some((t) => (l.length >= 5 ? t.includes(l) : new RegExp(`^${l}(?:[aiyeu]|sk[a-z]{0,4}|yak[a-z]{0,3}|ich[a-z]{0,3})?$|${l}[aiyeu]?$`).test(t)))
        )
      })
  )
}
const CASE_END = /^(?:|а|у|е|о|ом|ой|ою|и|ы|ю|я|ем|ей|ью|ах|ах|ам|ями|ами|ь?ск\p{L}{0,4}|инск\p{L}{0,4}|чан\p{L}{0,3}|ц[аеыу]?|як\p{L}{0,2})$/u
const stemOfPlace = (place: string) => {
  const b = place.replace(/[аеиоуыэюяйь]+$/, '')
  return b.length >= 3 ? b : place
}
function caseForm(word: string, place: string): boolean {
  const base = stemOfPlace(place)
  return word.startsWith(base) && CASE_END.test(word.slice(base.length))
}
const LAT: Record<string, string[]> = { х: ['h', 'kh'], ц: ['c', 'ts'], й: ['y', 'i'], ж: ['zh', 'j'], щ: ['sch', 'sh'], я: ['ya', 'ia'], ю: ['yu', 'iu'] }
const LAT1: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', з: 'z', и: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', ч: 'ch', ш: 'sh', ъ: '', ы: 'y', ь: '', э: 'e' }
/** A place's stem in Latin letters, in the usual spellings («мотовилиха» -> motovilih, motovilikh). */
function latinOf(word: string): string[] {
  const base = stemOfPlace(word)
  let out = ['']
  for (const ch of base) {
    const opts = LAT[ch] ?? [LAT1[ch] ?? (/[a-z0-9]/.test(ch) ? ch : '')]
    out = out.flatMap((o) => opts.map((x) => o + x)).slice(0, 8)
  }
  return out.filter((x) => x.length >= 3)
}
// the short forms towns go by in handles
const SHORT: Record<string, string[]> = {
  'ростов-на-дону': ['rnd', 'rostovnadonu'],
  'санкт-петербург': ['spb', 'piter'],
  москва: ['msk', 'moscow'],
  екатеринбург: ['ekb', 'ekat'],
  новосибирск: ['nsk', 'nsc'],
  краснодар: ['krd'],
  воронеж: ['vrn'],
  пермь: ['prm'],
  казань: ['kzn'],
  самара: ['smr'],
  'нижний новгород': ['nnov', 'nn'],
  челябинск: ['chel', 'chlb'],
  уфа: ['ufa'],
  владивосток: ['vlad', 'vl'],
}
