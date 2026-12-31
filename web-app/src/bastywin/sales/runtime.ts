import { create } from 'zustand'
import { durationOf } from '../remote/commands'
import { foregroundBusy } from '../foreground'
import { useAppState } from '@/hooks/useAppState'
import { useThreads } from '@/hooks/useThreads'
import { addRun, askModel, leadStore, profileRun, startRun } from '../agents/leads/runtime'
import type { Run } from '../agents/leads/types'
import { specialistIdsOfThread } from '../retrieval'
import { IdbDraftStore } from './draftStore'
import { linksIn, readSite } from '../siteReader'
import { actionPrompt, asAction, asDetails, detailsPrompt, ruleAction, settingsPrompt, type ChatLine } from './router'
import { SALES_ID } from './specialist'
import type { DraftJob, SalesCard } from './types'
import { DraftRunner } from './writer'
import { taskBrowse, type TaskBrowse } from '../browse/taskBrowse'
import { readPage } from '../pageRead'
import { knownOffline } from '../online'
import { embedTexts } from '@janhq/core'
import { searchCollection } from '@janhq/tauri-plugin-vector-db-api'
import { useBastywin } from '../store'
import type { LibraryHit } from './examples'

/**
 * The Sales specialist inside the chat: decides what a message asks for (model, not keywords), starts the lead
 * search or the message writing in the background, and answers with a short line plus a card that fills live.
 * The chat stays usable; both jobs pause while the person is chatting (they share the local model) and continue
 * after a restart.
 */

export const draftStore = new IdbDraftStore()

type SalesMeta = { card?: SalesCard; runIds?: string[]; jobIds?: string[] }

type DraftsState = { jobs: Record<string, DraftJob>; active?: string; tick: number }
export const useDrafts = create<DraftsState>(() => ({ jobs: {}, tick: 0 }))

let draftController: AbortController | null = null
let draftTimer: ReturnType<typeof setInterval> | undefined

async function refreshDrafts() {
  const jobs = await draftStore.allJobs()
  useDrafts.setState((s) => ({ jobs: Object.fromEntries(jobs.map((j) => [j.id, j])), tick: s.tick + 1 }))
}

/** Loads the drafts jobs from storage (a chat card asks when its job is not loaded yet). */
export const loadDrafts = () => refreshDrafts()

export function isSalesThread(threadId?: string): boolean {
  return specialistIdsOfThread(threadId).includes(SALES_ID)
}

function salesMeta(threadId: string): SalesMeta {
  const meta = useThreads.getState().threads[threadId]?.metadata as { bastywin?: { sales?: SalesMeta } } | undefined
  return meta?.bastywin?.sales ?? {}
}

function setSalesMeta(threadId: string, patch: SalesMeta) {
  const threads = useThreads.getState()
  const thread = threads.threads[threadId]
  if (!thread) return
  const meta = (thread.metadata ?? {}) as Record<string, unknown> & { bastywin?: Record<string, unknown> }
  const bw = meta.bastywin ?? {}
  const sales = { ...((bw.sales as SalesMeta) ?? {}), ...patch }
  threads.updateThread(threadId, { metadata: { ...meta, bastywin: { ...bw, sales } } })
}

/** The newest lead search started from this chat. */
export async function latestRunOf(threadId: string): Promise<Run | undefined> {
  const ids = salesMeta(threadId).runIds ?? []
  for (let i = ids.length - 1; i >= 0; i--) {
    const run = await leadStore.getRun(ids[i])
    if (run) return run
  }
  return undefined
}

/** One or two lines about this chat's lead search and messages: the router and the answers both read it. */
export async function salesState(threadId: string): Promise<string> {
  const run = await latestRunOf(threadId)
  if (!run) return 'No lead search has been started in this chat yet.'
  const leads = await leadStore.leads(run.id)
  const n = (k: string) => leads.filter((l) => l.kind === k).length
  const parts = [
    `A lead search in this chat is ${run.status} with ${leads.length} leads so far ` +
      `(${n('business')} businesses, ${n('person')} people, ${n('group')} groups).`,
  ]
  const jobIds = salesMeta(threadId).jobIds ?? []
  if (jobIds.length) {
    const job = await draftStore.getJob(jobIds[jobIds.length - 1])
    if (job) parts.push(`Messages written to leads: ${job.written} (${job.status}).`)
  }
  return parts.join(' ')
}

