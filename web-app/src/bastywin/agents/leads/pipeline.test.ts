import { describe, expect, it } from 'vitest'
import { newRun, plainUrl, withPersonStatus } from './pipeline'
import { authority, firmWords, foreignGroup, groupKey, groupName, profilePage, otherCountry, resumePage, groupShown, homePage, jobAd, notFound, opensPage, plausibleName, sameOwnName, sameWords, sectionOfSite } from './pipeline'

describe('a name that says the model found none (it7 12-25: a lead "N/A" from nhs.uk\'s common cold page)', () => {
  it('is no name', () => {
    expect(plausibleName('N/A', 'Common cold - NHS. N/A')).toBe(false)
    expect(plausibleName('Unknown', 'Unknown')).toBe(false)
    // an offer's title keeps its commas (it8 12-25: Youla ads dropped)
    const ad = 'iPhone 13, 128 gb , Чёрный цвет – купить в Щербинке, цена 23 000 руб.'
    expect(plausibleName('iPhone 13, 128 gb , Чёрный цвет', ad)).toBe(false)
    expect(plausibleName('iPhone 13, 128 gb , Чёрный цвет', ad, true)).toBe(true)
    expect(plausibleName('не указано', 'не указано')).toBe(false)
    expect(plausibleName('Origin Oliva', 'Origin Oliva, olive oil exporter')).toBe(true)
  })
})

describe('a job ad is no business (it7 12-25: a recruiter\'s Property Manager ad as a handyman\'s partner)', () => {
  it('by its board, or by a jobs address with a jobs title', () => {
    expect(jobAd('https://jobmove.com/jobs/property-manager-hireful-1240996', 'Property Manager at hireful - Job Expired | jobmove')).toBe(true)
    expect(jobAd('https://it-manager-jobs.com/jobs/hireful/property-manager-23wH', 'Role closed — Property Manager at hireful. · ITManagerJobs')).toBe(true)
    expect(jobAd('https://uk.indeed.com/cmp/Hireful/salaries', 'hireful Property Manager salaries')).toBe(true)
    expect(jobAd('https://kazan.hh.ru/vacancy/123', 'Вакансия уборщица')).toBe(true)
    expect(jobAd('https://lpmproperties.co.uk/', 'LPM Property Management Leeds')).toBe(false)
    expect(jobAd('https://www.homebirdproperty.com/flexible-furnished-short-term-rentals-in-leeds', 'Short term rentals in Leeds')).toBe(false)
  })
})

describe('a missing page and a portal\'s section are no business (it7 12-25: wedhub\'s 404 and big-book-relax.ru\'s catalogue as partners)', () => {
  it('reads them by title and address', () => {
    expect(notFound('Ошибка. Запрошенная страница не найдена. - Свадебный портал Wedhub')).toBe(true)
    expect(notFound('Горько! - 404')).toBe(true)
    expect(notFound('Page not found – Homebird')).toBe(true)
    expect(notFound('Агентство праздников «Семья», Тула')).toBe(false)
    expect(notFound('Ремонт квартир от 4040 ₽')).toBe(false)
    expect(sectionOfSite('big-book-relax.ru', 'https://tula.big-book-relax.ru/svadebnye-agentstva/')).toBe(true)
    expect(sectionOfSite('event-team.pro', 'https://event-team.pro/')).toBe(false)
    // the site's name in Cyrillic (it11 12-25: «Регоператоры.ру», a list of Voronezh management companies, as a partner)
    expect(sectionOfSite('Регоператоры.ру', 'https://regoperatory.ru/uk-zhkh-voronez-2093')).toBe(true)
    expect(sectionOfSite('Квартлайн', 'https://kvartline.ru/uslugi')).toBe(false)
    expect(sectionOfSite('Event-tula.ru', 'http://www.event-tula.ru/')).toBe(false)
    expect(sectionOfSite('Праздничное агентство "Семья"', 'https://tula.artist.ru/Agentstvo_Semya/')).toBe(false)
    expect(sectionOfSite('svadba-v-samare.ru', 'https://svadba-v-samare.ru/contacts/')).toBe(false)
  })
})

