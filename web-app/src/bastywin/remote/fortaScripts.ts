/**
 * Page scripts for Forta Chat (forta.chat), the preferred messenger for "control Bastywin from the chat" (owner
 * 12-27: "Let's use Forta Chat for bastywin comms, though it will work for both, but forta is preferred").
 *
 * Forta Chat is a messenger on the same network as Bastyon (same addresses, same Matrix server, same encryption),
 * so a person can write from Forta or Bastyon. The computer's account signs in to forta.chat once, in a Bastywin
 * site window; its key stays in Forta's own page. These scripts never read the key (`auth.privateKey`,
 * `pcrypto.user.private`): they use the app's own pieces through its Pinia stores: the Matrix client to list rooms
 * and read the timeline, the room's encryption (`pcrypto.rooms[roomId]`, the same library as Bastyon) to decrypt
 * the person's messages and voice messages and to encrypt the answers, and Forta's own invite and send calls.
 * Only the 1:1 chat with the person's own address is read; nobody else is answered.
 *
 * Same contract as bastyonScripts.ts: a synchronous script returns a JSON string; asynchronous work runs as a
 * background round in the page and its results wait in `window.__bwRemote` for the next poll.
 */
import { MAX_AUDIO_BYTES, PAGE_LIMITS } from './bastyonScripts'

export const FORTA_URL = 'https://forta.chat/'

/** The page's stores, as both scripts reach them (Forta is a Vue app with Pinia). */
const STORES = `
  const vue = document.querySelector('#app') && document.querySelector('#app').__vue_app__
  const pinia = vue && vue.config.globalProperties.$pinia
  const auth = pinia && pinia._s.get('auth')
  const chat = pinia && pinia._s.get('chat')
  const ms = auth && auth.matrixKit && auth.matrixKit.matrixService
  const client = ms && ms.client
  const cryptoOf = async (roomId) => (auth.pcrypto && auth.pcrypto.rooms && auth.pcrypto.rooms[roomId]) || (chat && chat.ensureRoomCrypto ? await chat.ensureRoomCrypto(roomId) : null)
  const roomOf = () => {
    if (!client) return null
    for (const room of client.getRooms()) {
      if (room.getMyMembership() !== 'join') continue
      const ids = room.getJoinedMembers().map((m) => m.userId)
      if (ids.length <= 2 && ids.indexOf(OWNER) >= 0) return room
    }
    return null
  }
`

/**
 * One poll: accepts the person's invitation (theirs only), reads their new messages since `since` (ms), and
 * returns what earlier rounds decrypted. Messages already handed back are not repeated while the page lives.
 */
