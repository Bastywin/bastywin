import { describe, it, expect } from 'vitest'
import i18n from '../setup'

/**
 * Several resource keys exist only in i18next's `_one`/`_other` plural form
 * (htmlArtifact.unresolvedAssets, preview.unresolvedRefs, subagentToolUses).
 * The custom `t` must resolve those when a numeric `count` is passed, or the
 * raw key renders at the user.
 */
describe('i18n plural resolution', () => {
  it('picks the _one form for count 1', () => {
    expect(i18n.t('common:subagentToolUses', { count: 1 })).toBe('1 tool use')
  })

  it('picks the _other form for other counts', () => {
    expect(i18n.t('common:subagentToolUses', { count: 3 })).toBe('3 tool uses')
    expect(i18n.t('common:subagentToolUses', { count: 0 })).toBe('0 tool uses')
  })

  it('still resolves plain keys with a count present', () => {
    expect(i18n.t('common:close', { count: 2 })).toBe('Close')
  })

  it('resolves the pre-existing plural-only keys', () => {
    expect(
      i18n.t('common:htmlArtifact.unresolvedAssets', { count: 2 })
    ).toContain('2 asset references')
  })

  it('follows the language plural rules: Russian one/few/many', () => {
    i18n.changeLanguage('ru')
    try {
      expect(i18n.t('bastywin:agents.hours', { count: 1 })).toBe('1 час')
      expect(i18n.t('bastywin:agents.hours', { count: 4 })).toBe('4 часа')
      expect(i18n.t('bastywin:agents.hours', { count: 8 })).toBe('8 часов')
      expect(i18n.t('bastywin:agents.hours', { count: 21 })).toBe('21 час')
      expect(i18n.t('bastywin:sales.status.done', { count: 1 })).toBe('Готово: 1 сообщение.')
      expect(i18n.t('bastywin:sales.status.done', { count: 3 })).toBe('Готово: 3 сообщения.')
      expect(i18n.t('bastywin:sales.status.done', { count: 12 })).toBe('Готово: 12 сообщений.')
      // a key with only one/other in Russian still resolves
      expect(i18n.t('common:close', { count: 5 })).not.toContain('common:')
    } finally {
      i18n.changeLanguage('en')
    }
    expect(i18n.t('bastywin:sales.status.done', { count: 1 })).toBe('Done: 1 message.')
    expect(i18n.t('bastywin:agents.hours', { count: 8 })).toBe('8 hours')
  })
})
