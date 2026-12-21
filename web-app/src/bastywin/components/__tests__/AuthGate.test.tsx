import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// Owner's privacy rule: an account signs in with e-mail OR Bastyon, never both, and an e-mail is never
// connected to a Bastyon account. Each path has its own consent naming only what that path stores.

const api = vi.hoisted(() => ({
  startLogin: vi.fn(async () => ({ ok: true, ttl_minutes: 15 })),
  verifyLogin: vi.fn(),
  bastyonStart: vi.fn(async () => ({
    code: 'ABCD-EFGH',
    poll_token: 'p',
    link: 'https://bastyon.com/application?id=x',
    qr_svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    expires_in: 300,
    app_id: 'x',
  })),
  bastyonPoll: vi.fn(async () => ({ status: 'pending' })),
}))

vi.mock('@/i18n/react-i18next-compat', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
vi.mock('@/hooks/useGeneralSetting', () => ({
  useGeneralSetting: (sel: (s: { setCurrentLanguage: () => void }) => unknown) => sel({ setCurrentLanguage: () => {} }),
}))
vi.mock('@/components/WindowControls', () => ({ WindowControls: () => null }))
vi.mock('@/lib/externalLink', () => ({ openExternalUrl: vi.fn() }))
vi.mock('../../api', () => ({ api, ApiError: class extends Error {} }))
vi.mock('../../lang', () => ({ useBwLang: () => 'en', errorText: (e: unknown) => String(e) }))
vi.mock('../../online', () => ({ startOnlineWatch: () => {} }))
vi.mock('../../sync', () => ({ syncNow: async () => {} }))
vi.mock('../../store', () => ({
  useBastywin: (sel: (s: { token: null; setSession: () => void }) => unknown) => sel({ token: null, setSession: () => {} }),
}))

import { AuthGate } from '../AuthGate'

const start = () => render(<AuthGate>app</AuthGate>)

describe('sign-in: e-mail OR Bastyon, never both', () => {
  beforeEach(() => vi.clearAllMocks())

  it('starts with a choice of two separate accounts and asks for nothing yet', () => {
    start()
    expect(screen.getByTestId('bastywin-choose')).toHaveTextContent('bastywin:auth.choose')
    expect(screen.getByTestId('bastywin-bastyon')).toBeEnabled()
    expect(screen.getByTestId('bastywin-use-email')).toBeEnabled()
    expect(screen.queryByTestId('bastywin-email')).toBeNull()
    expect(screen.queryByTestId('bastywin-consent')).toBeNull()
  })

  it('the Bastyon path never shows an e-mail field and has its own consent', async () => {
    start()
    await userEvent.click(screen.getByTestId('bastywin-bastyon'))
    expect(screen.queryByTestId('bastywin-email')).toBeNull()
    expect(screen.getByText('bastywin:auth.consentBastyon')).toBeInTheDocument()
    expect(screen.queryByText('bastywin:auth.consentEmail')).toBeNull()
    expect(screen.getByTestId('bastywin-bastyon-start')).toBeDisabled()
    expect(api.bastyonStart).not.toHaveBeenCalled() // nothing goes to the server before consent

    await userEvent.click(screen.getByTestId('bastywin-bastyon-consent'))
    await userEvent.click(screen.getByTestId('bastywin-bastyon-start'))
    expect(await screen.findByTestId('bw-bastyon-code')).toHaveTextContent('ABCD-EFGH')
    expect(api.bastyonStart).toHaveBeenCalledWith(expect.any(String), 'en', true)
    expect(api.startLogin).not.toHaveBeenCalled()

    await userEvent.click(screen.getByTestId('bw-bastyon-back'))
    expect(screen.getByTestId('bastywin-choose')).toBeInTheDocument()
  })

  it('the e-mail path has its own consent and never mentions Bastyon', async () => {
    start()
    await userEvent.click(screen.getByTestId('bastywin-use-email'))
    expect(screen.getByText('bastywin:auth.consentEmail')).toBeInTheDocument()
    expect(screen.queryByText('bastywin:auth.consentBastyon')).toBeNull()
    expect(screen.queryByTestId('bastywin-bastyon')).toBeNull()
    expect(screen.getByTestId('bastywin-send')).toBeDisabled()

    await userEvent.type(screen.getByTestId('bastywin-email'), 'a@example.com')
    await userEvent.click(screen.getByTestId('bastywin-consent'))
    await userEvent.click(screen.getByTestId('bastywin-send'))
    expect(api.startLogin).toHaveBeenCalledWith('a@example.com', 'en', true)
    expect(api.bastyonStart).not.toHaveBeenCalled()
  })
})

describe('sign-in texts', () => {
  it('each path names only what it stores, in English and Russian', async () => {
    for (const lang of ['en', 'ru']) {
      const { auth } = (await import(`../../../locales/${lang}/bastywin.json`)).default
      expect(auth.consentEmail).not.toMatch(/Bastyon/)
      expect(auth.privacyEmail).not.toMatch(/Bastyon/)
      expect(auth.consent).toBeUndefined() // the old shared consent named both
    }
  })
})
