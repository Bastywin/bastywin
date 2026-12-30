import { describe, expect, it } from 'vitest'
import { farBelow, listLink, offerDigest } from './digest'
import { checkAudience, namesTripEnd, unechoed } from './conditions'
import { asPlan } from './prompts'
import { platformMail } from '../leads/contacts'
import { textInArea } from '../leads/places'
import { languageOf } from '../../sales/writer'
import { doItYourself, groupText, otherTongue, theyForSender, tidyPost } from '../../sales/posts'
import type { Lead, Profile } from '../leads/types'

// the it13 round (12-27): each case is what the round's answers got wrong
const lead = (name: string, price: string, extra: Partial<Lead> = {}): Lead => ({
  key: name,
  runId: 'r',
  kind: 'business',
  name,
  what: '',
  location: '',
  fit: 80,
  why: '',
  url: `https://shop.example/${encodeURIComponent(name)}/123456`,
  contacts: [],
  people: [],
  sources: [],
  query: '',
  engine: '',
  foundAt: 0,
  facts: price ? [{ label: 'цена', value: price }] : [],
  ...extra,
})

describe('it13 ru-winter-tyres: one tyre is weighed against sets as four', () => {
  it('a tyre at 4 125 ₽ is not "far cheaper" than sets of four at 18 000 ₽', () => {
    const tyres = [lead('MIRAGE MR-W662', '4125 ₽'), lead('ATTAR W01', '4197 ₽'), lead('Белшина', '4783 ₽'), lead('Cordiant', '4791 ₽')]
    const sets = [1, 2, 3, 4, 5].map((i) => lead(`Комплект ${i}`, '18 000 ₽', { name: `Комплект из 4 шт ${i}` }))
    const all = [...tyres, ...sets]
    const cost = (l: Lead) => (/компл/i.test(l.name) ? 18000 : Number(l.facts![0].value.replace(/\D/g, '')) * 4)
    expect(farBelow(tyres[0], all, cost)).toBe(false)
    // nor beside premium tyres at 7 000-10 700 ₽ each
    const premium = [7170, 7680, 7880, 10710, 7580].map((x, i) => lead(`Nokian ${i}`, `${x} ₽`))
    expect(farBelow(tyres[0], [...tyres, ...premium], cost)).toBe(false)
    // a misread price still is: 900 ₽ for a tyre
    expect(farBelow(lead('Bait', '900 ₽'), [...tyres, ...premium], cost)).toBe(true)
  })

  it('the digest lists the cheapest tyre first', () => {
    const p = {
      must: ['зимние', '205/55 R16', 'комплект из 4 штук'],
      checks: { quantity: { cond: 'комплект из 4 штук', n: 4 } },
    } as unknown as Profile
    const tyre = (name: string, price: string) => lead(name, price, { meets: ['зимние', '205/55 R16'] })
    const set = (i: number) => lead(`Шины зимние комплект ${i}`, '18 000 ₽', { meets: ['зимние', '205/55 R16', 'комплект из 4 штук'] })
    const all = [tyre('Шины зимние MIRAGE', '4125 ₽'), tyre('Шины зимние Белшина', '4783 ₽'), tyre('Шины зимние Кордиант', '4791 ₽'), set(1), set(2), set(3), set(4), set(5), set(6)]
    const text = offerDigest(p, all, { ru: true, good: 60, queries: 1, pages: 1 })
    expect(text.split('\n')[1]).toContain('MIRAGE')
  })
})

describe('it13 en-bike-week: "adult" stays a condition', () => {
  it('kept though it is a word of the item', () => {
    const p = asPlan(
      { item: 'used adult bicycle', kinds: ['used bike shop'], must: ['adult', 'under £80'], places: ['Manchester'], resultKind: 'offer' },
      { description: "I'm looking for a bicycle, really cheap: an adult bike, used is fine, in Manchester, under £80.", hours: 1, maxLeads: 0 }
    )
    expect(p.must).toContain('adult')
  })

  it('a teenagers\' bike is not an adult one', () => {
    expect(checkAudience({ cond: 'adult', who: 'adult', wheels: true }, 'Ridgeback MX2 Teenagers Mountain Bike')).toBe('no')
    expect(checkAudience({ cond: 'adult', who: 'adult', wheels: true }, 'Pink Kids 20 inch bike')).toBe('no')
  })
})

