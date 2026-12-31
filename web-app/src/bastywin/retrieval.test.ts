import { describe, it, expect, vi } from 'vitest'

const state = vi.hoisted(() => ({
  threads: {} as Record<string, unknown>,
  installed: {} as Record<string, { collection: string }>,
  hits: [] as Array<{ text: string; score: number; file_id: string }>,
}))
vi.mock('@janhq/core', () => ({ embedTexts: vi.fn(async () => [[0.1, 0.2]]) }))
vi.mock('@janhq/tauri-plugin-vector-db-api', () => ({ searchCollection: vi.fn(async () => state.hits) }))
vi.mock('@/hooks/useThreads', () => ({ useThreads: { getState: () => ({ threads: state.threads }) } }))
vi.mock('@/hooks/useMessages', () => ({ useMessages: { getState: () => ({ getMessages: () => [] }) } }))
vi.mock('./online', () => ({ webSearchActive: () => false }))
vi.mock('./store', () => ({ specialistById: () => undefined, useBastywin: { getState: () => ({ installed: state.installed }) } }))
vi.mock('./chat', () => ({ ANSWER_LENGTH: { en: 'short', ru: 'кратко' }, MORE_DETAIL: { en: 'm', ru: 'м' } }))

import { dangerLines, fitPrompt, fits, homeForOutdoors, isFollowUp, isWritingExample, passageBlock, searchText, sharpest, specialistContext } from './retrieval'

describe('fewer, sharper library passages', () => {
  it('keeps the best passage and close runners-up, at most three', () => {
    const hits = [0.71, 0.69, 0.66, 0.64, 0.5].map((score, i) => ({ score, text: `p${i}` }))
    expect(sharpest(hits).map((h) => h.text)).toEqual(['p0', 'p1', 'p2'])
  })

  it('drops passages that score well below the best', () => {
    const hits = [{ score: 0.42, text: 'weak' }, { score: 0.8, text: 'best' }, { score: 0.55, text: 'far' }]
    expect(sharpest(hits).map((h) => h.text)).toEqual(['best'])
  })

  it('returns nothing for nothing', () => {
    expect(sharpest([])).toEqual([])
  })

  it('gives the model passages without numbers or brackets it could copy into the answer', () => {
    expect(passageBlock('[Disinfecting suspect water (Surviving Doomsday)] Boil it for a minute.')).toBe(
      'Source: Disinfecting suspect water (Surviving Doomsday)\nBoil it for a minute.'
    )
    expect(passageBlock('  Plain text without a title  ')).toBe('Plain text without a title')
  })
})

describe('the Sales library: writing examples to learn from, know-how to use', () => {
  const example = '[Письмо: клининг (Русский)] Письмо · Русский · Анна, управляющая кафе\nТема: ...\nАнна, добрый день.'
  const craft = '[Guide: Short subject lines] Guide · English\nShort subject lines\n\nKeep it to a few words.'
  const knowhow = '[Sales know-how: Cold e-mail in the US] Sales know-how\nCold e-mail in the US\n\nCAN-SPAM applies to business e-mail too.'
  const buying = '[Покупки: Возврат товара] Покупки\nВозврат товара\n\n14 дней, не считая дня покупки.'

  it('tells writing examples and craft guides from reference passages by their first line', () => {
    expect(isWritingExample(example)).toBe(true)
    expect(isWritingExample(craft)).toBe(true)
    expect(isWritingExample(knowhow)).toBe(false)
    expect(isWritingExample(buying)).toBe(false)
    expect(isWritingExample('[Water storage (Grid-Down)] Store a gallon a day.')).toBe(false)
  })

  it('gives know-how as cited reference and examples as an approach to learn, in one block', async () => {
    state.threads = { t1: { metadata: { bastywin: { specialistIds: ['sales'] } } } }
    state.installed = { sales: { collection: 'c-sales' } }
    state.hits = [
      { text: knowhow, score: 0.8, file_id: 'k' },
      { text: example, score: 0.78, file_id: 'e' },
    ]
    const block = (await specialistContext('t1', 'Can I cold e-mail companies in the US?')) ?? ''
    expect(block).toContain('REFERENCE MATERIAL')
    expect(block).toContain('Source: Sales know-how: Cold e-mail in the US')
    expect(block).toContain('EXAMPLES AND GUIDES')
    expect(block).toContain('Письмо · Русский · Анна')
    expect(block).not.toContain('Source: Письмо')
    expect(block).not.toContain('library does not cover')
    expect(block).toContain('short')
  })

  it('examples alone: no Sources line asked for, the message keeps its own length', async () => {
    state.threads = { t2: { metadata: { bastywin: { specialistIds: ['sales'] } } } }
    state.installed = { sales: { collection: 'c-sales' } }
    state.hits = [{ text: example, score: 0.8, file_id: 'e' }]
    const block = (await specialistContext('t2', 'Напиши письмо управляющей кафе')) ?? ''
    expect(block).toContain('EXAMPLES AND GUIDES')
    expect(block).not.toContain('REFERENCE MATERIAL')
    expect(block).not.toContain('Sources:')
    expect(block).not.toContain('кратко')
  })
})

