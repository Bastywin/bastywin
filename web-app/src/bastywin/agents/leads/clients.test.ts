import { describe, expect, it } from 'vitest'
import { advertises, asksForTrade, childAudience, redditAge, communityGroup, communityQueries, districtOf, officialChannel, shopGroup, otherDistrict, postAge, rivalText, titleOfTrade, townOf, tradeStems } from './clients'
import type { Profile } from './types'
import { cleanProfile, namesPlace, partnerName, textInArea } from './places'
import { seedQueries } from './prompts'
import { answerPlace, categoryTitle, elsewherePage, looksLikeList, notFound, otherCountry, searchResults, entryName, firmWords, handleOf, isBot, namedCommunity, namesDomain, sameTown, sameWords, townInName } from './pipeline'

const base = (p: Partial<Profile>): Profile => ({
  offer: '',
  sellerWords: [],
  summary: '',
  buyerKind: 'both',
  segments: [],
  roles: [],
  triggers: [],
  areas: [],
  languages: ['ru'],
  keywords: [],
  exclude: [],
  ...p,
})

// the profiles the small model gave in ru14 (12-24), rival names and all
const nails = base({ offer: 'Услуги по маникюру на дому', sellerKinds: ['маникюрная студия', 'салон красоты', 'парикмахерская'], rivalNames: ['любой другой город', 'любой другой район'], areas: ['Самара'] })
const NAILS = 'Я мастер маникюра, принимаю на дому в Самаре, в Кировском районе. Помоги найти клиенток поблизости.'
const handy = base({ offer: 'Услуги мастера на час', sellerKinds: ['муж на час', 'мастер на час'], areas: ['Воронеж'] })
const HANDY = 'Я мастер на час в Воронеже: заменю смеситель, починю кран, соберу мебель, повешу полки. Где найти заказчиков?'

