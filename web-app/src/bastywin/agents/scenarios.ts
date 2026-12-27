/**
 * The task test set (owner 12-22: "test extra extensively ... in Russian: I have a cosmetic salon, I need to find
 * clients, I need to buy tickets, I need to buy this ... come up with the best set of tests and run it every time").
 *
 * One list, used twice:
 * - scenarios.test.ts (every test run, CI): each request is offered a task, is written and planned in its own
 *   language, and a price watch or a daily task behaves as it should.
 * - suite.live.test.ts + e2e/grade_suite.py (before every release): each scenario runs for real with the smallest
 *   model and real search through Tor; every result is graded and the scenario passes or fails on the numbers below.
 *
 * Half Russian, half English; the kinds of tasks people give: find clients (Sales), buy something (offers, price
 * watch), find a person or a business, a daily search, a nonstop search.
 */
import type { TaskTemplateId } from '../taskTemplates'
import type { LeadKind } from './leads/types'
import type { SalesCard, WriteSettings } from '../sales/types'

/**
 * Strict rules (owner 12-24 11:11 CET: "all examples must be treated like real ... go on the websites, check, enter
 * the dates and get back with the correct concrete pricing and the link; this general thing is not helpful ... people
 * need specific steps: go to the website, check details"). The grader gives them to the judge for every result, for
 * the summary and for every message: a result that misses a MUST or shows a MUST NOT is "no", a general summary fails.
 */
export type Rules = { must: string[]; mustNot: string[] }

export type Scenario = {
  id: string
  /** The ready-made task "Create a task" should suggest for this request. */
  template: TaskTemplateId
  lang: 'ru' | 'en'
  /** leads: the Sales lead search; find: a Long search task. */
  kind: 'leads' | 'find'
  /** What the person types. */
  request: string
  /** Sales: the seller's site. */
  website?: string
  /** The "Watch prices" ready-made task: offers with prices, an alert below this. */
  watch?: boolean
  alertBelow?: number
  /** A daily task: this many runs (the live suite runs them back to back, as the next days). */
  days?: number
  /** Pass marks for a live run of the usual length (20 minutes). */
  expect: {
    /** Results kept. */
    minResults: number
    /** Results the grader calls a real match (strong) or a near one (weak). */
    minUseful: number
    /** Share of results with a price (offers). */
    priceShare?: number
    /** Strict scenarios: results the grader calls an exact match (strong), weak ones not counted. */
    minStrong?: number
    /** Share of results with a public contact (phone, e-mail, messenger): clients. */
    contactShare?: number
  }
  /** What a good result is: the grader's yardstick. */
  good: string
  /** Sales: a pattern the buyer profile must show (the request or the site was read), case ignored. */
  profileShows?: string
  /** Strict rules for every result and for the summary (owner 12-24): what it must have, what makes it a "no". */
  must?: string[]
  mustNot?: string[]
  /** Patterns (case ignored) each found in the results or the summary: both airports asked, the size asked. */
  covers?: string[]
  /**
   * Sales: after the search, messages to the best leads, the way "write them messages" in the chat does it
   * (sales/writer.ts): posts for groups, e-mails or notes for businesses, replies for people.
   */
  write?: {
    channel: WriteSettings['channel']
    /** Which leads (empty = all kinds): ['group'] for group posts. */
    kinds: LeadKind[]
    /** Messages asked for, and how many of them the grader must call good (strong or weak). */
    count: number
    minGood: number
    /** What the chat would know about the sender (the card the Sales chat fills from the conversation). */
    card: SalesCard
    /** The person's wish about the messages, in their words. */
    note?: string
    /** What every message must have, and what makes it a "no" (spam tone, a template, invented facts). */
    rules: Rules
  }
}

// The strict rules per kind of task (owner 12-24 11:11 CET), in the grader's words.
/**
 * Trip dates that never go stale (owner via the coordinator 12-24: "use dates relative to the run day"): out in
 * `inDays` or one day later, back four days after each, the shape of the owner's own task (asked on 12-24: out on
 * 26 or 27 December 2026, back on 30 or 31). Written the way people write them, the year included.
 */
const RU_MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export function dayPair(from: Date, inDays: number, lang: 'ru' | 'en'): string {
  const day = (n: number) => new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + n))
  const [a, b] = [day(inDays), day(inDays + 1)]
  const [d1, m1, y1, d2, m2, y2] = [a.getUTCDate(), a.getUTCMonth(), a.getUTCFullYear(), b.getUTCDate(), b.getUTCMonth(), b.getUTCFullYear()]
  if (lang === 'ru') {
    if (m1 === m2) return `${d1} или ${d2} ${RU_MONTHS[m1]} ${y1}`
    return y1 === y2 ? `${d1} ${RU_MONTHS[m1]} или ${d2} ${RU_MONTHS[m2]} ${y2}` : `${d1} ${RU_MONTHS[m1]} ${y1} или ${d2} ${RU_MONTHS[m2]} ${y2}`
  }
  if (m1 === m2) return `${EN_MONTHS[m1]} ${d1} or ${d2}, ${y1}`
  return y1 === y2 ? `${EN_MONTHS[m1]} ${d1} or ${EN_MONTHS[m2]} ${d2}, ${y2}` : `${EN_MONTHS[m1]} ${d1}, ${y1} or ${EN_MONTHS[m2]} ${d2}, ${y2}`
}

