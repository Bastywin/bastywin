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

/**
 * A model's JSON answer; one cut off at its token limit keeps every element it finished ("entries": 11 whole ones
 * of 15) instead of failing. Why (it3 12-24): about one call in ten was cut off ("Unexpected end of JSON input")
 * and asked again at 1.5 times the length; the model's time is 80% of a run, so each retry cost a page.
 */
export function parseModelJson(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch (e) {
    const salvaged = salvage(text.slice(start))
    if (salvaged === undefined) throw e
    return salvaged
  }
}

/** The answer up to its last finished element inside an open list or object, with the open brackets closed. */
function salvage(t: string): unknown {
  const stack: string[] = []
  let inString = false
  let escaped = false
  let cut = -1
  let cutStack: string[] = []
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (inString) {
      if (escaped) escaped = false
      else if (c === '\\') escaped = true
      else if (c === '"') inString = false
      continue
    }
    if (c === '"') inString = true
    else if (c === '{' || c === '[') stack.push(c === '{' ? '}' : ']')
    else if (c === '}' || c === ']') {
      stack.pop()
      // a finished element inside a list: a safe place to end
      if (stack.length && stack[stack.length - 1] === ']') {
        cut = i + 1
        cutStack = [...stack]
      }
      if (!stack.length) return undefined
    }
  }
  if (cut < 0) return undefined
  try {
    return JSON.parse(t.slice(0, cut) + cutStack.reverse().join(''))
  } catch {
    return undefined
  }
}
