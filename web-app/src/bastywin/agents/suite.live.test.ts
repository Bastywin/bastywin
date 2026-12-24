import { describe, expect, it } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { MemoryStore } from './leads/memoryStore'
import { LeadRunner, newRun, type Deps } from './leads/pipeline'
import type { Prompt } from './leads/prompts'
import type { Hit, Run } from './leads/types'
import { parseModelJson, withJsonRetry } from './leads/llmRetry'
import { FindRunner } from './find/pipeline'
import { SCENARIOS, type Scenario } from './scenarios'
import { linksIn, readSite } from '../siteReader'
import { taskBrowse } from '../browse/taskBrowse'
import { CdpEngine } from '../browse/__tests__/cdpEngine'
import { memoryStore, RouteMemory } from '../browse/routes'
import type { BrowseDeps } from '../browse/engine'
import { MemoryDraftStore } from '../sales/draftStore'
import { DraftRunner } from '../sales/writer'
import type { Draft, DraftJob } from '../sales/types'
import type { FetchedPage } from '@janhq/tauri-plugin-websearch-api'

/**
 * The task test set, live (owner 12-22: "test this very extensively ... run it every time"): every scenario in
 * scenarios.ts runs for real with a local model (the smallest one by default) and real search through Tor, a few at
 * once, the way the app runs it; e2e/grade_suite.py then grades every result and passes or fails each scenario.
 * Skipped unless SUITE_LIVE=1:
 *   SUITE_LLM=http://127.0.0.1:18081  llama-server (OpenAI API)     SUITE_WEB=http://127.0.0.1:18099  bw_web over Tor
 *   SUITE_MINUTES=20 (per scenario; a daily task splits it over its days)   SUITE_PARALLEL=4   SUITE_ONLY=id,id
 *   SUITE_OUT=/out (one <id>.json per scenario, <id>.json.partial every minute while it runs)
 *   SUITE_BROWSE=1 (pages opened in Chromium: BROWSE_CDP=http://127.0.0.1:9222, BROWSE_TOR=socks5://..., e2e/browse_chrome.sh)
 * A scenario with `write` then has messages written to its best leads, as "write them messages" in the Sales chat
 * does (at most WRITE_MINUTES after the search), and they go into its <id>.json for the grader.
 */
const live = process.env.SUITE_LIVE === '1'
const WRITE_MINUTES = 15

/** A page through bw_web, as the app's site reader gets it (a business is written to from its own site). */
async function page(url: string): Promise<FetchedPage> {
  const r = await fetch(`${process.env.SUITE_WEB ?? 'http://127.0.0.1:18099'}/fetch?url=${encodeURIComponent(url)}`)
  if (!r.ok) throw new Error(await r.text())
  return (await r.json()) as FetchedPage
}

function depsFor(store: MemoryStore, counters: { calls: number; ms: number; errors: number }): Deps {
  const llmBase = process.env.SUITE_LLM ?? 'http://127.0.0.1:18081'
  const web = process.env.SUITE_WEB ?? 'http://127.0.0.1:18099'
  return {
    // as in the app (runtime.ts): one more try after a broken JSON answer
    llm: withJsonRetry(async (p: Prompt) => {
      const t0 = Date.now()
      try {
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
        const text = j.choices[0].message.content
        return p.schema ? parseModelJson(text) : text
      } catch (e) {
        counters.errors++
        throw e
      } finally {
        counters.calls++
        counters.ms += Date.now() - t0
      }
    }),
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
    engines: (process.env.SUITE_ENGINES ?? 'duckduckgo,startpage,bing,exa').split(','),
    store,
    now: () => Date.now(),
    sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
  }
}

/**
 * SUITE_BROWSE=1: every task opens the pages it found in Chromium (BROWSE_CDP, through BROWSE_TOR), as the app does
 * with its site windows; a site that refuses Tor opens directly only with BROWSE_ALLOW_DIRECT=1. Human checks are
 * never passed (no one is there to pass them): the site counts as blocked.
 */
function withBrowsing(deps: Deps, store: MemoryStore): Deps {
  if (process.env.SUITE_BROWSE !== '1') return deps
  const engine = new CdpEngine()
  const routes = new RouteMemory(memoryStore(), async () => false, undefined, process.env.BROWSE_ALLOW_DIRECT === '1' ? 'auto' : 'never')
  const tb = taskBrowse({
    deps: (trace, _lang, signal): BrowseDeps => ({ engine, trace, interactive: true, routes, signal, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: () => Date.now() }),
    fetch: deps.fetch,
    llm: deps.llm,
  })
  return { ...deps, browse: tb.browse, store: tb.store(store) }
}

