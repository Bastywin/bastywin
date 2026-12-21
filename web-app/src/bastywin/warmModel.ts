import { useModelProvider } from '@/hooks/useModelProvider'
import { getServiceHub } from '@/hooks/useServiceHub'
import { LLAMACPP, modelForSpecialist } from './chat'
import { useBastywin } from './store'

/**
 * Loads the model a chat will use into memory before the first question, so asking right after a download (or
 * right after starting the app) does not sit on "Loading model". Triggers: the app starts with a model installed,
 * a model download finishes, the default model changes, or a specialist page opens.
 *
 * Only when no local model is loaded yet: it never replaces a model the person is already using. The engine
 * merges a question asked meanwhile into this same load (one load per model at a time), so memory is not doubled.
 */

const SETTLE_MS = 3000
let timer: ReturnType<typeof setTimeout> | undefined
let lastWarmed: string | undefined

type Engine = { getLoadedModels(): Promise<string[]> }

async function loadedLocalModels(): Promise<string[]> {
  const { EngineManager } = await import('@janhq/core')
  const engine = EngineManager.instance().get(LLAMACPP) as Engine | undefined
  return engine ? await engine.getLoadedModels() : []
}

/** Loads the specialist's model (or the default one) now, if nothing local is loaded. */
export async function warmModel(specId = '*'): Promise<string | undefined> {
  const choice = modelForSpecialist(specId)
  if (!choice?.local) return undefined
  const provider = useModelProvider.getState().getProviderByName(LLAMACPP)
  if (!provider) return undefined
  if ((await loadedLocalModels()).length > 0) return undefined
  lastWarmed = choice.id
  try {
    await getServiceHub().models().startModel(provider, choice.id)
    return choice.id
  } catch (e) {
    lastWarmed = undefined
    console.warn('[bastywin] could not load the model ahead of time', e)
    return undefined
  }
}

function schedule() {
  clearTimeout(timer)
  timer = setTimeout(() => {
    const choice = modelForSpecialist('*')
    if (choice?.local && choice.id !== lastWarmed) void warmModel()
  }, SETTLE_MS)
}

/** Starts watching for the moments above; returns a function that stops it. */
export function startModelWarmup(): () => void {
  schedule()
  const offModels = useModelProvider.subscribe((s, prev) => {
    const ids = (p: typeof s) => (p.getProviderByName(LLAMACPP)?.models ?? []).map((m) => m.id).join(',')
    if (ids(s) !== ids(prev)) schedule() // a download finished or a model was removed
  })
  const offChoice = useBastywin.subscribe((s, prev) => {
    if (s.modelFor !== prev.modelFor || s.catalog !== prev.catalog) schedule()
  })
  return () => {
    clearTimeout(timer)
    offModels()
    offChoice()
  }
}

/** For tests. */
export function _resetWarmup() {
  clearTimeout(timer)
  lastWarmed = undefined
}
