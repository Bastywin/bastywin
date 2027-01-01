import { describe, expect, it } from 'vitest'
import type { UIMessageChunk } from 'ai'
import { dropAppLabels, withoutAppLabels } from './appLabels'

async function run(pieces: string[]): Promise<{ text: string; deltas: number }> {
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
  const reader = dropAppLabels(src).getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    out.push(value)
  }
  const deltas = out.filter((c) => c.type === 'text-delta')
  return { text: deltas.map((c) => (c as { delta: string }).delta).join(''), deltas: deltas.length }
}

describe("the app's labels in a streamed answer (the app's own Translation chat)", () => {
  it('drops a label line the model wrote back, even in pieces', async () => {
    expect((await run(['TRANS', 'LATION TAR', 'GET: English\nThe meeting ', 'is postponed.'])).text).toBe('The meeting is postponed.')
    expect((await run(['**Translation Target:** English\n', 'Встреча перенесена.'])).text).toBe('Встреча перенесена.')
    expect((await run(['Hello.\n', 'STATE OF THIS CHAT (from the app): 3 leads\n', 'Bye.'])).text).toBe('Hello.\nBye.')
  })
  it('lets every other line through at once, whatever its start', async () => {
    const r = await run(['The meeting ', 'is postponed ', 'to Monday.\n', 'Translation:', ' done'])
    expect(r.text).toBe('The meeting is postponed to Monday.\nTranslation: done')
    expect(r.deltas).toBeGreaterThanOrEqual(4)
    expect((await run(['T'])).text).toBe('T')
    expect((await run(['**Итог**\n', '- один'])).text).toBe('**Итог**\n- один')
  })
  it('is the same line the phone drops', () => {
    expect(withoutAppLabels('TRANSLATION TARGET: English\nThe meeting is postponed to Monday at ten in the morning.')).toBe('The meeting is postponed to Monday at ten in the morning.')
  })
})
