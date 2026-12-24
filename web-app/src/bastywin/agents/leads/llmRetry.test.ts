import { describe, expect, it } from 'vitest'
import { parseModelJson } from './llmRetry'

describe('a cut-off JSON answer keeps what it finished (it3: one call in ten was cut off and asked again)', () => {
  it('whole answers parse as they are', () => {
    expect(parseModelJson('```json\n{"a": [1, 2]}\n```')).toEqual({ a: [1, 2] })
  })
  it('a list cut inside an entry keeps the finished entries', () => {
    const t = '{"entries": [{"name": "A", "note": "x"}, {"name": "B", "note": "y, {not a bracket}"}, {"name": "C", "no'
    expect(parseModelJson(t)).toEqual({ entries: [{ name: 'A', note: 'x' }, { name: 'B', note: 'y, {not a bracket}' }] })
  })
  it('nothing finished: the error stands (the retry then asks again)', () => {
    expect(() => parseModelJson('{"name": "A", "must": ["yes", "n')).toThrow(SyntaxError)
  })
})
