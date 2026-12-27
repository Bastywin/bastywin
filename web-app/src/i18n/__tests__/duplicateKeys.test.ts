import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/**
 * A key written twice in one object of a locale file: JSON.parse keeps the last one, so the first silently stops
 * existing. On 12-27 the result-row tags were added as `agents.kind` beside the Sales profile's own
 * `agents.kind` (businesses / private persons / both) and the profile's "Who buys" choices lost their words.
 */
function duplicateKeys(text: string): string[] {
  let i = 0
  const out: string[] = []
  const ws = () => {
    while (/\s/.test(text[i])) i++
  }
  const str = (): string => {
    const start = i
    i++
    while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1
    i++
    return JSON.parse(text.slice(start, i)) as string
  }
  const value = (path: string): void => {
    ws()
    if (text[i] === '{') {
      i++
      const seen = new Set<string>()
      ws()
      if (text[i] === '}') {
        i++
        return
      }
      for (;;) {
        ws()
        const k = str()
        if (seen.has(k)) out.push(path ? `${path}.${k}` : k)
        seen.add(k)
        ws()
        i++ // :
        value(path ? `${path}.${k}` : k)
        ws()
        if (text[i++] === '}') return
      }
    }
    if (text[i] === '[') {
      i++
      ws()
      if (text[i] === ']') {
        i++
        return
      }
      for (let n = 0; ; n++) {
        value(`${path}[${n}]`)
        ws()
        if (text[i++] === ']') return
      }
    }
    if (text[i] === '"') {
      str()
      return
    }
    while (i < text.length && !/[\s,}\]]/.test(text[i])) i++
  }
  value('')
  return out
}

describe('locale files', () => {
  it('finds a key written twice', () => {
    expect(duplicateKeys('{"a": {"k": 1, "x": [1, {"y": "}"}], "k": 2}}')).toEqual(['a.k'])
  })

  for (const lang of ['en', 'ru']) {
    const dir = join(__dirname, '..', '..', 'locales', lang)
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
      it(`${lang}/${f} has every key once per object`, () => {
        expect(duplicateKeys(readFileSync(join(dir, f), 'utf8'))).toEqual([])
      })
    }
  }
})
