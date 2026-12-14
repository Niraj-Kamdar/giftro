import { describe, expect, it } from 'vitest'
import { suggestHandleCandidates } from '../../src/lib/onboarding/handleSuggestions'
import {
  HANDLE_MAX_LENGTH,
  RESERVED_HANDLES,
  validateHandle,
} from '../../src/lib/validation/handle'

/**
 * A suggestion that would not survive the form that offered it is worse than
 * no suggestion at all, so every property here is about the candidates being
 * claimable in principle: valid, not reserved, not the input again.
 */
describe('suggestHandleCandidates', () => {
  it('offers close variants of a taken handle', () => {
    expect(suggestHandleCandidates('niraj')).toEqual(['niraj-dev', 'niraj-sol', 'niraj2'])
  })

  it('only ever returns handles validateHandle accepts', () => {
    for (const raw of ['niraj', 'admin', 'app', 'a'.repeat(32), 'niraj-']) {
      for (const candidate of suggestHandleCandidates(raw)) {
        expect(validateHandle(candidate), candidate).toMatchObject({ ok: true })
      }
    }
  })

  it('never suggests a reserved word, even when the input was one', () => {
    const suggestions = suggestHandleCandidates('admin')
    expect(suggestions.length).toBeGreaterThan(0)
    for (const candidate of suggestions) {
      expect(RESERVED_HANDLES.has(candidate)).toBe(false)
    }
  })

  it('never suggests the input itself', () => {
    expect(suggestHandleCandidates('niraj')).not.toContain('niraj')
  })

  it('stays within the length cap by shortening the stem', () => {
    const long = 'a'.repeat(HANDLE_MAX_LENGTH)
    for (const candidate of suggestHandleCandidates(long)) {
      expect(candidate.length).toBeLessThanOrEqual(HANDLE_MAX_LENGTH)
      expect(validateHandle(candidate).ok).toBe(true)
    }
  })

  it('returns nothing when no valid handle can be built', () => {
    expect(suggestHandleCandidates('')).toEqual([])
    expect(suggestHandleCandidates('!!!')).toEqual([])
    expect(suggestHandleCandidates('ni raj')).toEqual([])
  })

  it('is deterministic and free of duplicates', () => {
    const first = suggestHandleCandidates('demo')
    expect(suggestHandleCandidates('demo')).toEqual(first)
    expect(new Set(first).size).toBe(first.length)
  })
})
