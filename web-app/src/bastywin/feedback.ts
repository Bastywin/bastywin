import { create } from 'zustand'
import { api } from './api'

/**
 * The feedback form (owner 12-27: "a visible feedback form where people can leave feedback ... once in a while I'll
 * ask you to summarize it"). Owner RULE 12-23, users' data private: what is sent is exactly what the person typed,
 * the kind they chose, the app version and the interface language. Never a chat, a search, a file or the account.
 */
export type FeedbackKind = 'idea' | 'problem' | 'praise' | 'other'
export const FEEDBACK_KINDS: FeedbackKind[] = ['idea', 'problem', 'praise', 'other']
export const FEEDBACK_MAX = 4000

/** The whole message that leaves the computer: nothing else is added anywhere. */
export function feedbackBody(text: string, kind: FeedbackKind, version: string, lang: string) {
  return { text: text.trim().slice(0, FEEDBACK_MAX), kind, version: version.slice(0, 20), lang: lang.slice(0, 8) }
}

export async function appVersion(): Promise<string> {
  try {
    const { getVersion } = await import('@tauri-apps/api/app')
    return await getVersion()
  } catch {
    return ''
  }
}

export async function sendFeedback(text: string, kind: FeedbackKind, lang: string): Promise<void> {
  await api.sendFeedback(feedbackBody(text, kind, await appVersion(), lang))
}

/** Opens the form from anywhere (the side bar, the tour). */
export const useFeedback = create<{ open: boolean; setOpen: (open: boolean) => void }>()((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}))
