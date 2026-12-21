import { useHardware } from '@/hooks/useHardware'
import { isCpuOnly } from './recommend'
import { specialistIdOfThread } from './retrieval'

export type Reasoning = 'auto' | 'on' | 'off' | undefined

/**
 * Hidden reasoning ("thinking") when a model's setting is left on auto: off in specialist chats and on
 * computers without a graphics card, otherwise llama.cpp's own default.
 *
 * Measured 12-21 on the 4-core test PC (0.1.3 e2e, Gemma 4 E4B): 812 tokens generated for a 136-word answer
 * and 1,280 for a 200-word Russian one -- 600-800 hidden tokens, 75-105 s of waiting before an answer the
 * library already grounds. An explicit on or off chosen by the person always wins.
 */
export function bastywinReasoning(chosen: Reasoning, threadId?: string): Reasoning {
  if (chosen === 'on' || chosen === 'off') return chosen
  if (specialistIdOfThread(threadId)) return 'off'
  if (isCpuOnly(useHardware.getState().hardwareData)) return 'off'
  return chosen
}
