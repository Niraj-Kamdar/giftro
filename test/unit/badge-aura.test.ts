// Aura from badges is a pure function and nothing else. These pin the numbers
// and the "derived, never stored" shape: a total is the sum of what is held.

import { describe, expect, it } from 'vitest'
import {
  BADGE_AURA,
  badgeAura,
  badgeAuraTotal,
  type BadgeKind,
} from '../../src/lib/validation/badge'

describe('badge Aura', () => {
  it('prices each kind', () => {
    expect(BADGE_AURA).toEqual({ AWARD: 500, MEMBERSHIP: 250, ATTENDANCE: 100 })
    expect(badgeAura('AWARD')).toBe(500)
    expect(badgeAura('MEMBERSHIP')).toBe(250)
    expect(badgeAura('ATTENDANCE')).toBe(100)
  })

  it('sums what a profile holds', () => {
    const badges: { kind: BadgeKind }[] = [
      { kind: 'AWARD' },
      { kind: 'MEMBERSHIP' },
      { kind: 'ATTENDANCE' },
      { kind: 'AWARD' },
    ]
    expect(badgeAuraTotal(badges)).toBe(1350)
  })

  it('is zero for no badges', () => {
    expect(badgeAuraTotal([])).toBe(0)
  })
})