describe('who is a client of a local service (ru14: nail studios and handyman groups came back as clients)', () => {
  it('knows the seller\'s trade from its offer and its own words, not its places', () => {
    expect(tradeStems(nails, NAILS)).toEqual(expect.arrayContaining(['маник']))
    expect(tradeStems(nails, NAILS)).not.toContain('самар')
    expect(tradeStems(handy, HANDY)).toEqual(expect.arrayContaining(['смеси', 'кран', 'мебел', 'муж', 'час']))
    // the buyer named in an offer is no trade
    expect(tradeStems(base({ offer: 'workwear for restaurants and hotels' }))).toEqual(['workw'])
  })

  it('drops the trade\'s studios, masters\' forums and handyman groups, keeps the town\'s own groups and order boards', () => {
    const tn = tradeStems(nails, NAILS)
    expect(rivalText('МАНИКЮР | ПЕДИКЮР | ГЕЛЬ-ЛАК | САМАРА | Студия Nice Nails Studio - это качественный маникюр и педикюр в Самаре по доступным ценам', tn)).toBe(true)
    expect(rivalText('Форум для мастеров маникюра и педикюра. Давайте обсуждать важные для нас вопросы', tn)).toBe(true)
    expect(rivalText('Подслушано Кировский район Самара. Новости, объявления, вопросы соседей', tn)).toBe(false)
    expect(rivalText('Ищу мастера маникюра на дому в Кировском районе, посоветуйте!', tn)).toBe(false)
    const th = tradeStems(handy, HANDY)
    expect(rivalText('Мастер на час Воронеж. Муж на час Воронеж. Почему мы? Мы ценим Ваше время. Аварийный выезд', th)).toBe(true)
    expect(rivalText('Мастер Дел - служба бытового ремонта Воронеж. Сборка мебели, замена смесителя. Выезд мастера в день обращения', th)).toBe(true)
    expect(rivalText('Шабашка сила vrn | Стройка | Ремонт | РАБОТА | Подработка | Мастера | муж на час', th)).toBe(false)
    expect(rivalText('Воронеж. Спасибо, что приняли меня в группу! Дорогие воронежцы', th)).toBe(false)
  })

  it('drops an atelier that names only its kind (it15 12-30: «Ваш личный портной · Швейное ателье» as one who looks)', () => {
    const atelier = base({ offer: 'Ремонт одежды по индивидуальным заказам', sellerKinds: ['ремонт одежды', 'ателье по шитью', 'пошив на заказ'], areas: ['Пермь', 'Мотовилиха'] })
    const ta = tradeStems(atelier, 'У меня ателье по ремонту одежды в Перми, в Мотовилихе.')
    expect(rivalText('Ваш личный портной Швейное ателье', ta)).toBe(true)
    // one who asks for it is a client
    expect(rivalText('Посоветуйте хорошее ателье в Мотовилихе, нужно подшить брюки', ta)).toBe(false)
    expect(rivalText('Ищу портного, чтобы ушить платье к выпускному', ta)).toBe(false)
    expect(rivalText('Подслушано Мотовилиха. Новости района, вопросы соседей', ta)).toBe(false)
  })

  it('drops tutors and language clubs for an English tutor (it15 12-30 ru-tutor-parent-posts)', () => {
    const tutor = base({ offer: 'Обучение английскому языку для школьников', sellerKinds: ['репетитор английского', 'школьная подготовка'], areas: ['Ростов-на-Дону'] })
    const tt = tradeStems(tutor, 'Я репетитор по английскому для детей в Ростове-на-Дону.')
    expect(rivalText('Александр Викторович Репетитор по математике и физике', tt)).toBe(true)
    expect(rivalText('Разговорный клуб английского / Chat & Play with Polina, Wednesday at 19:00', tt)).toBe(true)
    expect(rivalText('Языковой клуб @iClubRostov, семейные классы', tt)).toBe(true)
    expect(rivalText('Modern English-центр Современного Английского Языка Учебный центр', tt)).toBe(true)
    expect(rivalText('МБОУ СОШ №100 Школа, углублённое изучение английского языка', tt)).toBe(false)
    expect(rivalText('ищу репетитора по английскому для себя, подскажите хорошего ну и конечно цена', tt)).toBe(false)
    expect(rivalText('Мамы Ростова На Дону. Группа для обсуждений, советов, знакомств', tt)).toBe(false)
    expect(rivalText('Мамы Ростова: кружки, секции и репетиторы для детей', tt)).toBe(false)
    expect(rivalText('Афиша для детей Ростова. Лучшие события, обзор кружков и секций, где выбрать репетитора', tt)).toBe(false)
  })

  it('tells a handyman\'s ad from a client asking', () => {
    const th = tradeStems(handy, HANDY)
    expect(advertises('Муж на час. ВОРОНЕЖ. Одиноким и не замужнем женщинам, которым нужно поменять сантехнику, розетки, собрать мебель', th)).toBe(true)
    expect(advertises('Подскажите, кто может собрать шкаф и поменять смеситель в Воронеже? Нужен мастер на час', th)).toBe(false)
  })

  it('searches the district\'s and town\'s own groups', () => {
    expect(districtOf(NAILS)).toBe('Кировский')
    expect(districtOf('живу в Промышленном районе')).toBe('Промышленный')
    expect(districtOf('a dog walker in the Highlands neighborhood of Denver')).toBe('Highlands')
    expect(communityQueries(true, 'Самара', 'Кировский')).toEqual(expect.arrayContaining(['подслушано Кировский Самара', 'Кировский район Самара группа']))
    expect(communityQueries(false, 'Denver', 'Highlands')[0]).toBe('Highlands Denver neighbors facebook group')
  })

  it('knows how old a post is (ru14: the handyman\'s "clients" asked on forums years ago)', () => {
    const now = Date.UTC(2026, 11, 24)
    expect(postAge('Сергей_76 12.03.2015 Подскажите, кто может поменять смеситель в Воронеже?', 'Сергей_76', now)).toBe(11)
    expect(postAge('Анна, 5 лет назад: ищу мастера на час', 'Анна', now)).toBe(5)
    expect(postAge('u/denverdad · 3 yr. ago need a plumber for a tankless heater', 'denverdad', now)).toBe(3)
    expect(postAge('Ольга, 20 декабря 2026: нужен маникюр на дому', 'Ольга', now)).toBe(0)
    expect(postAge('Ольга: нужен маникюр на дому', 'Ольга', now)).toBeUndefined()
    expect(postAge('Дмитрий (Регистрация: 12.05.2012) 21 декабря 2026 ищу мастера собрать шкаф', 'Дмитрий', now)).toBe(0)
  })

  it('a local service searches the people asking first, then their groups, then partners; no LinkedIn (it2)', () => {
    const p = { ...handy, buyerKind: 'person' as const, segments: ['застройщики', 'управляющие компании'], roles: ['HR-менеджер'] }
    const qs = seedQueries(p, { description: HANDY, hours: 1, maxLeads: 0 } as never)
    expect(qs[0].angle).toBe('group')
    expect(qs.slice(0, 8).some((q) => q.angle === 'forum')).toBe(true)
    expect(qs.some((q) => q.angle === 'linkedin')).toBe(false)
    const firstSegment = qs.findIndex((q) => q.angle === 'segment')
    const lastAsk = qs.map((q) => q.angle).lastIndexOf('forum')
    if (firstSegment >= 0) expect(firstSegment).toBeGreaterThan(lastAsk)
    // the service's own name + "вконтакте" finds rivals' groups (ru14): its clients' community groups instead
    expect(qs.some((q) => /вконтакте$/.test(q.text) && !/барахолка/.test(q.text))).toBe(false)
    expect(qs.some((q) => q.text.startsWith('подслушано'))).toBe(true)
  })

  it('a local service searches no trade associations or partner job-title groups (it4: "клиенты association Ростов-на-Дону", "завуч … группа")', () => {
    const tutor = base({
      offer: 'Репетитор английского для школьников',
      sellerKinds: ['репетитор английского'],
      areas: ['Ростов-на-Дону'],
      buyerKind: 'both',
      segments: ['клиенты, ищущие помощь в изучении английского языка для школьников', 'школы', 'детские сады', 'детские центры и кружки'],
      roles: ['завуч', 'администратор детского центра'],
      keywords: ['репетитор английского'],
    })
    const qs = seedQueries(tutor, { description: 'Я репетитор английского в Ростове-на-Дону, ищу учеников-школьников', hours: 1, maxLeads: 0 } as never).map((q) => q.text)
    expect(qs.filter((q) => /association|ассоциац/i.test(q))).toEqual([])
    expect(qs.filter((q) => /^(завуч|администратор)/.test(q) && /групп|group/.test(q))).toEqual([])
    expect(qs.some((q) => q.startsWith('клиенты'))).toBe(false)
    expect(qs).toContain('школы Ростов-на-Дону')
  })

  it("a local service's list entries are followed only when they are a kind that sends it clients (it3: rival salons looked up)", () => {
    const nails = { ...handy, segments: ['клиенты, ищущие маникюр на дому', 'свадебные и event-агентства', 'фотостудии', 'фитнес-клубы'] } as Profile
    expect(partnerName('Студия красоты Winner', nails)).toBe(false)
    expect(partnerName('Клиника Мастер и Маргарита', nails)).toBe(false)
    expect(partnerName('Свадебное агентство Лаванда', nails)).toBe(true)
    expect(partnerName('RYABOV EVENT', nails)).toBe(true)
    expect(partnerName('Фотостудия Свет', nails)).toBe(true)
  })

  it("a list entry in the seller's own trade is a rival even when it shares a partner word (it4: an atelier's 'Мастерская … по ремонту одежды')", () => {
    const atelier = base({ offer: 'Ремонт и подгонка одежды', sellerKinds: ['ателье', 'швея'], areas: ['Пермь'], segments: ['люди, ищущие ремонт одежды', 'свадебные салоны', 'магазины одежды без подгонки'] })
    const trade = tradeStems(atelier, 'Я швея, ремонт и подгонка одежды в Мотовилихе')
    expect(partnerName('Мастерская Александра Мастерские по ремонту одежды', atelier)).toBe(true)
    expect(rivalText('Мастерская Александра Мастерские по ремонту одежды', trade)).toBe(true)
    expect(rivalText('Свадебный салон «Фиеста»', trade)).toBe(false)
    expect(rivalText('Магазин одежды Zarina', trade)).toBe(false)
  })

  it("a town's community groups are where a local service's clients are (it3: Подслушано and mothers' chats judged not buyers)", () => {
    for (const t of ['Подслушано Краснодар', 'Мамы Краснодара | Чат', 'Барахолка Краснодар', 'Соседи Кировский район Самара', 'ЖК Самолёт Краснодар', 'Highlands Denver Neighbors', 'Denver Moms Group']) expect(communityGroup(t)).toBe(true)
    for (const t of ['Репетитор по английскому языку Краснодар', 'Маникюр Самара | Nice Nails Studio', 'Мастер на час Воронеж']) expect(communityGroup(t)).toBe(false)
  })
})

