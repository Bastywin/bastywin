import { describe, expect, it } from 'vitest'
import type { Lead } from '../agents/leads/types'
import { aboutSender, assemblePost, checkTip, tipPrompt, twicePhrase } from './posts'
import { senderText } from './taskMessages'

const group = { kind: 'group', name: 'Мамы Ростова На Дону', url: 'https://t.me/rostovnadonu_mama', location: 'Ростов-на-Дону', what: 'чат мам' } as unknown as Lead

describe('a post in two parts: the tip by the model, who the sender is from their own words (it14 12-30)', () => {
  it('who the sender is: name, business, what they do, what is different, each said once', () => {
    expect(
      aboutSender(
        { description: 'Ателье по ремонту одежды в Мотовилихе, Пермь: подшить брюки, заменить молнию, ушить платье', difference: 'мелкий ремонт делаем за день, работаем у остановки', sender: 'Наталья', company: 'Ателье «Иголка»' },
        true
      )
    ).toBe('Меня зовут Наталья, Ателье «Иголка». Ателье по ремонту одежды в Мотовилихе, Пермь: подшить брюки, заменить молнию, ушить платье. Мелкий ремонт делаем за день, работаем у остановки.')
    expect(aboutSender({ description: "Handyman in Leeds: small repairs, flat-pack furniture assembly", difference: 'same-week visits, I bring my own tools', sender: 'Tom' }, false)).toBe(
      "I'm Tom. Handyman in Leeds: small repairs, flat-pack furniture assembly. Same-week visits, I bring my own tools."
    )
    // a request that names them already
    expect(aboutSender({ description: 'Я Ольга, репетитор по английскому для детей в Ростове-на-Дону.', sender: 'Ольга' }, true)).toBe('Я Ольга, репетитор по английскому для детей в Ростове-на-Дону.')
    // where, when the description does not say it (12-30 phone run 14: «Маникюрный салон.»)
    expect(aboutSender({ description: 'маникюрный салон', area: 'Пермь, район Мотовилиха' }, true)).toBe('Маникюрный салон, Пермь, район Мотовилиха.')
    expect(aboutSender({ description: 'Ателье по ремонту одежды в Мотовилихе, Пермь', area: 'Пермь, район Мотовилиха' }, true)).toBe('Ателье по ремонту одежды в Мотовилихе, Пермь.')
    expect(aboutSender({ description: 'Handyman: small repairs', area: 'Leeds' }, false)).toBe('Handyman: small repairs, Leeds.')
  })

  it('the request without the ask to the agent', () => {
    expect(senderText('У меня косметический салон в Казани: уход за лицом, маникюр, массаж. Нужно найти клиентов.')).toBe('У меня косметический салон в Казани: уход за лицом, маникюр, массаж.')
    expect(senderText('Клининговая компания в Новосибирске: уборка офисов, мойка окон. Ищем клиентов.')).toBe('Клининговая компания в Новосибирске: уборка офисов, мойка окон.')
  })

  it('the tip prompt carries the wish apart from the facts and the earlier tips to avoid', () => {
    const p = tipPrompt('Английский для детей 7–14 лет в Ростове-на-Дону', group, 'Russian', ['Читайте с ребёнком короткие истории вслух по 10 минут.\n\nЯ…'], 'без навязчивой рекламы')
    expect(p.user).toContain("The person's wish about the post: без навязчивой рекламы")
    expect(p.user).toContain('- Читайте с ребёнком короткие истории вслух по 10 минут.')
    expect(p.system).toContain('Nothing about the sender')
  })

  it('a tip that speaks of the sender, repeats or copies another group is sent back', () => {
    const sender = 'Английский для детей 7–14 лет в Ростове-на-Дону, занятия онлайн и у меня дома'
    const good =
      'Чтобы ребёнок не боялся говорить по-английски, договоритесь о пяти минутах английского за ужином: называйте блюда и предметы на столе. Хвалите за попытку, а не за точность, и не исправляйте каждое слово. Так английский становится частью дня, а не уроком.'
    expect(checkTip({ title: 'Английский за ужином', body: good }, sender, group)).toEqual([])
    const self = 'Я занимаюсь с детьми через игры. ' + good
    expect(checkTip({ title: 'Совет', body: self }, sender, group).join(' | ')).toContain('it speaks of the sender')
    expect(checkTip({ title: 'Английский за ужином', body: good }, sender, group, [`${good}\n\nМеня зовут Ольга.`]).join(' | ')).toContain('gives the tip the post for another group gave')
  })

  it('a phrase said in two sentences is sent back (12-31 phone run 23: «обращайте внимание» twice)', () => {
    const run23 = 'При выборе покрытия для ногтей обращайте внимание на состав. Обращайте внимание на то, что материал имеет качественную базу, это поможет избежать отслоений и сохранить красоту маникюра дольше. Идеально выбирать услуги в салонах, где используют проверенные материалы.'
    expect(twicePhrase(run23)).toBe('обращайте внимание')
    const run24 = 'При выборе мастера обращайте внимание на портфолио. Ищите работы, где хорошо соблюден порядок и качество покрытия. Обратите внимание, как мастер работает с различными типами ногтей, чтобы убедиться в его профессиональном подходе.'
    expect(twicePhrase(run24)).toBe('обратите внимание')
    expect(checkTip({ title: 'Как выбрать покрытие', body: run23 }, 'маникюрный салон, Пермь, район Мотовилиха', group).join(' | ')).toContain('says «обращайте внимание» in two sentences')
    // once in a sentence, or twice in one sentence, is no repeat
    expect(twicePhrase('Обращайте внимание на состав. Хороший мастер покажет флакон.')).toBeUndefined()
    expect(twicePhrase('Проверенные материалы держатся дольше, а проверенные материалы не вредят ногтям.')).toBeUndefined()
  })

  it('the trade said in the sender\'s own words, and found in the title too (12-30 phone run 15: «маник, салон»)', () => {
    const sender = 'маникюрный салон, Пермь, район Мотовилиха'
    const p = tipPrompt(sender, group, 'Russian')
    expect(p.user).toContain('The tip is about: маникюрный, салон. Say one of these words in it.')
    const nails = 'Перед нанесением любого покрытия важно убедиться, что ногти абсолютно чистые и без остатков жира или лака. Это критически важно для того, чтобы покрытие хорошо держалось и не отслаивалось в будущем.'
    expect(checkTip({ title: 'Чистые ногти', body: nails }, sender, group).join(' | ')).toContain('give a practical tip about маникюрный, салон, and say one of these words in it')
    expect(checkTip({ title: 'Как продлить маникюр', body: nails }, sender, group).join(' | ')).not.toContain("not about the sender's trade")
    // the lead search's own words of the trade count too (12-31 phone run 17: «…подходит для ваших ногтей…», the search's
    // sellers «дизайнер ногтей»); «услуги» is any trade's word
    const run17 = 'При выборе покрытия обращайте внимание на состав. Более качественные материалы часто имеют более долгий срок службы. Убедитесь, что вы выбираете продукт, который подходит для ваших ногтей, чтобы избежать проблем с отслоением.'
    const search = 'Услуги по маникюру и педикюру. педикюр. салон красоты. дизайнер ногтей'
    expect(checkTip({ title: 'Как выбрать покрытие', body: run17 }, 'маникюрный салон', group).join(' | ')).toContain("not about the sender's trade")
    expect(checkTip({ title: 'Как выбрать покрытие', body: run17 }, 'маникюрный салон', group, [], search).join(' | ')).not.toContain("not about the sender's trade")
    const parking = 'Зимой оставляйте машину подальше от крыш: с них падают сосульки и снег. Проверяйте прогноз и выбирайте открытые стоянки, где услуги уборки снега работают каждый день и машину не засыпает за ночь целиком.'
    expect(checkTip({ title: 'Парковка зимой', body: parking }, 'маникюрный салон', group, [], search).join(' | ')).toContain("not about the sender's trade")
  })

  it('the whole post: tip, who, how to reach', () => {
    expect(assemblePost('Совет.', 'Меня зовут Ольга.', 'Ольга', true)).toBe('Совет.\n\nМеня зовут Ольга.\n\nПишите в личные сообщения.')
  })
})

describe('the ask at the end of a letter, by code when the rewrites left none (it14 12-30)', () => {
  it('puts the partner ask before the signature, in the team or single voice', async () => {
    const { askLine, withAsk } = await import('./letters')
    const body = 'Здравствуйте.\n\nВижу, что вы продаёте квартиры в новостройках Казани.\n\nМы убираем квартиры после ремонта, втроём и своими средствами.\n\n{{signature}}'
    expect(withAsk(body, askLine(true, true, true))).toBe(
      'Здравствуйте.\n\nВижу, что вы продаёте квартиры в новостройках Казани.\n\nМы убираем квартиры после ремонта, втроём и своими средствами.\n\nПорекомендуете ли вы нас своим клиентам или попробуете один раз сами?\n\n{{signature}}'
    )
    expect(askLine(false, true, false)).toBe('Would you recommend me to your clients, or try me once yourselves?')
    expect(askLine(true, false, false)).toBe('Рассказать подробнее?')
    const asked = 'Hello,\n\nI saw your letting list in Headingley.\n\nWould a same-week visit for small repairs help your tenants?\n\n{{signature}}'
    expect(withAsk(asked, askLine(false, true, false))).toBe(asked)
  })
})