describe('a public VK community is opened, a profile behind a login is not (it7 12-25)', () => {
  it('by kind and address', () => {
    expect(opensPage({ url: 'https://vk.com/podslushanokirovskiiraion163', kind: 'group' })).toBe(true)
    expect(opensPage({ url: 'https://vk.com/id12345', kind: 'group' })).toBe(false)
    expect(opensPage({ url: 'https://vk.com/ivan_petrov', kind: 'person' })).toBe(false)
    expect(opensPage({ url: 'https://www.facebook.com/groups/172159110235878', kind: 'group' })).toBe(false)
    expect(opensPage({ url: 'https://t.me/mamy_samary', kind: 'group' })).toBe(true)
  })
})

describe('an opened group page counts when it shows the group (a1 12-25: logged-out VK serves a login wall)', () => {
  it('by its handle or its own name', () => {
    expect(groupShown('Самара Кировский | В сообществе "Кировский район Вконтакте" 12 тыс. участников', 'https://vk.com/kir_samara', 'Самара Кировский | В сообществе "Кировский район Вконтакте"')).toBe(true)
    expect(groupShown('kir_samara · 12 345 участников', 'https://vk.com/kir_samara', 'Самара Кировский')).toBe(true)
    expect(groupShown('ВКонтакте | Вход. Войдите, чтобы продолжить', 'https://vk.com/club228303014', 'Подслушано Самара Кировский район | ВКонтакте')).toBe(false)
    expect(groupShown('Подслушано Самара Кировский район. Новости района', 'https://vk.com/club228303014', 'Подслушано Самара Кировский район | ВКонтакте')).toBe(true)
  })
})

describe('an authority is no partner (it7 12-25: a state housing inspectorate as a handyman\'s partner)', () => {
  it('by name or address', () => {
    expect(authority('ГОСУДАРСТВЕННАЯ ЖИЛИЩНАЯ ИНСПЕКЦИЯ ВОРОНЕЖСКОЙ ОБЛАСТИ', 'https://gzhi.govvrn.ru/poluchit-informatsiyu')).toBe(true)
    expect(authority('Leeds City Council housing', 'https://www.leeds.gov.uk/housing')).toBe(true)
    expect(authority('УК «Авангард»', 'https://jkhdom.com/org/voronejskaya-oblast/voronej/3933546')).toBe(false)
    expect(authority('МБДОУ МО г. Краснодар "Детский сад № 7"', 'http://ds7krd.gosuslugi.ru')).toBe(false)
  })
})

describe('a firm\'s home page is no person looking (it8 12-25: Maximumtest under "ищут")', () => {
  it('knows a site\'s front door from a post, a profile or a listing', () => {
    expect(homePage('https://maximumtest.ru/')).toBe(true)
    expect(homePage('https://maximumtest.ru')).toBe(true)
    expect(homePage('https://www.example.co.uk/index.html?utm=1')).toBe(true)
    expect(homePage('https://www.reddit.com/r/Leeds/comments/17hjv35/recommended_handyman/')).toBe(false)
    expect(homePage('https://vk.com/wall-123_456')).toBe(false)
    expect(homePage('https://yandex.com/maps/org/academic_british_centre/108811824146/')).toBe(false)
  })
})

describe('one numbered school written three ways (it9 12-25: three partners for school No. 61)', () => {
  it('one number, one kind, no name word the other lacks', () => {
    const same = (a: string, b: string) => sameWords(firmWords(a, ['Ростов-на-Дону']), firmWords(b, ['Ростов-на-Дону']))
    expect(same('Средняя школа №61', 'МБОУ "Школа № 61"')).toBe(true)
    expect(same('Средняя общеобразовательная школа № 61', 'МБОУ "Школа № 61"')).toBe(true)
    expect(same('МБОУ СОШ № 61', 'Средняя школа №61')).toBe(true)
    expect(same('Школа № 61 имени Гагарина', 'Школа № 61')).toBe(true)
    expect(same('Школа № 61', 'Школа № 16')).toBe(false)
    expect(same('Детский сад 17 Солнышко', 'Детский сад 17 Ромашка')).toBe(false)
    expect(same('Гимназия № 5', 'Школа № 5')).toBe(false)
    // a legal form written out is its short form (it9 12-25: ТСЖ «Вертикаль» twice)
    expect(same('Товарищество собственников жилья «Вертикаль»', 'ТСЖ "Вертикаль"')).toBe(true)
    expect(same('ООО «Управляющая компания Авангард»', 'ООО УК АВАНГАРД')).toBe(true)
  })
})