describe('a short follow-up is looked up with the question before it', () => {
  it.each([
    ['А если нет огня, как тогда быть?', true],
    ['А если через десять минут кровь всё ещё не останавливается?', true],
    ['and for a child?', true],
    ['how long does it keep?', true],
    ['Почему?', true],
    ['Как развести костёр под дождём, если всё вокруг мокрое?', false],
    ['How do I stay warm at night in the forest if I have no tent?', false],
  ])('%s -> %s', (q, yes) => {
    expect(isFollowUp(q)).toBe(yes)
  })
  it('joins the previous question for a follow-up, not for a new question, and "more detail" means the previous one', () => {
    expect(searchText(undefined, 'А если нет огня?', 'Как очистить воду из реки?')).toBe('Как очистить воду из реки?\nА если нет огня?')
    expect(searchText(undefined, 'Как укрыться от ветра в горах ночью?', 'Как очистить воду из реки?')).toBe('Как укрыться от ветра в горах ночью?')
    expect(searchText(undefined, 'А если нет огня?', '')).toBe('А если нет огня?')
    expect(searchText(undefined, 'м', 'Как очистить воду?')).toBe('Как очистить воду?')
  })
})

describe('passages that do not fit the situation are left out before the answer', () => {
  const fight = '[Hand-to-hand fighting: vulnerable targets] Strike the hand holding the knife, then escape.'
  const bleed = '[Bleeding control] Press hard on the wound with a clean cloth for 10 minutes without lifting it.'

  it('asks the local model about one passage, its title as a "Source:" line, the need named first', () => {
    const p = fitPrompt('Я порезал руку ножом, кровь идёт сильно', fight)
    expect(p.user).toContain('PASSAGE:\nSource: Hand-to-hand fighting: vulnerable targets')
    expect(p.user).not.toContain('Bleeding control')
    expect(p.system).toMatch(/what the person needs right now/)
    expect((p.schema as { required: string[] }).required).toEqual(['need', 'about', 'helps'])
  })

  it('leaves a passage out only on a plain "helps": false', () => {
    expect(fits({ need: 'first aid for a cut', about: 'fighting', helps: false })).toBe(false)
    expect(fits({ need: 'first aid for a cut', about: 'bleeding control', helps: true })).toBe(true)
    expect(fits(undefined)).toBe(true)
    expect(fits('no json')).toBe(true)
    expect(fits({ helps: 'no' })).toBe(true)
  })

  it('the block carries only the passages kept, and nothing when none fits', async () => {
    state.threads = { t3: { metadata: { bastywin: { specialistIds: ['survival'] } } } }
    state.installed = { survival: { collection: 'c-surv' } }
    state.hits = [
      { text: fight, score: 0.62, file_id: 'f' },
      { text: bleed, score: 0.6, file_id: 'b' },
    ]
    const block = (await specialistContext('t3', 'Я порезал руку ножом, кровь идёт сильно', async (p) => ({ need: 'stop the bleeding', about: '…', helps: p.user.includes('Bleeding control') }))) ?? ''
    expect(block).toContain('Source: Bleeding control')
    expect(block).not.toContain('Hand-to-hand')
    // none fits: no passage, no sources line; the answer from the model's own knowledge, the urgent steps first
    const none = (await specialistContext('t3', 'Я порезал руку ножом, кровь идёт сильно', async () => ({ need: 'stop the bleeding', about: '…', helps: false }))) ?? ''
    expect(none).toContain('No passage of the offline library fits')
    expect(none).toContain('hurt or in danger right now')
    expect(none).not.toContain('Hand-to-hand')
    expect(none).not.toContain('Bleeding control')
    expect(block).toContain('hurt or in danger right now')
    expect(block).toContain("Keep each step's numbers")
    // the rules come after the passages, next to the question
    expect(block.indexOf('hurt or in danger right now')).toBeGreaterThan(block.indexOf('Source: Bleeding control'))
    // a failed check keeps them all
    const kept = (await specialistContext('t3', 'Я порезал руку ножом', async () => { throw new Error('engine down') })) ?? ''
    expect(kept).toContain('Hand-to-hand')
  })
})

