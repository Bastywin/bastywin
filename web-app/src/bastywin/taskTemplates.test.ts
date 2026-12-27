import { describe, it, expect } from 'vitest'
import { suggestTemplate, templatesFor } from './taskTemplates'
import { BUILT_IN_SPECIALISTS, withBuiltIns } from './sales/specialist'

describe('ready-made tasks per specialist', () => {
  it('a Buying chat offers the price watch first, then a search; Sales keeps "Find leads" first', () => {
    expect(templatesFor(['buying']).map((t) => t.id)).toEqual(['watch', 'search', 'searcher', 'daily'])
    expect(templatesFor(['sales']).map((t) => t.id)).toEqual(['leads', 'search', 'searcher', 'daily', 'watch'])
    expect(templatesFor([]).map((t) => t.id)).toEqual(['search', 'searcher', 'daily', 'watch'])
  })

  it('never suggests a lead search in a Buying chat', () => {
    expect(suggestTemplate('find a cheap printer for my customers')).toBe('leads')
    expect(suggestTemplate('find a cheap printer for my customers', ['buying'])).toBe('search')
    // a tutor wanting pupils is a client search; a parent looking for a tutor is not (owner 12-27, Minsk)
    expect(suggestTemplate('Я репетитор по математике в Минске. Найди мне учеников.')).toBe('leads')
    expect(suggestTemplate('Нужны новые ученики по английскому')).toBe('leads')
    expect(suggestTemplate("I'm a piano teacher in Leeds, find me new students")).toBe('leads')
    expect(suggestTemplate('Ищу репетитора по математике для ребёнка в Минске')).toBe('search')
    expect(suggestTemplate('Ищу репетитора для ученика 5 класса')).toBe('search')
    expect(suggestTemplate('следи за ценой на iPhone 15', ['buying'])).toBe('watch')
  })
})

describe('built-in specialists', () => {
  it('Buying is built in, and takes its library from our server like Sales', () => {
    expect(BUILT_IN_SPECIALISTS.map((s) => s.id)).toEqual(['sales', 'buying', 'translate'])
    const pack = { url: 'https://ai.bastyon.mobi/packs/buying-v1.bwpack', sha256: 'x', size: 1, version: 1 }
    const server = [
      { id: 'buying', icon: 'x', name: { en: 'Server', ru: 'Сервер' }, description: { en: '', ru: '' }, system_prompt: { en: 'server', ru: 'server' }, pack },
      { id: 'survival', icon: 'tent', name: { en: 'Survival', ru: 'Выживание' }, description: { en: '', ru: '' }, system_prompt: { en: '', ru: '' }, pack: null },
    ]
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const list = withBuiltIns(server as any)
    const buying = list.find((s) => s.id === 'buying')
    expect(buying?.name.en).toBe('Buying')
    expect(buying?.system_prompt.en).toContain('Buying specialist')
    expect(buying?.pack).toEqual(pack)
    expect(list.map((s) => s.id)).toEqual(['sales', 'buying', 'translate', 'survival'])
  })
})