describe('a place named in another case (it4: "в Перми" was not "Пермь", Izhevsk and Moscow salons kept as partners of a Perm atelier)', () => {
  it('reads declined names, and not another town', () => {
    expect(namesPlace('свадебный салон в перми, ул. ленина', 'Пермь')).toBe(true)
    expect(namesPlace('ателье в нижнем новгороде', 'Нижний Новгород')).toBe(true)
    expect(namesPlace('школа в ростове-на-дону', 'Ростов-на-Дону')).toBe(true)
    expect(namesPlace('в мотовилихе открылся салон', 'Мотовилиха, Пермь')).toBe(true)
    expect(namesPlace('свадебный салон «фиеста», ижевск', 'Пермь')).toBe(false)
    expect(namesPlace('москва, тверская 12', 'Пермь')).toBe(false)
    expect(namesPlace('a bakery in denver, co', 'Denver')).toBe(true)
  })
})

describe('a VK community under its short name is a group (it4: vk.com/mama_rostovdon read as a business, "not one business")', () => {
  it('tells a community from a person or a post by what the search shows', () => {
    expect(namedCommunity({ url: 'https://vk.com/mama_rostovdon', title: 'Мамы Ростова-на-Дону | ВКонтакте', snippet: 'Сообщество для мам Ростова. 12 400 участников' })).toBe(true)
    expect(namedCommunity({ url: 'https://vk.com/podslushano_motovilikha', title: 'Подслушано Мотовилиха', snippet: '' })).toBe(true)
    expect(namedCommunity({ url: 'https://m.vk.com/rnd_chat', title: 'Ростов чат', snippet: 'Чат жителей' })).toBe(true)
    expect(namedCommunity({ url: 'https://vk.com/ivan.petrov', title: 'Иван Петров | ВКонтакте', snippet: 'Ростов-на-Дону, РГУ' })).toBe(false)
    expect(namedCommunity({ url: 'https://vk.com/wall-123_456', title: 'Подслушано Ростов', snippet: '' })).toBe(false)
    expect(namedCommunity({ url: 'https://vk.com/id12345', title: 'Мама Ростов', snippet: 'группа' })).toBe(false)
  })
})

describe('a partner whose own name says another town (it6 12-24: «МБОУ СОШ №2 г.Донецка» for a tutor in Rostov-on-Don)', () => {
  it('reads the town off the name, compared by stem with the area', () => {
    expect(townInName('МБОУ СОШ №2 г.Донецка')).toBe('Донецка')
    expect(townInName('Школа № 5 г. Ростова-на-Дону')).toBe('Ростова-на-Дону')
    expect(townInName('МБОУ "Школа № 3 имени Синяка Федора Васильевича"')).toBeUndefined()
    expect(namesPlace('донецка', 'Ростов-на-Дону')).toBe(false)
    expect(namesPlace('ростова-на-дону', 'Ростов-на-Дону')).toBe(true)
  })
})

describe('a Telegram bot is no group (it6 12-24: "Telegram: Launch @motoviliha25_bot")', () => {
  it('by its address or its title', () => {
    expect(isBot('https://t.me/motoviliha25_bot', 'Telegram: Launch @motoviliha25_bot')).toBe(true)
    expect(isBot('https://t.me/somebot')).toBe(true)
    expect(isBot('https://t.me/motoviliha25', 'Подслушано Мотовилиха')).toBe(false)
    expect(isBot('https://t.me/s/rostov0/', 'Подслушано Ростов-на-Дону')).toBe(false)
  })
})

describe("a business's own location decides its town (it6 12-24: a Tolyatti agency's page said Самара in its menu)", () => {
  it('a big city in the location is used; an address or a country is not', () => {
    // a town the list does not know, named all over its page, beats the asked town in the page's menu (it11 12-25)
    const chelny = 'Жилые дома Набережных Челнов. Дома по адресу Москва Казань Самара Набережные Челны. 39 управляющих организаций Набережных Челнов'
    expect(elsewherePage('Набережные Челны', 'Казань', chelny)).toBe(true)
    expect(elsewherePage('Казани', 'Казань', chelny)).toBe(false)
    expect(elsewherePage('ул. Баумана 5', 'Казань', 'ул. Баумана, Баумана 5, Казань')).toBe(false)
    expect(elsewherePage('Татарстан', 'Казань', 'Республика Татарстан, г. Казань, Казань')).toBe(false)
    expect(searchResults('https://uslugi.yandex.ru/15-tula/category?text=%D0%BE%D1%80%D0%B3')).toBe(true)
    expect(searchResults('https://tulaevent.ru/')).toBe(false)
    expect(answerPlace('Тольятти')).toBe('Тольятти')
    expect(answerPlace('ул. Ленина 5, Самара')).toBe('ул. Ленина 5, Самара')
    expect(answerPlace('ул. Ленина, д. 5')).toBeUndefined()
    expect(answerPlace('Россия')).toBeUndefined()
    expect(namesPlace('тольятти', 'Самара')).toBe(false)
  })
})

