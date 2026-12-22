import { describe, expect, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { MemoryStore } from '../leads/memoryStore'
import { newRun, type Deps } from '../leads/pipeline'
import type { Prompt } from '../leads/prompts'
import type { Hit } from '../leads/types'
import { FindRunner } from './pipeline'

/**
 * Live Long search task against a real local model and real search through Tor. Skipped unless FT_LIVE=1:
 *   FT_LLM=http://127.0.0.1:18080   llama-server (OpenAI API)
 *   FT_WEB=http://127.0.0.1:18099   cargo run --example bw_web -- <tor port>
 *   FT_REQ="Find a math tutor in Kazan ..." FT_MINUTES=30 FT_STOP=25 FT_JSON=/path/out.json
 */
const live = process.env.FT_LIVE === '1'

describe.skipIf(!live)('Long search live', () => {
  it(
    'finds real results for a request',
    async () => {
      const llmBase = process.env.FT_LLM ?? 'http://127.0.0.1:18080'
      const web = process.env.FT_WEB ?? 'http://127.0.0.1:18099'
      const minutes = Number(process.env.FT_MINUTES ?? 30)
      let llmCalls = 0
      let llmMs = 0
      const store = new MemoryStore()
      const deps: Deps = {
        llm: async (p: Prompt) => {
          const t0 = Date.now()
          const r = await fetch(`${llmBase}/v1/chat/completions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              messages: [
                { role: 'system', content: p.system },
                { role: 'user', content: p.user },
              ],
              max_tokens: p.maxTokens,
              temperature: p.temperature ?? 0.4,
              ...(p.schema ? { response_format: { type: 'json_schema', json_schema: { name: 'answer', schema: p.schema } } } : {}),
              chat_template_kwargs: { enable_thinking: false },
              thinking_budget_tokens: 0,
            }),
          })
          const j = (await r.json()) as { choices: Array<{ message: { content: string } }> }
          llmCalls++
          llmMs += Date.now() - t0
          const text = j.choices[0].message.content
          return p.schema ? JSON.parse(text) : text
        },
        search: async (q, engine) => {
          const r = await fetch(`${web}/search?engine=${engine}&q=${encodeURIComponent(q)}`)
          if (!r.ok) throw new Error(await r.text())
          return (await r.json()) as Hit[]
        },
        fetch: async (url) => {
          const r = await fetch(`${web}/fetch?url=${encodeURIComponent(url)}`)
          if (!r.ok) throw new Error(await r.text())
          return (await r.json()) as { title: string; content: string }
        },
        engines: (process.env.FT_ENGINES ?? 'duckduckgo,startpage,bing,exa').split(','),
        store,
        now: () => Date.now(),
        sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
      }
      const run = newRun(
        {
          description: process.env.FT_REQ ?? 'Find a math tutor in Kazan who prepares children for olympiads',
          context: process.env.FT_CONTEXT,
          hours: minutes / 60,
          maxLeads: Number(process.env.FT_STOP ?? 25),
          mode: 'find',
        },
        Date.now()
      )
      await store.putRun(run)
      const runner = new FindRunner(deps, run.id)
      const planned = await runner.plan()
      console.log('PLAN', JSON.stringify(planned.profile, null, 1))
      const timer = setInterval(async () => {
        const r = await store.getRun(run.id)
        if (process.env.FT_JSON) writeFileSync(`${process.env.FT_JSON}.partial`, JSON.stringify({ run: r, leads: await store.leads(run.id), events: store.events }))
        console.log(`[${new Date().toISOString().slice(11, 19)}] ${JSON.stringify(r?.stats)} llm ${llmCalls} calls ${Math.round(llmMs / 1000)}s`)
      }, 60_000)
      const done = await runner.loop(new AbortController().signal)
      clearInterval(timer)
      const results = (await store.leads(run.id)).sort((a, b) => b.fit - a.fit)
      console.log('DONE', done.status, done.note, JSON.stringify(done.stats))
      console.log('SUMMARY', done.summary)
      for (const e of store.events.filter((e) => e.kind === 'search')) console.log('SEARCH', e.text)
      for (const e of store.events.filter((e) => e.kind === 'info')) console.log('INFO', e.text)
      for (const l of results) {
        const facts = (l.facts ?? []).filter((f) => f.value).map((f) => `${f.label}=${f.value}`).join('; ')
        console.log(`RESULT ${l.fit} | ${l.name} | ${l.what} | ${l.location} | ${facts} | ✓${(l.meets ?? []).join(',')} ?${(l.unknown ?? []).join(',')} | ${l.url} | ${l.contacts.map((c) => `${c.type}:${c.value}`).join(' ')}`)
      }
      if (process.env.FT_JSON) writeFileSync(process.env.FT_JSON, JSON.stringify({ run: done, leads: results, events: store.events }, null, 1))
      expect(done.stats.queries).toBeGreaterThan(0)
    },
    6 * 3600_000
  )
})
