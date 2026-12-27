import { useModelProvider } from '@/hooks/useModelProvider'
import { FOLLOWUPS_RULE, ONE_VERSION } from './followups'
import { providerHasRemoteApiKeys } from '@/lib/provider-api-keys'
import { getProviderTitle } from '@/lib/utils'
import { useThreads } from '@/hooks/useThreads'
import { getServiceHub } from '@/hooks/useServiceHub'
import { EMBED_MODEL_ID } from './config'
import { isTranslationModel } from './modelKinds'
import { pick } from './lang'
import { useBastywin } from './store'
import type { Lang, Specialist } from './types'

export const LLAMACPP = 'llamacpp'
export { isTranslationModel }

/** Installed local chat models (embedding and translation-only models excluded). */
export function installedChatModels(): Model[] {
  const p = useModelProvider.getState().getProviderByName(LLAMACPP)
  return (p?.models ?? []).filter((m) => !m.embedding && m.id !== EMBED_MODEL_ID && !isTranslationModel(m.id))
}

/** The best installed translation model (the person downloaded it for this), if any. */
export function installedTranslationModel(): { id: string; name: string } | undefined {
  const p = useModelProvider.getState().getProviderByName(LLAMACPP)
  const ids = new Set((p?.models ?? []).map((m) => m.id))
  const list = useBastywin.getState().catalog?.translation ?? []
  const hit = [...list].sort((a, b) => b.rank - a.rank).find((m) => ids.has(m.id))
  if (hit) return { id: hit.id, name: hit.name }
  const other = (p?.models ?? []).find((m) => /^translategemma/i.test(m.id))
  return other ? { id: other.id, name: other.name || other.id } : undefined
}

export function isInstalled(modelId: string): boolean {
  const p = useModelProvider.getState().getProviderByName(LLAMACPP)
  return Boolean(p?.models?.some((m) => m.id === modelId))
}

/**
 * A model a specialist can answer with: an installed local model, or a model of a provider the user added
 * with their own API key (Settings > Model Providers). Local models stay the default; an online one is used
 * only when chosen explicitly.
 */
export type ChatChoice = { key: string; id: string; provider: string; name: string; local: boolean; providerTitle: string }

/** How a choice is stored in `modelFor`: a bare id for local models (as before), provider::id otherwise. */
export const choiceKey = (provider: string, id: string) => (provider === LLAMACPP ? id : `${provider}::${id}`)

export function availableChatModels(): ChatChoice[] {
  const out: ChatChoice[] = installedChatModels().map((m) => ({
    key: m.id, id: m.id, provider: LLAMACPP, name: m.name || m.id, local: true, providerTitle: '',
  }))
  for (const p of useModelProvider.getState().providers) {
    if (!p.active || p.provider === LLAMACPP || p.provider === 'mlx' || !providerHasRemoteApiKeys(p)) continue
    for (const m of p.models ?? []) {
      if (m.embedding) continue
      out.push({
        key: choiceKey(p.provider, m.id), id: m.id, provider: p.provider,
        name: m.displayName || m.name || m.id, local: false, providerTitle: getProviderTitle(p),
      })
    }
  }
  return out
}

/** The model a specialist uses: its own choice, else the global Bastywin default, else the best installed local one. */
export function modelForSpecialist(specId: string): ChatChoice | undefined {
  const st = useBastywin.getState()
  const chosen = st.modelFor[specId] || st.modelFor['*']
  const all = availableChatModels()
  const hit = chosen ? all.find((c) => c.key === chosen) : undefined
  if (hit) return hit
  const ranks = new Map((st.catalog?.models ?? []).map((m) => [m.id, m.rank]))
  return all.filter((c) => c.local).sort((a, b) => (ranks.get(b.id) ?? 0) - (ranks.get(a.id) ?? 0))[0]
}

/** The search model must be installed before a pack can be queried. Downloads it from our server once. */
export async function ensureEmbedder(): Promise<void> {
  if (isInstalled(EMBED_MODEL_ID)) return
  const emb = useBastywin.getState().catalog?.embedding
  if (!emb) throw new Error('Model list not loaded yet; connect to the internet once')
  await getServiceHub().models().pullModel(EMBED_MODEL_ID, emb.url, emb.sha256, emb.size)
}

/**
 * Short answers by default (owner, 12-21): on a laptop the model writes ~6 words a second, so a 1,200-token
 * answer took 3-4 minutes. About 100-150 words since 12-21 (weak laptops), the most useful first; more only when asked ("More detail").
 */