describe('the urgent-steps line only for a body hurt or ill right now (12-31: it cut fire from «stay warm in the forest»)', () => {
  it('goes with wounds, burns, bites, poisoning and cold injury; not with staying warm, water or fire-making', () => {
    for (const q of ['Я порезал руку ножом, кровь идёт сильно', 'Мой ребёнок обжёг руку кипятком', 'I think I have hypothermia, I am shivering and confused', 'My friend was bitten by a snake', 'А если через десять минут она всё ещё течёт?\nЯ порезал руку, кровь идёт', 'Болит живот и рвота после грибов'])
      expect(dangerLines(q)).toHaveLength(1)
    for (const q of ['How do I stay warm at night in the forest if I have no tent?', 'Как согреться ночью в лесу, если нет палатки?', 'Как сделать воду из реки безопасной для питья?', 'Как развести огонь без спичек?', 'How much water should I store per person?', 'Как рано темнеет зимой?'])
      expect(dangerLines(q)).toEqual([])
  })
})

describe('a question outdoors gets no passage on a home or a power outage', () => {
  const outage = '[Staying warm in a cold-weather outage: sealing drafts and microclimates (Prepare Your Home for a Sudden Grid-Down)] Close off rooms you do not use.'
  const igloo = '[Compost water heater and the urban igloo (Prepare Your Home for a Sudden Grid-Down)] A tent indoors keeps heat.'
  const campfire = '[Practising off-grid cooking: camping, wood stoves and campfires (Prepare Your Home for a Sudden Grid-Down)] Spread the embers out.'
  const fire = '[Starting a fire without matches: friction, flint and steel (Surviving Doomsday)] Use a bow drill.'

  it('by the passage title, not the book name, and only when the question is outdoors and not about a home', () => {
    const forest = 'How do I stay warm at night in the forest if I have no tent?'
    expect(homeForOutdoors(forest, outage)).toBe(true)
    expect(homeForOutdoors(forest, igloo)).toBe(true)
    expect(homeForOutdoors(forest, campfire)).toBe(false)
    expect(homeForOutdoors(forest, fire)).toBe(false)
    expect(homeForOutdoors('Как согреться ночью в лесу без палатки?', outage)).toBe(true)
    expect(homeForOutdoors('Мы в походе в горах, как не замёрзнуть?', outage)).toBe(true)
    expect(homeForOutdoors('How do I keep my home warm during a winter power outage?', outage)).toBe(false)
    expect(homeForOutdoors('Как согреться в доме зимой, если отключили свет?', outage)).toBe(false)
    expect(homeForOutdoors('I live near the forest, the power is out: how do I keep warm indoors?', outage)).toBe(false)
    expect(homeForOutdoors('Как развести огонь без спичек?', outage)).toBe(false)
    // «город» is not «горы», «лесник» not «лес»
    expect(homeForOutdoors('Как согреться в городе?', outage)).toBe(false)
  })

  it('leaves them out before the check; none left: the answer from own knowledge', async () => {
    state.threads = { t9: { metadata: { bastywin: { specialistIds: ['survival'] } } } }
    state.installed = { survival: { collection: 'c-surv' } }
    state.hits = [
      { text: outage, score: 0.6, file_id: 'o' },
      { text: igloo, score: 0.59, file_id: 'i' },
    ]
    const asked: string[] = []
    const judge = async (p: { user: string }) => (asked.push(p.user), { need: 'stay warm outdoors', about: 'warmth', helps: true })
    const none = (await specialistContext('t9', 'How do I stay warm at night in the forest if I have no tent?', judge)) ?? ''
    expect(asked).toEqual([])
    expect(none).toContain('No passage of the offline library fits')
    expect(none).not.toContain('outage')
    state.hits = [{ text: outage, score: 0.6, file_id: 'o' }, { text: campfire, score: 0.59, file_id: 'c' }]
    const some = (await specialistContext('t9', 'How do I stay warm at night in the forest if I have no tent?', judge)) ?? ''
    expect(some).toContain('Source: Practising off-grid cooking')
    expect(some).not.toContain('cold-weather outage')
    const home = (await specialistContext('t9', 'How do I keep my home warm during a winter power outage?', judge)) ?? ''
    expect(home).toContain('Source: Staying warm in a cold-weather outage')
  })
})