async function runScenario(s: Scenario, minutes: number, out: string): Promise<Run> {
  const store = new MemoryStore()
  const counters = { calls: 0, ms: 0, errors: 0 }
  const deps = withBrowsing(depsFor(store, counters), store)
  const t0 = Date.now()
  let run: Run
  if (s.kind === 'leads') {
    // as "Find leads" from the chat does it: the text, and the site if the text has one
    const website = s.website ?? linksIn(s.request)[0]
    const description = (website ? s.request.replace(website, '') : s.request).replace(/\s+/g, ' ').trim()
    run = newRun({ description, website, hours: minutes / 60, maxLeads: 0 }, Date.now())
  } else {
    run = newRun(
      { description: s.request, hours: minutes / 60, maxLeads: 0, mode: 'find', ...(s.watch ? { watch: true } : {}), ...(s.alertBelow ? { alertBelow: s.alertBelow } : {}) },
      Date.now()
    )
    if (s.days) run.schedule = { at: '09:00', days: s.days, sessionHours: minutes / 60 / s.days, done: 0, nextAt: 0 }
  }
  await store.putRun(run)
  let drafts: Draft[] = []
  let writeSeconds: number | undefined
  const save = async (path: string, done?: Run) =>
    writeFileSync(
      path,
      JSON.stringify({
        scenario: s,
        minutes,
        run: done ?? (await store.getRun(run.id)),
        leads: (await store.leads(run.id)).sort((a, b) => b.fit - a.fit),
        events: store.events,
        ...(s.write ? { drafts, writeSeconds } : {}),
        llm: { ...counters, seconds: Math.round(counters.ms / 1000) },
        elapsedMin: Math.round((Date.now() - t0) / 6000) / 10,
      })
    )
  const timer = setInterval(() => {
    void save(`${out}/${s.id}.json.partial`)
    void store.getRun(run.id).then((r) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s.id} ${r?.status} ${JSON.stringify(r?.stats)} llm ${counters.calls} calls ${counters.errors} errors`))
  }, 60_000)
  let done: Run
  try {
    if (s.kind === 'leads') {
      const r = new LeadRunner(deps, run.id)
      await r.makeProfile()
      await r.start()
      done = await r.loop(new AbortController().signal)
    } else {
      const r = new FindRunner(deps, run.id)
      await r.plan()
      done = await r.loop(new AbortController().signal)
      // a daily task: the next days back to back (the clock of a real day is covered by the unit tests)
      while (done.status === 'scheduled') {
        await r.startDay()
        done = await r.loop(new AbortController().signal)
      }
    }
  } catch (e) {
    console.log(`${s.id} FAILED: ${e instanceof Error ? e.message : String(e)}`)
    done = (await store.getRun(run.id))!
  } finally {
    clearInterval(timer)
  }
  if (s.kind === 'leads' && s.write) {
    const tw = Date.now()
    drafts = await writeDrafts(s, deps, store, run.id).catch((e) => {
      console.log(`${s.id} WRITING FAILED: ${e instanceof Error ? e.message : String(e)}`)
      return []
    })
    writeSeconds = Math.round((Date.now() - tw) / 1000)
  }
  await save(`${out}/${s.id}.json`, done)
  console.log(`DONE ${s.id} ${done.status} ${done.note ?? ''} ${JSON.stringify(done.stats)}`)
  return done
}

/** The scenario's messages to the leads found, the way the Sales chat writes them (sales/writer.ts DraftRunner). */
async function writeDrafts(s: Scenario, deps: Deps, store: MemoryStore, runId: string): Promise<Draft[]> {
  const w = s.write!
  const drafts = new MemoryDraftStore()
  const job: DraftJob = {
    id: `suite-${s.id}`,
    threadId: 'suite',
    runId,
    createdAt: Date.now(),
    status: 'writing',
    card: w.card,
    settings: { channel: w.channel, count: w.count, kinds: w.kinds, ...(w.note ? { note: w.note } : {}) },
    signature: [w.card.sender, w.card.company].filter(Boolean).join('\n'),
    written: 0,
  }
  await drafts.putJob(job)
  const stop = new AbortController()
  const cap = setTimeout(() => stop.abort(), WRITE_MINUTES * 60_000)
  try {
    await new DraftRunner(
      {
        llm: deps.llm,
        store: drafts,
        run: (id) => store.getRun(id),
        leads: (id) => store.leads(id),
        readSite: (url) => readSite(url, page, { pages: 3, maxChars: 3600 }),
        now: () => Date.now(),
        sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
      },
      job.id
    ).loop(stop.signal)
  } finally {
    clearTimeout(cap)
  }
  const list = await drafts.drafts(job.id)
  console.log(`WROTE ${s.id} ${list.filter((d) => d.body).length} of ${w.count} messages`)
  return list
}

describe.skipIf(!live)('Task test set, live', () => {
  it(
    'runs every scenario for real',
    async () => {
      const minutes = Number(process.env.SUITE_MINUTES ?? 20)
      const parallel = Math.max(1, Number(process.env.SUITE_PARALLEL ?? 4))
      const out = process.env.SUITE_OUT ?? '/out'
      mkdirSync(out, { recursive: true })
      const only = (process.env.SUITE_ONLY ?? '').split(',').filter(Boolean)
      // in the order asked (the case that matters most first)
      const todo = only.length ? only.map((id) => SCENARIOS.find((s) => s.id === id)).filter((s): s is Scenario => Boolean(s)) : SCENARIOS
      console.log(`SUITE ${todo.length} scenarios · ${minutes} min each · ${parallel} at once`)
      const queue = [...todo]
      const results: Run[] = []
      await Promise.all(
        Array.from({ length: Math.min(parallel, queue.length) }, async () => {
          for (let s = queue.shift(); s; s = queue.shift()) results.push(await runScenario(s, minutes, out))
        })
      )
      expect(results).toHaveLength(todo.length)
    },
    24 * 3600_000
  )
})
