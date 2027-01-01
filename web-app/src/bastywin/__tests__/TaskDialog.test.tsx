import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('@/i18n/react-i18next-compat', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))

import { TaskDialog } from '../TaskChip'

// real-app run 10 (01-01): the dialog took the focus after the first letter, and «Find a minivan…» became «F»
describe('the ready-made task dialog puts the cursor in the request box', () => {
  it('empty: keys typed right away go into the box', async () => {
    render(<TaskDialog template="search" question="" onClose={() => {}} onStart={() => {}} />)
    const box = (await screen.findByTestId('bw-task-text')) as HTMLTextAreaElement
    expect(document.activeElement).toBe(box)
    await userEvent.keyboard('Find a minivan')
    expect(box.value).toBe('Find a minivan')
  })

  it('prefilled from the message box: after its text', async () => {
    render(<TaskDialog template="search" question="minivan rental in Minsk" onClose={() => {}} onStart={() => {}} />)
    const box = (await screen.findByTestId('bw-task-text')) as HTMLTextAreaElement
    expect(document.activeElement).toBe(box)
    await userEvent.keyboard(', from private people')
    expect(box.value).toBe('minivan rental in Minsk, from private people')
  })
})