describe("a listing site's own social pages are not the business's (it6 12-24: facebook.com/rightmove.co.uk for Stoneacre Properties)", () => {
  it('a handle counts when it carries the name, in Latin letters too', () => {
    expect(namesDomain('Stoneacre Properties', handleOf('https://www.facebook.com/rightmove.co.uk'))).toBe(false)
    expect(namesDomain('Stoneacre Properties', handleOf('https://www.facebook.com/StoneacreProperties/'))).toBe(true)
    expect(namesDomain('Ателье Иголка', handleOf('https://vk.com/igolka_perm'))).toBe(true)
    expect(namesDomain('Stoneacre Properties', 'onthemarket.com')).toBe(false)
    expect(namesDomain('Fletcher Properties', 'fletcherprops.com')).toBe(true)
  })
})

describe('one firm however pages write it (it6 12-24: Stoneacre ×3, Ирина Куликова ×4, ВЖКК ×2 in one answer)', () => {
  const same = (a: string, b: string, places: string[] = []) => sameWords(firmWords(a, places), firmWords(b, places))
  it('matches across alphabets, legal forms, quotes and a tail after a dash or comma', () => {
    expect(same('IRINA KULIKOVA', 'Ирина Куликова')).toBe(true)
    expect(same('ИРИНА КУЛИКОВА EVENT', 'IRINA KULIKOVA')).toBe(true)
    expect(same('City Home', 'City Home - Leeds', ['Leeds'])).toBe(true)
    expect(same('OK event', 'OK event, ивент-агентство Самара', ['Самара'])).toBe(true)
    expect(same("Let's Go Leeds Ltd", "Let's Go Leeds Ltd", ['Morley', 'Leeds'])).toBe(true)
    expect(same('Leeds Property Association for landlords', 'Leeds Property Association', ['Leeds'])).toBe(true)
    expect(same('Управляющая компания «Центрального района»', 'Управляющая компания Центрального района')).toBe(true)
    expect(same('МБОУ "Школа № 3 имени Синяка Федора Васильевича"', 'МБОУ "Школа № 3"', ['Ростов-на-Дону'])).toBe(true)
    expect(same('Детский сад № 170', 'МАДОУ МО г. Краснодар "Детский сад № 170"', ['Краснодар'])).toBe(true)
    expect(same('Организация детских праздников Счастье детям', 'Счастье детям', ['Тула'])).toBe(true)
    expect(same('Студия праздника Екатерины Земской', 'Екатерины Земской')).toBe(true)
    expect(same('ИП КРАЙНОВ недвижимость', 'Агентство «КРАЙНОВ недвижимость', ['Воронеж'])).toBe(true)
    expect(same('АН Эксперт', 'Эксперт', ['Воронеж'])).toBe(true)
  })
  it('a looked-up list entry keeps its own name over the directory\'s publisher (it8 12-25: «Издательство «АВЕГА»»)', () => {
    const head = 'ВЕРТИКАЛЬ, УПРАВЛЯЮЩАЯ КОМПАНИЯ КОММУНАЛЬНОЕ ХОЗЯЙСТВО . ЦЕНТРАЛЬНЫЙ РАЙОН . Издательство «АВЕГА» Воронеж 2026'
    expect(entryName('Издательство «АВЕГА»', 'ВЕРТИКАЛЬ, УПРАВЛЯЮЩАЯ КОМПАНИЯ', head, ['Воронеж'])).toBe('ВЕРТИКАЛЬ, УПРАВЛЯЮЩАЯ КОМПАНИЯ')
    expect(entryName('УК Вертикаль', 'ВЕРТИКАЛЬ, УПРАВЛЯЮЩАЯ КОМПАНИЯ', head, ['Воронеж'])).toBeUndefined()
    expect(entryName('СтройМонтаж', 'Вертикаль', 'СтройМонтаж — ремонт подъездов в Воронеже', ['Воронеж'])).toBeUndefined()
  })
  it('keeps apart firms that only share a start', () => {
    expect(same('Детский сад №1', 'Детский сад № 17')).toBe(false)
    expect(same('Детский сад Сказка', 'Детский сад №1')).toBe(false)
    expect(same('Подслушано Пермь', 'Подслушано Мотовилиха')).toBe(false)
    expect(same('Smart Group', 'Smart Lettings')).toBe(false)
    expect(same('Детский сад Сказка 2', 'Сказка 2')).toBe(false)
    expect(same('Home Care', 'Bright Home Care')).toBe(false)
    expect(same('Воронеж', 'Воронеж', ['Воронеж'])).toBe(false)
  })
  it('one town in any alphabet; regions and compass words do not make two towns one', () => {
    expect(sameTown('Voronezh', 'Воронежская область, Воронеж')).toBe(true)
    expect(sameTown('Leeds city centre', 'Leeds')).toBe(true)
    expect(sameTown('', 'Leeds')).toBe(true)
    expect(sameTown('Воронежская область', 'Московская область')).toBe(false)
    expect(sameTown('North Leeds', 'North Shields')).toBe(false)
    expect(sameTown('Chapel Allerton, Leeds', 'LS15')).toBe(false)
  })
})

describe("a children's service searches the parents' own groups first (it6 12-24: one 'мамы ... чат' search, two parents' groups)", () => {
  it('reads whose parents from the request itself', () => {
    expect(childAudience('Я репетитор по английскому для детей в Ростове-на-Дону. Найди группы ВКонтакте и чаты в Telegram для родителей школьников')).toBe('school')
    expect(childAudience('Я репетитор по английскому в Краснодаре: школьники 5–11 классов и взрослые')).toBe('school')
    expect(childAudience('Детский фотограф в Казани, снимаю малышей')).toBe('kids')
    expect(childAudience('Я мастер маникюра, принимаю на дому в Самаре')).toBeUndefined()
    expect(childAudience('Handyman in Leeds, small jobs for landlords')).toBeUndefined()
  })
  it("puts the parents' groups before the town's general ones", () => {
    const q = communityQueries(true, 'Ростов-на-Дону', undefined, 'school')
    expect(q.slice(0, 2)).toEqual(['родители школьников Ростов-на-Дону вконтакте', 'родительский чат школа Ростов-на-Дону telegram'])
    expect(q).toContain('подслушано Ростов-на-Дону')
    expect(communityQueries(false, 'Leeds', undefined, 'kids')[0]).toBe('Leeds parents facebook group')
    expect(communityQueries(true, 'Самара', 'Кировский')[0]).toBe('Кировский район Самара группа')
  })
  it("a school subject's tutor teaches pupils, their age unsaid; their parents' groups, no flea market (it12 12-27 Minsk)", () => {
    expect(childAudience('Я репетитор по математике в Минске. Найди мне учеников.')).toBe('school')
    expect(childAudience('Репетитор по физике для студентов вузов')).toBeUndefined()
    expect(childAudience('Я репетитор по английскому для взрослых')).toBeUndefined()
    const q = communityQueries(true, 'Минск', undefined, childAudience('Я репетитор по математике в Минске. Найди мне учеников.'))
    expect(q[0]).toBe('родители школьников Минск вконтакте')
    expect(q.some((x) => x.startsWith('барахолка'))).toBe(false)
    expect(communityQueries(true, 'Самара')).toContain('барахолка Самара вконтакте')
  })
})

