import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { Route as PrivacyRoute } from '../privacy'

// Mock dependencies
vi.mock('@/containers/SettingsMenu', () => ({
  default: () => <div data-testid="settings-menu">Settings Menu</div>,
}))

vi.mock('@/containers/HeaderPage', () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="header-page">{children}</div>
  ),
}))

vi.mock('@/containers/Card', () => ({
  Card: ({ header, children }: { header?: React.ReactNode; children: React.ReactNode }) => (
    <div data-testid="card">
      {header && <div data-testid="card-header">{header}</div>}
      {children}
    </div>
  ),
  CardItem: ({ title, description, actions }: { title?: string; description?: string; actions?: React.ReactNode }) => (
    <div data-testid="card-item" data-title={title}>
      {title && <div data-testid="card-item-title">{title}</div>}
      {description && <div data-testid="card-item-description">{description}</div>}
      {actions && <div data-testid="card-item-actions">{actions}</div>}
    </div>
  ),
}))

const ws = vi.hoisted(() => ({ state: { webSearchEnabled: true, searchProvider: 'exa', setWebSearchEnabled: vi.fn() } }))
vi.mock('@/hooks/useWebSearchConfig', () => {
  const useWebSearchConfig = (sel: (s: typeof ws.state) => unknown) => sel(ws.state)
  useWebSearchConfig.getState = () => ws.state
  return { useWebSearchConfig, getProviderMeta: () => ({ label: 'Exa' }) }
})

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}))

vi.mock('@/components/ui/switch', () => ({
  Switch: ({ checked, onCheckedChange }: { checked: boolean; onCheckedChange: (checked: boolean) => void }) => (
    <input
      data-testid="switch"
      type="checkbox"
      checked={checked}
      onChange={(e) => onCheckedChange(e.target.checked)}
    />
  ),
}))

vi.mock('@/constants/routes', () => ({
  route: {
    settings: {
      privacy: '/settings/privacy',
    },
  },
}))

vi.mock('@tanstack/react-router', () => ({
  createFileRoute: (path: string) => (config: any) => ({
    ...config,
    component: config.component,
  }),
}))

describe('Privacy Settings Route (Bastywin: no analytics; web search switch)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ws.state.webSearchEnabled = true
  })

  it('renders the page with the plain privacy statement and no analytics switch', () => {
    const Component = PrivacyRoute.component as React.ComponentType
    render(<Component />)
    expect(screen.getByTestId('header-page')).toBeInTheDocument()
    expect(screen.getByText('bastywin:privacy.title')).toBeInTheDocument()
    expect(screen.getByText('bastywin:privacy.noTracking')).toBeInTheDocument()
    expect(screen.queryByText('settings:privacy.analytics')).toBeNull()
  })

  it('shows the web search switch in its current state and turns it off', () => {
    const Component = PrivacyRoute.component as React.ComponentType
    render(<Component />)
    const sw = screen.getByTestId('switch') as HTMLInputElement
    expect(sw.checked).toBe(true)
    fireEvent.click(sw)
    expect(ws.state.setWebSearchEnabled).toHaveBeenCalledWith(false)
  })
})
