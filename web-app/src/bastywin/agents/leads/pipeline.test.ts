import { describe, expect, it } from 'vitest'
import { plausibleName } from './pipeline'

describe('a name that says the model found none (it7 12-25: a lead "N/A" from nhs.uk\'s common cold page)', () => {
  it('is no name', () => {
    expect(plausibleName('N/A', 'Common cold - NHS. N/A')).toBe(false)
    expect(plausibleName('Unknown', 'Unknown')).toBe(false)
    expect(plausibleName('не указано', 'не указано')).toBe(false)
    expect(plausibleName('Origin Oliva', 'Origin Oliva, olive oil exporter')).toBe(true)
  })
})
