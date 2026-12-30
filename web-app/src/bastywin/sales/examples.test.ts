import { describe, expect, it } from 'vitest'
import type { Lead } from '../agents/leads/types'
import type { Prompt } from '../agents/leads/prompts'
import type { DraftJob, Specialist } from '../types'
import { copiedFrom, exampleLang, exampleQuery, pickExamples } from './examples'
import { SALES_ID, withBuiltIns } from './specialist'
import { writeOne } from './writer'

const EX_EN_EMAIL = `[E-mail: dental lab (English)]
E-mail · English · to a business
Sender: Dental lab making crowns and aligners. A clinic cut remakes by a third.
Recipient: Bright Smile Dental, Leeds; Dr Ann Cole, owner.
They wrote (their website, news page): We are adding a second chair for implant work from June.
Opening detail: a second chair for implant work from June

Subject: Your June implant chair
Hi Ann,
I read that you are adding a second chair for implant work from June and so on.
Would a sample crown be useful?

Why it works: it opens on their own news.`

const hit = (text: string, file_id: string, score: number) => ({ text, file_id, score })

describe('the Sales writing library', () => {
  it('picks whole examples of the same channel and language, best first, one per file', () => {
    const hits = [
      hit(EX_EN_EMAIL.replace('E-mail · English', 'Group post · English'), 'f1', 0.9),
      hit(EX_EN_EMAIL, 'f2', 0.7),
      hit(EX_EN_EMAIL, 'f2', 0.69),
      hit(EX_EN_EMAIL.replace('E-mail · English · to a business', 'Письмо · Русский · компании'), 'f3', 0.95),
      hit(EX_EN_EMAIL, 'f4', 0.5),
      hit(EX_EN_EMAIL, 'f5', 0.4),
    ]
    const picked = pickExamples(hits, 'email', 'English')
    expect(picked).toHaveLength(2)
    expect(picked[0].startsWith('E-mail · English')).toBe(true)
    expect(picked[0]).not.toContain('[E-mail: dental lab')
    expect(pickExamples(hits, 'email', 'Russian')[0].startsWith('Письмо · Русский')).toBe(true)
    // German learns from the English half
    expect(exampleLang('German')).toBe('en')
  })

  it('notices a sentence copied from an example, not a few shared words', () => {
    expect(copiedFrom('I read that you are adding a second chair for implant work next year.', [EX_EN_EMAIL])).toBe(true)
    expect(copiedFrom('Would a sample be useful for your team this spring?', [EX_EN_EMAIL])).toBe(false)
  })

  it('shows the model the examples before this lead\'s facts, and has a copied sentence rewritten', async () => {
    const lead: Lead = {
      key: 'k', runId: 'r1', kind: 'business', name: 'Rougarou', what: 'Cajun restaurant', location: 'Denver', fit: 80,
      why: '', url: 'https://www.lerougarou.com/', people: [], sources: [], query: 'q', foundAt: 1,
      contacts: [{ type: 'email', value: 'lou@lerougarou.com', source: 'x', confidence: 'page' }],
      excerpt: 'We are opening a second dining room on Larimer Street this spring and hiring 12 servers.',
    }
    const job: DraftJob = {
      id: 'j', threadId: 't', runId: 'r1', createdAt: 0, status: 'writing', card: { description: 'work uniforms for restaurants' },
      settings: { channel: 'auto', count: 0, kinds: [] }, signature: '', written: 0,
    }
    const prompts: Prompt[] = []
    let asked = ''
    const good = 'I read that you are opening a second dining room on Larimer Street this spring. New teams often start in ' +
      'mismatched aprons, which guests notice. We make work uniforms for Denver kitchens, in small runs. Would two sample aprons help?'
    const llm = async (p: Prompt) => {
      prompts.push(p)
      // the first answer lifts a sentence from the example; the rewrite is its own
      return prompts.length === 1
        ? { subject: 'Your new dining room', title: '', body: `${good} I read that you are adding a second chair for implant work from June.`, hook: 'second dining room on Larimer Street' }
        : { subject: 'Your new dining room', title: '', body: good, hook: 'second dining room on Larimer Street' }
    }
    const d = await writeOne(
      { llm, now: () => 1, examples: async (q) => ((asked = q), [hit(EX_EN_EMAIL, 'f1', 0.8)]) },
      job, undefined, lead
    )
    expect(asked).toBe(exampleQuery(lead, 'email', 'English', 'work uniforms for restaurants'))
    expect(prompts[0].user.indexOf('EXAMPLES OF GOOD MESSAGES')).toBeLessThan(prompts[0].user.indexOf('ABOUT THE SENDER'))
    expect(prompts[0].user).toContain('Your June implant chair')
    expect(prompts[1].user).toMatch(/copies sentences from an example/)
    expect((d?.problems ?? []).some((x) => /copies/.test(x))).toBe(false)
  })

  it('a rewrite cut off mid-answer keeps the draft already written (12-30 phone run 11: «@prm301» lost)', async () => {
    const lead: Lead = {
      key: 'k', runId: 'r1', kind: 'business', name: 'Rougarou', what: 'Cajun restaurant', location: 'Denver', fit: 80,
      why: '', url: 'https://www.lerougarou.com/', people: [], sources: [], query: 'q', foundAt: 1,
      contacts: [{ type: 'email', value: 'lou@lerougarou.com', source: 'x', confidence: 'page' }],
      excerpt: 'We are opening a second dining room on Larimer Street this spring and hiring 12 servers.',
    }
    const job: DraftJob = {
      id: 'j', threadId: 't', runId: 'r1', createdAt: 0, status: 'writing', card: { description: 'work uniforms for restaurants' },
      settings: { channel: 'auto', count: 0, kinds: [] }, signature: '', written: 0,
    }
    let calls = 0
    // the first letter has no question at the end (a problem); each rewrite breaks off: JSON cut off
    const llm = async () => {
      calls++
      if (calls > 1) throw new SyntaxError('JSON Parse error: Unexpected EOF')
      return { subject: 'Your new dining room', title: '', body: 'I read that you are opening a second dining room on Larimer Street this spring. We make work uniforms for Denver kitchens.', hook: 'second dining room' }
    }
    const d = await writeOne({ llm, now: () => 1 }, job, undefined, lead)
    expect(calls).toBe(3)
    expect(d?.body).toContain('second dining room on Larimer Street')
    const stopped = new AbortController()
    stopped.abort()
    calls = 0
    await expect(writeOne({ llm, now: () => 1 }, job, undefined, lead, stopped.signal)).rejects.toThrow()
  })

  it('writes without examples when the library is not downloaded', async () => {
    const llm = async (p: Prompt) => ({ subject: 's', title: '', body: p.user.includes('EXAMPLES') ? 'x' : 'ok?', hook: '' })
    const job = { id: 'j', runId: 'r', card: { description: 'x' }, settings: { channel: 'auto', count: 0, kinds: [] } } as unknown as DraftJob
    const lead = { key: 'k', kind: 'business', name: 'n', what: 'w', url: 'u', contacts: [], people: [], excerpt: '' } as unknown as Lead
    const d = await writeOne({ llm, now: () => 1 }, job, undefined, lead)
    expect(d?.body.startsWith('ok?')).toBe(true)
  })

  it('keeps the built-in instructions and takes only the library from our server', () => {
    const pack = { version: 1, url: 'https://ai.bastyon.mobi/x.bwpack', url_alt: null, size: 1, sha256: 'a', chunks: 1, embedding_model: 'bge-m3', built_at: 1 }
    const server: Specialist = { id: SALES_ID, icon: 'x', name: { en: 'S', ru: 'S' }, description: { en: '', ru: '' }, system_prompt: { en: 'server', ru: 'server' }, pack }
    const sales = withBuiltIns([server]).find((s) => s.id === SALES_ID)!
    expect(sales.pack).toEqual(pack)
    expect(sales.system_prompt.en).not.toBe('server')
    expect(withBuiltIns([]).find((s) => s.id === SALES_ID)!.pack).toBeNull()
  })
})