// 100-150 words (owner 12-21: speed on weak laptops; writing is about half the wait). "More detail" gives the long answer.
export const ANSWER_LENGTH = {
  en: 'Keep the answer short: about 100-150 words, the most useful steps first, no introduction. Give more detail only when the person asks for it.',
  ru: 'Отвечай кратко: примерно 100–150 слов, самое полезное — сначала, без вступления. Подробнее — только если человек попросит.',
}

/** What the "More detail" button sends under a short specialist answer. */
export const MORE_DETAIL = { en: 'Tell me more detail.', ru: 'Расскажи подробнее.' }

/** A specialist's instructions as its chats get them (also used by the Bastyon chat's router). */
export function specialistInstructions(spec: Specialist, lang: Lang, local: boolean): string {
  const base = pick(spec.system_prompt, lang)
  // the Sales specialist works on the web (its lead search), so it never says it is offline
  const offline = local && spec.pack !== null
  const ru =
    'Отвечай на языке вопроса. ' + ONE_VERSION.ru + ' ' + ANSWER_LENGTH.ru +
    (offline ? ' Ты работаешь полностью офлайн на компьютере пользователя.' : '')
  const en =
    'Answer in the language of the question. ' + ONE_VERSION.en + ' ' + ANSWER_LENGTH.en +
    (offline ? " You run fully offline on the user's computer." : '')
  const tail = lang === 'ru' ? ru : en
  return [base, tail, FOLLOWUPS_RULE[lang === 'ru' ? 'ru' : 'en']].filter(Boolean).join('\n\n')
}

/** Creates a chat bound to the specialist (its instructions + model; the pack is added per message). */
export async function startSpecialistChat(spec: Specialist, lang: Lang): Promise<string> {
  const choice = modelForSpecialist(spec.id)
  if (!choice) throw new Error('no_model')
  const name = pick(spec.name, lang)
  const assistant: Assistant = {
    id: `bastywin-${spec.id}`,
    name,
    avatar: '',
    created_at: Math.floor(Date.now() / 1000),
    description: pick(spec.description, lang),
    instructions: specialistInstructions(spec, lang, choice.local),
    parameters: {},
  }
  const threads = useThreads.getState()
  const thread = await threads.createThread({ id: choice.id, provider: choice.provider }, name, assistant)
  const metadata = { ...(thread.metadata ?? {}), bastywin: { specialistId: spec.id, specialistIds: [spec.id] } }
  threads.updateThread(thread.id, { metadata })
  return thread.id
}

/**
 * The assistant for a chat with one or more specialists picked with "+": the first one leads (its full
 * instructions); each other one adds its library, named so the model knows where the passages come from.
 */
export function assistantForSpecialists(specs: Specialist[], lang: Lang, local: boolean): Assistant {
  const [lead, ...more] = specs
  const extra = more.map((s) =>
    lang === 'ru'
      ? `Ты также можешь опираться на знания специалиста «${pick(s.name, lang)}»: ${pick(s.description, lang)} Если в вопросе есть его материалы, используй их.`
      : `You can also draw on the "${pick(s.name, lang)}" specialist: ${pick(s.description, lang)} When the question comes with its material, use it.`
  )
  return {
    id: `bastywin-${specs.map((s) => s.id).join('+')}`,
    name: specs.map((s) => pick(s.name, lang)).join(' + '),
    avatar: '',
    created_at: Math.floor(Date.now() / 1000),
    description: pick(lead.description, lang),
    instructions: [specialistInstructions(lead, lang, local), ...extra].join('\n\n'),
    parameters: {},
  }
}

/** Marks a new chat with the specialists picked for it (fixed from now on). */
export function setThreadSpecialists(threadId: string, ids: string[]) {
  const threads = useThreads.getState()
  const thread = threads.threads[threadId]
  if (!thread || !ids.length) return
  const meta = (thread.metadata ?? {}) as Record<string, unknown> & { bastywin?: Record<string, unknown> }
  threads.updateThread(threadId, {
    metadata: { ...meta, bastywin: { ...(meta.bastywin ?? {}), specialistId: ids[0], specialistIds: ids } },
  })
}

export function threadsOfSpecialist(specId: string): Thread[] {
  return Object.values(useThreads.getState().threads)
    .filter((t) => (t.metadata as { bastywin?: { specialistId?: string } } | undefined)?.bastywin?.specialistId === specId)
    .sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0))
}
