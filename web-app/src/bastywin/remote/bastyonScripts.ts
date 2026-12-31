/**
 * Page scripts for Bastyon web (bastyon.com) in the site window, for "control Bastywin from the Bastyon chat"
 * (owner 12-27: a second Bastyon account for this computer, signed in once in a Bastywin browser window; the
 * person writes or speaks to it from their own account, Bastywin does the task and answers in the chat).
 *
 * The person signs in to Bastyon web themselves, in the window. Bastywin never asks for, reads or keeps the
 * account's key: these scripts only use the chat engine Bastyon web already runs in its own page
 * (`window.matrixchat`, Bastyon's open-source bastyon-chat): its Matrix client to list the rooms, the room's own
 * decryption for the person's messages and voice messages, and its own send for the answers (encrypted as any
 * message from Bastyon web). Only the 1:1 chat with the person's own address is read; nobody else is answered.
 *
 * Page scripts run synchronously and return a JSON string. Decryption is asynchronous, so each poll starts one
 * background round in the page and hands back what the previous rounds found (a queue in `window.__bwRemote`).
 */

export const BASTYON_URL = 'https://bastyon.com/'
export const MATRIX_DOMAIN = 'matrix.pocketnet.app'
/** A voice message larger than this is not passed to the app (about 10 minutes of speech). */
export const MAX_AUDIO_BYTES = 6_000_000
/** The longest wait for one step of a page round: a voice download, a decryption, joining a chat. */
export const PAGE_STEP_MS = 60_000

/**
 * Time limits for the page rounds (Bastyon and Forta), after `st` is set. Every wait in a round is limited: one
 * voice download that never answered kept the round busy, and with it every later message, voice or text, unread
 * (12-31 real-app test: 4 voice messages in a row, no answer). A voice message that failed is tried once more in
 * the next round, then handed back as `audio_failed`, so the person hears "could not make it out", never nothing.
 */
export const PAGE_LIMITS = `
  const STEP_MS = ${PAGE_STEP_MS}
  if (!st.tries) st.tries = {}
  const within = (p, what) => new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error(what + ': no answer in ' + Math.round(STEP_MS / 1000) + ' s')), STEP_MS)
    Promise.resolve(p).then((v) => { clearTimeout(t); ok(v) }, (e) => { clearTimeout(t); no(e) })
  })
  const audioFailed = (id, ts, e) => {
    st.tries[id] = (st.tries[id] || 0) + 1
    if (st.tries[id] < 2) { delete st.seen[id]; return }
    st.out.push({ kind: 'audio_failed', id, ts, text: String((e && e.message) || e) })
  }
`

/** Bastyon's chat id for an address: "@" + hex of its characters + ":" + server (bastyon-chat `hexEncode`). */
export function matrixIdOf(address: string, domain = MATRIX_DOMAIN): string {
  let hex = ''
  for (const ch of address.trim()) {
    let c = ch.charCodeAt(0)
    if (c > 0xff) c -= 0x350
    hex += c.toString(16).padStart(2, '0')
  }
  return `@${hex}:${domain}`
}

/** A Bastyon address as people copy it: 34 base58 characters starting with P. */
export function isBastyonAddress(s: string): boolean {
  return /^P[1-9A-HJ-NP-Za-km-z]{33}$/.test(s.trim())
}

export type PageStatus = 'loading' | 'signed_out' | 'no_profile' | 'chat_starting' | 'ready'

export type PageItem =
  | { kind: 'text'; id: string; ts: number; text: string }
  | { kind: 'audio'; id: string; ts: number; mime: string; b64: string }
  | { kind: 'too_big'; id: string; ts: number }
  /** A voice message that could not be fetched or decrypted twice: the person is asked to type it. */
  | { kind: 'audio_failed'; id: string; ts: number; text: string }
  | { kind: 'sent'; job: string }
  | { kind: 'send_error'; job: string; text: string }
  | { kind: 'error'; id?: string; ts?: number; text: string }

export type PollResult = {
  status: PageStatus
  /** The address signed in on this page (the computer's own Bastyon account). */
  me: string
  /** A 1:1 chat with the person exists (they wrote or invited). */
  room: boolean
  out: PageItem[]
}

/**
 * One poll: accepts the person's invitation (theirs only), reads their new messages since `since` (ms), and
 * returns what earlier rounds decrypted. Messages already handed back are not repeated while the page lives;
 * after a reload `since` keeps old ones out.
 */