describe('a district named by its own name (it7 12-25: an atelier "в Мотовилихе" got only Perm-wide groups and another district\'s)', () => {
  const ATELIER = 'У меня ателье по ремонту одежды в Перми, в Мотовилихе. Хочу найти клиентов в своём районе: найди местные группы и чаты района во ВКонтакте и Telegram.'
  it('takes the district from the plan\'s area when the request names it', () => {
    expect(districtOf(ATELIER, 'Пермь, Мотовилиха')).toBe('Мотовилиха')
    expect(districtOf('a dog walker in Denver', 'Denver, CO')).toBeUndefined()
    expect(districtOf('a dog walker in Austin, Texas', 'Austin, Texas')).toBeUndefined()
    expect(districtOf('репетитор в Москве', 'Москва, Россия')).toBeUndefined()
    expect(districtOf('мастер маникюра в Перми', 'Пермь, Пермский край')).toBeUndefined()
    // the plan's own guess, not in the request
    expect(districtOf('мастер маникюра в Перми', 'Пермь, Мотовилиха')).toBeUndefined()
  })
  it('searches the district by its name', () => {
    const q = communityQueries(true, 'Пермь', 'Мотовилиха')
    expect(q).toContain('подслушано Мотовилиха')
    expect(q.some((x) => /Мотовилиха район/.test(x))).toBe(false)
  })
  it('ranks another district\'s group below', () => {
    expect(otherDistrict('Подслушано Пермь Индустриальный район | ВСЕ ОБЪЯВЛЕНИЯ', 'Мотовилиха')).toBe('Индустриальный')
    expect(otherDistrict('Мотовилихинский район Пермь | новости', 'Мотовилиха')).toBeUndefined()
    expect(otherDistrict('Подслушано Пермь', 'Мотовилиха')).toBeUndefined()
    expect(otherDistrict('Кировский район Самара', 'Кировский')).toBeUndefined()
    // it12 12-27: a handle in Latin letters
    expect(otherDistrict('Telegram: View @sverdlovskiy_perm https://t.me/sverdlovskiy_perm', 'Мотовилиха', 'Пермь')).toBe('sverdlovskiy')
    expect(otherDistrict('Telegram: View @motovilihin https://t.me/motovilihin', 'Мотовилиха', 'Пермь')).toBeUndefined()
    expect(otherDistrict('Пермский край https://vk.com/permskiy_krai', 'Мотовилиха', 'Пермь')).toBeUndefined()
    expect(otherDistrict('Подслушано https://t.me/kirovskiy63', 'Кировский', 'Самара')).toBeUndefined()
    expect(otherDistrict('Подслушано https://t.me/leninskiy63', 'Кировский', 'Самара')).toBe('leninskiy')
  })
})

describe('a group for the trade\'s own people (it7 12-25: «английский для учителей и репетиторов» for a tutor\'s clients)', () => {
  it('is the trade\'s circle, not clients', () => {
    const trade = ['репет', 'англи']
    expect(rivalText('Пряник | английский для учителей и репетиторов | Живой английский через сериалы', trade)).toBe(true)
    expect(rivalText('Мамы Ростова | английский для детей, кружки и секции', trade)).toBe(false)
  })
})

describe("a language school's courses are a rival's (it12 12-27: Big Ben and «Английский язык Ростов-на-Дону» as an English tutor's clients)", () => {
  it('reads courses, enrolment and «иностранным языкам» as the trade', () => {
    const trade = ['репет', 'англи']
    expect(rivalText('Английский язык Ростов-на-Дону. Курсы английского для детей и взрослых. Открыт набор в новые группы. Диагностика уровня в подарок', trade)).toBe(true)
    expect(rivalText('Британский Образовательный Центр Биг Бен — лидер в области корпоративного обучения иностранным языкам', trade)).toBe(true)
    expect(rivalText('English courses for kids in Rostov, trial lesson free', ['tutor', 'engli'])).toBe(true)
    expect(rivalText('Мамы Ростова-на-Дону | Чат родителей школьников: кружки, секции, вопросы', trade)).toBe(false)
    expect(rivalText('Подслушано Ростов-на-Дону. Новости, объявления, вопросы соседей', trade)).toBe(false)
  })
})

describe('a list titled for the seller\'s own trade (it7 12-25: jsprav\'s "Ремонт одежды" lists mined for an atelier\'s clients)', () => {
  it('needs two of the trade\'s words', () => {
    const atelier = base({ offer: 'Ремонт одежды на заказ', sellerKinds: ['ателье по ремонту одежды', 'мастер по ремонту одежды'], areas: ['Пермь, Мотовилиха'] })
    expect(titleOfTrade('Ремонт одежды в Перми — адреса и телефоны, отзывы', atelier)).toBe(true)
    expect(titleOfTrade('Магазины одежды в Перми', atelier)).toBe(false)
    expect(titleOfTrade('Подслушано Пермь', atelier)).toBe(false)
    const tutor = base({ offer: 'Индивидуальные занятия по английскому языку для школьников', sellerKinds: ['репетитор английского', 'языковые курсы'], areas: ['Ростов-на-Дону'] })
    expect(titleOfTrade('Репетиторы английского языка в Ростове-на-Дону', tutor)).toBe(true)
    expect(titleOfTrade('Детские сады Ростова-на-Дону', tutor)).toBe(false)
    expect(titleOfTrade('Мамы Ростова | английский для детей', tutor)).toBe(false)
  })
})

