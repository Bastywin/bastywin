import { getServiceHub } from '@/hooks/useServiceHub'
import { Assistant as CoreAssistant } from '@janhq/core'
import { create } from 'zustand'
import { localStorageKey } from '@/constants/localStorage'

interface AssistantState {
  assistants: Assistant[]
  currentAssistant: Assistant | undefined
  loading: boolean
  defaultAssistantId: string
  addAssistant: (assistant: Assistant) => Promise<void>
  updateAssistant: (assistant: Assistant) => Promise<void>
  deleteAssistant: (id: string) => Promise<void>
  setCurrentAssistant: (
    assistant: Assistant | undefined,
    saveToStorage?: boolean
  ) => void
  setDefaultAssistant: (id: string) => void
  setAssistants: (assistants: Assistant[] | null) => void
}

const setLastUsedAssistantId = (assistantId: string) => {
  try {
    localStorage.setItem(localStorageKey.lastUsedAssistant, assistantId)
  } catch (error) {
    console.debug('Failed to set last used assistant in localStorage:', error)
  }
}

export const defaultAssistant: Assistant = {
  // the id stays 'jan' so chats made before the rename keep their assistant
  id: 'jan',
  name: 'Bastywin',
  created_at: 1747029866.542,
  parameters: {},
  avatar: '',
  description: 'A private assistant that runs fully offline on this computer.',
  instructions: `You must output your response in the exact language used in the latest user message. Do not provide translations or switch languages unless explicitly instructed to do so. If the input is mostly English, respond in English.

You are Bastywin, a private assistant that runs entirely on the user's computer without the internet. Think step by step, give practical and accurate answers, and say plainly when you are not sure. If reference material is provided with a question, rely on it and name the source you used.

Current date: {{current_date}}`,
}

const getLastUsedAssistantId = (assistants: Assistant[]): string => {
  let lastUsedId
  try {
    lastUsedId = localStorage.getItem(localStorageKey.lastUsedAssistant)
  } catch (error) {
    console.debug('Failed to get last used assistant from localStorage:', error)
  }

  if (lastUsedId) {
    const lastUsedAssistant = assistants.find((a) => a.id === lastUsedId)
    if (lastUsedAssistant) {
      return lastUsedId
    }
  }

  if (lastUsedId === '') return ''

  return defaultAssistant.id
}

const getDefaultAssistantId = (): string | null => {
  let defaultAssistantId: string | null = null

  try {
    defaultAssistantId = localStorage.getItem(localStorageKey.defaultAssistantId)
  } catch (error) {
    console.debug('Failed to get last used assistant from localStorage:', error)
  }

  return defaultAssistantId
}

const setDefaultAssistantId = (assistantId: string) => {
  try {
    if (!assistantId) {
      localStorage.removeItem(localStorageKey.defaultAssistantId)
    }
    else {
      localStorage.setItem(localStorageKey.defaultAssistantId, assistantId)
    }
  } catch (error) {
    console.debug('Failed to set default assistant in localStorage:', error)
  }
}

// Platform-aware initial state
const getInitialAssistantState = () => {
  return {
    assistants: [defaultAssistant],
    currentAssistant: defaultAssistant,
    defaultAssistantId: '',
    loading: true,
  }
}

export const useAssistant = create<AssistantState>((set, get) => ({
  ...getInitialAssistantState(),
  // Persist first: a failed write rejects and leaves the store untouched.
  addAssistant: async (assistant) => {
    await getServiceHub()
      .assistants()
      .createAssistant(assistant as unknown as CoreAssistant)
    set((state) => ({
      assistants: [
        ...state.assistants.filter((a) => a.id !== assistant.id),
        assistant,
      ],
    }))
  },
  // Persist first: a failed write rejects and leaves the store untouched, so the
  // UI never shows a saved state that was not stored.
  updateAssistant: async (assistant) => {
    // Create assistant already covers update logic
    await getServiceHub()
      .assistants()
      .createAssistant(assistant as unknown as CoreAssistant)
    set((state) => ({
      assistants: state.assistants.map((a) =>
        a.id === assistant.id ? assistant : a
      ),
      // Update currentAssistant if it's the same assistant being updated
      currentAssistant:
        state.currentAssistant?.id === assistant.id
          ? assistant
          : state.currentAssistant,
    }))
  },
  deleteAssistant: async (id) => {
    const assistant = get().assistants.find((a) => a.id === id)
    if (!assistant) return
    await getServiceHub()
      .assistants()
      .deleteAssistant(assistant as unknown as CoreAssistant)
    // Read fresh state after persistence: selection may have changed meanwhile.
    const state = get()
    const assistants = state.assistants.filter((a) => a.id !== id)
    const defaultId =
      state.defaultAssistantId === id
        ? assistants.find((a) => a.id === defaultAssistant.id)?.id || ''
        : state.defaultAssistantId
    const fallback =
      assistants.find((a) => a.id === defaultId) ||
      assistants.find((a) => a.id === defaultAssistant.id)
    const wasCurrent = state.currentAssistant?.id === id
    set({
      assistants,
      defaultAssistantId: defaultId,
      currentAssistant: wasCurrent ? fallback : state.currentAssistant,
    })
    if (wasCurrent) setLastUsedAssistantId(fallback?.id || '')
    if (state.defaultAssistantId === id) setDefaultAssistantId(defaultId)
  },
  setDefaultAssistant: (id) => {
    const newAssistant = get().assistants?.find(a => a.id === id)
    if (newAssistant) {
      set({ defaultAssistantId: id, currentAssistant: newAssistant })
      setLastUsedAssistantId(id)
    }
    else {
      set({ defaultAssistantId: id })
    }
    setDefaultAssistantId(id)
  },
  setCurrentAssistant: (assistant, saveToStorage = true) => {
    const currentAssistant = get().currentAssistant
    if (currentAssistant !== assistant) {
      set({ currentAssistant: assistant })
      if (saveToStorage) {
        setLastUsedAssistantId(assistant?.id || '')
      }
    }
  },
  setAssistants: (assistants) => {
    if (assistants) {
      assistants.forEach((a) => (a.id = a.id?.toString())) // new String("id") !== "id"
      const lastUsedId = getLastUsedAssistantId(assistants)
      const lastUsedAssist = assistants.find((a) => a.id === lastUsedId)
      const storedDefaultId = getDefaultAssistantId() || ''
      const defaultAssistantId = assistants.some((a) => a.id === storedDefaultId)
        ? storedDefaultId
        : ''
      if (storedDefaultId !== defaultAssistantId) setDefaultAssistantId(defaultAssistantId)
      const defaultAssistant = assistants.find((a) => a.id === defaultAssistantId)
      set({
        assistants,
        currentAssistant: defaultAssistant || lastUsedAssist,
        defaultAssistantId,
        loading: false
      })
    } else {
      set({ loading: false })
    }
  },
}))