describe('it13 dbv-milan: a closest fare goes where the trip goes', () => {
  const trip = { from: ['Dubrovnik', 'Tivat'], to: ['Milan'] }
  it('a Tivat tour agency and a news story on January sales do not', () => {
    expect(namesTripEnd(trip, 'Boka Travel Tivat 45 eura Turistička agencija u Tivtu sa aerodromskim transferima https://www.tivatdirectory.com/x')).toBe(false)
    expect(namesTripEnd(trip, 'Ryanair 14,99 eura https://www.vecernji.hr/barkod/ryanair-nudi-jeftine-letove-iz-zagreba-i-dubrovnika')).toBe(false)
  })
  it('a fare to Milan, in any alphabet or by an airport code, does', () => {
    expect(namesTripEnd(trip, 'Рейс Тиват → Милан, 91 €')).toBe(true)
    expect(namesTripEnd(trip, 'DBV → BGY 06:10')).toBe(true)
    expect(namesTripEnd({ from: ['Dubrovnik'], to: [] }, 'anything')).toBe(true)
  })
  it('a departures board\'s flight that landed is no way to make the trip', () => {
    const p = {
      must: ['under 100 euro', 'December 26–30'],
      checks: { price: { max: 100, cur: 'EUR' }, trip: { from: ['Dubrovnik'], to: [] }, dates: { from: '12-26', to: '12-30', text: 'December 26–30' } },
    } as unknown as Profile
    const way = (name: string, what: string) => lead(name, '', { what, meets: ['December 26–30'], unknown: ['under 100 euro'], location: 'Zagreb' })
    const text = offerDigest(p, [way('OU 661', 'Landed, departed 06:37'), way('OU 665', 'Flight scheduled for Dec 30, departing at 16:20')], { ru: false, good: 60, queries: 1, pages: 1 })
    expect(text).toContain('OU 665')
    expect(text).not.toContain('OU 661')
  })
})

describe('it13 ru-used-phone: the conditions read back are no evidence', () => {
  it('a list of the conditions is taken out, the offer\'s own «б/у» stays', () => {
    const conds = ['iPhone 13 128 ГБ', '128 ГБ', 'б/у', 'до 30000 рублей']
    expect(unechoed('В НАЛИЧИИ. Цена: 26 890 ₽. Состояние: неизвестно. Доступно: iPhone 13 128 ГБ, 128 ГБ, б/у, до 30000 рублей.', conds)).not.toMatch(/б\/у/)
    expect(unechoed('Б/у, цена 14 000 ₽', conds, { state: { want: 'used' } } as never)).toMatch(/Б\/у/)
  })
})

describe('it13 en-used-rav4: a car site\'s search page is a list', () => {
  it('cargurus /Cars/s-…', () => {
    const l = lead('2021 Toyota RAV4', '$19,999', { url: 'https://www.cargurus.com/Cars/s-Used-Toyota-RAV4-Under-20000-Denver-d306_spt379_L3898' })
    expect(listLink(l, [l])).toBe(true)
  })
})

describe('it13 writing', () => {
  it('a short English text does not make a letter Italian', () => {
    expect(languageOf('Property management services. Contact us by e-mail per con', undefined, 'English')).toBe('English')
    expect(languageOf('Siamo una azienda che si occupa della gestione per i clienti con noi nel centro, sono gli esperti della zona', undefined, 'English')).toBe('Italian')
  })

  it('a sentence said twice is left out', () => {
    const body = 'Если ребенок устает, делайте короткие задания. Я помогаю детям осваивать английский через непринужденное общение. Первое занятие — знакомство.\n\nЯ помогаю детям осваивать английский через непринужденное общение.'
    const out = tidyPost(body)
    expect(out.match(/осваивать английский/g)?.length).toBe(1)
    expect(out).toContain('Первое занятие')
  })

  it('an English post for a Russian sender, «они пекут», a do-it-yourself tip', () => {
    expect(otherTongue('If you are looking for ideas for a special celebration, we bake cakes.', 'Пеку торты и капкейки дома в Туле')).toBe(true)
    expect(otherTongue('Пеку торты на заказ.', 'Пеку торты и капкейки дома в Туле')).toBe(false)
    expect(theyForSender('Праздник скоро. Они пекут домашние торты и капкейки на заказ.', 'Пеку торты и капкейки дома в Туле')).toMatch(/^Они пекут/)
    expect(doItYourself('Если нужна помощь с одеждой, можно попробовать подшить брюки самостоятельно.')).toBe('самостоятельно')
  })

  it("Telegram's own page words are no language of the group", () => {
    const g = lead('@tula_overhear', '', { kind: 'group', excerpt: 'Telegram: View @tula_overhear Подслушано в Туле (>170K в VK) 1 369 subscribers VIEW IN TELEGRAM Preview channel' })
    expect(groupText(g)).not.toMatch(/subscribers|View|Preview/)
    expect(groupText(g)).toContain('Подслушано в Туле')
  })
})

describe('it13 contacts and places', () => {
  it("a platform's own mailbox is no tutor's contact; a personal one there is", () => {
    expect(platformMail('uslugi@support.yandex.ru', 'https://uslugi.yandex.ru/profile/X-1')).toBe(true)
    expect(platformMail('anna@yandex.ru', 'https://uslugi.yandex.ru/profile/X-1')).toBe(false)
    expect(platformMail('info@firm.ru', 'https://firm.ru/contacts')).toBe(false)
  })

  it('«Краснодарский край» is the region, not the town', () => {
    expect(textInArea('Родительский чат МБОУ СОШ №18 (Краснодарский край, ОО)', ['краснодар'])).toBe(false)
    expect(textInArea('Мамы Краснодара', ['краснодар'])).toBe(true)
  })
})
