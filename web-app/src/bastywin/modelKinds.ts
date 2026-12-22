import { useBastywin } from './store'

/**
 * A translation-only model (TranslateGemma): its chat template takes nothing but a text to translate, so it can
 * never answer a chat. The Translation specialist uses it for videos and recordings; chat pickers hide it.
 */
export function isTranslationModel(id: string): boolean {
  return /^translategemma/i.test(id) || Boolean(useBastywin.getState().catalog?.translation?.some((m) => m.id === id))
}
