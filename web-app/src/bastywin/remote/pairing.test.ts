import { describe, expect, it } from 'vitest'
import { matrixIdOf } from './bastyonScripts'
import { PAIR_MS, addressOfMatrixId, checkPair, newPairCode, pairCodeIn, pairLink, pairReply, qrPath, sameCode } from './pairing'

const ADDR = 'PHdW4pwWbFdoofVhSEfPSHgradmrvZdbE5'
const bytes = (v: number) => () => new Uint8Array(16).fill(v)

describe('connect my phone with a QR code (owner 12-31; protocol v1 agreed with the Forta side)', () => {
  it('a one-time code of 16 random bytes, base64url, in the Forta invite link', () => {
    const p = newPairCode(1000)
    expect(p.code).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(newPairCode(1000).code).not.toBe(p.code)
    expect(pairLink(ADDR, p.code)).toBe(`https://forta.chat/invite?ref=${ADDR}&bw=1&pair=${p.code}`)
  })

  it('the code on screen, received in time and once: ok; anything else is told why', () => {
    const p = newPairCode(0, undefined, bytes(7))
    const text = `bastywin-pair:v1:${p.code}`
    expect(checkPair(text, p, PAIR_MS - 1)).toBe('ok')
    // judged by when Bastywin receives it: a text that came late is "expired", not silence
    expect(checkPair(text, p, PAIR_MS + 1)).toBe('expired')
    expect(checkPair(`bastywin-pair:v1:${newPairCode(0, undefined, bytes(9)).code}`, p, 10)).toBe('wrong')
    expect(checkPair('help', p, 10)).toBe('none')
    expect(checkPair(`bastywin-pair:v2:${p.code}`, p, 10)).toBe('none')
    expect(checkPair(text, { ...p, used: true }, 10)).toBe('used')
    // the code it replaced: expired (a phone that scanned the old one), and no code shown at all: expired
    const next = newPairCode(100, p, bytes(8))
    expect(checkPair(text, next, 200)).toBe('expired')
    expect(checkPair(text, undefined, 200)).toBe('expired')
    expect(pairCodeIn(`  ${text}\n`)).toBe(p.code)
  })

  it('codes compared whole, whatever their length', () => {
    expect(sameCode('abc', 'abc')).toBe(true)
    expect(sameCode('abc', 'abd')).toBe(false)
    expect(sameCode('abc', 'abcd')).toBe(false)
    expect(sameCode('', 'a')).toBe(false)
  })

  it('the person\'s address from the authenticated Matrix sender, never from the text', () => {
    expect(addressOfMatrixId(matrixIdOf(ADDR))).toBe(ADDR)
    expect(addressOfMatrixId('@me:matrix.pocketnet.app')).toBeUndefined()
    expect(addressOfMatrixId(matrixIdOf('not an address'))).toBeUndefined()
    expect(addressOfMatrixId('PHdW4pwWbFdoofVhSEfPSHgradmrvZdbE5')).toBeUndefined()
  })

  it('answers Forta reads by their first line, a sentence for the person after it', () => {
    expect(pairReply.ok(true).split('\n')[0]).toBe('bastywin-pair-ok:v1')
    expect(pairReply.ok(false)).toContain('this computer is connected')
    for (const why of ['expired', 'refused', 'used', 'wrong'] as const) expect(pairReply.no(why, false).split('\n')[0]).toBe(`bastywin-pair-no:v1:${why}`)
    expect(pairReply.no('expired', true)).toContain('устарел')
  })

  it('the QR code: a square with the three finder patterns, a quiet zone around it', () => {
    const { size, d } = qrPath(pairLink(ADDR, newPairCode(0, undefined, bytes(1)).code))
    const n = size - 8
    expect((n - 17) % 4).toBe(0)
    expect(n).toBeGreaterThanOrEqual(37) // ~100 characters: version 5 or more
    const dark = new Set([...d.matchAll(/M(\d+) (\d+)/g)].map((m) => `${Number(m[1]) - 4},${Number(m[2]) - 4}`))
    // a finder's dark 7x7 frame and 3x3 centre, at each of three corners
    for (const [ox, oy] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
      for (let i = 0; i < 7; i++) {
        expect(dark.has(`${ox + i},${oy}`) && dark.has(`${ox},${oy + i}`)).toBe(true)
        expect(dark.has(`${ox + i},${oy + 6}`) && dark.has(`${ox + 6},${oy + i}`)).toBe(true)
      }
      expect(dark.has(`${ox + 1},${oy + 1}`)).toBe(false)
      expect(dark.has(`${ox + 3},${oy + 3}`)).toBe(true)
    }
  })
})
