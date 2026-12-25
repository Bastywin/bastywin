/**
 * Where customers of a local service look for one themselves: the order boards of the trade in the country (it9/it10
 * 12-25 ru-handyman-orders: «Где найти заказчиков?» got groups and partners, and no word of Авито Услуги, Профи.ру or
 * YouDo, the first places a top agent names). Named from what the app knows, not found by this search, and said so.
 */

type Trade = 'home' | 'tutor' | 'beauty' | 'cakes' | 'tailor'
type Country = 'ru' | 'gb' | 'us'

const TRADES: Array<[Trade, RegExp]> = [
  ['tutor', /репетитор|подготовк\p{L}* к (?:ЕГЭ|ОГЭ|школе)|(?<![\p{L}])tutor|tuition/iu],
  ['beauty', /маникюр|педикюр|ногт|бров|ресниц|парикмахер|визаж|nail|manicure|pedicure|lashes|brows|hairdress/iu],
  ['cakes', /торт|капкейк|выпечк|кондитер|(?<![\p{L}])cakes?(?![\p{L}])|cupcake|baking/iu],
  ['tailor', /ателье|ремонт\p{L}* одежд|подгонк\p{L}* одежд|швея|alteration|tailor|dressmak/iu],
  ['home', /мастер на час|сантехн|электрик|сборк\p{L}* мебел|собер\p{L}* мебел|ремонт\p{L}* квартир|смесител|клининг|уборк|мойк\p{L}* окон|handyman|plumb|electrician|flat-pack|furniture assembly|odd jobs|(?<![\p{L}])clean(?:s|ing|ers?)?(?![\p{L}])|house ?keeping/iu],
]

const BOARDS: Record<Country, Record<Trade, string[]>> = {
  ru: {
    home: ['Авито Услуги', 'Профи.ру', 'YouDo', 'Яндекс Услуги'],
    tutor: ['Профи.ру', 'Авито Услуги'],
    beauty: ['Авито Услуги', 'Профи.ру', 'Яндекс Услуги'],
    cakes: ['Авито Услуги', 'Профи.ру'],
    tailor: ['Авито Услуги', 'Профи.ру'],
  },
  gb: {
    home: ['Checkatrade', 'MyBuilder', 'Bark', 'TaskRabbit'],
    tutor: ['Superprof', 'Tutorful', 'MyTutor'],
    beauty: ['Treatwell', 'Bark'],
    cakes: ['Bark'],
    tailor: ['Bark'],
  },
  us: {
    home: ['Thumbtack', 'TaskRabbit', 'Angi', 'Nextdoor'],
    tutor: ['Wyzant', 'Varsity Tutors', 'Superprof'],
    beauty: ['StyleSeat', 'Booksy'],
    cakes: ['Thumbtack'],
    tailor: ['Thumbtack'],
  },
}

// a Russian request from another country: Авито and Профи.ру do not serve it
const NOT_RU = /казахстан|беларус|белорус|украин|узбекистан|кыргыз|киргиз|молдов|армени|грузи|азербайдж|алмат|астан|минск|киев|харьков|одесс|ташкент|бишкек|кишин[её]в|ереван|тбилиси|баку|kazakh|belarus|ukrain/i
const UK = /(?<![\p{L}])(?:uk|u\.k\.|united kingdom|england|scotland|wales|northern ireland|london|manchester|leeds|birmingham|glasgow|edinburgh|liverpool|bristol|sheffield)(?![\p{L}])/iu
const US = /(?<![\p{L}])(?:usa|u\.s\.a?\.|united states)(?![\p{L}])|,\s*(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])(?:\s+\d{5})?\s*$/u

export function countryForBoards(description: string, areas: string[]): Country | undefined {
  const where = areas.join('; ')
  if (/[А-Яа-яЁё]/.test(description)) return NOT_RU.test(`${description} ${where}`) ? undefined : 'ru'
  if (UK.test(`${where} ${description}`)) return 'gb'
  if (areas.some((a) => US.test(a)) || US.test(description)) return 'us'
  return undefined
}

export function tradeForBoards(description: string): Trade | undefined {
  return TRADES.find(([, re]) => re.test(description))?.[0]
}

/** The summary's line on the order boards, or '' when the trade or the country is not one the app knows. */
export function boardsLine(description: string, areas: string[], ru: boolean): string {
  const country = countryForBoards(description, areas)
  const trade = tradeForBoards(description)
  if (!country || !trade) return ''
  const names = BOARDS[country][trade].join(', ')
  return ru
    ? `Заказчики ищут исполнителя и сами — на площадках заказов: ${names}. Профиль там с ценами и фото работ приносит заявки; в этом поиске эти площадки не проверялись.`
    : `Customers also look for one themselves on order boards: ${names}. A profile there with prices and photos of your work brings requests; this search did not check them.`
}
