import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cityOf, fitsPlace, otzyvy, subjectStem, profiExtract, profiProfileExtract, repetitorsListExtract, repetitorsReviewsExtract, reviewFacts, subjectOf, tutorAnswer, tutorPages, wantsExam, type TutorQuery } from './tutors'
import type { Provider } from '../types'

/** Real pages fetched 2026-12-24 from our Russian server (they time out from abroad), trimmed. */
const page = (name: string) => new DOMParser().parseFromString(readFileSync(join(__dirname, '..', 'fixtures', name), 'utf8'), 'text/html')
const LIST = 'https://minsk.repetitors.info/repetitor/ct-po-matematike/'

const REQ = 'найди лучшего репетитора по математике в Минске, подготовка к ЦТ/ЦЭ, с отзывами и контактами'
const q: TutorQuery = { text: REQ, country: 'BY', city: 'minsk', subject: subjectOf(REQ), exam: wantsExam(REQ) }

describe('tutor catalogues (Belarus)', () => {
  it('reads the request: Minsk, maths, ЦТ/ЦЭ', () => {
    expect(cityOf(REQ)).toEqual({ country: 'BY', key: 'minsk' })
    expect(q.subject.slug).toBe('maths')
    expect(q.exam).toBe(true)
    expect(tutorPages(q)).toEqual(['https://minsk.repetitors.info/repetitor/ct-po-matematike/', 'https://profi-bel.by/repetitor/ct/ct-po-matematike/'])
    expect(cityOf('репетитор в Казани')).toEqual({ country: 'RU', key: 'kazan' })
  })

  it('reads repetitors.info cards: name, rating, reviews, prices in Br, district, profile link', () => {
    const list = repetitorsListExtract(page('repetitors-minsk-ct.html'), LIST)
    expect(list.length).toBeGreaterThanOrEqual(15)
    const g = list.find((x) => x.id === 'GubanovNN')!
    expect(g.name).toBe('Николай Николаевич Губанов')
    expect(g.rating).toBe(4.74)
    expect(g.reviews).toBe(81)
    expect(g.prices).toContain('ЦТ по математике: 34 — 37 Br/60 мин.')
    expect(g.district).toBe('Московский')
    const larkin = list.find((x) => x.id === 'LarkinAV')
    if (larkin) expect(larkin.district).toBe('Дистанционно, Московский, Центральный')
    expect(g.url).toBe('https://minsk.repetitors.info/repetitor/p/GubanovNN/')
  })

  it('reads review grades and texts', () => {
    const revs = repetitorsReviewsExtract(page('repetitors-reviews-larkin.html'))
    expect(revs.length).toBe(90)
    expect(revs.filter((r) => r.grade !== null && r.grade >= 1 && r.grade <= 5).length).toBeGreaterThanOrEqual(85)
    expect(revs.filter((r) => r.text).length).toBeGreaterThan(30)
  })

  it('reads profi-bel.by providers from the page JSON and drops the Moscow ones mixed into Minsk', () => {
    const raw = profiExtract(page('profi-bel-minsk-ct.html'))
    expect(raw.length).toBeGreaterThan(5)
    const yaskin = raw.find((p) => p.id === 'YaskinAO')!
    expect(yaskin).toMatchObject({ name: 'Александр Олегович Яскин', rating: 5, reviews: 2, city: 'minsk' })
    expect(yaskin.revs[0]).toMatchObject({ grade: 5, price: '30', currency: 'BYN', date: '14 марта 2025' })
    const moscow: Provider = { site: 'profi-bel.by', id: 'BikulovaAM', name: 'Арина Б.', url: '', city: 'msk', currency: 'RUB', prices: [], badges: [], subjects: ['ОГЭ по математике'], reviewList: [], contact: [] }
    expect(fitsPlace(moscow, q)).toMatch(/another city/)
    expect(fitsPlace({ ...moscow, city: undefined }, q)).toMatch(/roubles/)
    expect(fitsPlace({ ...moscow, city: 'minsk', currency: 'BYN', reviewList: [{ text: 'x', service: 'ЕГЭ по математике' }] }, q)).toMatch(/ЕГЭ/)
  })

  it('reads a profi profile: every grade given (the page counts them) and the latest reviews', () => {
    const pr = profiProfileExtract(page('profi-profile-larkin.html'))
    expect(pr.marks).toEqual([
      { grade: 3, count: 2 },
      { grade: 5, count: 88 },
    ])
    expect(pr.reviews.length).toBeGreaterThanOrEqual(5)
    expect(pr.reviews.every((r) => r.text.length > 10 && r.grade !== null)).toBe(true)
    expect(pr.reviews.map((r) => r.service)).toContain('ЦТ по математике')
  })

  it('quotes concrete facts from reviews, not praise', () => {
    const f = reviewFacts([
      'Очень хороший преподаватель, всем советую.',
      'Начинали с РТ 52 баллов, потом 87 и на ЦТ сдали на 99. Спасибо!',
      'Сын сдал ЦТ по математике на 92 балла.',
    ])
    expect(f).toEqual(['Начинали с РТ 52 баллов, потом 87 и на ЦТ сдали на 99.', 'Сын сдал ЦТ по математике на 92 балла.'])
    // for a maths request: the maths result first, a physics result skipped
    expect(reviewFacts(['Цт физика у нас 94!, хотя в школе была 6.', 'Начинали с РТ 52 баллов, потом 87.', 'ЦТ по математике сдала на 69 баллов.'], 2, subjectStem('математика'))).toEqual([
      'ЦТ по математике сдала на 69 баллов.',
      'Начинали с РТ 52 баллов, потом 87.',
    ])
    expect([1, 2, 5, 11, 21, 53, 81, 90, 112].map(otzyvy)).toEqual(['1 отзыв', '2 отзыва', '5 отзывов', '11 отзывов', '21 отзыв', '53 отзыва', '81 отзыв', '90 отзывов', '112 отзывов'])
  })

  it('answers with names, rating, price, reviews read, a fact, and how to contact (with the link)', () => {
    const p: Provider & { gradesRead: number; lowGrades: number } = {
      site: 'minsk.repetitors.info',
      id: 'LarkinAV',
      name: 'Андрей Викторович Ларькин',
      url: 'https://minsk.repetitors.info/repetitor/p/LarkinAV/',
      rating: 4.96,
      reviews: 90,
      prices: ['ЦТ по физике: 30 Br/60 мин.', 'математика: 30 Br/60 мин.', 'ЦТ по математике: 30 Br/60 мин.'],
      priceFrom: 30,
      currency: 'BYN',
      badges: ['Очень хвалят'],
      district: 'Московский',
      subjects: [],
      reviewList: [{ text: 'Дочь сдала ЦТ по математике на 95 баллов.' }],
      contact: [],
      gradesRead: 90,
      lowGrades: 0,
    }
    const text = tutorAnswer({ query: q, providers: [p], rejected: [{ name: 'Арина Б.', why: 'another city (msk)' }], blocked: [], pages: tutorPages(q) }, 'ru')
    expect(text).toContain('**Андрей Викторович Ларькин** — 4,96★, 90 отзывов')
    expect(text).toContain('Цена: ЦТ по математике: 30 Br/60 мин.')
    expect(text).toContain('оценок 3 и ниже: 0')
    expect(text).toContain('«Дочь сдала ЦТ по математике на 95 баллов.»')
    expect(text).toContain('https://minsk.repetitors.info/repetitor/p/LarkinAV/')
    expect(text).toMatch(/Отсеял 1: Арина Б\. \(another city/)
  })
})
