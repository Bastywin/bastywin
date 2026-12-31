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

/** A request's own stop, which the task's stop also pulls. */
function linkedAbort(signal?: AbortSignal) {
  const ac = new AbortController()
  const stop = () => ac.abort()
  if (signal?.aborted) ac.abort()
  else signal?.addEventListener('abort', stop, { once: true })
  return { ac, done: () => signal?.removeEventListener('abort', stop) }
}

type AnswerChunk = { choices?: Array<{ delta?: { content?: string | null; reasoning_content?: string | null } }> }
type AnswerEngine = { chat(opts: Record<string, unknown>, ac?: AbortController): Promise<unknown> }

/** Streamed starts a model may spend opening a thinking section before the request goes once more, unstreamed. */
export const THINK_TRIES = 6

/**
 * The model's answer text, never a hidden thinking section. Gemma 4 on the app's llama.cpp (b12359) opens one in about
 * half of the structured calls, whatever `enable_thinking: false` and the zero thinking budget say, and spends every
 * token in it: the content comes back empty, "JSON Parse error: Unexpected EOF" (12-31, the writer's tip prompt on the
 * app's own engine: 2 of 3, 3 of 3 and 3 of 4 times all 300 tokens thinking; phone runs 11, 13 and 21 lost a group's
 * post that way). Neither `reasoning_format: none`, `reasoning_budget_tokens: 0` nor banning the `<|channel>` token
 * stopped it: the model spells the tag in plain pieces. Streamed, a thinking start shows in the first token: that try
 * is stopped and the request sent again (its prompt is cached: about a second each on a CPU), up to THINK_TRIES times;
 * then once more unstreamed, as before.
 */
export async function answerText(engine: AnswerEngine, body: Record<string, unknown>, signal?: AbortSignal, tries = THINK_TRIES): Promise<string> {
  const linked = () => linkedAbort(signal)
  for (let i = 0; i < tries; i++) {
    const { ac, done } = linked()
    let thinking = false
    let content = ''
    try {
      const stream = (await engine.chat({ ...body, stream: true }, ac)) as AsyncIterable<AnswerChunk>
      for await (const chunk of stream) {
        const d = chunk.choices?.[0]?.delta
        if (d?.reasoning_content && !content.trim()) {
          thinking = true
          ac.abort()
          break
        }
        content += d?.content ?? ''
      }
    } finally {
      done()
    }
    if (!thinking) return content
  }
  const { ac, done } = linked()
  try {
    const res = (await engine.chat({ ...body, stream: false }, ac)) as { choices?: Array<{ message?: { content?: string | null } }> }
    return res.choices?.[0]?.message?.content ?? ''
  } finally {
    done()
  }
}

type CompleteEngine = { complete?(opts: Record<string, unknown>, ac?: AbortController): Promise<{ text: string; tokens?: number }> }

/** Gemma 4 (not TranslateGemma, whose own format runner.ts writes): the default local model. */
export const isGemma4 = (model: string) => /(?<!translate)gemma-?4(?=[-_.\s]|$)/i.test(model)

// the model's turn tags inside a page or a user's text would end its turn there
const noTurnTags = (t: string) => t.replace(/<\|?(?:turn|channel|think)\|?>/g, '').trim()

/** Gemma 4's chat template, thinking off (no `<|think|>`): what the engine's /apply-template gives for these two turns. */
export function gemma4Prompt(system: string, user: string): string {
  return `<|turn>system\n${noTurnTags(system)}<turn|>\n<|turn>user\n${noTurnTags(user)}<turn|>\n<|turn>model\n`
}

/**
 * A JSON answer from Gemma 4, the form binding from its first token: asked as a plain completion in the model's own
 * turn format, so no thinking section can start. Why (12-31): through the chat endpoint the app's llama.cpp (b12359)
 * lets the model think before the form begins, and Gemma 4 does so in about half of the calls whatever
 * `enable_thinking: false` says: phone run 22 lost the «ПОДСЛУШАНО ПЕРМЬ» post after 6 stopped tries and 300 + 600
 * tokens of thinking. On the same engine and prompt: chat 2 of 4 failed (22 s each), completion 8 of 8 whole JSON
 * (5-6 s each). Writing an empty thinking section as the answer's start did not help: the model then thought in plain
 * text, and the engine refuses that start together with a form. Undefined when the engine has no plain completion.
 */
export async function formAnswer(
  engine: CompleteEngine,
  q: { model: string; system: string; user: string; schema: unknown; maxTokens?: number; temperature: number },
  signal?: AbortSignal
): Promise<string | undefined> {
  if (typeof engine.complete !== 'function') return undefined
  const { ac, done } = linkedAbort(signal)
  try {
    const r = await engine.complete(
      { model: q.model, prompt: gemma4Prompt(q.system, q.user), max_tokens: q.maxTokens, temperature: q.temperature, json_schema: q.schema },
      ac
    )
    return r.text
  } finally {
    done()
  }
}
