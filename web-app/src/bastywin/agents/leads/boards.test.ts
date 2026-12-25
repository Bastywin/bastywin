import { describe, expect, it } from 'vitest'
import { boardsLine, countryForBoards, tradeForBoards } from './boards'

describe('order boards of a local trade (it10 12-25: «Где найти заказчиков?» named none)', () => {
  it('by country and trade', () => {
    const handyman = 'Я мастер на час в Воронеже: заменю смеситель, починю кран, соберу мебель, повешу полки. Где найти заказчиков?'
    expect(boardsLine(handyman, ['Воронеж'], true)).toMatch(/Авито Услуги, Профи.ру, YouDo/)
    expect(boardsLine("I'm a handyman in Leeds, UK: small repairs, flat-pack furniture assembly", ['Leeds, UK'], false)).toMatch(/Checkatrade/)
    expect(boardsLine('I clean homes in Denver', ['Denver, CO'], false)).toMatch(/Thumbtack/)
    expect(tradeForBoards('Я мастер маникюра, принимаю на дому в Самаре')).toBe('beauty')
    expect(tradeForBoards('Пеку торты и капкейки дома в Туле')).toBe('cakes')
    expect(tradeForBoards('Я репетитор по английскому')).toBe('tutor')
    expect(tradeForBoards('У меня ателье по ремонту одежды в Перми')).toBe('tailor')
    expect(countryForBoards('Я мастер маникюра в Алматы', ['Алматы'])).toBeUndefined()
    expect(boardsLine('Продаём оливковое масло оптом', ['Испания'], true)).toBe('')
  })
})
