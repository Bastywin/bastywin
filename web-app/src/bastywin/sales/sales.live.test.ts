import { describe, expect, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { MemoryStore } from '../agents/leads/memoryStore'
import { LeadRunner, newRun, type Deps } from '../agents/leads/pipeline'
import type { Prompt } from '../agents/leads/prompts'
import type { Hit } from '../agents/leads/types'
import { MemoryDraftStore } from './draftStore'
import { draftRows } from './exports'
import { actionPrompt, asAction, asDetails, detailsPrompt, settingsPrompt, type ChatLine } from './router'
import type { DraftJob } from './types'
import { DraftRunner, withSignature } from './writer'
import { toCsv } from './xlsx'
import type { FetchedPage } from '@janhq/tauri-plugin-websearch-api'
import { FOLLOWUPS_RULE, ONE_VERSION, followupsOf, stripFollowups, withReplyTail } from '../followups'
import { readSite, withLinkedPages } from '../siteReader'
import { SALES } from './specialist'

/**
 * The Sales specialist against a real local model (and real private search for the lead part). Skipped unless
 * LF_LIVE=1. LF_LLM = llama-server, LF_WEB = bw_web helper, LF_MINUTES = lead search minutes (0 = router only),
 * LF_DESC / LF_AREA / LF_EXAMPLES, LF_WRITE = how many messages, LF_OUT = CSV of the messages.
 */
const live = process.env.LF_LIVE === '1'
const llmBase = process.env.LF_LLM ?? 'http://127.0.0.1:18080'
const web = process.env.LF_WEB ?? 'http://127.0.0.1:18099'

let calls = 0
async function llm(p: Prompt): Promise<unknown> {
  calls++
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
  return JSON.parse(j.choices[0].message.content)
}

async function page(url: string): Promise<FetchedPage> {
  const r = await fetch(`${web}/fetch?url=${encodeURIComponent(url)}`)
  if (!r.ok) throw new Error(await r.text())
  return (await r.json()) as FetchedPage
}

/** A plain chat answer (no schema), as the chat gets it. */
async function chat(system: string, messages: Array<{ role: string; parts: Array<{ type: string; text?: string }> }>): Promise<string> {
  const r = await fetch(`${llmBase}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      messages: [
        { role: 'system', content: system },
        ...messages.map((m) => ({ role: m.role, content: m.parts.map((p) => p.text ?? '').join('') })),
      ],
      max_tokens: 900,
      temperature: 0.7,
      chat_template_kwargs: { enable_thinking: false },
    }),
  })
  const j = (await r.json()) as { choices: Array<{ message: { content: string } }> }
  return j.choices[0].message.content
}

describe.skipIf(!live)('Sales specialist live', () => {
  it('writes one e-mail from a linked website, with follow-up buttons', async () => {
    const ask = process.env.LF_ASK
    if (!ask) return
    const general = ['Answer in the language of the question. ' + ONE_VERSION.en, 'Keep answers short (about 150 words; a requested text about 100-160 words) unless the person asks for more.', FOLLOWUPS_RULE.en].join(' ')
    const sales = `${SALES.system_prompt.en}\n\nAnswer in the language of the question. ${ONE_VERSION.en}\n\n${FOLLOWUPS_RULE.en}`
    const t0 = Date.now()
    const msgs = await withLinkedPages([{ role: 'user', parts: [{ type: 'text', text: ask }] }], { canRead: true, read: page })
    const block = (msgs[0].parts[1] as { text?: string } | undefined)?.text ?? ''
    console.log(`READ in ${Math.round((Date.now() - t0) / 1000)} s, ${block.length} chars:\n${block.slice(0, 1500)}\n`)
    for (const [name, system] of [['PLAIN CHAT', general], ['SALES CHAT', sales]] as const) {
      const t1 = Date.now()
      const answer = await chat(system, withReplyTail(msgs))
      console.log(`=== ${name} (${Math.round((Date.now() - t1) / 1000)} s, ${stripFollowups(answer).split(/\s+/).length} words)\n${stripFollowups(answer)}\nBUTTONS: More detail | ${followupsOf(undefined, answer).join(' | ')}\nRAW END: ${JSON.stringify(answer.slice(-260))}\n`)
    }
    expect(block.length).toBeGreaterThan(200)
  }, 600_000)

  it('routes chat turns to the right action, in English and Russian', async () => {
    const cases: Array<[ChatLine[], string]> = [
      [[{ role: 'user', text: 'Hi! I make work uniforms (aprons, chef jackets, polos) for restaurants and hotels in Denver.' }], 'answer'],
      [[{ role: 'user', text: 'I make work uniforms for restaurants in Denver.' }, { role: 'assistant', text: 'Thanks! Who are your best clients now?' }, { role: 'user', text: 'Find me leads please' }], 'find_leads'],
      [[{ role: 'user', text: 'I make uniforms.' }, { role: 'assistant', text: 'Got it. Shall I start a lead search?' }, { role: 'user', text: 'yes go ahead' }], 'find_leads'],
      [[{ role: 'user', text: 'Which kinds of buyers should I call first, hotels or restaurants?' }], 'answer'],
      [[{ role: 'assistant', text: 'Starting.\n```bastywin-leads\nabc123\n```' }, { role: 'user', text: 'great, now write emails to the top 10' }], 'write_messages'],
      [[{ role: 'user', text: 'Мы шьём униформу для ресторанов в Москве. Найди клиентов.' }], 'find_leads'],
      [[{ role: 'assistant', text: 'Поиск идёт.\n```bastywin-leads\nabc123\n```' }, { role: 'user', text: 'напиши им сообщения' }], 'write_messages'],
      [[{ role: 'user', text: 'спасибо, отлично' }], 'answer'],
      [[{ role: 'user', text: 'How should I follow up if a restaurant does not answer my email?' }], 'answer'],
      [[{ role: 'user', text: 'Also find groups where restaurant owners hang out so I can post there' }], 'find_leads'],
    ]
    let right = 0
    for (const [lines, want] of cases) {
      const t0 = Date.now()
      const got = asAction(await llm(actionPrompt(lines, 'A lead search in this chat is running with 12 leads so far.'))).action
      const ok = got === want
      if (ok) right++
      console.log(`ROUTE ${ok ? 'ok ' : 'BAD'} ${want} -> ${got} (${Date.now() - t0} ms) | ${lines[lines.length - 1].text}`)
    }
    const details = asDetails(
      await llm(
        detailsPrompt(
          [
            { role: 'user', text: 'I am Anna from Mile High Workwear. We make aprons, chef jackets and polos for restaurants and hotels in Denver, from $18 per apron.' },
            { role: 'assistant', text: 'Who are your best clients and what makes you different?' },
            { role: 'user', text: 'Our best clients are Rioja and Tavernetta. We deliver small runs in 10 days, embroidered. Leave out other uniform companies. Find leads for 8 hours, I want them to book a fitting.' },
          ],
          { description: '' }
        )
      ),
      { description: '' }
    )
    console.log('DETAILS', JSON.stringify(details))
    for (const req of ['great, now write emails to the top 10', 'write posts for the groups only, keep them short', 'напиши им сообщения', 'write to all of them in Spanish, mention our free fitting', 'напиши им по-испански, коротко']) {
      console.log('SETTINGS', req, '->', JSON.stringify(asDetails({}, { description: 'x' }, await llm(settingsPrompt(req)), req).write))
    }
    expect(right).toBeGreaterThanOrEqual(8)
  }, 600_000)

  it('finds leads and writes a message to each', async () => {
    const minutes = Number(process.env.LF_MINUTES ?? 0)
    if (!minutes) return
    const store = new MemoryStore()
    const deps: Deps = {
      llm,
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
    const desc = process.env.LF_DESC ?? 'We make work uniforms (aprons, chef jackets, polos) for restaurants and hotels. Small embroidered runs in 10 days.'
    const run = newRun({ description: desc, area: process.env.LF_AREA ?? 'Denver, Colorado', examples: process.env.LF_EXAMPLES, hours: minutes / 60, maxLeads: 0 }, Date.now())
    await store.putRun(run)
    const runner = new LeadRunner(deps, run.id)
    const profiled = await runner.makeProfile()
    console.log('PROFILE', JSON.stringify(profiled.profile))
    await runner.start()
    const done = await runner.loop(new AbortController().signal)
    const leads = await store.leads(run.id)
    console.log('SEARCH DONE', JSON.stringify(done.stats), 'kinds', JSON.stringify(leads.reduce((m, l) => ({ ...m, [l.kind]: (m[l.kind] ?? 0) + 1 }), {} as Record<string, number>)))
    for (const l of leads.sort((a, b) => b.fit - a.fit)) console.log(`LEAD ${l.fit} | ${l.kind} | ${l.name} | ${l.url} | excerpt ${l.excerpt?.length ?? 0} | ${l.members ?? ''}`)

    const drafts = new MemoryDraftStore()
    const job: DraftJob = {
      id: 'live',
      threadId: 't',
      runId: run.id,
      createdAt: Date.now(),
      status: 'writing',
      card: {
        description: desc,
        difference: process.env.LF_DIFF ?? 'small embroidered runs delivered in 10 days; we match what your team already wears',
        sender: process.env.LF_SENDER ?? 'Anna',
        company: process.env.LF_COMPANY ?? 'Mile High Workwear',
        goal: process.env.LF_GOAL ?? 'book a free fitting',
      },
      settings: { channel: 'auto', count: Number(process.env.LF_WRITE ?? 8), kinds: [] },
      signature: `${process.env.LF_SENDER ?? 'Anna'}\n${process.env.LF_COMPANY ?? 'Mile High Workwear'}`,
      written: 0,
    }
    await drafts.putJob(job)
    const t0 = Date.now()
    const c0 = calls
    await new DraftRunner(
      {
        llm,
        store: drafts,
        run: (id) => store.getRun(id),
        leads: (id) => store.leads(id),
        readSite: process.env.LF_NO_SITE ? undefined : (url) => readSite(url, page, { pages: 3, maxChars: 3600 }),
        now: () => Date.now(),
        sleep: async () => undefined,
      },
      job.id
    ).loop(new AbortController().signal)
    const list = await drafts.drafts(job.id)
    console.log(`WROTE ${list.filter((d) => d.body).length} messages in ${Math.round((Date.now() - t0) / 1000)} s, ${calls - c0} model calls`)
    for (const d of list) {
      console.log(`\n=== ${d.channel.toUpperCase()} to ${d.leadName} (${d.leadKind}) ${d.to}\nlanguage: ${d.language}  hook: ${d.hook}${d.problems ? `\nCHECK: ${d.problems.join('; ')}` : ''}\n${d.subject ? `SUBJECT: ${d.subject}\n` : ''}${withSignature(d.body, job.signature)}`)
    }
    if (process.env.LF_OUT) writeFileSync(process.env.LF_OUT, toCsv(draftRows(list, job, leads)))
    expect(list.length).toBeGreaterThan(0)
  }, 6 * 3600_000)
})