export function pollScript(owner: string, since: number): string {
  return `(() => {
  const w = window
  const OWNER = ${JSON.stringify(owner)}
  const SINCE = ${Math.max(0, Math.floor(since))}
  const MAX = ${MAX_AUDIO_BYTES}
  const st = w.__bwRemote || (w.__bwRemote = { out: [], seen: {}, busy: false })
  ${PAGE_LIMITS}
  const core = w.matrixchat
  const app = w.app
  const me = (app && app.user && app.user.address && app.user.address.value) || ''
  const client = core && core.mtrx && core.mtrx.client
  const noProfile = /\\/registration/.test(location.pathname)
  const status = !app || !app.user ? 'loading' : !me ? 'signed_out' : noProfile ? 'no_profile' : !client ? 'chat_starting' : 'ready'
  const roomOf = () => {
    for (const room of client.getRooms()) {
      if (room.getMyMembership() !== 'join') continue
      const ids = room.getJoinedMembers().map((m) => m.userId)
      if (ids.length <= 2 && ids.indexOf(OWNER) >= 0) return room
    }
    return null
  }
  const b64 = (buf) => {
    const a = new Uint8Array(buf)
    let s = ''
    for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000))
    return btoa(s)
  }
  const round = async () => {
    for (const room of client.getRooms()) {
      if (room.getMyMembership() !== 'invite') continue
      const mine = room.getMember(client.getUserId())
      const by = mine && mine.events && mine.events.member && mine.events.member.getSender()
      if (by === OWNER) {
        try { await within(client.joinRoom(room.roomId), 'join') } catch (e) { st.out.push({ kind: 'error', text: 'join: ' + String((e && e.message) || e) }) }
      }
    }
    const room = roomOf()
    if (!room) return
    for (const ev of room.getLiveTimeline().getEvents()) {
      const id = ev.getId()
      const ts = ev.getTs()
      if (st.seen[id] || ts < SINCE || ev.getSender() !== OWNER || ev.getType() !== 'm.room.message') continue
      const c = (ev.event && ev.event.content) || {}
      if (c['m.relates_to'] && c['m.relates_to'].rel_type === 'm.replace') { st.seen[id] = 1; continue }
      if (c.msgtype === 'm.encrypted' && !room.pcrypto) continue
      st.seen[id] = 1
      const audio = c.msgtype === 'm.audio'
      try {
        if (audio) {
          const buf = await within(c.info && c.info.secrets ? core.mtrx.getAudio(room, ev) : core.mtrx.getAudioUnencrypt(room, ev), 'voice download')
          if (buf.byteLength > MAX) st.out.push({ kind: 'too_big', id, ts })
          else st.out.push({ kind: 'audio', id, ts, mime: (c.info && c.info.mimetype) || '', b64: b64(buf) })
        } else if (c.msgtype === 'm.encrypted') {
          const de = await within(room.pcrypto.decryptEvent(ev.event), 'decryption')
          st.out.push({ kind: 'text', id, ts, text: String((de && de.body) || '') })
        } else if (c.msgtype === 'm.text' || c.msgtype === 'm.notice') {
          st.out.push({ kind: 'text', id, ts, text: String(c.body || '') })
        }
      } catch (e) {
        if (audio) audioFailed(id, ts, e)
        else st.out.push({ kind: 'error', id, ts, text: String((e && e.message) || e) })
      }
    }
  }
  if (status === 'ready' && !st.busy) {
    st.busy = true
    round().catch((e) => st.out.push({ kind: 'error', text: String((e && e.message) || e) })).finally(() => { st.busy = false })
  }
  const room = status === 'ready' ? !!roomOf() : false
  return JSON.stringify({ status, me, room, out: st.out.splice(0) })
})()`
}

/** Sends `text` to the person's 1:1 chat with Bastyon web's own send (encrypted like any of its messages). */
export function sendScript(owner: string, text: string, job: string): string {
  return `(() => {
  const w = window
  const OWNER = ${JSON.stringify(owner)}
  const JOB = ${JSON.stringify(job)}
  const st = w.__bwRemote || (w.__bwRemote = { out: [], seen: {}, busy: false })
  const core = w.matrixchat
  const client = core && core.mtrx && core.mtrx.client
  if (!client) return JSON.stringify({ ok: false, error: 'chat_not_ready' })
  let room = null
  for (const r of client.getRooms()) {
    if (r.getMyMembership() !== 'join') continue
    const ids = r.getJoinedMembers().map((m) => m.userId)
    if (ids.length <= 2 && ids.indexOf(OWNER) >= 0) { room = r; break }
  }
  if (!room) return JSON.stringify({ ok: false, error: 'no_room' })
  core.mtrx.sendtext(room, ${JSON.stringify(text)}, {}).then(
    () => st.out.push({ kind: 'sent', job: JOB }),
    (e) => st.out.push({ kind: 'send_error', job: JOB, text: String((e && e.message) || e) })
  )
  return JSON.stringify({ ok: true })
})()`
}

/** The page's result: the site window returns the script's string as JSON text (a JSON string literal). */
export function parsePageResult<T>(raw: unknown): T {
  let v: unknown = raw
  for (let i = 0; i < 2 && typeof v === 'string'; i++) v = JSON.parse(v)
  return v as T
}
