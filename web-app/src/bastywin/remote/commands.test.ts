import { describe, it, expect } from 'vitest'
import { durationOf, readCommand, say, PHONE_DRAFTS, draftText, asksProgress, jobsAbout, minutesLeft, leftText, skippedText, stopChoice } from './commands'

describe('remote commands: the time a message asks for', () => {
  it.each([
    ['find a flat in Leeds for 2 hours', 2, 'find a flat in Leeds'],
    ['find cheap flights London to Rome, search for half an hour', 0.5, 'find cheap flights London to Rome, search'],
    ['look for suppliers of olive oil for a day', 24, 'look for suppliers of olive oil'],
    ['find tutors for 30 minutes', 0.5, 'find tutors'],
    ['find three bikes for two hours', 2, 'find three bikes'],
    ['найди квартиру в Казани на 2 часа', 2, 'найди квартиру в Казани'],
    ['найди репетитора по математике, ищи три часа', 3, 'найди репетитора по математике, ищи'],
    ['найди билеты Москва — Сочи на сутки', 24, 'найди билеты Москва — Сочи'],
    ['найди поставщиков муки на полчаса', 0.5, 'найди поставщиков муки'],
    ['найди шины 205/55 R16 на час', 1, 'найди шины 205/55 R16'],
    ['поищи 15 минут велосипед', 0.25, 'поищи велосипед'],
    // the client search from the phone (12-30): it ran a day
    ['Найди клиентов для моего маникюрного салона в Перми в районе Мотовилиха. Ищи 15 минут.', 0.25, 'Найди клиентов для моего маникюрного салона в Перми в районе Мотовилиха.'],
  ])('%s', (text, hours, rest) => {
    const d = durationOf(text)
    expect(d.hours).toBe(hours)
    expect(d.rest).toBe(rest)
  })

  it('keeps counts and sizes that are no time', () => {
    expect(durationOf('найди 4 шины 205/55 R16').hours).toBeUndefined()
    expect(durationOf('find 2 bedroom flats in Leeds').hours).toBeUndefined()
  })

  it('stays between 15 minutes and a day', () => {
    expect(durationOf('find a car for 3 days').hours).toBe(24)
    expect(durationOf('find a car for 5 minutes').hours).toBe(0.25)
  })
})

describe('remote commands: what the message is', () => {
  it('reads short commands in both languages', () => {
    for (const s of ['status', 'Status?', 'статус', 'что там?', 'задачи']) expect(readCommand(s)?.kind).toBe('status')
    for (const s of ['stop', 'стоп', 'останови все', 'Stop all.']) expect(readCommand(s)?.kind).toBe('stop')
    for (const s of ['help', '?', 'помощь', 'что ты умеешь?', 'Привет! Что ты умеешь?', 'Hi, what can you do?']) expect(readCommand(s)?.kind).toBe('help')
    expect(readCommand('Привет, статус')?.kind).toBe('status')
    expect(readCommand('Привет! Найди шины')?.kind).toBe('task')
  })

  it('makes everything else a task, an hour by default', () => {
    expect(readCommand('найди самые дешёвые билеты Москва — Казань')).toEqual({ kind: 'task', text: 'найди самые дешёвые билеты Москва — Казань', hours: 1 })
    expect(readCommand('stop smoking clinics in Leeds')?.kind).toBe('task')
    expect(readCommand('   ')).toBeUndefined()
  })

  it('answers in the language of the message', () => {
    expect(say.started('найди шины', 1, true)).toContain('Ищу до 1 ч')
    expect(say.started('find tyres', 0.5, false)).toContain('up to 30 min')
    // less than the shortest search: said (12-30 phone run 8: «Ищи десять минут» -> «Ищу до 15 мин»)
    expect(durationOf('Поищи ещё билеты на этот же поезд, но на субботу. Ищи десять минут.')).toMatchObject({ hours: 0.25, shorter: true })
    expect(durationOf('Ищи пятнадцать минут').shorter).toBeUndefined()
    // no «Ищи.» left alone at the end
    expect(durationOf('Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле. Ищи 15 минут.').rest).toBe('Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле.')
    expect(durationOf('Find a used RAV4 in Denver. Search for 2 hours.').rest).toBe('Find a used RAV4 in Denver.')
    expect(say.started('поищи билеты', 0.25, true, true)).toContain('Ищу до 15 мин (короче поиск не бывает) и пришлю')
    expect(say.oneAtATime('Найди билеты на поезд', true)).toContain('«Найди билеты на поезд» подождёт и продолжится сам')
    expect(say.oneAtATime('find train tickets', false)).toContain('"find train tickets" waits and goes on by itself')
  })
})

