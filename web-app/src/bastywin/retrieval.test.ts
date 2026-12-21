import { describe, it, expect, vi } from 'vitest'

vi.mock('@janhq/core', () => ({ embedTexts: vi.fn() }))
vi.mock('@janhq/tauri-plugin-vector-db-api', () => ({ searchCollection: vi.fn() }))
vi.mock('@/hooks/useThreads', () => ({ useThreads: { getState: () => ({ threads: {} }) } }))
vi.mock('@/hooks/useMessages', () => ({ useMessages: { getState: () => ({ getMessages: () => [] }) } }))
vi.mock('./online', () => ({ webSearchActive: () => false }))
vi.mock('./store', () => ({ specialistById: () => undefined, useBastywin: { getState: () => ({ installed: {} }) } }))
vi.mock('./chat', () => ({ ANSWER_LENGTH: { en: 'short', ru: 'кратко' }, MORE_DETAIL: { en: 'm', ru: 'м' } }))

import { passageBlock, sharpest } from './retrieval'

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
