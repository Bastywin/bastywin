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
    names: /^(the )?(united states( of america)?|usa|u\.?s\.?a?\.?|america|nationwide)$/i,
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
    names: /^(germany|deutschland)$/i,
    cities: ['Berlin', 'Hamburg', 'München', 'Köln', 'Frankfurt', 'Stuttgart', 'Düsseldorf', 'Leipzig', 'Dortmund', 'Essen', 'Bremen', 'Dresden', 'Hannover', 'Nürnberg'],
  },
  {
    names: /^(france)$/i,
    cities: ['Paris', 'Marseille', 'Lyon', 'Toulouse', 'Nice', 'Nantes', 'Strasbourg', 'Montpellier', 'Bordeaux', 'Lille'],
  },
  {
    names: /^(spain|españa)$/i,
    cities: ['Madrid', 'Barcelona', 'Valencia', 'Sevilla', 'Zaragoza', 'Málaga', 'Murcia', 'Palma', 'Bilbao', 'Alicante'],
  },
  {
    names: /^(italy|italia)$/i,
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
]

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
export function cleanProfile(profile: Profile, brief: Brief): Profile {
  const brands = brandWords(brief, profile)
  const free = (s: string) => !brands.some((b) => s.toLowerCase().includes(b))
  return {
    ...profile,
    areas: profile.areas.filter(isPlace),
    segments: profile.segments.filter(free),
    roles: profile.roles.filter(free),
    keywords: profile.keywords.filter(free),
    triggers: profile.triggers.filter(free),
  }
}

/** Every place a long search can go through, in order: the given areas, then the cities of whole countries. */
export function searchPlaces(profile: Profile, brief: Brief): string[] {
  const given = [brief.area ?? '', ...profile.areas].map((a) => a.trim()).filter(Boolean)
  const out: string[] = []
  for (const a of given) {
    const cities = citiesOf(a)
    if (cities) out.push(...cities)
    else out.push(a)
  }
  return [...new Set(out)]
}
