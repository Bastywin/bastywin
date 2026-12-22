import { describe, expect, it } from 'vitest'
import type { UIMessageChunk } from 'ai'
import { followupsOf, parseFollowups, replyTail, splitFollowups, stripFollowups, withReplyTail } from './followups'

async function run(pieces: string[]): Promise<{ text: string; meta: unknown[]; order: string[] }> {
  const chunks: UIMessageChunk[] = [
    { type: 'start' },
    { type: 'text-start', id: 't1' },
    ...pieces.map((delta) => ({ type: 'text-delta', id: 't1', delta }) as UIMessageChunk),
    { type: 'text-end', id: 't1' },
    { type: 'finish' },
  ]
  const src = new ReadableStream<UIMessageChunk>({
    start(c) {
      for (const ch of chunks) c.enqueue(ch)
      c.close()
    },
  })
  const out: UIMessageChunk[] = []
  const reader = splitFollowups(src).getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    out.push(value)
  }
  return {
    text: out.map((c) => (c.type === 'text-delta' ? c.delta : '')).join(''),
    meta: out.filter((c) => c.type === 'message-metadata').map((c) => (c as { messageMetadata: unknown }).messageMetadata),
    order: out.map((c) => c.type),
  }
}

describe('follow-up buttons', () => {
  it('takes the block out of a streamed answer, even when the fence comes in pieces', async () => {
    const r = await run(['Dear Anna,\n\nThanks for the call. `', '`', '`follo', 'wups\n- Make it more formal\n2. Add a subject line\n', '```'])
    expect(r.text).toBe('Dear Anna,\n\nThanks for the call.')
    expect(r.meta).toEqual([{ bastywinFollowups: ['Make it more formal', 'Add a subject line'] }])
    expect(r.order.indexOf('message-metadata')).toBeGreaterThan(r.order.indexOf('text-end'))
  })

  it('leaves an answer without a block, and other code blocks, as they are', async () => {
    const r = await run(['Use ``', '`js\nlet a = 1\n```', ' and `x`.'])
    expect(r.text).toBe('Use ```js\nlet a = 1\n``` and `x`.')
    expect(r.meta).toEqual([])
  })

  it('reads 1-3 short requests and ignores the template line', () => {
    expect(parseFollowups('```followups\n<request>\n"Сделай официальнее"\n• Напиши тему письма\nНапиши тему письма\nA\nB\n```')).toEqual([
      'Сделай официальнее',
      'Напиши тему письма',
      'A',
    ])
    expect(stripFollowups('Text\n\n```followups\nA\n```')).toBe('Text')
    expect(followupsOf({ bastywinFollowups: ['X'] }, 'whatever')).toEqual(['X'])
    expect(followupsOf(undefined, 'Old answer\n```followups\nY\n```')).toEqual(['Y'])
  })

  it('reminds the model after every question, the same way each turn (the model cache stays valid)', () => {
    const msgs = [
      { role: 'user', parts: [{ type: 'text', text: 'first' }] },
      { role: 'assistant', parts: [{ type: 'text', text: 'a' }] },
      { role: 'user', parts: [{ type: 'text', text: 'Напиши письмо' }] },
    ]
    const out = withReplyTail(msgs)
    expect(out[1]).toBe(msgs[1])
    expect((out[0].parts[1] as { text: string }).text).toContain('one version only')
    expect((out[2].parts[1] as { text: string }).text).toContain('один вариант')
    expect(msgs[2].parts).toHaveLength(1)
    expect(JSON.stringify(withReplyTail(msgs.slice(0, 1)))).toBe(JSON.stringify(out.slice(0, 1)))
    expect(replyTail('Write an email')).toContain('one version only')
  })
})

describe('a followups block without backticks (Gemma E4B on Windows, 12-22)', () => {
  const answer =
    'Boiling is a reliable treatment method.\n\nSources: Surviving Doomsday\n\nfollowups\nWhat is the recommended water storage amount?\nHow much water is safe to carry?\nWhat are the risks of clear water?'

  it('is taken off the answer and its requests become buttons', () => {
    expect(stripFollowups(answer)).toBe('Boiling is a reliable treatment method.\n\nSources: Surviving Doomsday')
    expect(followupsOf(undefined, answer)).toEqual([
      'What is the recommended water storage amount?',
      'How much water is safe to carry?',
      'What are the risks of clear water?',
    ])
    expect(followupsOf(undefined, 'Done.\n\n**Follow-ups:**\n- Shorter\n- Another tone')).toEqual(['Shorter', 'Another tone'])
  })

  it('leaves the word alone in the middle of an answer', () => {
    const text = 'followups\nare short requests.\n\nThey help you continue.\nLine three.\nLine four.\nLine five.\nLine six.'
    expect(stripFollowups(text)).toBe(text)
    expect(followupsOf(undefined, text)).toEqual([])
  })
})