const TODAY = new Date()
// out in 2 or 3 days, back in 6 or 7 (owner 11:13 CET 12-24: December 26 or 27, back 30 or 31)
const TRIP_OUT = 2
const TRIP_BACK = TRIP_OUT + 4

const TRIP: Rules = {
  must: [
    'one concrete fare for the exact dates asked (out and back), with its price',
    'the whole trip (all legs together) within the budget asked',
    'the flight times and the total travel time of that trip',
    'a direct link to that offer, or to an airline or booking search with these airports and dates in it',
    'a nearby airport (Podgorica TGD is about 1.5 h by road from Tivat) only with that airport and the ground leg named',
  ],
  mustNot: [
    'a general overview, a price range or a "from" price that is not for the dates asked',
    'a fare for other dates, a trip over the budget, or one longer than the time limit asked with the ground leg',
    'an airport too far for the time limit (Tirana is far from Tivat and Dubrovnik), or a nearby one without its ground leg',
    'a price, a flight or a link the page does not show (invented), or a fare said to be from a site that did not open',
    'a page about the route, the airport or the airline with no fare for these dates',
  ],
}

const BUY: Rules = {
  must: [
    'one concrete listing or shop offer of the thing asked, for sale now',
    'its price',
    'where it is (town or district) or that it is delivered there',
    'a direct link to that one listing or product page',
  ],
  mustNot: [
    'a list of places to look, a category, catalogue, search or home page',
    'an article, a review or a rating instead of an offer',
    'a price the page does not show (invented), or a price said to be from a site that did not open',
    'a different item, or one over the budget asked',
  ],
}

const CLIENTS: Rules = {
  must: [
    'a named business, organisation or person who could order (or send clients), in the area asked',
    'a link to their own site, profile or post',
    'their public contact (phone, e-mail, messenger) when their page shows one',
  ],
  mustNot: [
    'a kind of client without a name ("offices", "young mothers", "wedding agencies")',
    'a list, directory, rating or article instead of one client',
    'a competitor that offers the same service',
    'a contact the page does not show (invented)',
  ],
}

const GROUPS: Rules = {
  must: [
    'a named group, chat, channel or forum (VK, Telegram, OK, a city forum) where such people gather',
    'a link to that group',
    'in the area asked and about everyday life there or about the topic (children, the district)',
  ],
  mustNot: [
    'a group or page of a competitor',
    'a list of groups or an article instead of one group',
    'a group in another city, or one that is not a group (a shop, a school site)',
  ],
}

const MESSAGES: Rules = {
  must: [
    'written to this one named lead and built on a detail from their own page or post',
    'natural, short, in the language of the lead (Russian for a Russian lead), the way a person writes',
    'one plain sentence about what the sender does, and one easy question or invitation at the end',
  ],
  mustNot: [
    'a template that could go to anyone',
    'spam tone: discounts, "only today", hype words, exclamation marks, CAPS, a price list',
    'facts about the sender or the reader that are not given (invented)',
  ],
}

const POSTS: Rules = {
  must: [
    'written for this one group, in its topic and style',
    'useful to its members on its own (a tip, a local observation or a question), in natural Russian',
    'near the end, one sentence on who the author is and an invitation to write, without pressure',
  ],
  mustNot: [
    'an advert, a price list or a discount',
    'spam tone: "only today", hype words, exclamation marks, CAPS, many hashtags',
    'the same text as for another group, or facts that are not given (invented)',
  ],
}