describe('a résumé and another country are no partners (it9 12-25)', () => {
  it('a job seeker\'s résumé page', () => {
    expect(resumePage('https://tula.careerist.ru/resume/zabelin-sergey-2018319.html', 'Сергей Забелин — Управляющий рестораном')).toBe(true)
    expect(resumePage('https://hh.ru/applicant/x', 'Резюме: кондитер')).toBe(true)
    expect(resumePage('https://wedisson.ru/', 'WEDISSON — свадебное агентство')).toBe(false)
  })
  it('a place in another country than the search\'s', () => {
    expect(otherCountry('Mountain Brk, AL', ['Leeds, UK'])).toBe(true)
    expect(otherCountry('Headingley, North Leeds', ['Leeds, UK'])).toBe(false)
    expect(otherCountry('Leeds, England', ['Leeds, UK'])).toBe(false)
    expect(otherCountry('Denver, CO', ['Denver'])).toBe(false)
  })
})

describe('a group in another country is no local group (it10 12-25: Seattle and onliner.by among Perm groups)', () => {
  it('by a US state, another country or a post-Soviet site', () => {
    expect(foreignGroup('Сиэтл | Обьявления | Работа | Жилье | Услуги | Seattle WA', 'https://www.facebook.com/groups/955277433592055', ['Пермь'], true)).toBe(true)
    expect(foreignGroup('Одежда. Обувь. Аксессуары. Стиль - Форум onliner.by', 'https://forum.onliner.by/viewforum.php?f=518', ['Пермь'], true)).toBe(true)
    expect(foreignGroup('Подслушано Мотовилиха', 'https://t.me/motoviliha25', ['Пермь'], true)).toBe(false)
    expect(foreignGroup('Leeds Community Forum', 'https://www.facebook.com/groups/227414028829172/', ['Leeds, UK'], false)).toBe(false)
  })
})

describe('one VK group however it is linked (it10 12-25: «Подслушано Самара» twice)', () => {
  it('club/public ids and address tails', () => {
    expect(groupKey('https://vk.com/club212700860?to=L2NsdWIyMTI3MDA4NjA%2Fd')).toBe(groupKey('https://vk.com/club212700860?to=L2NsdWIyMTI3MDA4NjA...'))
    expect(groupKey('https://vk.com/public212700860')).toBe('vk:212700860')
    expect(groupKey('https://vk.com/perm_motoviliha?from=profile')).toBe('vk:perm_motoviliha')
    expect(groupKey('https://m.vk.com/Perm_Motoviliha')).toBe('vk:perm_motoviliha')
    expect(groupKey('https://vk.com/wall-71063651_123')).not.toBe('vk:wall')
  })
})

describe('an expired or parked site is not there (it10 12-25: "Website Expired" as a partner)', () => {
  it('by its title', () => {
    expect(notFound('Squarespace - Website Expired')).toBe(true)
    expect(notFound('This domain is for sale!')).toBe(true)
    expect(notFound('Сайт заблокирован')).toBe(true)
    expect(notFound('Montgomery Property Management | Leeds')).toBe(false)
  })
})

describe('groupName', () => {
  it('shows a Telegram page by its handle, a site group without the site, a subreddit as r/<name>', () => {
    expect(groupName('Telegram: View @mama_rnd', 'https://t.me/s/mama_rnd')).toBe('@mama_rnd')
    expect(groupName('Telegram: Contact @iclubrostov', 'https://t.me/iclubrostov')).toBe('@iclubrostov')
    expect(groupName('Leeds Mums Group | Facebook', 'https://www.facebook.com/groups/1')).toBe('Leeds Mums Group')
    expect(groupName('МамаЧат | Ростов-на-Дону', 'https://t.me/mamachat_rnd')).toBe('МамаЧат | Ростов-на-Дону')
    expect(groupName('Reddit - Dive into anything', 'https://www.reddit.com/r/Leeds/')).toBe('r/Leeds')
  })
})

