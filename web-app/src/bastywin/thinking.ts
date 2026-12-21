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
  // Owner 12-21: Gemma "writes thoughts instead of answering" in a normal chat on a laptop with a graphics chip.
  // Off by default everywhere now; the person can still turn thinking on for a model.
  void specialistIdOfThread(threadId)
  void isCpuOnly(useHardware.getState().hardwareData)
  return 'off'
}

/**
 * The instruction a normal (non-specialist) chat gets, so a small local model answers instead of talking about
 * its answer (owner 12-21: a marketing letter request got a page about "how to frame the letter"). Specialist
 * chats have their own short-answer rule in their instructions.
 */
export function bastywinGeneralInstruction(threadId?: string): string {
  if (specialistIdOfThread(threadId)) return ''
  return (
    'Answer in the language of the question. Give the person exactly what they asked for, right away: if they ask ' +
    'for a text (a letter, a post, a message), write that text itself, with no introduction, no plan and no ' +
    'explanation of your approach. Keep answers short (about 150 words; a requested text about 200-250 words) ' +
    'unless the person asks for more.'
  )
}
