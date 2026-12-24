import { describe, expect, it } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { CdpEngine } from './__tests__/cdpEngine'
import type { BrowseDeps } from './engine'
import { readIntent, type Llm } from './intent'
import { flightAnswer, searchFlights } from './recipes/kiwi'
import { searchTutors, tutorAnswer } from './recipes/tutors'
import { buyAnswer, searchShops, type BuyResult } from './recipes/shops'
import { memoryStore, RouteMemory } from './routes'
import { Trace, stepLine } from './trace'
import { BROWSE_SCENARIOS, type Outcome } from './scenarios'
import { MemoryStore } from '../agents/leads/memoryStore'
import { newRun, type Deps } from '../agents/leads/pipeline'
import { FindRunner } from '../agents/find/pipeline'
import type { Prompt } from '../agents/leads/prompts'

/**
 * The browsing scenarios, live: the request goes through the same reader (with the small local model when
 * SUITE_LLM is set) and recipes as in the app; the site window is Chromium over DevTools; the grade is by code
 * (scenarios.ts). Skipped unless BROWSE_SUITE=1.
 *   BROWSE_CDP / BROWSE_TOR as in browse.live.test.ts (from our machines: e2e/browse_chrome.sh, Tor only)
 *   SUITE_LLM=http://127.0.0.1:18081 (llama-server, -t 6 on DGX-6)   SUITE_ONLY=a-flights-dbv-tiv-milan,...
 *   SUITE_OUT=/out   BROWSE_ALLOW_DIRECT=1 only on a machine allowed to visit sites directly
 */
const on = process.env.BROWSE_SUITE === '1'
const only = (process.env.SUITE_ONLY ?? '').split(',').filter(Boolean)

function llmFrom(): Llm | undefined {
  const base = process.env.SUITE_LLM
  if (!base) return undefined
  return async (p: Prompt) => {
    const r = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        messages: [
          { role: 'system', content: p.system },
          { role: 'user', content: p.user },
        ],
        max_tokens: p.maxTokens,
        temperature: p.temperature ?? 0,
        ...(p.schema ? { response_format: { type: 'json_schema', json_schema: { name: 'answer', schema: p.schema } } } : {}),
        chat_template_kwargs: { enable_thinking: false },
      }),
    })
    const j = (await r.json()) as { choices: Array<{ message: { content: string } }> }
    return JSON.parse(j.choices[0].message.content)
  }
}

function deps(trace: Trace, engine: CdpEngine, routes: RouteMemory, interactive = true): BrowseDeps {
  return {
    engine,
    trace,
    interactive,
    routes,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
  }
}

describe.skipIf(!on)('Browsing scenarios, live', () => {
  for (const s of BROWSE_SCENARIOS.filter((x) => !only.length || only.includes(x.id))) {
    it(
      s.id,
      async () => {
        const today = new Date()
        const engine = new CdpEngine()
        const trace = new Trace()
        // one person per scenario: asked once per site ("open directly?"), the answer kept for the next checks
        const routes = new RouteMemory(memoryStore(), async () => false, undefined, process.env.BROWSE_ALLOW_DIRECT === '1' ? 'auto' : 'never')
        trace.onStep((st) => console.log(`[${s.id}] ${stepLine(st, s.lang)}`))
        const o: Outcome = { answer: '' }
        const t0 = Date.now()
        try {
          o.intent = await readIntent(s.request, today, llmFrom(), s.home)
          const i = o.intent
          if (i?.kind === 'flights') o.answer = flightAnswer((o.flights = await searchFlights(deps(trace, engine, routes), i.trip, i.lang, 2)), i.lang)
          else if (i?.kind === 'tutors') o.answer = tutorAnswer((o.tutors = await searchTutors(deps(trace, engine, routes), i.query, { top: 4 })), i.lang)
          else if (i?.kind === 'buy' && !i.days) {
            const r = await searchShops(deps(trace, engine, routes), i.query, 2)
            o.shops = [r]
            o.answer = buyAnswer(r, i.lang)
          } else if (i?.kind === 'buy') {
            // the task as the app runs it, its days back to back
            const store = new MemoryStore()
            o.shops = []
            const d: Deps = {
              llm: async () => {
                throw new Error('a buying task asks no model')
              },
              search: async () => [],
              fetch: async () => ({ title: '', content: '' }),
              engines: [],
              store,
              now: () => Date.now(),
              sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
              shops: async (q, signal, onStep) => {
                const t = new Trace()
                t.onStep((st) => (trace.add(st.kind, st.text, st.site, st.url), onStep?.(stepLine(st, i.lang))))
                // the person is at the app when the task starts (the first check), as in the app
                const r: BuyResult = await searchShops({ ...deps(t, engine, routes, o.shops!.length === 0), signal }, q, 2)
                o.shops!.push(r)
                return r
              },
            }
            const run = newRun({ description: i.query.text, hours: 0.5, maxLeads: 0, mode: 'find', watch: i.mode === 'watch' || undefined, shops: { product: i.query.product, country: i.query.country, city: i.query.city, maxPrice: i.query.maxPrice, keep: i.mode === 'keep' } }, Date.now())
            run.schedule = { at: '09:00', days: i.days, sessionHours: 0.5, done: 0, nextAt: 0 }
            await store.putRun(run)
            const runner = new FindRunner(d, run.id)
            await runner.plan()
            let last = await runner.loop(new AbortController().signal)
            for (let k = 1; k < (s.runs ?? 1) && last.status === 'scheduled'; k++) {
              await runner.startDay()
              last = await runner.loop(new AbortController().signal)
            }
            o.digests = (last.summaries ?? []).map((x) => x.text)
            o.answer = o.digests.join('\n\n')
          } else o.answer = i?.kind === 'ask' ? i.question : '(not read as a browsing request)'
        } finally {
          engine.shutdown()
        }
        const g = s.grade(o, today)
        console.log(`\n=== ${s.id}: ${g.pass ? 'PASS' : 'FAIL'} (${Math.round((Date.now() - t0) / 1000)} s)\n${g.notes.join('\n')}\n--- answer\n${o.answer}\n`)
        const out = process.env.SUITE_OUT
        if (out) {
          mkdirSync(out, { recursive: true })
          writeFileSync(`${out}/${s.id}.json`, JSON.stringify({ id: s.id, pass: g.pass, notes: g.notes, seconds: Math.round((Date.now() - t0) / 1000), answer: o.answer, steps: trace.steps }, null, 1))
        }
        if (process.env.SUITE_STRICT === '1') expect(g.pass).toBe(true)
      },
      30 * 60_000
    )
  }
})
