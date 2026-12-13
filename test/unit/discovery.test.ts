import { describe, expect, it } from 'vitest'
import {
  fillWithRecent,
  similarReason,
  similarScore,
  TRENDING_WINDOW_DAYS,
  windowStart,
  type DiscoveryHit,
  type SimilarProfile,
} from '../../src/lib/db/discovery'

const hit = (handle: string): DiscoveryHit => ({
  handle,
  displayName: handle.toUpperCase(),
  title: null,
  kind: 'USER',
  seed: null,
})

const ranked = (handle: string, reason: SimilarProfile['reason']): SimilarProfile => ({
  ...hit(handle),
  score: 1,
  reason,
})

describe('windowStart', () => {
  it('is exactly the window before now', () => {
    const now = new Date('2026-06-15T12:00:00.000Z')
    expect(windowStart(now)).toBe('2026-06-08T12:00:00.000Z')
    expect(windowStart(now, 1)).toBe('2026-06-14T12:00:00.000Z')
    expect(TRENDING_WINDOW_DAYS).toBe(7)
  })
})

describe('similarScore / similarReason', () => {
  it('weights skills over badges over kind', () => {
    expect(similarScore({ sharedSkills: 1, sharedBadges: 1, sameKind: true })).toBe(6)
    expect(similarScore({ sharedSkills: 0, sharedBadges: 1, sameKind: true })).toBe(3)
    expect(similarScore({ sharedSkills: 0, sharedBadges: 0, sameKind: true })).toBe(1)
  })

  it('names the strongest reason', () => {
    expect(similarReason({ sharedSkills: 1, sharedBadges: 2, sameKind: true })).toBe('skills')
    expect(similarReason({ sharedSkills: 0, sharedBadges: 2, sameKind: true })).toBe('badges')
    expect(similarReason({ sharedSkills: 0, sharedBadges: 0, sameKind: true })).toBe('kind')
    expect(similarReason({ sharedSkills: 0, sharedBadges: 0, sameKind: false })).toBe('recent')
  })
})

describe('fillWithRecent', () => {
  it('appends without duplicating and stops at the limit', () => {
    const result = fillWithRecent(
      [ranked('a', 'skills'), ranked('b', 'kind')],
      [hit('b'), hit('c'), hit('d')],
      3,
    )

    expect(result.map((entry) => entry.handle)).toEqual(['a', 'b', 'c'])
    expect(result[2]).toMatchObject({ reason: 'recent', score: 0 })
  })

  it('leaves a full list alone', () => {
    const full = [ranked('a', 'skills'), ranked('b', 'skills')]
    expect(fillWithRecent(full, [hit('c')], 2)).toEqual(full)
  })
})
