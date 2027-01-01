import { describe, it, expect, vi } from 'vitest'
import { matrixIdOf, PAGE_STEP_MS, parsePageResult, type PollResult } from './bastyonScripts'
import { fortaLeaveScript, fortaPairScript, fortaPollScript, fortaSendScript, fortaSignupScript, fortaTypingScript } from './fortaScripts'

const OWNER_ADDR = 'PHdW4pwWbFdoofVhSEfPSHgradmrvZdbE5'
const OWNER = matrixIdOf(OWNER_ADDR)
const OWNER_HEX = Buffer.from(OWNER_ADDR).toString('hex')
const ME = '@me:matrix.pocketnet.app'
const STRANGER = '@stranger:matrix.pocketnet.app'

type Ev = { id: string; ts: number; sender: string; content: Record<string, unknown>; type?: string }
const event = (e: Ev) => ({
  event: { event_id: e.id, content: e.content },
  getId: () => e.id,
  getTs: () => e.ts,
  getSender: () => e.sender,
  getType: () => e.type ?? 'm.room.message',
})

function room(id: string, membership: string, members: string[], events: Ev[], invitedBy?: string) {
  return {
    roomId: id,
    getMyMembership: () => membership,
    getJoinedMembers: () => members.map((userId) => ({ userId })),
    getMember: () => ({ events: { member: { getSender: () => invitedBy } } }),
    getLiveTimeline: () => ({ getEvents: () => events.map(event) }),
  }
}

/** The room's encryption as Forta keeps it in `auth.pcrypto.rooms[roomId]`. */
function crypto(encrypts = true) {
  return {
    decryptEvent: vi.fn(async (raw: { content: { body: string } }) => ({ msgtype: 'm.text', body: `decrypted:${raw.content.body}` })),
    encryptEvent: vi.fn(async (text: string) => ({ msgtype: 'm.encrypted', body: `enc:${text}` })),
    canBeEncrypt: () => encrypts,
    requiresEncryption: () => true,
    decryptKey: vi.fn(async () => 'file-key'),
    // Forta returns a File; only its bytes matter here
    decryptFile: vi.fn(async () => ({ arrayBuffer: async () => new Uint8Array([7, 8, 9]).buffer })),
  }
}

/** A forta.chat page as the scripts see it: the Vue app with its Pinia stores. */
function page(rooms: ReturnType<typeof room>[], opts: { hash?: string; address?: string; crypto?: ReturnType<typeof crypto>; fetch?: (url: string) => Promise<Response> } = {}) {
  const rc = opts.crypto ?? crypto()
  const joinRoom = vi.fn(async () => undefined)
  const acceptInvite = vi.fn(async () => undefined)
  const sendEncryptedText = vi.fn(async () => undefined)
  const sendText = vi.fn(async () => undefined)
  const fetched: string[] = []
  const leave = vi.fn(async () => undefined)
  const client = { getRooms: () => rooms, getUserId: () => ME, joinRoom, leave, getAccessToken: () => 'token' }
  const ms = { client, sendEncryptedText, sendText, mxcToHttp: (u: string) => `https://media/${u.slice(6)}` }
  const auth = { address: opts.address ?? 'PMachineAddressXXXXXXXXXXXXXXXXXXX', matrixReady: true, matrixKit: { matrixService: ms }, pcrypto: { rooms: Object.fromEntries(rooms.map((r) => [r.roomId, rc])) }, privateKey: 'NEVER-READ' }
  const chat = { acceptInvite, ensureRoomCrypto: async () => rc }
  const stores = new Map<string, unknown>([['auth', auth], ['chat', chat]])
  const app = { __vue_app__: { config: { globalProperties: { $pinia: { _s: stores } } } } }
  const doc = { querySelector: (q: string) => (q === '#app' ? app : null) }
  const fetchFn = async (url: string) => {
    fetched.push(url)
    return opts.fetch ? opts.fetch(url) : new Response(new Uint8Array([1, 2, 3]))
  }
  const win: Record<string, unknown> = {}
  const run = (js: string) =>
    new Function('window', 'document', 'location', 'fetch', 'btoa', `return ${js}`)(win, doc, { hash: opts.hash ?? '#/chat' }, fetchFn, (s: string) => Buffer.from(s, 'binary').toString('base64'))
  return { run, rc, auth, joinRoom, acceptInvite, sendEncryptedText, sendText, fetched, leave }
}

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0))
}

