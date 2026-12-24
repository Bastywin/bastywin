import { describe, expect, it } from 'vitest'
import { MemoryStore } from '../agents/leads/memoryStore'
import { newRun } from '../agents/leads/pipeline'
import type { Prompt } from '../agents/leads/prompts'
import type { Lead } from '../agents/leads/types'
import { askedWriting, writeTaskMessages } from './taskMessages'

describe('messages a task asks for', () => {
  it('knows when messages or posts are asked for, and how many', () => {
    expect(askedWriting('найди 4 потенциальных клиента для моей студии и напиши каждому сообщение')).toEqual({ kind: 'message', count: 4 })
    expect(askedWriting('Найди клиентов и напиши им')).toEqual({ kind: 'message' })
    expect(askedWriting('составь пять писем владельцам студий йоги')).toEqual({ kind: 'email', count: 5 })
    expect(askedWriting('find yoga groups and write 3 posts for them')).toEqual({ kind: 'post', count: 3 })
    expect(askedWriting('Find 6 piano teachers and draft a message to each')).toEqual({ kind: 'message', count: 6 })
    expect(askedWriting('найди настройщика пианино в Брно')).toBeUndefined()
    expect(askedWriting('напиши, сколько стоит настройка')).toBeUndefined()
  })

  it('writes the asked number, best opened pages first, each from that page', async () => {
    const store = new MemoryStore()
    const run = newRun({ description: 'У меня студия звукозаписи. Найди клиентов и напиши 2 сообщения', hours: 0.5, maxLeads: 0 }, 0)
    await store.putRun(run)
    const mk = (key: string, fit: number, evidence: Lead['evidence']): Lead => ({
      key,
      runId: run.id,
      kind: 'business',
      name: key,
      what: 'школа музыки',
      location: 'Брно',
      fit,
      why: '',
      url: `https://${key}/`,
      contacts: [{ type: 'email', value: `info@${key}`, source: `https://${key}/`, confidence: 'page' }],
      people: [],
      sources: [`https://${key}/`],
      query: 'q',
      foundAt: 0,
      evidence,
      excerpt: `${key} snippet`,
    })
    for (const l of [mk('snippet.example', 90, 'snippet'), mk('opened.example', 70, 'page'), mk('second.example', 60, 'page')]) await store.putLead(l)
    const seen: string[] = []
    const llm = async (p: Prompt) => {
      const page = /THEIR TEXT \(([^)]*)\):\n([^\n]*)/.exec(p.user)
      seen.push(page?.[2] ?? '')
      return {
        subject: 'запись для учеников',
        title: '',
        body: `Добрый день. Прочитал на вашей странице про отчётные концерты учеников. Мы записываем такие концерты в студии и сводим запись за неделю, ученикам остаётся память, родителям файл. Если вам это интересно, могу рассказать, как это проходит у других школ. Удобно ли созвониться на этой неделе?`,
        hook: 'отчётные концерты учеников',
      }
    }
    const pages: Record<string, string> = { 'https://opened.example/': 'opened.example: отчётные концерты учеников каждый май', 'https://second.example/': 'second.example: отчётные концерты учеников и летний лагерь' }
    const lines: string[] = []
    const n = await writeTaskMessages({ llm, now: () => 0, page: (u) => pages[u] }, run, store, askedWriting(run.brief.description)!, (l) => lines.push(l))
    expect(n).toBe(2)
    const leads = await store.leads(run.id)
    expect(leads.filter((l) => l.message).map((l) => l.key).sort()).toEqual(['opened.example', 'second.example'])
    expect(seen.every((s) => s.includes('отчётные концерты'))).toBe(true)
    const m = leads.find((l) => l.key === 'opened.example')!.message!
    expect(m).toMatchObject({ channel: 'email', to: 'info@opened.example', hook: 'отчётные концерты учеников' })
    expect(m.body).not.toContain('{{signature}}')
    expect(lines.at(-1)).toBe('messages written: 2 of 2 asked')
  })

  it('a purchase or service search writes an inquiry from the page, in the person\'s language', async () => {
    const store = new MemoryStore()
    const run = newRun({ description: 'найди 1 настройщика пианино в Брно и напиши ему, свободен ли он 27 декабря', hours: 0.5, maxLeads: 0, mode: 'find' }, 0)
    await store.putRun(run)
    await store.putLead({ key: 'tuning.example', runId: run.id, kind: 'business', name: 'Камертон', what: 'настройка пианино', location: 'Брно', fit: 80, why: '', url: 'https://tuning.example/', contacts: [{ type: 'phone', value: '+420601234567', source: 'x', confidence: 'page' }], people: [], sources: [], query: 'q', foundAt: 0, evidence: 'page' })
    const prompts: Prompt[] = []
    const llm = async (p: Prompt) => {
      prompts.push(p)
      return { subject: 'настройка 27 декабря', body: 'Здравствуйте. На вашей странице написано, что мастер выезжает на дом в день обращения, а настройка пианино стоит 60 €. Свободен ли мастер 27 декабря в Брно, и сколько будет стоить настройка старого пианино?', hook: 'выезд мастера на дом в день обращения' }
    }
    await writeTaskMessages({ llm, now: () => 0, page: () => 'Выезд мастера на дом в день обращения. Настройка пианино — 60 €' }, run, store, askedWriting(run.brief.description)!, () => undefined)
    expect(prompts[0].system).toContain('Write in Russian')
    expect(prompts[0].user).toContain('THE REQUEST: найди 1 настройщика')
    expect(prompts[0].user).toContain('Выезд мастера на дом')
    const lead = (await store.leads(run.id))[0]
    expect(lead.message).toMatchObject({ channel: 'message', to: '+420601234567' })
  })
})
