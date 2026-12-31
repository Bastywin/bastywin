import { describe, expect, it, vi } from 'vitest'
import { answerText, parseModelJson, THINK_TRIES } from './llmRetry'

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

describe('the answer, never a hidden thinking section (12-31: Gemma 4 spent all 300 tokens thinking, content empty)', () => {
  type Delta = { content?: string | null; reasoning_content?: string | null }
  const stream = (deltas: Delta[], ac?: AbortController) =>
    (async function* () {
      for (const d of deltas) {
        if (ac?.signal.aborted) throw new Error('aborted')
        yield { choices: [{ delta: d }] }
      }
    })()
  const engine = (replies: Array<Delta[] | string>) => {
    const calls: Array<{ opts: Record<string, unknown>; ac?: AbortController }> = []
    return {
      calls,
      chat: vi.fn(async (opts: Record<string, unknown>, ac?: AbortController) => {
        calls.push({ opts, ac })
        const r = replies[Math.min(calls.length - 1, replies.length - 1)]
        return typeof r === 'string' ? { choices: [{ message: { content: r } }] } : stream(r, ac)
      }),
    }
  }
  const THINK: Delta[] = [{ content: null }, { reasoning_content: 't' }, { reasoning_content: 'hought' }]
  const JSON_REPLY: Delta[] = [{ content: null }, { content: '{"title": "A",' }, { content: ' "body": "B"}' }]

  it('a try that opens a thinking section is stopped at once and asked again', async () => {
    const e = engine([THINK, THINK, JSON_REPLY])
    expect(await answerText(e, { model: 'm', max_tokens: 300 })).toBe('{"title": "A", "body": "B"}')
    expect(e.calls).toHaveLength(3)
    expect(e.calls.every((c) => c.opts.stream === true && c.opts.max_tokens === 300)).toBe(true)
    expect(e.calls[0].ac?.signal.aborted).toBe(true)
    expect(e.calls[1].ac?.signal.aborted).toBe(true)
    expect(e.calls[2].ac?.signal.aborted).toBe(false)
  })

  it('thinking every time: after the streamed tries, once more unstreamed, as before', async () => {
    const replies: Array<Delta[] | string> = [...Array(THINK_TRIES).fill(THINK), '{"title": "C", "body": "D"}']
    const e = engine(replies)
    expect(await answerText(e, { model: 'm' })).toBe('{"title": "C", "body": "D"}')
    expect(e.calls).toHaveLength(THINK_TRIES + 1)
    expect(e.calls[THINK_TRIES].opts.stream).toBe(false)
  })

  it('reasoning after the answer began does not stop it', async () => {
    const e = engine([[{ content: '{"a": 1' }, { reasoning_content: 'hmm' }, { content: '}' }]])
    expect(await answerText(e, {})).toBe('{"a": 1}')
    expect(e.calls).toHaveLength(1)
  })

  it('stopping the task stops the request', async () => {
    const outer = new AbortController()
    const e = engine([JSON_REPLY])
    const p = answerText(e, {}, outer.signal)
    outer.abort()
    await p.catch(() => undefined)
    expect(e.calls[0].ac?.signal.aborted).toBe(true)
  })
})