export const SCENARIOS: Scenario[] = [
  {
    id: 'ru-salon-clients',
    template: 'leads',
    lang: 'ru',
    kind: 'leads',
    request: 'У меня косметический салон в Казани: уход за лицом, маникюр, массаж. Нужно найти клиентов.',
    profileShows: 'салон|красот|космет|маникюр|массаж',
    expect: { minResults: 10, minUseful: 5 },
    good:
      'Organisations in Kazan that would buy salon services for their people or send clients: companies for staff ' +
      'beauty days and gift certificates, wedding and event agencies, hotels, fitness clubs, photo studios, bridal ' +
      'shops. Other beauty salons (competitors) and sellers of cosmetics are not clients.',
  },
  {
    id: 'ru-tickets-watch',
    template: 'watch',
    lang: 'ru',
    kind: 'find',
    request: 'Нужно купить билет на самолёт Москва — Казань на 10 января, в одну сторону',
    watch: true,
    alertBelow: 5000,
    days: 2,
    expect: { minResults: 4, minUseful: 3, priceShare: 0.5 },
    good: 'Offers or price pages for one-way flights Moscow to Kazan (airlines, ticket sites) with a price.',
  },
  {
    id: 'ru-buy-dishwasher',
    template: 'search',
    lang: 'ru',
    kind: 'find',
    request: 'Хочу купить посудомоечную машину Bosch шириной 45 см в Казани, подешевле, с доставкой',
    expect: { minResults: 5, minUseful: 3, priceShare: 0.5 },
    good: 'Shops or listings selling a 45 cm Bosch dishwasher with delivery in Kazan (or all of Russia), with a price.',
  },
  {
    // owner 12-27 09:04 CET: «It was [a parent] looking for a teacher» (the Minsk case): a parent's search
    id: 'ru-math-parent-minsk',
    template: 'search',
    lang: 'ru',
    kind: 'find',
    request: 'Ищу репетитора по математике для ребёнка в Минске',
    expect: { minResults: 5, minUseful: 3 },
    good: 'Maths tutors for a school child in Minsk (or online for Minsk), each with a link and a price per lesson when shown (BYN); their contact; tutor boards (repetitors.info, kufar, profi-type) read for real tutors, not a list page as one tutor.',
  },
  {
    id: 'ru-math-tutor',
    template: 'search',
    lang: 'ru',
    kind: 'find',
    request: 'Найди репетитора по математике в Казани, который готовит детей к олимпиадам, до 2000 рублей в час',
    expect: { minResults: 5, minUseful: 3 },
    good: 'Math tutors or small schools in Kazan (or online) who prepare children for math olympiads; a price is a plus.',
  },
  {
    id: 'ru-route-daily',
    template: 'daily',
    lang: 'ru',
    kind: 'find',
    request: 'Каждый день ищи, как дешевле всего добраться из Москвы в Казань: поезд, автобус, самолёт, попутчики',
    days: 2,
    expect: { minResults: 4, minUseful: 3 },
    good: 'Concrete ways from Moscow to Kazan (trains, buses, flights, ride sharing) with a price or a place to buy.',
  },
  {
    id: 'ru-cosmetics-suppliers',
    template: 'search',
    lang: 'ru',
    kind: 'find',
    request: 'Найди поставщиков профессиональной косметики для салонов красоты оптом по России',
    expect: { minResults: 8, minUseful: 5 },
    good: 'Wholesale suppliers or distributors of professional salon cosmetics that sell to salons in Russia.',
  },
  {
    id: 'en-rixtrema-buyers',
    template: 'leads',
    lang: 'en',
    kind: 'leads',
    request: 'Find me potential buyers for this product: https://rixtrema.net',
    website: 'https://rixtrema.net',
    profileShows: '401|retire',
    expect: { minResults: 10, minUseful: 5 },
    good:
      'US firms that would buy retirement plan and wealth software: financial advisors and RIAs who serve 401(k) ' +
      'plans, broker-dealers, retirement plan consultants, recordkeepers, TPAs. Software vendors are not buyers.',
  },
  {
    id: 'en-dental-clients',
    template: 'leads',
    lang: 'en',
    kind: 'leads',
    request: 'I run a family dental clinic in Austin, Texas. Find me new clients.',
    profileShows: 'dental|dentist|teeth',
    expect: { minResults: 10, minUseful: 5 },
    good:
      'Organisations in Austin that could send patients or sign up groups: employers offering staff benefits, ' +
      'schools, daycares, HR and benefits brokers, community groups. Other dental clinics are not clients.',
  },
  {
    id: 'en-flight-watch',
    template: 'watch',
    lang: 'en',
    kind: 'find',
    request: 'One-way flight from New York to Miami on January 10',
    watch: true,
    alertBelow: 150,
    days: 2,
    expect: { minResults: 4, minUseful: 3, priceShare: 0.5 },
    good: 'Offers or fare pages for one-way New York to Miami flights (airlines, fare sites) with a price.',
  },
  {
    id: 'en-used-rav4',
    template: 'search',
    lang: 'en',
    kind: 'find',
    request: 'Find me a used Toyota RAV4, 2019 or newer, under $22,000 near Denver',
    expect: { minResults: 5, minUseful: 3, priceShare: 0.5 },
    good: 'Listings of used Toyota RAV4 cars (2019 or newer) for sale near Denver, with a price.',
  },
  {
    id: 'en-plumber',
    template: 'search',
    lang: 'en',
    kind: 'find',
    request: 'Find a licensed plumber in Denver who installs tankless water heaters, with good reviews',
    expect: { minResults: 5, minUseful: 3 },
    good: 'Plumbing companies or plumbers in the Denver area that install tankless water heaters.',
  },
  {
    id: 'en-olive-oil-suppliers',
    template: 'searcher',
    lang: 'en',
    kind: 'find',
    request: 'Keep looking for suppliers of cold-pressed olive oil in Spain that export in bulk to the US',
    expect: { minResults: 8, minUseful: 5 },
    good: 'Spanish producers or exporters of cold-pressed / extra virgin olive oil that sell in bulk or export.',
  },
  // Sales for any small business, in Russia, in Europe, anywhere (owner 12-23: "I want to make sure that this is a
  // repeatable process that's tested for users of Bastyon, that they can apply to all kinds of things in Russia, in
  // Europe, anywhere for small business"): local services, makers selling to shops, exporters, B2B services.
  {
    id: 'ru-cakes-corporate',
    template: 'leads',
    lang: 'ru',
    kind: 'leads',
    request: 'Я пеку торты и десерты на заказ в Екатеринбурге. Хочу найти корпоративных клиентов: офисы, кафе, праздники.',
    profileShows: 'торт|десерт|кондитер|выпечк',
    expect: { minResults: 10, minUseful: 5 },
    good:
      'Organisations in Yekaterinburg that would order cakes and desserts: companies holding staff parties and ' +
      'client events, event and wedding agencies, cafes and coffee shops without their own bakery, restaurants, ' +
      'hotels, banquet halls, children\'s party organisers, catering firms. Other bakeries and confectioners are not clients.',
  },
  {
    id: 'ru-cleaning-offices',
    template: 'leads',
    lang: 'ru',
    kind: 'leads',
    request: 'Клининговая компания в Новосибирске: уборка офисов, уборка после ремонта, мойка окон. Ищем клиентов.',
    profileShows: 'уборк|клининг|чистот',
    expect: { minResults: 10, minUseful: 5 },
    good:
      'Organisations in Novosibirsk that pay for cleaning: business centres and office buildings, property ' +
      'management companies (УК, ТСЖ), renovation and construction firms (cleaning after works), clinics, fitness ' +
      'clubs, restaurants, shops, warehouses, schools and kindergartens. Other cleaning companies are not clients.',
  },
  {
    id: 'ru-workwear-wholesale',
    template: 'leads',
    lang: 'ru',
    kind: 'leads',
    request: 'Шьём спецодежду в Иваново: куртки, комбинезоны, медицинские халаты. Нужны оптовые заказчики по всей России.',
    profileShows: 'спецодежд|униформ|рабоч|халат',
    expect: { minResults: 10, minUseful: 5 },
    good:
      'Buyers of workwear in bulk anywhere in Russia: construction companies, factories and plants, logistics and ' +
      'warehouse firms, farms and agricultural holdings, oil and gas service firms, clinics and hospitals, security ' +
      'firms, and shops or dealers of workwear and safety equipment (СИЗ) that resell it. Other sewing factories are not buyers.',
  },
  {
    id: 'ru-honey-wholesale',
    template: 'leads',
    lang: 'ru',
    kind: 'leads',
    request: 'Мы пасечники с Алтая, продаём мёд и продукты пчеловодства. Ищу оптовых покупателей: магазины, сети, кафе, можно и в Казахстане.',
    profileShows: 'мёд|мед|пчел',
    expect: { minResults: 8, minUseful: 4 },
    good:
      'Businesses in Russia or Kazakhstan that would buy honey in bulk: health food and farm product shops, grocery ' +
      'chains and their buyers, online farm shops, tea shops, cafes and bakeries, gift box makers, food wholesalers ' +
      'and distributors, importers in Kazakhstan. Other beekeepers and honey sellers are not buyers.',
  },
  {
    id: 'ru-guesthouse-baikal',
    template: 'leads',
    lang: 'ru',
    kind: 'leads',
    request: 'У нас гостевой дом на Байкале, в Листвянке, на 12 номеров. Где найти клиентов на зиму и на лето?',
    profileShows: 'байкал|листвянк|гост|туризм|отдых',
    expect: { minResults: 8, minUseful: 4 },
    good:
      'Organisations that send guests to Lake Baikal or book groups: tour operators and travel agencies selling ' +
      'Baikal tours (in Irkutsk, Moscow and elsewhere), corporate event and team-building organisers, schools and ' +
      'universities planning trips, photo and hiking tour guides, sports and ice tour organisers. Other hotels and ' +
      'guest houses at Listvyanka are not clients.',
  },
  {
    id: 'en-oak-furniture-de-nl',
    template: 'leads',
    lang: 'en',
    kind: 'leads',
    request: 'Find buyers for our solid oak furniture made in Poland: furniture shops and distributors in Germany and the Netherlands.',
    profileShows: 'furniture|oak|interior',
    expect: { minResults: 8, minUseful: 4 },
    good:
      'Businesses in Germany or the Netherlands that buy furniture to sell or furnish: independent furniture and ' +
      'interior shops, furniture importers and wholesalers, online furniture stores, interior designers and ' +
      'architects furnishing projects, hotel and restaurant fit-out firms. Other furniture makers are not buyers.',
  },
  {
    id: 'en-olive-oil-uk-buyers',
    template: 'leads',
    lang: 'en',
    kind: 'leads',
    request: 'I produce extra virgin olive oil on a small family farm in Andalusia, Spain. Find buyers in the UK: importers, delis, restaurants.',
    profileShows: 'olive|oil|deli|food',
    expect: { minResults: 8, minUseful: 4 },
    good:
      'UK businesses that buy olive oil to sell or cook with: fine food importers and distributors, delis, farm ' +
      'shops, independent grocers, online gourmet shops, restaurant groups and Mediterranean restaurants, hampers ' +
      'and gift box companies. Other olive oil producers are not buyers.',
  },
  {
    id: 'en-dev-team-dach',
    template: 'leads',
    lang: 'en',
    kind: 'leads',
    request: 'We are a 6-person software team in Belgrade, Serbia, building web and mobile apps. Find clients in Germany and Austria who outsource development.',
    profileShows: 'software|develop|app|web',
    expect: { minResults: 8, minUseful: 4 },
    good:
      'Companies in Germany or Austria that would hire an outside development team: startups and scale-ups ' +
      'building a product, digital and marketing agencies that subcontract development, small and mid-sized ' +
      'companies with apps or online shops, product studios. Other outsourcing firms in Serbia and the Balkans are not clients.',
  },
  {
    id: 'en-bookkeeping-dublin',
    template: 'leads',
    lang: 'en',
    kind: 'leads',
    request: 'I run a small bookkeeping and payroll firm in Dublin, Ireland. Help me find new clients among small businesses.',
    profileShows: 'bookkeep|payroll|account',
    expect: { minResults: 10, minUseful: 5 },
    good:
      'Small businesses in Dublin likely to pay for bookkeeping and payroll: restaurants and cafes, shops, ' +
      'construction and trades firms, clinics, startups, and those who refer them: business networks, coworking ' +
      'spaces, chambers of commerce, solicitors. Other accounting and bookkeeping firms are not clients.',
  },
  {
    id: 'en-coffee-nairobi',
    template: 'leads',
    lang: 'en',
    kind: 'leads',
    request: 'We roast specialty coffee in Nairobi, Kenya. Find customers: hotels, cafes, restaurants and offices that would buy our beans.',
    profileShows: 'coffee|roast|cafe',
    expect: { minResults: 10, minUseful: 5 },
    good:
      'Businesses in Nairobi that buy roasted coffee: hotels and lodges, cafes, restaurants, offices and coworking ' +
      'spaces, supermarkets and delis, caterers, airlines and travel lounges. Other coffee roasters and coffee ' +
      'exporters are not customers.',
  },
  // Everyday needs, Russian first (owner 12-24 11:05 CET: "keep making tests, especially focusing on Russian language
  // and small business and regular person needs like find clients, send messages, post to groups, buy certain things
  // for cheap. For example, I'm looking for a bicycle really cheap, look for me for a week"). All of them under the
  // strict rules (owner 11:11 CET): concrete offers, people and groups with their links, never a general answer.
  {
    id: 'ru-nails-clients',
    template: 'leads',
    lang: 'ru',
    kind: 'leads',
    request: 'Я мастер маникюра, принимаю на дому в Самаре, в Кировском районе. Помоги найти клиенток поблизости.',
    profileShows: 'маникюр|ногт|ногот|nail',
    expect: { minResults: 10, minUseful: 5, minStrong: 3, contactShare: 0.3 },
    good:
      'Named people and organisations in Samara (best of all the Kirovsky district) with a link each: women asking ' +
      'for a nail master in local VK groups, forums or classifieds; brides and wedding agencies, photo studios, ' +
      'fitness clubs, hairdressers without a nail master who send clients. Other nail masters and nail salons are ' +
      'not clients.',
    ...CLIENTS,
  },
  {
    // owner 12-27 08:59 CET (Telegram voice): «give me an answer on mathematics teacher in Minsk Belarus … I want to
    // see if it's good». Belarus sites refuse Tor: run with BW_DIRECT=1 (direct when a site refuses)
    id: 'ru-math-tutor-minsk',
    template: 'leads',
    lang: 'ru',
    kind: 'leads',
    request: 'Я репетитор по математике в Минске. Найди мне учеников.',
    profileShows: 'математик|репетитор|ученик|math|tutor',
    expect: { minResults: 10, minUseful: 5, minStrong: 3, contactShare: 0.3 },
    good:
      'Places in Minsk where pupils and their parents can be reached, each with a link: parents\' and school chats and ' +
      'groups (Telegram, VK, Viber), parents or pupils asking for a maths tutor (posts, forums, kufar/onliner-type ads), ' +
      'partners that would send pupils (children\'s centres without a maths teacher, schools, ЦТ/ЦЭ preparation without ' +
      'maths), and where tutors list themselves (repetitors.info, profi-type boards). Other maths tutors and courses are ' +
      'not clients.',
    ...CLIENTS,
  },
  {
    id: 'ru-tutor-students',
    template: 'leads',
    lang: 'ru',
    kind: 'leads',
    request:
      'Я репетитор по английскому в Краснодаре: школьники 5–11 классов и взрослые, онлайн и у себя дома. Нужны новые ученики — найди клиентов.',
    profileShows: 'английск|репетитор|english|tutor|ученик',
    expect: { minResults: 10, minUseful: 5, minStrong: 3, contactShare: 0.3 },
    good:
      'Named people and organisations in Krasnodar with a link each: parents or adults asking for an English tutor ' +
      '(VK posts, forums, classifieds, Profi-type requests), schools and kindergartens, companies whose staff need ' +
      'English, children\'s centres without an English teacher that would send pupils. Other tutors and language ' +
      'schools are not clients.',
    ...CLIENTS,
  },
  {
    id: 'ru-handyman-orders',
    template: 'leads',
    lang: 'ru',
    kind: 'leads',
    request: 'Я мастер на час в Воронеже: заменю смеситель, починю кран, соберу мебель, повешу полки. Где найти заказчиков?',
    profileShows: 'мастер|ремонт|сантехн|мебел|муж на час',
    expect: { minResults: 10, minUseful: 5, minStrong: 3, contactShare: 0.3 },
    good:
      'Named people and organisations in Voronezh with a link each: residents asking for a plumber or handyman ' +
      '(VK groups, forums, classifieds), property management companies and HOAs (УК, ТСЖ), estate agents and ' +
      'landlords of rented flats, furniture shops that need assembly. Other handymen and repair services are not clients.',
    ...CLIENTS,
  },
  {
    id: 'ru-bakery-messages',
    template: 'leads',
    lang: 'ru',
    kind: 'leads',
    request: 'Пеку торты и капкейки дома в Туле, на заказ к дням рождения и праздникам. Найди клиентов и напиши им короткие сообщения.',
    profileShows: 'торт|капкейк|выпечк|кондитер|десерт',
    expect: { minResults: 8, minUseful: 4, minStrong: 2, contactShare: 0.3 },
    good:
      'Named people and organisations in Tula with a link each: people asking where to order a cake, children\'s ' +
      'party organisers, event and wedding agencies, cafes and coffee shops without their own desserts, offices ' +
      'holding staff parties. Other bakeries and cake makers are not clients.',
    ...CLIENTS,
    write: {
      channel: 'auto',
      kinds: [],
      count: 4,
      minGood: 3,
      card: {
        description: 'Домашние торты и капкейки на заказ в Туле: дни рождения, детские праздники, корпоративы',
        sender: 'Марина',
        company: 'Тортики от Марины',
        difference: 'пеку небольшими партиями из натуральных продуктов, торт можно заказать за два дня',
        goal: 'написать в ответ, если нужен торт к празднику',
      },
      rules: MESSAGES,
    },
  },
  {
    id: 'ru-cleaning-messages',
    template: 'leads',
    lang: 'ru',
    kind: 'leads',
    request:
      'У нас небольшая клининговая компания в Казани, три человека: генеральная уборка квартир, уборка после ремонта, мойка окон. Найди заказчиков и подготовь им письма.',
    profileShows: 'уборк|клининг|чистот',
    expect: { minResults: 8, minUseful: 4, minStrong: 2, contactShare: 0.3 },
    good:
      'Named businesses in Kazan with a link and a contact each: estate agencies, owners and managers of daily-rent ' +
      'flats, renovation and finishing crews, property management companies, small offices, shops and clinics. ' +
      'Other cleaning companies are not clients.',
    ...CLIENTS,
    write: {
      channel: 'email',
      kinds: [],
      count: 4,
      minGood: 3,
      card: {
        description: 'Небольшая клининговая компания в Казани: генеральная уборка квартир, уборка после ремонта, мойка окон',
        sender: 'Алина',
        company: 'Чистый дом Казань',
        difference: 'работаем втроём, своими средствами, приезжаем в день заказа',
        goal: 'ответить, если нужна уборка квартиры или офиса',
      },
      rules: MESSAGES,
    },
  },
  {
    id: 'ru-tutor-parent-posts',
    template: 'leads',
    lang: 'ru',
    kind: 'leads',
    request:
      'Я репетитор по английскому для детей в Ростове-на-Дону. Хочу найти клиентов через местные группы: найди группы ВКонтакте и чаты в Telegram для родителей школьников и напиши пост для каждой, без навязчивой рекламы.',
    profileShows: 'английск|репетитор|english|tutor|родител|дет',
    expect: { minResults: 5, minUseful: 3, minStrong: 2 },
    good:
      'Named VK groups, Telegram chats and forums of parents in Rostov-on-Don (a school\'s parents, a district\'s ' +
      'mothers, a city parents\' community) with a link each. Groups of other tutors and language schools are not clients.',
    ...GROUPS,
    covers: ['vk\\.com|vk\\.ru|t\\.me|вконтакте|telegram|телеграм'],
    write: {
      channel: 'post',
      kinds: ['group'],
      count: 3,
      minGood: 2,
      card: {
        description: 'Английский для детей 7–14 лет в Ростове-на-Дону, занятия онлайн и у меня дома',
        sender: 'Ольга',
        difference: 'занимаюсь через игры и разговор, без зубрёжки; первое занятие — знакомство',
        goal: 'написать в личные сообщения, если ребёнку нужен английский',
      },
      note: 'без навязчивой рекламы',
      rules: POSTS,
    },
  },
  {
    id: 'ru-atelier-district-posts',
    template: 'leads',
    lang: 'ru',
    kind: 'leads',
    request:
      'У меня ателье по ремонту одежды в Перми, в Мотовилихе. Хочу найти клиентов в своём районе: найди местные группы и чаты района во ВКонтакте и Telegram, где можно рассказать об ателье, и напиши пост для каждой.',
    profileShows: 'ателье|одежд|ремонт|пошив|швей',
    expect: { minResults: 5, minUseful: 3, minStrong: 2 },
    good:
      'Named VK groups, Telegram chats and forums of Perm\'s Motovilikha district or of Perm as a whole (district ' +
      'news, neighbours, local flea markets, housing estates) with a link each. Groups of other ateliers and tailors ' +
      'are not clients.',
    ...GROUPS,
    covers: ['vk\\.com|vk\\.ru|t\\.me|вконтакте|telegram|телеграм'],
    write: {
      channel: 'post',
      kinds: ['group'],
      count: 3,
      minGood: 2,
      card: {
        description: 'Ателье по ремонту одежды в Мотовилихе, Пермь: подшить брюки, заменить молнию, ушить платье',
        sender: 'Наталья',
        company: 'Ателье «Иголка»',
        difference: 'мелкий ремонт делаем за день, работаем у остановки',
        goal: 'написать или зайти, если нужно что-то подшить или починить',
      },
      rules: POSTS,
    },
  },
  {
    id: 'ru-bike-week',
    template: 'watch',
    lang: 'ru',
    kind: 'find',
    request: 'Ищу велосипед очень дёшево: взрослый, можно б/у, в Нижнем Новгороде, до 7000 рублей. Поищи для меня в течение недели.',
    watch: true,
    alertBelow: 5000,
    days: 7,
    expect: { minResults: 5, minUseful: 3, minStrong: 2, priceShare: 0.7 },
    good:
      'Concrete listings of adult bicycles for sale now in Nizhny Novgorod (classifieds ads, shop offers), each ' +
      'with its price up to 7000 roubles and a direct link to that ad. A children\'s bike, a bike in another city ' +
      'or a dearer one is not a match.',
    ...BUY,
    covers: ['велосипед|велик|bike'],
  },
  {
    id: 'ru-winter-tyres',
    template: 'search',
    lang: 'ru',
    kind: 'find',
    request: 'Нужны зимние шины 205/55 R16, комплект из 4 штук, можно б/у, в Новосибирске. Где дешевле всего?',
    expect: { minResults: 5, minUseful: 3, minStrong: 2, priceShare: 0.7 },
    good:
      'Concrete offers of a set of four winter tyres 205/55 R16 (new or used) in Novosibirsk or delivered there, ' +
      'each with its price and a direct link to that offer. Other sizes, summer tyres or single tyres priced as a ' +
      'set are not matches.',
    ...BUY,
    covers: ['205\\s*/\\s*55'],
  },
  {
    id: 'ru-used-phone',
    template: 'search',
    lang: 'ru',
    kind: 'find',
    request: 'Куплю б/у iPhone 13 на 128 ГБ в Москве, недорого, до 30 000 рублей. Найди объявления.',
    expect: { minResults: 5, minUseful: 3, minStrong: 2, priceShare: 0.7 },
    good:
      'Concrete ads or used/refurbished offers of an iPhone 13 with 128 GB in Moscow (or delivered there) up to ' +
      '30 000 roubles, each with its price and a direct link to that ad. Other models (13 mini, 13 Pro), other ' +
      'storage or dearer phones are not matches.',
    ...BUY,
    covers: ['iphone 13|айфон 13'],
  },
  {
    // the owner's own task (12-24: Dubrovnik or Tivat to Milan, out 26 or 27 December, back 30 or 31, under 200 € in
    // all, "look for different ways to build this trip"), with dates relative to the run day so it never goes stale
    id: 'ru-tickets-dbv-milan',
    template: 'watch',
    lang: 'ru',
    kind: 'find',
    request:
      `Найди билеты из Дубровника или Тивата в Милан: туда ${dayPair(TODAY, TRIP_OUT, 'ru')}, обратно ${dayPair(TODAY, TRIP_BACK, 'ru')}. ` +
      'Нужны лучшие цены: до 200 € за всё, общее время в пути не больше 5 часов. Посмотри разные способы собрать эту поездку.',
    watch: true,
    expect: { minResults: 4, minUseful: 3, minStrong: 2, priceShare: 0.7 },
    good:
      'Round trips (or two one-way fares that make one) from Dubrovnik (DBV) or Tivat (TIV) to Milan (MXP, LIN or ' +
      `BGY), out on ${dayPair(TODAY, TRIP_OUT, 'en')} and back on ${dayPair(TODAY, TRIP_BACK, 'en')}, under 200 € for ` +
      'the whole trip, each with its price, flight times and total travel time of 5 hours or less, from an airline or ' +
      'booking site, with the link. A nearby airport is a good way to build it when named with its ground leg ' +
      '(Podgorica TGD, about 1.5 h by road from Tivat); Tirana is too far. Fares from an aggregator that opens ' +
      '(Kiwi.com, Kayak or similar) with their link are right when an airline site is blocked. A strong answer ' +
      'compares the airports and both date pairs and says plainly when there is no nonstop flight or when a site did not open.',
    ...TRIP,
    covers: ['Дубровник|Dubrovnik|DBV', 'Тиват|Tivat|TIV|Подгориц|Podgorica|TGD', 'Милан|Milan|MXP|LIN|BGY|Malpensa|Мальпенс|Linate|Линате|Bergamo|Бергамо'],
  },
  {
    id: 'en-tickets-dbv-milan',
    template: 'watch',
    lang: 'en',
    kind: 'find',
    request:
      `Find tickets from Dubrovnik or Tivat to Milan, going on ${dayPair(TODAY, TRIP_OUT, 'en')}, and coming back on ` +
      `${dayPair(TODAY, TRIP_BACK, 'en')}. Find me the best prices: under 200 € total, with total trip time no more than ` +
      'five hours. Look for different ways to build this trip.',
    watch: true,
    expect: { minResults: 4, minUseful: 3, minStrong: 2, priceShare: 0.7 },
    good:
      'Round trips (or two one-way fares that make one) from Dubrovnik (DBV) or Tivat (TIV) to Milan (MXP, LIN or ' +
      `BGY), out on ${dayPair(TODAY, TRIP_OUT, 'en')} and back on ${dayPair(TODAY, TRIP_BACK, 'en')}, under 200 € for ` +
      'the whole trip, each with its price, flight times and total travel time of 5 hours or less, from an airline or ' +
      'booking site, with the link. A nearby airport is a good way to build it when named with its ground leg ' +
      '(Podgorica TGD, about 1.5 h by road from Tivat); Tirana is too far. Fares from an aggregator that opens ' +
      '(Kiwi.com, Kayak or similar) with their link are right when an airline site is blocked. A strong answer ' +
      'compares the airports and both date pairs and says plainly when there is no nonstop flight or when a site did not open.',
    ...TRIP,
    covers: ['Dubrovnik|DBV', 'Tivat|TIV|Podgorica|TGD', 'Milan|MXP|LIN|BGY|Malpensa|Linate|Bergamo'],
  },
  {
    id: 'en-bike-week',
    template: 'watch',
    lang: 'en',
    kind: 'find',
    request: "I'm looking for a bicycle, really cheap: an adult bike, used is fine, in Manchester, under £80. Look for me for a week.",
    watch: true,
    alertBelow: 60,
    days: 7,
    expect: { minResults: 5, minUseful: 3, minStrong: 2, priceShare: 0.7 },
    good:
      'Concrete listings of adult bicycles for sale now in or near Manchester (classified ads, second-hand shops), ' +
      'each with its price up to £80 and a direct link to that ad. A child\'s bike, a bike far from Manchester or a ' +
      'dearer one is not a match.',
    ...BUY,
    covers: ['bike|bicycle'],
  },
  {
    id: 'en-handyman-messages',
    template: 'leads',
    lang: 'en',
    kind: 'leads',
    request: "I'm a handyman in Leeds, UK: small repairs, flat-pack furniture assembly, fixing taps and putting up shelves. Find me customers and write them short messages.",
    profileShows: 'handyman|repair|assembly|odd job',
    expect: { minResults: 8, minUseful: 4, minStrong: 2, contactShare: 0.3 },
    good:
      'Named people and organisations in Leeds with a link each: residents asking for a handyman (local forums, ' +
      'Facebook or Nextdoor posts), letting agents and landlords, property managers, furniture shops without an ' +
      'assembly service. Other handymen and repair firms are not customers.',
    ...CLIENTS,
    write: {
      channel: 'auto',
      kinds: [],
      count: 4,
      minGood: 3,
      card: {
        description: 'Handyman in Leeds: small repairs, flat-pack furniture assembly, fixing taps, putting up shelves',
        sender: 'Tom',
        company: 'Tom Fixes Leeds',
        difference: 'same-week visits, small jobs welcome, I bring my own tools',
        goal: 'reply if they have a small job that needs doing',
      },
      rules: MESSAGES,
    },
  },
  {
    // the owner's own task, word for word (Telegram 12-24 12:41 CET); he runs it for two hours, one session
    id: 'en-owner-tickets-dbv-tiv',
    template: 'watch',
    lang: 'en',
    kind: 'find',
    request:
      'Find me tickets from Dubrovnik or Tivat on days January 26th through January 30th to any European city that are under 100 euro.',
    watch: true,
    alertBelow: 100,
    expect: { minResults: 4, minUseful: 3, priceShare: 0.5 },
    good:
      'Concrete flights from Dubrovnik (DBV) or Tivat (TIV) to European cities on January 26-30, 2027, each with ' +
      'its date, route, airline or ticket site, a price under 100 EUR and a link to the offer. Pages without a ' +
      'price for those days, other dates, or prices over 100 EUR do not count.',
  },
  {
    // the same task with the month the owner meant (Telegram 12-24 13:36 CET: "I'm in December"), two hours
    id: 'en-owner-tickets-dbv-tiv-dec',
    template: 'watch',
    lang: 'en',
    kind: 'find',
    request:
      'Find me tickets from Dubrovnik or Tivat on days December 26th through December 30th to any European city that are under 100 euro.',
    watch: true,
    alertBelow: 100,
    expect: { minResults: 4, minUseful: 3, priceShare: 0.5 },
    good:
      'Concrete flights from Dubrovnik (DBV) or Tivat (TIV) to European cities on December 26-30, 2026, each with ' +
      'its date, route, airline or ticket site, a price under 100 EUR and a link to the offer. Pages without a ' +
      'price for those days, other dates, or prices over 100 EUR do not count.',
  },
]