describe('the trade from "I\'m a …" and without the partners\' words (it7 12-25: "Flat Pack Assembler" kept as a handyman\'s customer)', () => {
  it('reads the seller\'s own sentence', () => {
    const handyEn = base({ offer: 'small home repair services', sellerKinds: ['handyman services', 'home maintenance', 'property repair'], rivalNames: ['builders', 'developers', 'manufacturers', 'contractors'], areas: ['Leeds'], segments: ['people looking for small home repair services', 'property managers and HOAs', 'furniture and kitchen shops'] })
    const ask = "I'm a handyman in Leeds, UK: small repairs, flat-pack furniture assembly, fixing taps and putting up shelves. Find me customers and write them short messages."
    const trade = tradeStems(handyEn, ask)
    expect(trade).toEqual(expect.arrayContaining(['flat', 'assem', 'shelv']))
    expect(trade).not.toContain('furni')
    expect(rivalText('Flat Pack Assembler Flat Pack Assembly services', trade)).toBe(true)
    expect(rivalText('LPM Property Management residential lettings and block management', trade)).toBe(false)
    expect(tradeStems(base({ offer: 'уборка квартир', areas: ['Казань'] }), 'У нас небольшая клининговая компания в Казани, три человека: генеральная уборка квартир, мойка окон.')).toEqual(expect.arrayContaining(['клини', 'мойка']))
    expect(tradeStems(base({ offer: 'ремонт одежды', areas: ['Пермь, Мотовилиха'] }), 'У меня ателье по ремонту одежды в Перми.')).not.toContain('перми')
  })
})

describe('a client asks for the trade, and asked lately (it7 12-25: Leeds short-let threads and a 2023 thread as a handyman\'s clients)', () => {
  const handyEn = base({ offer: 'small home repair services', sellerKinds: ['handyman services', 'home maintenance'], areas: ['Leeds'], segments: ['people looking for small home repair services', 'short-term rental hosts'] })
  const ask = "I'm a handyman in Leeds, UK: small repairs, flat-pack furniture assembly, fixing taps and putting up shelves."
  it('asks for the trade', () => {
    expect(asksForTrade('I was getting some new flooring and shelving done when our joiner had a medical emergency. Recommended handyman in the area?', handyEn, ask)).toBe(true)
    expect(asksForTrade("I've actually sent out offers on spareroom already. Why is finding short let accommodation so hard?", handyEn, ask)).toBe(false)
    expect(asksForTrade('Im looking for short term accommodation in Leeds for about 1 to 2 months. Private short term let suggestions', handyEn, ask)).toBe(false)
  })
  it('reads a Reddit thread\'s year from its id', () => {
    const now = Date.UTC(2026, 11, 25)
    expect(redditAge('https://www.reddit.com/r/Leeds/comments/17hjv35/recommended_handyman/', now)).toBeGreaterThanOrEqual(2)
    expect(redditAge('https://www.reddit.com/r/Leeds/comments/w30g4o/why_is_finding/', now)).toBeGreaterThanOrEqual(4)
    expect(redditAge('https://www.reddit.com/r/Leeds/comments/9651xh/private_short_term/', now)).toBeGreaterThanOrEqual(8)
    // a thread from early 2025 is under two years old
    expect(redditAge('https://www.reddit.com/r/Leeds/comments/1hr2abc/x/', now)).toBeLessThan(2)
    expect(redditAge('https://forum.example.com/t/123', now)).toBeUndefined()
  })
})

describe('kindergartens send a school tutor no one (it7 12-25: 19 kindergartens for a tutor of grades 5-11 and adults)', () => {
  it('drops preschool partners unless small children are asked', () => {
    const tutor = base({ offer: 'английский', segments: ['клиенты, ищущие обучение английскому языку', 'детские сады', 'школы', 'детские центры'], areas: ['Краснодар'] })
    const ask = 'Я репетитор по английскому в Краснодаре: школьники 5–11 классов и взрослые, онлайн и у себя дома. Нужны новые ученики — найди клиентов.'
    expect(cleanProfile(tutor, { description: ask } as never).segments).toEqual(['клиенты, ищущие обучение английскому языку', 'школы', 'детские центры'])
    expect(cleanProfile(tutor, { description: 'Английский для малышей и школьников в Краснодаре' } as never).segments).toContain('детские сады')
  })
})

describe('a district the request names after its town (it8 12-25: plan area "Пермь" only)', () => {
  it('reads it off the request in its own form', async () => {
    const { districtOf } = await import('./clients')
    const atelier = 'У меня ателье по ремонту одежды в Перми, в Мотовилихе. Хочу найти клиентов в своём районе'
    expect(districtOf(atelier, 'Пермь')).toBe('Мотовилиха')
    expect(districtOf('Я мастер маникюра в Нижнем Новгороде, в Сормове', 'Нижний Новгород')).toBe('Сормово')
    expect(districtOf('Репетитор в Москве, в Марьине', 'Москва')).toBe('Марьино')
    expect(districtOf('Пекарня в Туле, на Пролетарской', 'Тула')).toBe('Пролетарская')
    expect(districtOf('Я репетитор по английскому для детей в Ростове-на-Дону. Хочу найти клиентов', 'Ростов-на-Дону')).toBeUndefined()
    expect(districtOf('Клининг в Казани, в Татарстане', 'Казань')).toBeUndefined()
  })
})