export function fortaPollScript(owner: string, since: number): string {
  return `(() => {
  const w = window
  const OWNER = ${JSON.stringify(owner)}
  const SINCE = ${Math.max(0, Math.floor(since))}
  const MAX = ${MAX_AUDIO_BYTES}
  const st = w.__bwRemote || (w.__bwRemote = { out: [], seen: {}, busy: false })
  ${STORES}
  ${PAGE_LIMITS}
  const me = (auth && auth.address) || ''
  const route = location.hash || ''
  const status = !auth ? 'loading' : /register/.test(route) ? 'no_profile' : !me ? 'signed_out' : !auth.matrixReady || !client ? 'chat_starting' : 'ready'
  const b64 = (buf) => {
    const a = new Uint8Array(buf)
    let s = ''
    for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000))
    return btoa(s)
  }
  // a download that hangs is cut off with the step's time limit, so the connection is not kept open either
  const download = async (url) => {
    const http = url.indexOf('mxc://') === 0 ? ms.mxcToHttp(url) : url
    const ctl = typeof AbortController === 'function' ? new AbortController() : null
    const opts = (headers) => (ctl ? { headers, signal: ctl.signal } : { headers })
    const t = ctl ? setTimeout(() => ctl.abort(), STEP_MS) : 0
    try {
      let r = await fetch(http, opts({}))
      if (r.status === 401 || r.status === 403) r = await fetch(http, opts({ Authorization: 'Bearer ' + client.getAccessToken() }))
      if (!r.ok) throw new Error('voice download ' + r.status)
      return await r.blob()
    } finally {
      clearTimeout(t)
    }
  }
  const round = async () => {
    for (const room of client.getRooms()) {
      if (room.getMyMembership() !== 'invite') continue
      const mine = room.getMember(client.getUserId())
      const by = mine && mine.events && mine.events.member && mine.events.member.getSender()
      if (by !== OWNER) continue
      try { await within(chat && chat.acceptInvite ? chat.acceptInvite(room.roomId) : client.joinRoom(room.roomId), 'join') }
      catch (e) { st.out.push({ kind: 'error', text: 'join: ' + String((e && e.message) || e) }) }
    }
    const room = roomOf()
    if (!room) return
    const ownerHex = OWNER.slice(1, OWNER.indexOf(':')).toLowerCase()
    for (const ev of room.getLiveTimeline().getEvents()) {
      const id = ev.getId()
      const ts = ev.getTs()
      if (st.seen[id] || ts < SINCE || ev.getSender() !== OWNER || ev.getType() !== 'm.room.message') continue
      const c = (ev.event && ev.event.content) || {}
      if (c['m.relates_to'] && c['m.relates_to'].rel_type === 'm.replace') { st.seen[id] = 1; continue }
      const rc = await within(cryptoOf(room.roomId), 'chat keys')
      if ((c.msgtype === 'm.encrypted' || (c.info && c.info.secrets) || c.secrets) && !rc) continue
      if (st.seen[id]) continue
      st.seen[id] = 1
      const mime = (c.info && c.info.mimetype) || ''
      const audio = c.msgtype === 'm.audio' || (c.msgtype === 'm.file' && /^audio\\//.test(mime))
      try {
        if (audio) {
          const secrets = (c.info && c.info.secrets) || c.secrets
          let blob = await within(download(c.url), 'voice download')
          if (secrets && secrets.keys) {
            const key = await within(rc.decryptKey({ content: { info: { secrets }, pbody: { secrets } }, sender: ownerHex, origin_server_ts: ts }), 'voice key')
            blob = await within(rc.decryptFile(blob, key, mime), 'voice decryption')
          }
          const buf = await within(blob.arrayBuffer(), 'voice')
          if (buf.byteLength > MAX) st.out.push({ kind: 'too_big', id, ts })
          else st.out.push({ kind: 'audio', id, ts, mime, b64: b64(buf) })
        } else if (c.msgtype === 'm.encrypted') {
          const de = await within(rc.decryptEvent(ev.event), 'decryption')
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

/** Sends `text` to the person's 1:1 chat, encrypted by the room's own encryption, with Forta's own send. */
export function fortaSendScript(owner: string, text: string, job: string): string {
  return `(() => {
  const w = window
  const OWNER = ${JSON.stringify(owner)}
  const JOB = ${JSON.stringify(job)}
  const TEXT = ${JSON.stringify(text)}
  const st = w.__bwRemote || (w.__bwRemote = { out: [], seen: {}, busy: false })
  ${STORES}
  if (!client) return JSON.stringify({ ok: false, error: 'chat_not_ready' })
  const room = roomOf()
  if (!room) return JSON.stringify({ ok: false, error: 'no_room' })
  // one after another: a long answer goes in parts, which must arrive in order
  st.chain = (st.chain || Promise.resolve()).catch(() => undefined).then(async () => {
    const rc = await cryptoOf(room.roomId)
    if (rc && rc.canBeEncrypt && rc.canBeEncrypt()) await ms.sendEncryptedText(room.roomId, await rc.encryptEvent(TEXT))
    else if (rc && rc.requiresEncryption && rc.requiresEncryption()) throw new Error('encryption keys of the chat are not loaded yet')
    else await ms.sendText(room.roomId, TEXT)
  })
  st.chain.then(
    () => st.out.push({ kind: 'sent', job: JOB }),
    (e) => st.out.push({ kind: 'send_error', job: JOB, text: String((e && e.message) || e) })
  )
  return JSON.stringify({ ok: true })
})()`
}

/**
 * "печатает…" / "typing…" in the person's chat while the computer works on their message (12-30 phone runs: a voice
 * note took 40-100 s to be heard on a small computer, with nothing on the phone meanwhile). Forta's own setTyping
 * (Matrix m.typing, 20 s, no content of any message); Forta shows it in the chat and in the chat list.
 */
export function fortaTypingScript(owner: string, on: boolean): string {
  return `(() => {
  const OWNER = ${JSON.stringify(owner)}
  ${STORES}
  if (!client) return JSON.stringify({ ok: false, error: 'chat_not_ready' })
  const room = roomOf()
  if (!room) return JSON.stringify({ ok: false, error: 'no_room' })
  const p = ms.setTyping ? ms.setTyping(room.roomId, ${on ? 'true' : 'false'}) : client.sendTyping(room.roomId, ${on ? 'true' : 'false'}, 20000)
  if (p && p.catch) p.catch(() => undefined)
  return JSON.stringify({ ok: true })
})()`
}

/**
 * While the QR code for "connect my phone" is on screen (pairing.ts): joins invitations from anyone, and hands back
 * the pairing texts (`bastywin-pair:…`) written since `since` (ms) in any 1:1 room of the computer's account, a new
 * one or one it already shares, with the sender as the Matrix server authenticated it and that person's name. Any
 * other text is not handed back. The rooms joined here are remembered, so a stranger's room can be left again.
 */
export function fortaPairScript(since: number): string {
  return `(() => {
  const w = window
  const OWNER = ''
  const SINCE = ${Math.max(0, Math.floor(since))}
  const st = w.__bwPair || (w.__bwPair = { out: [], seen: {}, tries: {}, joined: {}, busy: false })
  ${STORES}
  ${PAGE_LIMITS}
  const me = (auth && auth.address) || ''
  const route = location.hash || ''
  const status = !auth ? 'loading' : /register/.test(route) ? 'no_profile' : !me ? 'signed_out' : !auth.matrixReady || !client ? 'chat_starting' : 'ready'
  const round = async () => {
    const self = client.getUserId()
    for (const room of client.getRooms()) {
      if (room.getMyMembership() !== 'invite' || st.joined[room.roomId]) continue
      st.joined[room.roomId] = 1
      try { await within(chat && chat.acceptInvite ? chat.acceptInvite(room.roomId) : client.joinRoom(room.roomId), 'join') }
      catch (e) { st.out.push({ kind: 'error', text: 'join: ' + String((e && e.message) || e) }) }
    }
    for (const room of client.getRooms()) {
      if (room.getMyMembership() !== 'join' || room.getJoinedMembers().length > 2) continue
      for (const ev of room.getLiveTimeline().getEvents()) {
        const id = ev.getId()
        const ts = ev.getTs()
        const sender = ev.getSender()
        if (st.seen[id] || ts < SINCE || sender === self || ev.getType() !== 'm.room.message') continue
        const c = (ev.event && ev.event.content) || {}
        if (c.msgtype !== 'm.encrypted' && c.msgtype !== 'm.text') { st.seen[id] = 1; continue }
        let text = ''
        if (c.msgtype === 'm.encrypted') {
          const rc = await within(cryptoOf(room.roomId), 'chat keys')
          if (!rc || st.seen[id]) continue
          try { const de = await within(rc.decryptEvent(ev.event), 'decryption'); text = String((de && de.body) || '') }
          catch (e) { st.seen[id] = 1; continue }
        } else text = String(c.body || '')
        st.seen[id] = 1
        text = text.trim()
        if (text.indexOf('bastywin-pair:') !== 0) continue
        const m = room.getMember(sender)
        st.out.push({ kind: 'pair', id, ts, sender, name: String((m && m.name) || ''), room: room.roomId, joined: !!st.joined[room.roomId], text: text.slice(0, 200) })
      }
    }
  }
  if (status === 'ready' && !st.busy) {
    st.busy = true
    round().catch((e) => st.out.push({ kind: 'error', text: String((e && e.message) || e) })).finally(() => { st.busy = false })
  }
  return JSON.stringify({ status, me, out: st.out.splice(0) })
})()`
}

/** Leaves a room the pairing round joined (a stranger's, a wrong or late code); never any other room. */
export function fortaLeaveScript(roomId: string): string {
  return `(() => {
  const w = window
  const OWNER = ''
  const ROOM = ${JSON.stringify(roomId)}
  ${STORES}
  const st = w.__bwPair
  if (!client || !st || !st.joined[ROOM]) return JSON.stringify({ ok: false })
  delete st.joined[ROOM]
  const p = client.leave(ROOM)
  if (p && p.catch) p.catch(() => undefined)
  return JSON.stringify({ ok: true })
})()`
}

/** Forta's own terms and privacy pages, shown where the app makes the computer's account. */
export const FORTA_TERMS = 'https://forta.chat/terms.html'
export const FORTA_PRIVACY = 'https://forta.chat/privacy.html'

/** What the computer's account creation is doing (fortaSignupScript). */
export type SignupAction = { do: 'read' } | { do: 'start'; names: string[]; language: string } | { do: 'captcha' } | { do: 'answer'; text: string }

/**
 * Makes the computer's own Forta account, the way Forta's sign-up page does (owner 2027-01-01: "bastywin can create
 * its own account, maybe user enter captcha, then scan qr to connect and that is it"): a free name, Forta's key
 * generation, its registration server, its captcha (the picture goes to the app, the person types the answer there),
 * the free coins for registering, then Forta's own register(). Only Forta's store functions are called; the account's
 * words and key (`regMnemonic`, `privateKey`) stay in Forta's page and are never read here. The state waits in
 * `window.__bwSignup` for the next look: 'working', 'captcha' (with the picture), 'registering', 'signed_in', or an
 * error ('captcha_wrong' and 'funding_failed' come with a new picture).
 */
export function fortaSignupScript(action: SignupAction): string {
  return `(() => {
  const w = window
  const OWNER = ''
  const ACT = ${JSON.stringify(action)}
  const st = w.__bwSignup || (w.__bwSignup = { state: 'idle', busy: false })
  ${STORES}
  ${PAGE_LIMITS}
  if (!auth) return JSON.stringify({ state: 'loading' })
  const msg = (e) => String((e && e.message) || e).slice(0, 300)
  const picture = async () => {
    const r = await within(auth.fetchCaptcha(), 'captcha')
    const img = String((r && r.img) || '')
    if (!img) throw new Error('no captcha picture')
    st.img = img.slice(0, 200000)
  }
  const run = (f) => {
    if (st.busy) return
    st.busy = true
    st.error = ''
    f().catch((e) => { st.state = 'error'; st.error = msg(e) }).finally(() => { st.busy = false })
  }
  if (ACT.do === 'start' && !auth.address) {
    st.state = 'working'
    run(async () => {
      let name = ''
      for (const n of ACT.names) {
        const taken = await within(auth.checkUsername(n), 'name check').catch(() => 'unknown')
        if (!taken) { name = n; break }
      }
      if (!name) throw new Error('no free name')
      st.name = name
      st.language = ACT.language === 'ru' ? 'ru' : 'en'
      auth.generateRegistrationKeys()
      await within(auth.findRegistrationProxy(), 'registration server')
      await picture()
      st.state = 'captcha'
    })
  } else if (ACT.do === 'captcha' && st.name && !auth.address) {
    st.state = 'working'
    run(async () => { await picture(); st.state = 'captcha' })
  } else if (ACT.do === 'answer' && st.name && !auth.address) {
    st.state = 'working'
    run(async () => {
      try { await within(auth.submitCaptcha(ACT.text), 'captcha check') }
      catch (e) { await picture().catch(() => undefined); st.state = 'captcha_wrong'; return }
      try { await within(auth.requestRegistrationFunding(), 'registration coins') }
      catch (e) { await picture().catch(() => undefined); st.state = 'funding_failed'; return }
      await within(auth.register({ name: st.name, language: st.language || 'en', about: '', image: undefined }), 'register')
      const router = vue && vue.config.globalProperties.$router
      if (router) router.push({ name: 'ChatPage' }).catch(() => undefined)
      st.img = ''
      st.state = 'registering'
    })
  }
  const pending = !!auth.registrationPending
  const state = auth.address && !pending && (st.state === 'registering' || st.state === 'idle') ? 'signed_in' : st.state
  return JSON.stringify({
    state, busy: st.busy, name: st.name || '', img: state === 'captcha' || state === 'captcha_wrong' || state === 'funding_failed' ? st.img || '' : '',
    error: st.error || (auth.registrationErrorMessage ? String(auth.registrationErrorMessage).slice(0, 300) : ''),
    me: auth.address || '', pending, phase: String(auth.registrationPhase || ''), nameTaken: !!auth.registrationUsernameError,
  })
})()`
}
