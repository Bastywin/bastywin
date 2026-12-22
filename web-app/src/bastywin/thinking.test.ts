import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ cpu: true, spec: undefined as string | undefined }))
vi.mock('@/hooks/useHardware', () => ({ useHardware: { getState: () => ({ hardwareData: {} }) } }))
vi.mock('./recommend', () => ({ isCpuOnly: () => h.cpu }))
vi.mock('./retrieval', () => ({ specialistIdOfThread: () => h.spec }))

import { bastywinReasoning } from './thinking'

describe('hidden reasoning default', () => {
  beforeEach(() => {
    h.cpu = true
    h.spec = undefined
  })

  it('is off on a computer without a graphics card when left on auto', () => {
    expect(bastywinReasoning('auto', 't1')).toBe('off')
    expect(bastywinReasoning(undefined, 't1')).toBe('off')
  })

  it('is off in a specialist chat even with a graphics card', () => {
    h.cpu = false
    h.spec = 'survival'
    expect(bastywinReasoning('auto', 't1')).toBe('off')
  })

  it('turns thinking off by default for a plain chat on a graphics card too (owner 12-21)', () => {
    h.cpu = false
    expect(bastywinReasoning('auto', 't1')).toBe('off')
    expect(bastywinReasoning(undefined, 't1')).toBe('off')
  })

  it("always follows the person's explicit choice", () => {
    h.spec = 'survival'
    expect(bastywinReasoning('on', 't1')).toBe('on')
    h.cpu = false
    h.spec = undefined
    expect(bastywinReasoning('off', 't1')).toBe('off')
  })
})

describe('instruction for a normal chat', () => {
  it('asks for one version of the text, short, with follow-ups, and leaves specialist chats alone', async () => {
    const { bastywinGeneralInstruction } = await import('./thinking')
    h.spec = undefined
    expect(bastywinGeneralInstruction('t1')).toMatch(/exactly ONE version/)
    expect(bastywinGeneralInstruction('t1')).toContain('```followups')
    h.spec = 'survival'
    expect(bastywinGeneralInstruction('t1')).toBe('')
  })
})
