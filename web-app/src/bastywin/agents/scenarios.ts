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
  }
  /** What a good result is: the grader's yardstick. */
  good: string
  /** Sales: a pattern the buyer profile must show (the request or the site was read), case ignored. */
  profileShows?: string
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