const REPLY = {
  find: {
    en: 'Starting the lead search. First I work out who buys from you: check the profile in the card and press Start (you can change anything). Leads then appear in the card as they are found, and you can keep chatting here.',
    ru: 'Запускаю поиск клиентов. Сначала определю, кто у вас покупает: проверьте профиль в карточке и нажмите «Начать» (можно что угодно поправить). Клиенты будут появляться в карточке по мере поиска, а здесь можно продолжать разговор.',
  },
  write: {
    en: 'Writing one message per lead, each built on what that lead wrote. They appear in the card as they are ready, best leads first. Put your signature in once at the top of the card. Nothing is sent: copy a message, or export them all.',
    ru: 'Пишу по одному сообщению каждому клиенту — на основе того, что он сам написал. Они появляются в карточке по мере готовности, начиная с лучших клиентов. Один раз впишите подпись вверху карточки. Ничего не отправляется: скопируйте сообщение или выгрузите все.',
  },
  noLeads: {
    en: 'There are no leads in this chat yet. Tell me what you sell and to whom, then write "find leads", and I will write the messages once leads come in.',
    ru: 'В этом чате пока нет найденных клиентов. Расскажите, что и кому вы продаёте, затем напишите «найди клиентов» — и я напишу сообщения, когда они появятся.',
  },
  offline: {
    en: 'There is no internet connection right now, so the search cannot look yet: it starts by itself when the connection is back. Meanwhile we can work out who your best buyers are, and I can draft messages to any business you name.',
    ru: 'Сейчас нет подключения к интернету, поэтому поиск пока не может искать: он начнётся сам, когда связь появится. А пока можно определить, кто ваши лучшие покупатели, и я могу написать сообщение любой компании, которую вы назовёте.',
  },
  noBusiness: {
    en: 'Before I search, tell me what you sell and to whom (and where your buyers should be).',
    ru: 'Прежде чем искать, расскажите, что и кому вы продаёте (и где должны быть покупатели).',
  },
}

const ru = (text: string) => /[А-Яа-яЁё]/.test(text)

function card(kind: 'leads' | 'drafts', id: string): string {
  return `\n\n\`\`\`bastywin-${kind}\n${id}\n\`\`\``
}

/**
 * Handles a Sales chat message that asks for a job. Returns the reply to show (a short line and a card), or
 * undefined when the message is for the chat model to answer.
 */