describe('messages to leads on the phone', () => {
  it('names who the message is for, where it goes, and puts the signature in', () => {
    const t = draftText(
      { leadName: 'Салон «Ноготок»', to: 'https://vk.com/nogotok', subject: '', body: 'Здравствуйте! Видела ваш пост про мастера.\n\n{{signature}}', problems: [] },
      'Анна, маникюр в Мотовилихе',
      true
    )
    expect(t).toBe('Сообщение для «Салон «Ноготок»» (https://vk.com/nogotok):\n\nЗдравствуйте! Видела ваш пост про мастера.\n\nАнна, маникюр в Мотовилихе')
  })
  it('shows the subject of an e-mail and the problems the check still saw', () => {
    const t = draftText({ leadName: 'Leeds Dental', to: 'info@leedsdental.co.uk', subject: 'Cleaning for your clinic', body: 'Hello,\n\n{{signature}}', problems: ['says one thing twice'] }, '', false)
    expect(t).toContain('Subject: Cleaning for your clinic')
    expect(t).toContain('Check: says one thing twice')
    expect(t).not.toContain('{{signature}}')
  })
  it('a group by its own name, no subject over a post, the check in Russian for a Russian chat (12-30 phone run 8)', () => {
    const t = draftText(
      {
        leadName: 'Подслушано Пермь | Overheard Perm | № 4963460462 ПП/OP - это самый молодежный паблик Пермского края. 2026 | ВКонтакте',
        to: 'https://vk.com/overheardperm59',
        subject: 'Совет по уходу за ногтями',
        body: 'Нанесите крем для рук перед сном.',
        problems: ["the first lines are not about the sender's trade: open with a practical tip about маник, салон"],
        channel: 'post',
      },
      '',
      true
    )
    expect(t.split('\n')[0]).toBe('Сообщение для «Подслушано Пермь» (https://vk.com/overheardperm59):')
    expect(t).not.toContain('Тема:')
    expect(t).not.toMatch(/sender's trade/)
    expect(t).toContain('Прочитайте перед отправкой: проверка нашла недочёты')
    // an e-mail keeps its subject
    expect(draftText({ leadName: 'Ноготок', to: 'a@b.ru', subject: 'Партнёрство', body: 'Добрый день.', problems: [], channel: 'email' }, '', true)).toContain('Тема: Партнёрство')
  })
  it('a lead not written to is said in one line, with the reason (12-30 phone run 9)', () => {
    expect(skippedText({ leadName: 'Подслушано Пермь | ВКонтакте', problems: ['skipped: invents names (Ольга)'] }, true)).toBe('Для «Подслушано Пермь» сообщение не получилось: в тексте оказались выдуманные имена.')
    expect(skippedText({ leadName: 'Leeds mums', problems: ['skipped'] }, false)).toBe('No message for "Leeds mums": the text did not pass the check.')
  })
  it('tells the phone where the messages go, without the app card', () => {
    expect(say.draftsStarted(PHONE_DRAFTS, true)).toMatch(/Первые 3 пришлю сюда/)
    expect(say.draftsStarted(PHONE_DRAFTS, false)).not.toMatch(/card/i)
    // as many as they asked for (12-30 phone run 8: «первому» was told «Первые 3»)
    expect(say.draftsStarted(PHONE_DRAFTS, true, 1)).toBe('Пишу сообщение первому из найденных клиентов и пришлю его сюда, когда будет готово. Сам я ничего не отправляю.')
    expect(say.draftsStarted(PHONE_DRAFTS, true, 2)).toMatch(/^Пишу 2 сообщения лучшим из найденных клиентов и пришлю их сюда/)
    expect(say.draftsStarted(PHONE_DRAFTS, true, 10)).toMatch(/^Пишу 10 сообщений найденным клиентам, начиная с лучших\. Первые 3 пришлю сюда/)
    expect(say.draftsStarted(PHONE_DRAFTS, true, 21)).toMatch(/^Пишу 21 сообщение /)
    expect(say.draftsStarted(PHONE_DRAFTS, false, 1)).toMatch(/^Writing a message to the first lead found/)
  })
})

describe('a request cut for a phone line', () => {
  it('cuts at a word with "…", keeps a short one whole', async () => {
    const { shortText } = await import('./commands')
    expect(shortText('Найди клиентов для моего маникюрного салона в Перми в районе Мотовилиха. Ищи 15 минут.')).toBe('Найди клиентов для моего маникюрного салона в Перми в районе Мотовилиха. Ищи 15…')
    expect(shortText('стоп')).toBe('стоп')
  })
})

describe('a stop that names a job (12-31: «Останови поиск билетов» was no command)', () => {
  it('is a stop with what it names; plain stops and new requests stay as they were', () => {
    for (const s of ['Останови поиск билетов', 'Хватит искать билеты.', 'Отмени поиск клиентов', 'Стоп, поиск билетов больше не нужен', 'Stop the ticket search', 'Cancel the search for tickets', 'Перестань писать сообщения клиентам'])
      expect(readCommand(s)).toEqual({ kind: 'stop', about: s })
    expect(readCommand('Останови поиск')).toEqual({ kind: 'stop' })
    for (const s of ['Хватит искать билеты, найди лучше клиентов', 'Почему ты остановил поиск билетов?', 'Не останавливай поиск клиентов', 'stop smoking clinics in Leeds'])
      expect(readCommand(s)?.kind).not.toBe('stop')
  })
  it('stops the jobs it names, by kind when it says which, none when it names none', () => {
    const runs = [
      { text: 'Найди билеты на поезд из Москвы в Казань на эту пятницу подешевле. Ищи 15 минут.', kind: 'search' },
      { text: 'Найди клиентов для моего маникюрного салона в Перми в районе Мотовилиха.', kind: 'leads' },
      { text: 'Напиши короткое сообщение первому из найденных клиентов.', kind: 'drafts' },
    ]
    expect(stopChoice(runs, 'Останови поиск билетов').map((r) => r.kind)).toEqual(['search'])
    expect(stopChoice(runs, 'Отмени поиск клиентов').map((r) => r.kind)).toEqual(['leads'])
    expect(stopChoice(runs, 'Перестань писать сообщения клиентам').map((r) => r.kind)).toEqual(['drafts'])
    expect(stopChoice(runs.slice(0, 1), 'Отмени поиск клиентов')).toEqual([])
    expect(stopChoice(runs, 'Хватит искать квартиру')).toEqual([])
  })
})

describe('a question on how a job is going', () => {
  it('is a status question with what it names, not a chat turn', () => {
    // 12-30 phone run 6: the local model answered «На данный момент найдено 1 вариант.» and left out that it waited
    for (const s of ['Как там поиск билетов? Сколько уже нашлось?', 'Сколько клиентов уже нашлось?', 'How is the search going?', "How's the ticket search?", 'What has it found so far?', 'Что уже нашлось по билетам?'])
      expect(readCommand(s)).toEqual({ kind: 'status', about: s })
  })
  it('leaves questions and new requests alone', () => {
    for (const s of ['Как там погода в Казани?', 'Сколько воды нужно человеку в день?', 'Найди билеты Москва — Казань. Как там с ценами?', 'How is a tourniquet put on?', 'Как идёт поиск работы? Найди вакансии в Перми', 'how is the search for water done in a desert, for 2 hours'])
      expect(asksProgress(s)).toBe(false)
  })
  it('picks the job the question names', () => {
    const runs = [{ text: 'Найди билеты на поезд из Москвы в Казань на эту пятницу' }, { text: 'Найди клиентов для моего маникюрного салона в Перми' }]
    expect(jobsAbout(runs, 'Как там поиск билетов?')).toEqual([runs[0]])
    expect(jobsAbout(runs, 'Сколько клиентов нашлось?')).toEqual([runs[1]])
    expect(jobsAbout(runs, 'Как там поиск? Сколько нашлось?')).toEqual(runs)
    expect(jobsAbout(runs, undefined)).toEqual(runs)
  })
  it('counts the time left; a paused job keeps what it had', () => {
    const now = 10_000_000
    expect(minutesLeft({ status: 'running', deadline: now + 12 * 60_000 }, now)).toBe(12)
    expect(minutesLeft({ status: 'paused', deadline: now + 5 * 60_000, pausedAt: now - 10 * 60_000 }, now)).toBe(15)
    expect(minutesLeft({ status: 'done', deadline: now + 60_000 }, now)).toBeUndefined()
    expect(leftText(15, true)).toBe('осталось ~15 мин')
    expect(leftText(150, false)).toBe('about 2.5 h left')
  })
})
