import { create } from 'zustand'
import { useHardware } from '@/hooks/useHardware'
import { isCpuOnly } from './recommend'

/**
 * Specialists chosen with "+" for a new chat (owner 12-22): one or more, picked before the first message and
 * fixed for that chat. The first one picked leads (its instructions); the others add their libraries.
 */

type PickState = {
  ids: string[]
  toggle: (id: string) => void
  clear: () => void
}

export const usePickedSpecialists = create<PickState>((set) => ({
  ids: [],
  toggle: (id) => set((s) => ({ ids: s.ids.includes(id) ? s.ids.filter((x) => x !== id) : [...s.ids, id] })),
  clear: () => set({ ids: [] }),
}))

/** Billions of parameters, read from a model's name ("gemma-4-e4b" -> 4, "qwen3-30b-a3b" -> 30); 0 if unknown. */
export function paramsB(modelId: string): number {
  let best = 0
  for (const m of modelId.toLowerCase().matchAll(/(?:^|[^a-z0-9])e?(\d+(?:\.\d+)?)b(?![a-z])/g)) best = Math.max(best, Number(m[1]))
  return best
}

/**
 * Why several specialists at once would hurt here, or undefined when the setup copes: a small model (up to about
 * 9B) gets confused by several sets of instructions and passages, and a computer without a graphics card reads
 * the longer prompt slowly.
 */
export function multiSpecialistRisk(modelId: string | undefined): 'small_model' | 'weak_computer' | undefined {
  const b = modelId ? paramsB(modelId) : 0
  if (b > 0 && b <= 9) return 'small_model'
  if (isCpuOnly(useHardware.getState().hardwareData)) return 'weak_computer'
  return undefined
}
