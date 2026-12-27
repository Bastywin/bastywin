import { describe, it, vi } from 'vitest'
import { existsSync, unlinkSync } from 'node:fs'

/**
 * Phone control through Forta Chat, live (owner 12-27: "test Feature extensively, and the orchestrator by making
 * sure that new tasks, specialists, questions, chats can be created and also continued through audio chat and
 * text chat through Forta"). This is the app's side: remote.ts, the router, the answers, the Sales turn, the task
 * and lead-search pipelines run as they are, against the computer's real forta.chat tab and the local model; see
 * __tests__/fortaHarness.ts for what stands in for the rest of the app. The person's side is a second browser
 * signed in to the person's own Forta account, driven by a script that writes and speaks to this computer.
 * Skipped unless FORTA_LIVE=1:
 *   FORTA_OWNER=<the person's address>  FORTA_MINUTES=60 (at most; the person's script ends it with OUT/stop)
 *   FORTA_RESUME=1 (the app after a restart: settings and chats from OUT/state.json)  FORTA_DROP_THREAD=1 (and the
 *   person deleted the conversation's chat)
 */
const live = process.env.FORTA_LIVE === '1'

vi.mock('../browse/tauriEngine', async () => {
  const h = await import('./__tests__/fortaHarness')
  return { tauriEngine: () => h.tabEngine }
})
vi.mock('../agents/leads/runtime', async () => {
  const h = await import('./__tests__/fortaHarness')
  return { askModel: h.askModel, addTask: h.addTask, addRun: h.addRun, profileRun: h.profileRun, startRun: h.startRun, stopRun: h.stopRun, leadStore: h.leadStore, localModelId: h.localModelId }
})
vi.mock('../dictation', async () => {
  const h = await import('./__tests__/fortaHarness')
  return { resample: h.resample, transcribe: h.transcribe, voiceModelInstalled: async () => true }
})
vi.mock('@/hooks/useThreads', async () => ({ useThreads: (await import('./__tests__/fortaHarness')).useThreads }))
vi.mock('@/hooks/useMessages', async () => ({ useMessages: (await import('./__tests__/fortaHarness')).useMessages }))
vi.mock('@/hooks/useServiceHub', async () => ({ getServiceHub: (await import('./__tests__/fortaHarness')).getServiceHub }))
vi.mock('@/hooks/useGeneralSetting', () => ({ useGeneralSetting: { getState: () => ({ currentLanguage: 'ru', closeToTray: true }) } }))
vi.mock('@/hooks/useAppState', () => ({ useAppState: { getState: () => ({ streamingContents: {} }) } }))
vi.mock('@/lib/completion', async () => {
  const h = await import('./__tests__/fortaHarness')
  return { newUserThreadContent: h.newUserThreadContent, newAssistantThreadContent: h.newAssistantThreadContent }
})
vi.mock('@janhq/core', async (orig) => {
  const h = await import('./__tests__/fortaHarness')
  return {
    ...(await orig<Record<string, unknown>>()),
    EngineManager: { instance: () => ({ get: () => ({ chat: h.llamaChat }) }) },
    embedTexts: async () => {
      throw new Error('no embeddings in this test')
    },
  }
})
vi.mock('../translate/runtime', async () => ({ translateTurn: (await import('./__tests__/fortaHarness')).translateTurn }))
vi.mock('../retrieval', async () => ({ packContext: (await import('./__tests__/fortaHarness')).packContext, specialistIdsOfThread: () => [] }))
vi.mock('../online', () => ({ knownOffline: async () => false, webSearchActive: () => false }))
vi.mock('../sales/draftStore', async (orig) => {
  const m = await orig<typeof import('../sales/draftStore')>()
  return { ...m, IdbDraftStore: m.MemoryDraftStore }
})
vi.mock('../chat', () => ({
  LLAMACPP: 'llamacpp',
  specialistInstructions: (s: { name: Record<string, string>; description: Record<string, string> }, lang: 'en' | 'ru') =>
    `You are ${s.name[lang] ?? s.name.en}, a specialist in Bastywin: ${s.description[lang] || s.description.en}. Use the reference material when it helps; never invent facts, numbers or sources.`,
}))
vi.mock('../store', async () => {
  const { SALES } = await import('../sales/specialist')
  const { TRANSLATE } = await import('../translate/specialist')
  const SURVIVAL = {
    id: 'survival',
    name: { en: 'Survival', ru: 'Выживание' },
    description: { en: 'safe water, food, fire, shelter and first aid without help or the internet', ru: 'чистая вода, еда, огонь, укрытие и первая помощь без помощи и интернета' },
  }
  const specs = [SURVIVAL, SALES, TRANSLATE]
  return {
    useBastywin: { getState: () => ({ specialists: specs, installed: { survival: { collection: 'survival' } } }) },
    specialistById: (id: string) => specs.find((s) => s.id === id),
  }
})

describe.skipIf(!live)('Forta phone control, live', () => {
  it(
    'answers the person through Forta Chat until their script says stop',
    async () => {
      const h = await import('./__tests__/fortaHarness')
      h.installAudio()
      const resumed = process.env.FORTA_RESUME === '1' && h.loadState({ dropThread: process.env.FORTA_DROP_THREAD === '1' })
      const stop = `${h.OUT}/stop`
      if (existsSync(stop)) unlinkSync(stop)
      const r = await import('./remote')
      await r.setRemoteService('forta')
      if (!resumed) r.enableRemote(process.env.FORTA_OWNER ?? '')
      h.log('app.started', { resumed, remote: r.loadRemote() })
      let last = ''
      r.useRemote.subscribe((st) => {
        const now = JSON.stringify({ status: st.status, room: st.room, error: st.error })
        if (now !== last) h.log('remote.state', { status: st.status, room: st.room, me: st.me, error: st.error, handled: st.handled })
        last = now
      })
      // as at the app's start: remote.ts's own timer polls the chat
      r.resumeRemote()
      const end = Date.now() + Number(process.env.FORTA_MINUTES ?? 60) * 60_000
      while (Date.now() < end && !existsSync(stop)) await new Promise((res) => setTimeout(res, 2000))
      h.saveState()
      h.log('app.stopped', { remote: r.loadRemote() })
    },
    Number(process.env.FORTA_MINUTES ?? 60) * 60_000 + 120_000
  )
})
