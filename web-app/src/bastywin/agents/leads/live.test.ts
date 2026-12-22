import { describe, expect, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { leadsCsv } from './csv'
import { MemoryStore } from './memoryStore'
import { LeadRunner, newRun, type Deps } from './pipeline'
import type { Prompt } from './prompts'
import type { Hit } from './types'

/**
 * Live run against a real local model and real search through Tor. Skipped unless LF_LIVE=1:
 *   LF_LLM=http://127.0.0.1:18080   llama-server (OpenAI API)
 *   LF_WEB=http://127.0.0.1:18099   cargo run --example bw_web -- <tor port>
 *   LF_MINUTES=20 LF_DESC="..." LF_AREA="..." LF_OUT=/path/leads.csv
 */
const live = process.env.LF_LIVE === '1'

describe.skipIf(!live)('Lead Finder live', () => {
  it(
    'finds real leads',
    async () => {
      const llmBase = process.env.LF_LLM ?? 'http://127.0.0.1:18080'
      const web = process.env.LF_WEB ?? 'http://127.0.0.1:18099'
      const minutes = Number(process.env.LF_MINUTES ?? 20)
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
              response_format: { type: 'json_schema', json_schema: { name: 'answer', schema: p.schema } },
              chat_template_kwargs: { enable_thinking: false },
              thinking_budget_tokens: 0,
            }),
          })
          const j = (await r.json()) as { choices: Array<{ message: { content: string } }> }
          llmCalls++
          llmMs += Date.now() - t0
          return JSON.parse(j.choices[0].message.content)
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
        engines: (process.env.LF_ENGINES ?? 'duckduckgo,startpage,bing').split(','),
        store,
        now: () => Date.now(),
        sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
      }
      const run = newRun(
        {
          description: process.env.LF_DESC ?? 'We install solar panels and home batteries for private houses.',
          area: process.env.LF_AREA ?? 'Austin, Texas',
          examples: process.env.LF_EXAMPLES,
          website: process.env.LF_SITE,
          hours: minutes / 60,
          maxLeads: Number(process.env.LF_MAX ?? 0),
        },
        Date.now()
      )
      await store.putRun(run)
      const runner = new LeadRunner(deps, run.id)
      const profiled = await runner.makeProfile()
      console.log('PROFILE', JSON.stringify(profiled.profile, null, 1))
      await runner.start()
      const timer = setInterval(async () => {
        const r = await store.getRun(run.id)
        if (process.env.LF_JSON) writeFileSync(`${process.env.LF_JSON}.partial`, JSON.stringify({ run: r, leads: await store.leads(run.id), events: store.events }))
        console.log(`[${new Date().toISOString().slice(11, 19)}] ${JSON.stringify(r?.stats)} llm ${llmCalls} calls ${Math.round(llmMs / 1000)}s`)
      }, 60_000)
      const done = await runner.loop(new AbortController().signal)
      clearInterval(timer)
      const leads = await store.leads(run.id)
      console.log('DONE', done.status, done.note, JSON.stringify(done.stats))
      for (const e of store.events.filter((e) => e.kind === 'search')) console.log('SEARCH', e.text)
      for (const e of store.events.filter((e) => e.kind === 'error').slice(0, 15)) console.log('ERROR', e.text)
      for (const e of store.events.filter((e) => e.kind === 'info')) console.log('INFO', e.text)
      for (const l of leads.sort((a, b) => b.fit - a.fit)) {
        console.log(`LEAD ${l.fit} | ${l.name} | ${l.kind} | ${l.location} | ${l.url} | ${l.contacts.map((c) => `${c.type}:${c.value}`).join(' ')}`)
      }
      if (process.env.LF_OUT) writeFileSync(process.env.LF_OUT, leadsCsv(leads))
      // everything for a side-by-side comparison: the run (profile, stats), every lead, every search and step
      if (process.env.LF_JSON) writeFileSync(process.env.LF_JSON, JSON.stringify({ run: done, leads, events: store.events }, null, 1))
      expect(done.stats.queries).toBeGreaterThan(0)
    },
    6 * 3600_000
  )
})
