import { BW_SERVER } from './config'
import { useBastywin } from './store'
import type { Banner, BastyonPoll, BastyonStart, Catalog, Proposal, Specialist, User } from './types'

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string
  ) {
    super(message)
  }
}

async function call<T>(
  path: string,
  // auth: true = needs a session; 'optional' = sent when signed in (the server may then show more)
  init: { method?: string; body?: unknown; auth?: boolean | 'optional'; timeoutMs?: number } = {}
): Promise<T> {
  const headers: Record<string, string> = {}
  if (init.body !== undefined) headers['Content-Type'] = 'application/json'
  if (init.auth) {
    const token = useBastywin.getState().token
    if (!token && init.auth === true) throw new ApiError(401, 'auth_required', 'Sign in first')
    if (token) headers.Authorization = `Bearer ${token}`
  }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 20000)
  let res: Response
  try {
    res = await fetch(BW_SERVER + path, {
      method: init.method ?? 'GET',
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: ctrl.signal,
    })
  } catch {
    throw new ApiError(0, 'offline', 'No connection to the Bastywin server')
  } finally {
    clearTimeout(timer)
  }
  let data: unknown = null
  try {
    data = await res.json()
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    const d = (data ?? {}) as { code?: string; message?: string }
    if (res.status === 401 && init.auth) useBastywin.getState().signOutLocal()
    throw new ApiError(res.status, d.code ?? 'error', d.message ?? `HTTP ${res.status}`)
  }
  return data as T
}

export const api = {
  // no session sent: feedback carries no account (owner RULE 12-23), only what bastywin/feedback.ts puts in it
  sendFeedback: (body: { text: string; kind: string; version: string; lang: string }) =>
    call<{ ok: true; id: number }>('/api/v1/feedback', { method: 'POST', body }),
  startLogin: (email: string, lang: string, consent: boolean) =>
    call<{ ok: true; ttl_minutes: number }>('/api/v1/auth/start', {
      method: 'POST',
      body: { email, lang, consent },
    }),
  verifyLogin: (email: string, code: string) =>
    call<{ token: string; user: User }>('/api/v1/auth/verify', {
      method: 'POST',
      body: { email, code },
    }),
  bastyonStart: (device: string, lang: string, consent: boolean) =>
    call<BastyonStart>('/api/v1/auth/bastyon/start', { method: 'POST', body: { device, lang, consent } }),
  bastyonPoll: (pollToken: string) =>
    call<BastyonPoll>('/api/v1/auth/bastyon/poll', { method: 'POST', body: { poll_token: pollToken } }),
  me: () => call<User>('/api/v1/me', { auth: true }),
  updateMe: (patch: Partial<Pick<User, 'lang' | 'notify_updates'>>) =>
    call<User>('/api/v1/me', { method: 'PATCH', body: patch, auth: true }),
  logout: () => call('/api/v1/me/logout', { method: 'POST', auth: true }),
  logoutAll: () => call<{ ok: true; sessions: number }>('/api/v1/me/logout-all', { method: 'POST', auth: true }),
  deleteAccount: () => call('/api/v1/me', { method: 'DELETE', auth: true }),

  // signed-in test accounts also get draft specialists (marked draft: true)
  specialists: () => call<{ specialists: Specialist[] }>('/api/v1/specialists', { auth: 'optional' }),
  reportInstalled: (id: string, version: number) =>
    call(`/api/v1/specialists/${encodeURIComponent(id)}/installed`, {
      method: 'POST',
      body: { version },
      auth: true,
    }),
  reportRemoved: (id: string) =>
    call(`/api/v1/specialists/${encodeURIComponent(id)}/installed`, { method: 'DELETE', auth: true }),
  catalog: () => call<Catalog>('/api/v1/catalog/models'),
  banners: (lang: string) =>
    call<{ banners: Banner[]; rotate_seconds: number }>(`/api/v1/banners?lang=${lang}`),

  proposals: (id: string) =>
    call<{ proposals: Proposal[] }>(`/api/v1/specialists/${encodeURIComponent(id)}/proposals`, {
      auth: true,
    }),
  propose: (id: string, url: string, title: string, note: string) =>
    call<{ id: number }>(`/api/v1/specialists/${encodeURIComponent(id)}/proposals`, {
      method: 'POST',
      body: { url, title, note },
      auth: true,
    }),
  vote: (proposalId: number, value: -1 | 0 | 1) =>
    call<{ up: number; down: number; my_vote: number }>(`/api/v1/proposals/${proposalId}/vote`, {
      method: 'POST',
      body: { value },
      auth: true,
    }),
}