describe('an authority\'s own channel', () => {
  it('knows an administration\'s channel by its head, not a residents\' group that quotes it (it8 12-25: @admkir63)', () => {
    expect(officialChannel('Telegram: View @admkir63\nTelegram: View @admkir63 DOWNLOAD Кировский район Самары✔ 1 899 subscribers Рудаков Игорь Александрович - Глава Администрации Кировского района г.о.Самара.')).toBe(true)
    expect(officialChannel('Администрация Ленинского района города Перми | ВКонтакте')).toBe(true)
    expect(officialChannel('Leeds City Council\nThe official page of Leeds City Council. News and services.')).toBe(true)
    expect(officialChannel('Official page of the Leeds City Council: news and services')).toBe(true)
    expect(officialChannel('Telegram: View @psamara DOWNLOAD Подслушано Самара 40 414 subscribers Прислать новость или рекламу')).toBe(false)
    expect(officialChannel('Мамы | Самара 2 848 members Для публикации вопросов, рекламы и сотрудничества писать')).toBe(false)
    const quoted = 'Подслушано Кировский район 12 000 subscribers Пишите в бота. ' + 'Новости района, объявления, ДТП. '.repeat(16) + 'Глава Администрации Кировского района сообщил…'
    expect(officialChannel(quoted)).toBe(false)
  })
})

describe('a school\'s own channel takes no outside posts; its parents\' chat does (it9 12-25)', () => {
  it('by the head', () => {
    expect(officialChannel('Telegram: View @school40rostov МБОУ Школа 40 города Ростова-на-Дону 740 subscribers')).toBe(true)
    expect(officialChannel('Школа № 43 (Ростов-на-Дону) | Уважаемые родители! 2026 | ВКонтакте')).toBe(true)
    expect(officialChannel('Telegram: View @shkola6bstaysk Общешкольный родительский чат МБОУ СОШ №6 | Ростовская область 827 members')).toBe(false)
    expect(officialChannel('Telegram: View @mamy_rostova Мамы / Ростов-на-Дону 1 024 members')).toBe(false)
  })
})

describe('a shop\'s own group is no community (it9 12-25: a dress shop\'s VK group got an atelier\'s post)', () => {
  it('by its mall, sizes or collection', () => {
    expect(shopGroup('ПЕРМЬ • 42-56 размеры • МАЛИБУ | ПЛАТЬЯ\nМАЛИБУ 📍ТЦ КВАРТЕТ, 2 этаж Наши счастливые девушки, линейка новой коллекции')).toBe(true)
    expect(shopGroup('Барахолка Пермь | Объявления. Детские вещи в наличии, размеры 92-104')).toBe(false)
    expect(shopGroup('Подслушано Мотовилиха | Пермь. Новости района, ТЦ «Семья» закрыли на ремонт')).toBe(false)
    expect(shopGroup('От мамы к маме Пермь')).toBe(false)
    expect(shopGroup('Telegram: View @kazan_etagi_com Этажи | Недвижимость | Казань 710 subscribers Крупнейшее агентство недвижимости. Новости компании и вакансии. Сайт: etagi.com')).toBe(true)
  })
})

describe('a cake shop\'s channel is a baker\'s rival (it9 12-25: «Elza.ekler | торт Тула» got a baker\'s post)', () => {
  it('names the trade and offers it', () => {
    const elza = 'Elza.ekler | торт Тула @eelzaekler 453 Subscribers Кондитерская Эльза Эклер Свадебные торты с ВАУ-эффектом Десерты, которые становятся частью праздника. Связаться со мной @elzaekler'
    expect(rivalText(elza, ['торт', 'капке', 'выпеч'])).toBe(true)
    expect(rivalText('ПОДСЛУШАНО ТУЛА Городское сообщество. По рекламе: @KseniaShilova', ['торт', 'капке', 'выпеч'])).toBe(false)
    // a directory of the trade's own people (it10 12-25)
    expect(rivalText('Все репетиторы в Ростове-на-Дону /Ростов-на-Дону', ['репет', 'англи'])).toBe(true)
  })
})

describe('a plan area written district first (it10 12-25: «Мотовилиха, Пермь»)', () => {
  const ATELIER = 'У меня ателье по ремонту одежды в Перми, в Мотовилихе. Хочу найти клиентов в своём районе'
  it('the part the request names later is the district', () => {
    expect(districtOf(ATELIER, 'Мотовилиха, Пермь')).toBe('Мотовилиха')
    expect(districtOf(ATELIER, 'Пермь, Мотовилиха')).toBe('Мотовилиха')
    expect(townOf('Мотовилиха, Пермь', 'Мотовилиха')).toBe('Пермь')
    expect(townOf('Пермь, Мотовилиха', 'Мотовилиха')).toBe('Пермь')
    expect(otherDistrict('Соседи Мотовилихинский район - Пермь', districtOf(ATELIER, 'Мотовилиха, Пермь'))).toBeUndefined()
    expect(otherDistrict('Подслушано Пермь Индустриальный район', districtOf(ATELIER, 'Мотовилиха, Пермь'))).toBe('Индустриальный')
    expect(communityQueries(true, townOf('Мотовилиха, Пермь', 'Мотовилиха'), 'Мотовилиха')).toContain('подслушано Мотовилиха')
    expect(communityQueries(true, 'Пермь', 'Мотовилиха')).toContain('Мотовилиха Пермь группа вконтакте')
  })
})

