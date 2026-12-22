import type { Prompt } from './prompts'

/**
 * Small local models now and then give a cut-off or broken JSON answer (the task test set saw it in the first
 * minutes); one more try, with more room and a steadier hand, saves the step instead of losing that page.
 */
export function withJsonRetry<T extends (p: Prompt) => Promise<unknown>>(llm: T): (p: Prompt) => Promise<unknown> {
  return async (p: Prompt) => {
    try {
      return await llm(p)
    } catch (e) {
      if (!p.schema || !(e instanceof SyntaxError)) throw e
      return llm({ ...p, maxTokens: Math.round((p.maxTokens ?? 800) * 1.5), temperature: 0.2 })
    }
  }
}
