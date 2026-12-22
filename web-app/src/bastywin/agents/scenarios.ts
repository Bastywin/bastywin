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
}

export const SCENARIOS: Scenario[] = [
  {
    id: 'ru-salon-clients',
    template: 'leads',
    lang: 'ru',
    kind: 'leads',
    request: 'У меня косметический салон в Казани: уход за лицом, маникюр, массаж. Нужно найти клиентов.',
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
]
