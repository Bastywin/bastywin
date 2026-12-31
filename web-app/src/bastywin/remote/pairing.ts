/**
 * "Connect my phone with a QR code" (owner 12-31: "Forta or Bastywin desktop will show a QR code and Forta will scan
 * it, and then we are connected in the chat… should not see the private keys of my account"). Protocol v1, agreed
 * with the Forta side 12-31:
 *
 * 1. The phone card shows a QR code: https://forta.chat/invite?ref=<computer account address>&bw=1&pair=<code>, the
 *    code 16 random bytes (base64url), valid 5 minutes, used once, renewed on screen, kept in memory only.
 * 2. Forta scans it and, on the person's yes, sends one encrypted text in its 1:1 chat with the computer account
 *    (a new room it invites the account to, or the one they already share): `bastywin-pair:v1:<code>`.
 * 3. While the QR is shown, Bastywin joins invitations and reads new texts in 1:1 rooms, takes the person's address
 *    from the Matrix sender (never from the text), and asks on screen: Allow / Refuse. On Allow that address is the
 *    owner address phone control answers, as one typed in by hand is.
 * 4. Bastywin answers in that chat: `bastywin-pair-ok:v1` or `bastywin-pair-no:v1:<expired|refused|used|wrong>`, a
 *    sentence for the person on the next line. The same code again from the same person after Allow is answered
 *    "ok" again (a phone may lose the first answer).
 *
 * No key, recovery phrase or access token is ever shown, sent or accepted; Forta's own sign-in QR (it holds a
 * private key) is never asked for.
 */

import { qrcodegen } from './qrcodegen'

/** How long a code shown on screen is good for, judged by when Bastywin receives the phone's text. */
export const PAIR_MS = 5 * 60_000
/** Wrong codes before the one on screen is replaced (someone guessing). */
export const PAIR_TRIES = 5

export type PairCode = { code: string; at: number; wrong: number; used: boolean; prev: string[] }
export type PairCheck = 'ok' | 'wrong' | 'expired' | 'used' | 'none'
export type PairRefusal = 'expired' | 'refused' | 'used' | 'wrong'

const b64url = (bytes: Uint8Array) => {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** A new code; the one it replaces is remembered so a late text with it is told "expired", not "wrong". */
export function newPairCode(now: number, before?: PairCode, random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): PairCode {
  return { code: b64url(random(16)), at: now, wrong: 0, used: false, prev: before ? [before.code, ...before.prev].slice(0, 5) : [] }
}

/** What the QR code holds. Forta versions without pairing ignore `bw` and `pair` and open a chat with the account. */
export function pairLink(computer: string, code: string): string {
  return `https://forta.chat/invite?ref=${encodeURIComponent(computer)}&bw=1&pair=${encodeURIComponent(code)}`
}

const PAIR_TEXT = /^\s*bastywin-pair:v1:([A-Za-z0-9_-]{16,64})\s*$/

/** The code in a pairing text, or undefined for any other text. */
export const pairCodeIn = (text: string) => PAIR_TEXT.exec(text)?.[1]

/** The same code, compared in time that does not depend on where they differ. */
export function sameCode(a: string, b: string): boolean {
  let diff = a.length ^ b.length
  const n = Math.max(a.length, b.length)
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  return diff === 0
}

/** A pairing text against the code on screen, at the time it was received. */
export function checkPair(text: string, p: PairCode | undefined, now: number): PairCheck {
  const code = pairCodeIn(text)
  if (code === undefined) return 'none'
  if (!p || p.prev.some((c) => sameCode(c, code))) return 'expired'
  if (!sameCode(p.code, code)) return 'wrong'
  if (p.used) return 'used'
  return now - p.at > PAIR_MS ? 'expired' : 'ok'
}

/**
 * The Bastyon address of a Matrix user id: the address's characters in hex before the server name (the reverse of
 * matrixIdOf). Undefined when it is not an address.
 */
export function addressOfMatrixId(id: string): string | undefined {
  const hex = /^@([0-9a-f]{2,128}):[a-z0-9.-]+$/i.exec(id)?.[1]
  if (!hex || hex.length % 2) return undefined
  let s = ''
  for (let i = 0; i < hex.length; i += 2) s += String.fromCharCode(Number.parseInt(hex.slice(i, i + 2), 16))
  return /^P[1-9A-HJ-NP-Za-km-z]{33}$/.test(s) ? s : undefined
}

/** The answer to the phone: the line Forta reads, then a sentence for the person. */
export const pairReply = {
  ok: (ru: boolean) =>
    `bastywin-pair-ok:v1\n${ru ? 'Готово: этот компьютер подключён. Пишите или говорите сюда — Bastywin ответит. «помощь» — что он умеет.' : 'Done: this computer is connected. Write or speak here and Bastywin answers. "help" tells what it can do.'}`,
  no: (why: PairRefusal, ru: boolean) => {
    const say = {
      expired: ru ? 'Этот QR-код уже устарел. Откройте на компьютере новый и отсканируйте его.' : 'This QR code has expired. Open a new one on the computer and scan it.',
      refused: ru ? 'На компьютере подключение отклонили.' : 'The connection was refused on the computer.',
      used: ru ? 'Этот QR-код уже использован. Откройте на компьютере новый.' : 'This QR code was already used. Open a new one on the computer.',
      wrong: ru ? 'Код не подошёл. Отсканируйте QR-код на экране компьютера ещё раз.' : 'The code did not match. Scan the QR code on the computer screen again.',
    }[why]
    return `bastywin-pair-no:v1:${why}\n${say}`
  },
}

/** A QR code as one SVG path (dark modules, a quiet zone of 4), for the phone card. */
export function qrPath(text: string): { size: number; d: string } {
  const qr = qrcodegen.QrCode.encodeText(text, qrcodegen.QrCode.Ecc.MEDIUM)
  let d = ''
  for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) if (qr.getModule(x, y)) d += `M${x + 4} ${y + 4}h1v1h-1z`
  return { size: qr.size + 8, d }
}