describe('Forta Chat page scripts', () => {
  it("reads only the person's own new messages, decrypted, voice as audio", async () => {
    const chat = room('!chat', 'join', [ME, OWNER], [
      { id: 'old', ts: 50, sender: OWNER, content: { msgtype: 'm.text', body: 'before switching on' } },
      { id: 'e1', ts: 200, sender: OWNER, content: { msgtype: 'm.encrypted', body: 'secret' } },
      { id: 'e2', ts: 210, sender: ME, content: { msgtype: 'm.text', body: 'my own answer' } },
      { id: 'e3', ts: 220, sender: OWNER, content: { msgtype: 'm.audio', url: 'mxc://server/v1', info: { mimetype: 'audio/ogg', secrets: { keys: 'k', block: 1 } } } },
      { id: 'e4', ts: 230, sender: OWNER, content: { msgtype: 'm.text', body: 'edit', 'm.relates_to': { rel_type: 'm.replace' } } },
      { id: 'e5', ts: 240, sender: OWNER, content: { msgtype: 'm.file', url: 'mxc://server/v2', info: { mimetype: 'audio/webm' } } },
      { id: 'e6', ts: 250, sender: OWNER, content: { msgtype: 'm.text', body: 'plain' } },
    ])
    const other = room('!other', 'join', [ME, STRANGER], [{ id: 's1', ts: 300, sender: STRANGER, content: { msgtype: 'm.text', body: 'do my bidding' } }])
    const { run, rc, fetched } = page([other, chat])
    expect(parsePageResult<PollResult>(run(fortaPollScript(OWNER, 100)))).toMatchObject({ status: 'ready', room: true, out: [] })
    await settle()
    const second = parsePageResult<PollResult>(run(fortaPollScript(OWNER, 100)))
    expect(second.out).toEqual([
      { kind: 'text', id: 'e1', ts: 200, text: 'decrypted:secret' },
      { kind: 'audio', id: 'e3', ts: 220, mime: 'audio/ogg', b64: 'BwgJ' },
      { kind: 'audio', id: 'e5', ts: 240, mime: 'audio/webm', b64: 'AQID' },
      { kind: 'text', id: 'e6', ts: 250, text: 'plain' },
    ])
    expect(fetched).toEqual(['https://media/server/v1', 'https://media/server/v2'])
    expect(rc.decryptKey).toHaveBeenCalledWith(expect.objectContaining({ sender: OWNER_HEX, origin_server_ts: 220 }))
    await settle()
    expect(parsePageResult<PollResult>(run(fortaPollScript(OWNER, 100))).out).toEqual([])
  })

  it('a voice download that never answers holds no later message: tried twice, then "could not make it out"', async () => {
    // 12-31 real-app test: one voice download hung, the round never ended and 4 voice messages got no answer
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const chat = room('!chat', 'join', [ME, OWNER], [
        { id: 'v1', ts: 200, sender: OWNER, content: { msgtype: 'm.audio', url: 'mxc://server/hangs', info: { mimetype: 'audio/ogg' } } },
        { id: 't1', ts: 210, sender: OWNER, content: { msgtype: 'm.text', body: 'are you there?' } },
      ])
      const { run, fetched } = page([chat], { fetch: () => new Promise<Response>(() => undefined) })
      const poll = () => parsePageResult<PollResult>(run(fortaPollScript(OWNER, 100))).out
      expect(poll()).toEqual([])
      await vi.advanceTimersByTimeAsync(PAGE_STEP_MS + 1000)
      expect(poll()).toEqual([{ kind: 'text', id: 't1', ts: 210, text: 'are you there?' }])
      await vi.advanceTimersByTimeAsync(PAGE_STEP_MS + 1000)
      expect(poll()).toEqual([{ kind: 'audio_failed', id: 'v1', ts: 200, text: expect.stringMatching(/voice download: no answer/) }])
      await vi.advanceTimersByTimeAsync(PAGE_STEP_MS + 1000)
      expect(poll()).toEqual([])
      expect(fetched).toEqual(['https://media/server/hangs', 'https://media/server/hangs'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('a voice download that failed once is fetched again and heard', async () => {
    const chat = room('!chat', 'join', [ME, OWNER], [
      { id: 'v1', ts: 200, sender: OWNER, content: { msgtype: 'm.audio', url: 'mxc://server/v1', info: { mimetype: 'audio/ogg' } } },
    ])
    let calls = 0
    const { run } = page([chat], { fetch: async () => (++calls === 1 ? new Response('busy', { status: 502 }) : new Response(new Uint8Array([1, 2, 3]))) })
    const poll = () => parsePageResult<PollResult>(run(fortaPollScript(OWNER, 100))).out
    expect(poll()).toEqual([])
    await settle()
    expect(poll()).toEqual([])
    await settle()
    expect(poll()).toEqual([{ kind: 'audio', id: 'v1', ts: 200, mime: 'audio/ogg', b64: 'AQID' }])
  })

  it("accepts the person's invitation and nobody else's", async () => {
    const { run, acceptInvite } = page([room('!inv1', 'invite', [], [], OWNER), room('!inv2', 'invite', [], [], STRANGER)])
    run(fortaPollScript(OWNER, 0))
    await settle()
    expect(acceptInvite).toHaveBeenCalledTimes(1)
    expect(acceptInvite).toHaveBeenCalledWith('!inv1')
  })

  it('says when the account is signed out or has no profile yet', () => {
    expect(parsePageResult<PollResult>(page([], { address: '' }).run(fortaPollScript(OWNER, 0))).status).toBe('signed_out')
    expect(parsePageResult<PollResult>(page([], { hash: '#/register' }).run(fortaPollScript(OWNER, 0))).status).toBe('no_profile')
    expect(parsePageResult<PollResult>(page([]).run(fortaPollScript(OWNER, 0)))).toMatchObject({ status: 'ready', room: false })
  })

  it("sends encrypted, in order, into the person's chat only", async () => {
    const chat = room('!chat', 'join', [ME, OWNER], [])
    const { run, sendEncryptedText, sendText } = page([room('!other', 'join', [ME, STRANGER], []), chat])
    expect(parsePageResult<{ ok: boolean }>(run(fortaSendScript(OWNER, 'part 1', 'j1')))).toEqual({ ok: true })
    run(fortaSendScript(OWNER, 'part 2', 'j1'))
    await settle()
    expect(sendEncryptedText.mock.calls).toEqual([
      ['!chat', { msgtype: 'm.encrypted', body: 'enc:part 1' }],
      ['!chat', { msgtype: 'm.encrypted', body: 'enc:part 2' }],
    ])
    expect(sendText).not.toHaveBeenCalled()
    expect(parsePageResult<PollResult>(run(fortaPollScript(OWNER, 0))).out).toEqual([
      { kind: 'sent', job: 'j1' },
      { kind: 'sent', job: 'j1' },
    ])
    expect(parsePageResult<{ ok: boolean; error: string }>(page([]).run(fortaSendScript(OWNER, 'x', 'j2')))).toEqual({ ok: false, error: 'no_room' })
  })

  it('never sends unencrypted into a chat that needs encryption', async () => {
    const { run, sendText } = page([room('!chat', 'join', [ME, OWNER], [])], { crypto: crypto(false) })
    run(fortaSendScript(OWNER, 'hello', 'j3'))
    await settle()
    expect(sendText).not.toHaveBeenCalled()
    expect(parsePageResult<PollResult>(run(fortaPollScript(OWNER, 0))).out).toEqual([
      { kind: 'send_error', job: 'j3', text: 'encryption keys of the chat are not loaded yet' },
    ])
  })

  it('shows "typing…" in the person\'s chat only, with Forta\'s own call', () => {
    const chat = room('!chat', 'join', [ME, OWNER], [])
    const other = room('!other', 'join', [ME, STRANGER], [])
    const p = page([other, chat])
    const setTyping = vi.fn(async () => undefined)
    ;(p.auth.matrixKit.matrixService as Record<string, unknown>).setTyping = setTyping
    expect(parsePageResult<{ ok: boolean }>(p.run(fortaTypingScript(OWNER, true))).ok).toBe(true)
    expect(setTyping).toHaveBeenCalledWith('!chat', true)
    p.run(fortaTypingScript(OWNER, false))
    expect(setTyping).toHaveBeenLastCalledWith('!chat', false)
    expect(parsePageResult<{ ok: boolean; error?: string }>(page([other]).run(fortaTypingScript(OWNER, true))).error).toBe('no_room')
  })

  it('never touches the private key', () => {
    for (const js of [fortaPollScript(OWNER, 0), fortaSendScript(OWNER, 'x', 'j'), fortaTypingScript(OWNER, true)]) {
      expect(js).not.toMatch(/privateKey|\.private\b|mnemonic/)
    }
  })
})

describe('connect my phone: the pairing round while the QR code is shown (owner 12-31)', () => {
  type PairOut = { status: string; out: Array<Record<string, unknown>> }
  it('joins anyone\'s invitation, and hands back only new pairing texts in 1:1 rooms, with the authenticated sender', async () => {
    const invite = room('!new', 'invite', [], [], STRANGER)
    const shared = room('!shared', 'join', [ME, OWNER], [
      { id: 'old', ts: 50, sender: OWNER, content: { msgtype: 'm.encrypted', body: 'bastywin-pair:v1:AAAAAAAAAAAAAAAAAAAAAA' } },
      { id: 'p1', ts: 200, sender: OWNER, content: { msgtype: 'm.encrypted', body: 'x' } },
      { id: 'hi', ts: 210, sender: OWNER, content: { msgtype: 'm.text', body: 'hello' } },
      { id: 'mine', ts: 220, sender: ME, content: { msgtype: 'm.text', body: 'bastywin-pair:v1:BBBBBBBBBBBBBBBBBBBBBB' } },
    ])
    const group = room('!group', 'join', [ME, OWNER, STRANGER], [{ id: 'g1', ts: 300, sender: STRANGER, content: { msgtype: 'm.text', body: 'bastywin-pair:v1:CCCCCCCCCCCCCCCCCCCCCC' } }])
    const rc = crypto()
    rc.decryptEvent.mockImplementation(async () => ({ msgtype: 'm.text', body: '  bastywin-pair:v1:DDDDDDDDDDDDDDDDDDDDDD ' }))
    const { run, acceptInvite, auth } = page([invite, shared, group], { crypto: rc })
    expect(parsePageResult<PairOut>(run(fortaPairScript(100)))).toMatchObject({ status: 'ready', out: [] })
    await settle()
    expect(acceptInvite).toHaveBeenCalledWith('!new')
    const out = parsePageResult<PairOut>(run(fortaPairScript(100))).out
    expect(out).toEqual([{ kind: 'pair', id: 'p1', ts: 200, sender: OWNER, name: '', room: '!shared', joined: false, text: 'bastywin-pair:v1:DDDDDDDDDDDDDDDDDDDDDD' }])
    await settle()
    expect(parsePageResult<PairOut>(run(fortaPairScript(100))).out).toEqual([])
    // the key is never read
    expect(JSON.stringify(out)).not.toContain(auth.privateKey)
  })

  it('leaves only a room the pairing round joined', async () => {
    const invite = room('!new', 'invite', [], [], STRANGER)
    const shared = room('!shared', 'join', [ME, OWNER], [])
    const { run, leave } = page([invite, shared])
    run(fortaPairScript(100))
    await settle()
    expect(parsePageResult<{ ok: boolean }>(run(fortaLeaveScript('!shared')))).toEqual({ ok: false })
    expect(parsePageResult<{ ok: boolean }>(run(fortaLeaveScript('!new')))).toEqual({ ok: true })
    expect(leave).toHaveBeenCalledTimes(1)
    expect(leave).toHaveBeenCalledWith('!new')
    expect(parsePageResult<{ ok: boolean }>(run(fortaLeaveScript('!new')))).toEqual({ ok: false })
  })
})

/** Forta's auth store before sign-in, as the sign-up script uses it; reading the words or the key fails the test. */
function signupPage(opts: { taken?: string[]; wrong?: number; fundingFails?: boolean } = {}) {
  const calls: string[] = []
  let wrong = opts.wrong ?? 0
  let pending = false
  const auth: Record<string, unknown> = {
    address: '',
    registrationPhase: 'init',
    registrationErrorMessage: null,
    registrationUsernameError: false,
    checkUsername: vi.fn(async (n: string) => (opts.taken?.includes(n) ? 'PSomeoneElse' : null)),
    generateRegistrationKeys: vi.fn(() => calls.push('keys')),
    findRegistrationProxy: vi.fn(async () => calls.push('proxy')),
    fetchCaptcha: vi.fn(async () => (calls.push('captcha'), { id: 'c1', img: `<svg>${calls.length}</svg>` })),
    submitCaptcha: vi.fn(async (t: string) => {
      calls.push(`answer:${t}`)
      if (wrong-- > 0) throw new Error('Incorrect captcha solution')
    }),
    requestRegistrationFunding: vi.fn(async () => {
      calls.push('coins')
      if (opts.fundingFails) throw new Error('rate limited')
    }),
    register: vi.fn(async (profile: { name: string }) => {
      calls.push(`register:${profile.name}`)
      auth.address = 'PNewComputerAccountXXXXXXXXXXXXXXX'
      pending = true
    }),
  }
  Object.defineProperty(auth, 'registrationPending', { get: () => pending })
  for (const secret of ['regMnemonic', 'privateKey', 'regPrivateKeyHex'])
    Object.defineProperty(auth, secret, { get: () => { throw new Error(`read ${secret}`) } })
  const push = vi.fn(async () => undefined)
  const stores = new Map<string, unknown>([['auth', auth]])
  const app = { __vue_app__: { config: { globalProperties: { $pinia: { _s: stores }, $router: { push } } } } }
  const doc = { querySelector: (q: string) => (q === '#app' ? app : null) }
  const win: Record<string, unknown> = {}
  const run = (js: string) => JSON.parse(new Function('window', 'document', 'location', `return ${js}`)(win, doc, { hash: '#/welcome' }))
  return { run, calls, auth, push, confirm: () => { pending = false } }
}

describe("the computer's own Forta account (owner 2027-01-01: the app makes it, the person only types the captcha)", () => {
  it('a free name, Forta\'s keys and captcha; the answer registers; signed in once the network confirms', async () => {
    const p = signupPage({ taken: ['bastywin_aaaaaa'] })
    expect(p.run(fortaSignupScript({ do: 'start', names: ['bastywin_aaaaaa', 'bastywin_bbbbbb'], language: 'ru' }))).toMatchObject({ state: 'working' })
    await settle()
    const shown = p.run(fortaSignupScript({ do: 'read' }))
    expect(shown).toMatchObject({ state: 'captcha', name: 'bastywin_bbbbbb', img: '<svg>3</svg>' })
    expect(p.calls).toEqual(['keys', 'proxy', 'captcha'])
    p.run(fortaSignupScript({ do: 'answer', text: 'x7k2' }))
    await settle()
    expect(p.run(fortaSignupScript({ do: 'read' }))).toMatchObject({ state: 'registering', pending: true, img: '' })
    expect(p.calls.slice(3)).toEqual(['answer:x7k2', 'coins', 'register:bastywin_bbbbbb'])
    expect((p.auth.register as ReturnType<typeof vi.fn>).mock.calls[0][0]).toMatchObject({ language: 'ru' })
    expect(p.push).toHaveBeenCalledWith({ name: 'ChatPage' })
    p.confirm()
    expect(p.run(fortaSignupScript({ do: 'read' }))).toMatchObject({ state: 'signed_in', me: 'PNewComputerAccountXXXXXXXXXXXXXXX' })
  })
  it('a wrong answer or refused coins: a new picture, no registration', async () => {
    const p = signupPage({ wrong: 1 })
    p.run(fortaSignupScript({ do: 'start', names: ['bastywin_cccccc'], language: 'en' }))
    await settle()
    p.run(fortaSignupScript({ do: 'answer', text: 'nope' }))
    await settle()
    expect(p.run(fortaSignupScript({ do: 'read' }))).toMatchObject({ state: 'captcha_wrong', img: '<svg>5</svg>' })
    const f = signupPage({ fundingFails: true })
    f.run(fortaSignupScript({ do: 'start', names: ['bastywin_dddddd'], language: 'en' }))
    await settle()
    f.run(fortaSignupScript({ do: 'answer', text: 'ok' }))
    await settle()
    expect(f.run(fortaSignupScript({ do: 'read' }))).toMatchObject({ state: 'funding_failed' })
    expect(f.calls.some((c) => c.startsWith('register'))).toBe(false)
  })
  it('an account already signed in is not made again', async () => {
    const p = signupPage()
    p.auth.address = 'PAlreadyHereXXXXXXXXXXXXXXXXXXXXXX'
    expect(p.run(fortaSignupScript({ do: 'start', names: ['bastywin_eeeeee'], language: 'en' }))).toMatchObject({ state: 'signed_in' })
    await settle()
    expect(p.calls).toEqual([])
  })
})
