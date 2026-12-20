import { describe, expect, it } from 'vitest'
import { getReadOnlyModeError } from './read-only-mode'

describe('getReadOnlyModeError', () => {
  it('returns no error when writes are allowed', () => {
    expect(getReadOnlyModeError({ demoMode: undefined, readOnlyMode: false })).toBeNull()
  })

  it('returns the demo mode error', () => {
    expect(getReadOnlyModeError({ demoMode: {}, readOnlyMode: false })).toBe('Mutations are not allowed in demo mode')
  })

  it('returns the read-only mode error', () => {
    expect(getReadOnlyModeError({ demoMode: undefined, readOnlyMode: true })).toBe('LiteKeep is in read-only mode')
  })
})
