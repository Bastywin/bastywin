import { describe, it, expect, vi } from 'vitest'
import { isBastyonAddress, matrixIdOf, PAGE_STEP_MS, parsePageResult, pollScript, sendScript, type PollResult } from './bastyonScripts'
import { endedText, parts } from './remote'

const OWNER_ADDR = 'PHdW4pwWbFdoofVhSEfPSHgradmrvZdbE5'
const OWNER = matrixIdOf(OWNER_ADDR)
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
    pcrypto: { decryptEvent: async (raw: { content: { body: string } }) => ({ msgtype: 'm.text', body: `decrypted:${raw.content.body}` }) },
    getMyMembership: () => membership,
    getJoinedMembers: () => members.map((userId) => ({ userId })),
    getMember: () => ({ events: { member: { getSender: () => invitedBy } } }),
    getLiveTimeline: () => ({ getEvents: () => events.map(event) }),
  }
}

/** A Bastyon web page as the scripts see it: the signed-in app and its chat engine. */
function page(rooms: ReturnType<typeof room>[], path = '/index') {
  const joinRoom = vi.fn(async () => undefined)
  const sendtext = vi.fn(async () => undefined)
  const win: Record<string, unknown> = {
    app: { user: { address: { value: 'PMachineAddressXXXXXXXXXXXXXXXXXXX' } } },
    matrixchat: {
      mtrx: {
        client: { getRooms: () => rooms, getUserId: () => ME, joinRoom },
        getAudio: async () => new Uint8Array([1, 2, 3]).buffer,
        getAudioUnencrypt: async () => new Uint8Array([4, 5]).buffer,
        sendtext,
      },
    },
  }
  const run = (js: string) => new Function('window', 'location', 'btoa', `return ${js}`)(win, { pathname: path }, (s: string) => Buffer.from(s, 'binary').toString('base64'))
  return { win, run, joinRoom, sendtext }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

describe('Bastyon page scripts', () => {
  it('writes the chat id Bastyon uses for an address', () => {
    expect(OWNER).toBe(`@${Buffer.from(OWNER_ADDR).toString('hex')}:matrix.pocketnet.app`)
    expect(isBastyonAddress(OWNER_ADDR)).toBe(true)
    expect(isBastyonAddress('PHdW4pwWbFdoofVhSEfPSHgradmrvZdbE')).toBe(false)
    expect(isBastyonAddress('0xabc')).toBe(false)
  })

  it("reads only the person's own messages, new ones, decrypted, voice as audio", async () => {
    const chat = room('!chat', 'join', [ME, OWNER], [
      { id: 'old', ts: 50, sender: OWNER, content: { msgtype: 'm.text', body: 'before switching on' } },
      { id: 'e1', ts: 200, sender: OWNER, content: { msgtype: 'm.encrypted', body: 'secret' } },
      { id: 'e2', ts: 210, sender: ME, content: { msgtype: 'm.text', body: 'my own answer' } },
      { id: 'e3', ts: 220, sender: OWNER, content: { msgtype: 'm.audio', info: { secrets: {}, mimetype: 'audio/mpeg' } } },
      { id: 'e4', ts: 230, sender: OWNER, content: { msgtype: 'm.text', body: 'edit', 'm.relates_to': { rel_type: 'm.replace' } } },
      { id: 'e5', ts: 240, sender: OWNER, content: { msgtype: 'm.text', body: 'plain' } },
    ])
    const other = room('!other', 'join', [ME, STRANGER], [{ id: 's1', ts: 300, sender: STRANGER, content: { msgtype: 'm.text', body: 'do my bidding' } }])
    const { run } = page([chat, other])
    const first = parsePageResult<PollResult>(run(pollScript(OWNER, 100)))
    expect(first).toMatchObject({ status: 'ready', room: true, out: [] })
    await tick()
    await tick()
    const second = parsePageResult<PollResult>(run(pollScript(OWNER, 100)))
    expect(second.out).toEqual([
      { kind: 'text', id: 'e1', ts: 200, text: 'decrypted:secret' },
      { kind: 'audio', id: 'e3', ts: 220, mime: 'audio/mpeg', b64: 'AQID' },
      { kind: 'text', id: 'e5', ts: 240, text: 'plain' },
    ])
    await tick()
    expect(parsePageResult<PollResult>(run(pollScript(OWNER, 100))).out).toEqual([])
  })

  it('a voice message that never downloads holds no later message: tried twice, then "could not make it out"', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const chat = room('!chat', 'join', [ME, OWNER], [
        { id: 'v1', ts: 200, sender: OWNER, content: { msgtype: 'm.audio', info: { secrets: {}, mimetype: 'audio/mpeg' } } },
        { id: 't1', ts: 210, sender: OWNER, content: { msgtype: 'm.text', body: 'are you there?' } },
      ])
      const { win, run } = page([chat])
      const mtrx = (win.matrixchat as { mtrx: Record<string, unknown> }).mtrx
      const getAudio = vi.fn(() => new Promise<ArrayBuffer>(() => undefined))
      mtrx.getAudio = getAudio
      const poll = () => parsePageResult<PollResult>(run(pollScript(OWNER, 100))).out
      expect(poll()).toEqual([])
      await vi.advanceTimersByTimeAsync(PAGE_STEP_MS + 1000)
      expect(poll()).toEqual([{ kind: 'text', id: 't1', ts: 210, text: 'are you there?' }])
      await vi.advanceTimersByTimeAsync(PAGE_STEP_MS + 1000)
      expect(poll()).toEqual([{ kind: 'audio_failed', id: 'v1', ts: 200, text: expect.stringMatching(/voice download: no answer/) }])
      await vi.advanceTimersByTimeAsync(PAGE_STEP_MS + 1000)
      expect(poll()).toEqual([])
      expect(getAudio).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("joins the person's invitation and nobody else's", async () => {
    const mine = room('!inv1', 'invite', [], [], OWNER)
    const theirs = room('!inv2', 'invite', [], [], STRANGER)
    const { run, joinRoom } = page([mine, theirs])
    run(pollScript(OWNER, 0))
    await tick()
    expect(joinRoom).toHaveBeenCalledTimes(1)
    expect(joinRoom).toHaveBeenCalledWith('!inv1')
  })

  it('says when the account is signed out or has no profile yet', () => {
    const { win, run } = page([])
    ;(win.app as { user: { address: { value: string } } }).user.address.value = ''
    expect(parsePageResult<PollResult>(run(pollScript(OWNER, 0))).status).toBe('signed_out')
    expect(parsePageResult<PollResult>(page([], '/registration').run(pollScript(OWNER, 0))).status).toBe('no_profile')
  })

  it("sends with Bastyon web's own send, into the person's chat only", async () => {
    const chat = room('!chat', 'join', [ME, OWNER], [])
    const { run, sendtext } = page([room('!other', 'join', [ME, STRANGER], []), chat])
    expect(parsePageResult<{ ok: boolean }>(run(sendScript(OWNER, 'Готово: "x"', 'j1')))).toEqual({ ok: true })
    expect(sendtext).toHaveBeenCalledWith(chat, 'Готово: "x"', {})
    await tick()
    expect(parsePageResult<PollResult>(run(pollScript(OWNER, 0))).out).toContainEqual({ kind: 'sent', job: 'j1' })
    expect(parsePageResult<{ ok: boolean; error: string }>(page([]).run(sendScript(OWNER, 'x', 'j2')))).toEqual({ ok: false, error: 'no_room' })
  })
})

describe('remote answers', () => {
  it('splits a long answer at line ends', () => {
    const text = Array.from({ length: 10 }, (_, i) => `line ${i} ${'x'.repeat(40)}`).join('\n')
    const p = parts(text, 120)
    expect(p.length).toBeGreaterThan(1)
    expect(p.every((x) => x.length <= 120)).toBe(true)
    expect(p.join('\n')).toBe(text)
  })

  it('reports the end of a task with its summary', () => {
    expect(endedText({ text: 'найди шины', ru: true }, 'done', '1. Шины — 4664 ₽', undefined, 5)).toBe('Готово: «найди шины»\n\n1. Шины — 4664 ₽')
    expect(endedText({ text: 'find tyres', ru: false }, 'done', undefined, undefined, 0)).toContain('Nothing that fits')
    expect(endedText({ text: 'find tyres', ru: false }, 'failed', undefined, 'no_local_model', 0)).toBe('Failed: «find tyres»\n\nno_local_model')
  })
})