describe('profilePage', () => {
  it('is a LinkedIn or Instagram profile, not a post or a thread', () => {
    expect(profilePage('https://linkedin.com/in/galina-fedorova-24071967')).toBe(true)
    expect(profilePage('https://www.linkedin.com/company/acme/')).toBe(true)
    expect(profilePage('https://www.instagram.com/nails_samara/')).toBe(true)
    expect(profilePage('https://www.instagram.com/p/Cx1/')).toBe(false)
    expect(profilePage('https://www.linkedin.com/posts/someone_activity-1')).toBe(false)
    expect(profilePage('https://www.reddit.com/r/Leeds/comments/abc/handyman/')).toBe(false)
  })
})


describe('a step saving its copy of the run', () => {
  it("keeps the person's stop or pause made meanwhile (12-27: stopped from the phone, still 'running' after)", () => {
    const copy = () => ({ ...newRun({ description: 'x', hours: 1, maxLeads: 0 }, 0), status: 'running' as const })
    const stopped = { ...copy(), status: 'stopped' as const, note: 'by_you' }
    expect(withPersonStatus(copy(), stopped)).toMatchObject({ status: 'stopped', note: 'by_you' })
    expect(withPersonStatus(copy(), { ...copy(), status: 'paused' as const }).status).toBe('paused')
    expect(withPersonStatus(copy(), copy()).status).toBe('running')
    expect(withPersonStatus({ ...copy(), status: 'done' as const }, stopped).status).toBe('done')
    expect(withPersonStatus(copy(), undefined).status).toBe('running')
    // paused for another search's turn: still waiting for it after the step's save, with its pause time
    const turn = withPersonStatus(copy(), { ...copy(), status: 'paused' as const, waiting: true, pausedAt: 1234 })
    expect(turn).toMatchObject({ status: 'paused', waiting: true, pausedAt: 1234 })
    expect(withPersonStatus({ ...copy(), waiting: true }, { ...copy(), status: 'paused' as const, pausedAt: 99 })).not.toHaveProperty('waiting')
    // stopped while its plan was written (12-31 phone run 16: the plan's save made it "profiling" again, and it ran)
    expect(withPersonStatus({ ...copy(), status: 'profiling' as const }, stopped)).toMatchObject({ status: 'stopped', note: 'by_you' })
    expect(withPersonStatus({ ...copy(), status: 'paused' as const, waiting: true }, stopped)).not.toHaveProperty('waiting')
    // a plan saved while the person paused nothing keeps its own status
    expect(withPersonStatus({ ...copy(), status: 'profiling' as const }, { ...copy(), status: 'paused' as const }).status).toBe('profiling')
  })
})

describe('one firm by its own name and kind (it15 12-30 ru-bakery-messages: «Антропос» three times)', () => {
  it('the same name in quotes or before its kind, a word of the kind in common', () => {
    const a = 'Клуб для детей и подростков "Антропос"'
    const b = 'Антропос, детский и подростковый досуговый центр'
    const c = 'Детский и Подростковый досуговый центр "Антропос"'
    expect(sameOwnName(a, b)).toBe(true)
    expect(sameOwnName(b, c)).toBe(true)
    expect(sameOwnName(a, c)).toBe(true)
    // two of another kind under one name stay two
    expect(sameOwnName('Стоматология «Улыбка»', 'Детский клуб «Улыбка»')).toBe(false)
    expect(sameOwnName('Свадебное агентство «Март»', 'МАРТ свадебное агентство + студия декора')).toBe(false)
    expect(sameOwnName('Кафе «Ок»', 'Салон «Ок»')).toBe(false)
  })
})

describe('a link as the model wrote it (12-31 phone run 18: «https://www.tutu.ru/poezda/Moskva/Kazan/ (implied)» shown as the link)', () => {
  it('keeps the address alone', () => {
    expect(plainUrl('https://www.tutu.ru/poezda/Moskva/Kazan/ (implied)')).toBe('https://www.tutu.ru/poezda/Moskva/Kazan/')
    expect(plainUrl(' https://a.example/x?b=1&amp;c=2. ')).toBe('https://a.example/x?b=1&c=2')
    expect(plainUrl('example.com/a)')).toBe('example.com/a')
    expect(plainUrl('https://en.wikipedia.org/wiki/Foo_(bar)')).toBe('https://en.wikipedia.org/wiki/Foo_(bar)')
    expect(plainUrl('')).toBe('')
  })
})