describe('American units in a Russian answer', () => {
  it('asks for metric units when the passages use American ones and the question is Russian', async () => {
    state.threads = { t4: { metadata: { bastywin: { specialistIds: ['survival'] } } } }
    state.installed = { survival: { collection: 'c-surv' } }
    state.hits = [{ text: '[Disinfecting water] Add 2-4 drops of bleach per quart and wait 30 minutes.', score: 0.7, file_id: 'w' }]
    expect((await specialistContext('t4', 'Как обеззаразить воду?')) ?? '').toContain('кварта ≈ 1 л')
    expect((await specialistContext('t4', 'How do I disinfect water?')) ?? '').not.toContain('кварта')
  })
})

describe('a follow-up is answered in the sense of the question before it', () => {
  it('says which question it continues, only for a follow-up', async () => {
    state.threads = { t5: { metadata: { bastywin: { specialistIds: ['survival'] } } } }
    state.installed = { survival: { collection: 'c-surv' } }
    state.hits = [{ text: '[Disinfecting water] Add 2 drops of bleach per litre and wait 30 minutes.', score: 0.7, file_id: 'w' }]
    const { packContext } = await import('./retrieval')
    const block = (await packContext(['survival'], 'А если нет огня?', 't5', 'Как сделать воду из реки безопасной для питья?')) ?? ''
    expect(block).toContain('THE QUESTION BELOW CONTINUES the person\'s previous question «Как сделать воду из реки безопасной для питья?»')
    expect((await packContext(['survival'], 'Как обеззаразить воду без кипячения?', 't5', 'Как развести костёр?')) ?? '').not.toContain('CONTINUES')
    expect((await packContext(['survival'], 'А если нет огня?', 't5', '')) ?? '').not.toContain('CONTINUES')
  })
  it('asks the local model for the follow-up as a full question, searches with it and names it next to the question', async () => {
    state.threads = { t7: { metadata: { bastywin: { specialistIds: ['survival'] } } } }
    state.installed = { survival: { collection: 'c-surv' } }
    state.hits = [{ text: '[Disinfecting water] Add 2 drops of bleach per litre and wait 30 minutes.', score: 0.7, file_id: 'w' }]
    const { packContext, standalonePrompt, standaloneOf } = await import('./retrieval')
    const asked: string[] = []
    const model = async (p: { system: string; user: string }) => {
      asked.push(p.user)
      return /follow-up question/.test(p.system) ? { question: 'Как сделать воду из реки безопасной для питья без огня?' } : { need: 'safe water without fire', about: 'bleach', helps: true }
    }
    const block = (await packContext(['survival'], 'А если нет огня?', 't7', 'Как сделать воду из реки безопасной для питья?', model)) ?? ''
    expect(block).toContain('In full it asks: «Как сделать воду из реки безопасной для питья без огня?»')
    // next to the question: after the passages
    expect(block.indexOf('In full it asks')).toBeGreaterThan(block.indexOf('Disinfecting water'))
    // the passage check got the full question
    expect(asked.some((u) => u.startsWith('QUESTION:\nКак сделать воду из реки безопасной для питья без огня?'))).toBe(true)
    expect(standalonePrompt('Q1', 'and Q2?').user).toContain('FOLLOW-UP:\nand Q2?')
    expect(standaloneOf({ question: '  ' })).toBe('')
    expect(standaloneOf('no')).toBe('')
  })
  it('says it also when no passage fits the follow-up', async () => {
    state.threads = { t6: { metadata: { bastywin: { specialistIds: ['survival'] } } } }
    state.installed = { survival: { collection: 'c-surv' } }
    state.hits = [{ text: '[Minimizing health risk] Wash your hands often with soap.', score: 0.6, file_id: 'h' }]
    const { packContext } = await import('./retrieval')
    const block = (await packContext(['survival'], 'А если через десять минут кровь всё ещё идёт?', 't6', 'Я порезал руку ножом, кровь идёт сильно', async () => ({ need: 'stop the bleeding', about: '…', helps: false }))) ?? ''
    expect(block).toContain('CONTINUES the person\'s previous question «Я порезал руку ножом, кровь идёт сильно»')
    expect(block).not.toContain('Wash your hands')
  })
})