export async function salesTurn(threadId: string, lines: ChatLine[], modelId?: string): Promise<string | undefined> {
  const last = [...lines].reverse().find((l) => l.role === 'user')?.text ?? ''
  const lang = ru(last) ? 'ru' : 'en'
  const state = await salesState(threadId)
  // a plain request to write to the leads found is that, by code (the model once read it as a question to answer)
  const { action, request } = ruleAction(last) ?? asAction(await askModel(actionPrompt(lines, state), modelId))
  if (action === 'answer') return undefined
  // "write an e-mail to this business: rioja.com" is one message, written in the answer from their site (the chat
  // reads the link), not a job for the search's leads
  if (action === 'write_messages' && linksIn(last).length) return undefined
  // messages to leads need found leads; without them "write an e-mail to a dental clinic in Denver" is one message
  // the chat writes in its answer (12-23 offline test: it got "there are no leads in this chat yet")
  if (action === 'write_messages') {
    const found = await latestRunOf(threadId)
    if (!found || !(await leadStore.leads(found.id)).length) return undefined
  }
  const meta = salesMeta(threadId)
  const known = meta.card ?? { description: '' }
  const facts = await askModel(detailsPrompt(lines, known), modelId)
  const settings = action === 'write_messages' ? await askModel(settingsPrompt(last || request), modelId) : undefined
  const details = asDetails(facts, known, settings, last || request, lines.filter((l) => l.role === 'user').map((l) => l.text).join('\n'))
  setSalesMeta(threadId, { card: details.card })

  if (action === 'find_leads') {
    // a link alone is enough ("find buyers for this: rixtrema.net"): the profile step reads the site and works out
    // what is sold and to whom
    const website = details.card.website || linksIn(last)[0]
    if (!details.card.description.trim() && !website) return REPLY.noBusiness[lang]
    const brief = {
      description: [details.card.description, details.card.difference ? `Different: ${details.card.difference}` : ''].filter(Boolean).join('\n'),
      website,
      examples: details.card.examples,
      area: details.card.area,
      exclude: details.card.exclude,
      // the time the message says, read by code first: the model gave whole hours only, so «Ищи пятнадцать минут»
      // from the phone became a day's search that kept a ticket search waiting all that time (12-30 phone test)
      hours: durationOf(last).hours ?? (details.hours || 24),
      maxLeads: details.leads || 0,
    }
    // the card shows the run at once ("working out who buys"); the profile fills in when the model is done
    const run = await addRun(brief, { threadId, model: modelId })
    void profileRun(run.id)
    setSalesMeta(threadId, { runIds: [...(salesMeta(threadId).runIds ?? []), run.id] })
    // 12-23 offline test: the card appeared and nothing said the search could not look; the run waits for the web
    const offline = await knownOffline().catch(() => false)
    return (offline ? REPLY.offline[lang] : REPLY.find[lang]) + card('leads', run.id)
  }

  const run = await latestRunOf(threadId)
  if (!run) return REPLY.noLeads[lang]
  const sig = details.card.signature || [details.card.sender, details.card.company].filter(Boolean).join('\n')
  const job: DraftJob = {
    id: `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    threadId,
    runId: run.id,
    createdAt: Date.now(),
    status: 'writing',
    card: details.card,
    settings: details.write,
    signature: sig,
    written: 0,
  }
  await draftStore.putJob(job)
  setSalesMeta(threadId, { jobIds: [...(salesMeta(threadId).jobIds ?? []), job.id] })
  void startDrafts(job.id, modelId)
  return REPLY.write[lang] + card('drafts', job.id)
}

/** The Sales writing library, when it is downloaded: passages close to the query (the writer picks whole examples). */
async function searchWritingLibrary(query: string): Promise<LibraryHit[]> {
  const installed = useBastywin.getState().installed[SALES_ID]
  if (!installed) return []
  const [vector] = await embedTexts([query])
  return searchCollection(installed.collection, vector, 30, 0.2, 'linear')
}

let windows: TaskBrowse | undefined
/** The site windows the writer reads leads' sites in (only the page itself: no contacts or reviews pages). */
function siteWindows(): TaskBrowse {
  if (!windows) {
    const present = () => typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus()
    windows = taskBrowse({
      deps: async (trace, lang, signal) => (await import('../browse/app')).appDeps(trace, lang, signal, present()),
      fetch: async (u) => {
        const p = await readPage(u)
        return { title: p.title ?? '', content: p.content ?? '' }
      },
      defaults: { contacts: false, reviews: false },
    }).browse
  }
  return windows
}

/** Starts (or continues) writing a drafts job; one job writes at a time. */
export async function startDrafts(jobId: string, modelId?: string): Promise<void> {
  const job = await draftStore.getJob(jobId)
  if (!job) return
  if (job.status === 'paused' || job.status === 'stopped' || job.status === 'done') {
    await draftStore.putJob({ ...job, status: 'writing' })
  }
  draftController?.abort()
  const ac = new AbortController()
  draftController = ac
  useDrafts.setState({ active: jobId })
  clearInterval(draftTimer)
  draftTimer = setInterval(() => void refreshDrafts(), 3000)
  await refreshDrafts()
  const run = await leadStore.getRun(job.runId)
  const runner = new DraftRunner(
    {
      llm: (p, signal) => askModel(p, modelId ?? run?.model, signal),
      store: draftStore,
      run: (id) => leadStore.getRun(id),
      leads: (id) => leadStore.leads(id),
      // each business lead's own site, opened in hidden site windows through Tor as a person sees it (plain text
      // when no window opens it; a site that asks for a human check is skipped), before its message (cached a week)
      readSite: (url) => readSite(url, (u) => siteWindows().open(u).then((p) => ({ url: p.url ?? u, title: p.title, content: p.content, truncated: false, links: p.links ?? [] })), { pages: 3, maxChars: 3600 }),
      examples: searchWritingLibrary,
      now: () => Date.now(),
      sleep: (ms, signal) =>
        new Promise((resolve) => {
          const t = setTimeout(resolve, ms)
          signal?.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true })
        }),
      busy: () => {
        const s = useAppState.getState()
        return Boolean(s.streamingContent) || Object.keys(s.streamingContents ?? {}).length > 0 || foregroundBusy()
      },
    },
    jobId
  )
  try {
    await runner.loop(ac.signal)
  } catch (e) {
    const j = await draftStore.getJob(jobId)
    if (j) await draftStore.putJob({ ...j, status: 'failed', note: String(e instanceof Error ? e.message : e) })
  } finally {
    if (draftController === ac) {
      draftController = null
      clearInterval(draftTimer)
      useDrafts.setState({ active: undefined })
    }
    await refreshDrafts()
  }
}

async function setDraftStatus(jobId: string, status: DraftJob['status']) {
  const job = await draftStore.getJob(jobId)
  if (!job) return
  await draftStore.putJob({ ...job, status })
  if (useDrafts.getState().active === jobId) draftController?.abort()
  await refreshDrafts()
}

export const pauseDrafts = (jobId: string) => setDraftStatus(jobId, 'paused')
export const stopDrafts = (jobId: string) => setDraftStatus(jobId, 'stopped')

export async function setDraftSignature(jobId: string, signature: string) {
  const job = await draftStore.getJob(jobId)
  if (!job) return
  await draftStore.putJob({ ...job, signature })
  await refreshDrafts()
}

/** At app start: continues a drafts job that was writing when the app closed. */
export async function resumeDrafts(): Promise<void> {
  await refreshDrafts()
  const working = Object.values(useDrafts.getState().jobs).find((j) => j.status === 'writing' || j.status === 'waiting')
  if (working && !useDrafts.getState().active) void startDrafts(working.id)
}

/** Starts the lead search shown in a card (after the person checked the profile). */
export { startRun }