describe("a group in the area by its case forms and handles (it12 12-27: «Подслушано в Туле», @rostov_for_kids, «Мамы Перми» not in the area)", () => {
  it('reads Russian case forms, Latin handles and short forms, not another town', () => {
    const rnd = ['ростов-на-дону']
    expect(textInArea('Мамы Ростова на дону 2026 | ВКонтакте https://vk.com/mama_rostovdon', rnd)).toBe(true)
    expect(textInArea('Мамочки Ростова-на -Дону|Ворошиловский район', rnd)).toBe(true)
    expect(textInArea('Telegram: View @rostov_for_kids https://t.me/rostov_for_kids', rnd)).toBe(true)
    expect(textInArea('Telegram: Contact @iclubrostov https://t.me/iclubrostov', rnd)).toBe(true)
    expect(textInArea('Telegram: View @znaika_rnd https://t.me/znaika_rnd', rnd)).toBe(true)
    expect(textInArea('Дети, подростки. Форум родителей о детях | VLADMAMA.RU https://vladmama.net/forum/viewforum.php?f=820', rnd)).toBe(false)
    expect(textInArea('Подслушано в Туле https://t.me/s/pdstula', ['тула'])).toBe(true)
    expect(textInArea('Тульский чат мам', ['тула'])).toBe(true)
    expect(textInArea('Тулуп и валенки: зимняя одежда', ['тула'])).toBe(false)
    expect(textInArea('Мамы Перми | Группа, объединяющая мам и пап города Перми https://vk.com/mamapermi', ['пермь'])).toBe(true)
    expect(textInArea('Supermarket deals https://t.me/supermarket_deals', ['пермь'])).toBe(false)
    expect(textInArea('Перманентный макияж https://t.me/permanent_makeup', ['пермь'])).toBe(false)
    expect(textInArea('Telegram: View @permyaky59', ['пермь'])).toBe(true)
    expect(textInArea('Tulip flowers https://t.me/tulip_shop', ['тула'])).toBe(false)
    expect(textInArea('Самая большая группа мам', ['самара'])).toBe(false)
    expect(textInArea('Подслушано в Самаре', ['самара'])).toBe(true)
    expect(textInArea('Соседи Мотовилихинский район', ['пермь, мотовилиха'])).toBe(true)
    expect(textInArea('Telegram: View @motovilikha_news', ['мотовилиха'])).toBe(true)
    expect(textInArea('Чат Мамы Краснодара https://t.me/mamy_krasnodara_chat', ['краснодар'])).toBe(true)
    expect(textInArea('Telegram: View @school18timashevsk', ['краснодар'])).toBe(false)
    expect(textInArea('Подслушано в Нижнем Новгороде', ['нижний новгород'])).toBe(true)
    expect(textInArea('Leeds mums group', ['leeds'])).toBe(true)
    expect(textInArea('leedsplace https://business.facebook.com/groups/4176939398319', ['leeds', 'uk'])).toBe(true)
    expect(textInArea('Telegram: View @podslukzn', ['казань'])).toBe(true)
    expect(textInArea('Telegram: View @shabashkavrn', ['воронеж'])).toBe(true)
    expect(textInArea('Telegram: View @voronej_podslushal', ['воронеж'])).toBe(true)
    expect(textInArea('Telegram: View @podslushanokrd', ['краснодар'])).toBe(true)
  })
})

describe("a site's category named as one firm (it12 12-27 ru-nails-clients: profi.ru «Организаторы свадеб в Самаре» as a partner)", () => {
  it('is a plural trade and a town, not a firm', () => {
    expect(categoryTitle('Организаторы свадеб в Самаре')).toBe(true)
    expect(categoryTitle('Салоны красоты в Самаре — Профи')).toBe(true)
    expect(categoryTitle('Wedding planners in Leeds')).toBe(true)
    expect(categoryTitle('Top 10 handymen in Leeds')).toBe(true)
    expect(categoryTitle('Тридесятое царство, Агентство счастливых событий')).toBe(false)
    expect(categoryTitle('RYABOV EVENT')).toBe(false)
    expect(categoryTitle('Свадебный салон «Фиеста»')).toBe(false)
    expect(categoryTitle('Мамы Самары')).toBe(false)
    expect(categoryTitle('Leeds Wedding Planners Ltd')).toBe(false)
  })
})

describe('a bot check is no page (it12 12-27: «Antibot Cloud» kept as a Kazan firm)', () => {
  it('is skipped like a missing page', () => {
    expect(notFound('Antibot Cloud')).toBe(true)
    expect(notFound('Just a moment...')).toBe(true)
    expect(notFound('Проверка браузера')).toBe(true)
    expect(notFound('АК БАРС Недвижимость')).toBe(false)
    expect(notFound('Altera')).toBe(false)
  })
})

describe('the trade made to order in a name is a rival (it12 12-27: «Торты на заказ Апатиты» kept for a Tula baker)', () => {
  it('reads «X на заказ» of the trade, not an asker', () => {
    const trade = ['торты', 'капке']
    expect(rivalText('Торты на заказ Апатиты | Эксклюзивные, дизайнерские торты на заказ', trade)).toBe(true)
    expect(rivalText('Custom cakes Leeds', ['cakes'])).toBe(true)
    expect(rivalText('Подскажите, где заказать торт на день рождения в Туле?', trade)).toBe(false)
    expect(rivalText('Мамы г. Тула | Если Вы живете в Туле, и у Вас есть дети', trade)).toBe(false)
  })
})

describe('a US county is another country for Leeds, UK (it12 12-27: Transparency HOA, St. Clair County, Leeds, Alabama)', () => {
  it('reads "X County", not a UK county council', () => {
    expect(otherCountry('Creels Crossing, St. Clair County, Leeds', ['Leeds, UK'])).toBe(true)
    expect(otherCountry('Maidstone, Kent County Council', ['Leeds, UK'])).toBe(false)
    expect(otherCountry('Durham, County Durham', ['Leeds, UK'])).toBe(false)
    expect(otherCountry('Leeds, West Yorkshire', ['Leeds, UK'])).toBe(false)
  })
})

describe('a ranking by its address is a list (it12 12-27: allrightleeds.co.uk/top-property-management-leeds/ as a firm)', () => {
  it('reads top-/best- in the path', () => {
    const hit = (title: string, url: string) => ({ title, url, snippet: '' }) as Parameters<typeof looksLikeList>[0]
    expect(looksLikeList(hit('All Right Leeds', 'https://www.allrightleeds.co.uk/top-property-management-leeds/'))).toBe(true)
    expect(looksLikeList(hit('Agencies', 'https://example.ru/luchshie-agentstva-kazani/'))).toBe(true)
    expect(looksLikeList(hit('Premier', 'https://www.premierestateslimited.com/property-management-in-leeds/'))).toBe(false)
    expect(looksLikeList(hit('Topaz Lettings', 'https://topazlettings.co.uk/'))).toBe(false)
  })
})
