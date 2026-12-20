import { useModelProvider } from '@/hooks/useModelProvider'
import { useThreads } from '@/hooks/useThreads'
import { getServiceHub } from '@/hooks/useServiceHub'
import { EMBED_MODEL_ID } from './config'
import { pick } from './lang'
import { useBastywin } from './store'
import type { Lang, Specialist } from './types'

export const LLAMACPP = 'llamacpp'

/** Installed local chat models (embedding models excluded). */
export function installedChatModels(): Model[] {
  const p = useModelProvider.getState().getProviderByName(LLAMACPP)
  return (p?.models ?? []).filter((m) => !m.embedding && m.id !== EMBED_MODEL_ID)
}

export function isInstalled(modelId: string): boolean {
  const p = useModelProvider.getState().getProviderByName(LLAMACPP)
  return Boolean(p?.models?.some((m) => m.id === modelId))
}

/** The model a specialist uses: its own choice, else the global Bastywin default, else the best installed. */
export function modelForSpecialist(specId: string): string | undefined {
  const st = useBastywin.getState()
  const chosen = st.modelFor[specId] || st.modelFor['*']
  const installed = installedChatModels()
  if (chosen && installed.some((m) => m.id === chosen)) return chosen
  const ranks = new Map((st.catalog?.models ?? []).map((m) => [m.id, m.rank]))
  return [...installed].sort((a, b) => (ranks.get(b.id) ?? 0) - (ranks.get(a.id) ?? 0))[0]?.id
}

/** The search model must be installed before a pack can be queried. Downloads it from our server once. */
export async function ensureEmbedder(): Promise<void> {
  if (isInstalled(EMBED_MODEL_ID)) return
  const emb = useBastywin.getState().catalog?.embedding
  if (!emb) throw new Error('Model list not loaded yet; connect to the internet once')
  await getServiceHub().models().pullModel(EMBED_MODEL_ID, emb.url, emb.sha256, emb.size)
}

function instructions(spec: Specialist, lang: Lang): string {
  const base = pick(spec.system_prompt, lang)
  const tail =
    lang === 'ru'
      ? 'Отвечай на языке вопроса. Ты работаешь полностью офлайн на компьютере пользователя.'
      : 'Answer in the language of the question. You run fully offline on the user\'s computer.'
  return [base, tail].filter(Boolean).join('\n\n')
}

/** Creates a chat bound to the specialist (its instructions + model; the pack is added per message). */
export async function startSpecialistChat(spec: Specialist, lang: Lang): Promise<string> {
  const modelId = modelForSpecialist(spec.id)
  if (!modelId) throw new Error('no_model')
  const name = pick(spec.name, lang)
  const assistant: Assistant = {
    id: `bastywin-${spec.id}`,
    name,
    avatar: '',
    created_at: Math.floor(Date.now() / 1000),
    description: pick(spec.description, lang),
    instructions: instructions(spec, lang),
    parameters: {},
  }
  const threads = useThreads.getState()
  const thread = await threads.createThread({ id: modelId, provider: LLAMACPP }, name, assistant)
  const metadata = { ...(thread.metadata ?? {}), bastywin: { specialistId: spec.id } }
  threads.updateThread(thread.id, { metadata })
  return thread.id
}

export function threadsOfSpecialist(specId: string): Thread[] {
  return Object.values(useThreads.getState().threads)
    .filter((t) => (t.metadata as { bastywin?: { specialistId?: string } } | undefined)?.bastywin?.specialistId === specId)
    .sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0))
}
