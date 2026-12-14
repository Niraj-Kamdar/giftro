// The plan catalog and the small pure rules around it.
//
// Limits are the only thing the gate reads, so their ordering is an invariant:
// a paid plan must never allow less than the free one, or upgrading would be a
// downgrade with a price.

import { describe, expect, it } from 'vitest'
import {
  ISSUANCE_WINDOW_DAYS,
  PAID_PLANS,
  SUBSCRIPTION_PLANS,
  isPaidPlan,
  isSubscriptionCurrent,
  isSubscriptionPlan,
  issuanceWindowStart,
  nextTermEnd,
  planDefinition,
} from '../../src/lib/subscription/plans'

describe('the plan catalog', () => {
  it('has integer-cent prices and whole-day terms', () => {
    for (const plan of Object.values(SUBSCRIPTION_PLANS)) {
      expect(Number.isSafeInteger(plan.priceCents), plan.id).toBe(true)
      expect(plan.priceCents, plan.id).toBeGreaterThanOrEqual(0)
      expect(Number.isSafeInteger(plan.termDays), plan.id).toBe(true)
      expect(Number.isSafeInteger(plan.badgeIssuanceLimit), plan.id).toBe(true)
      expect(Number.isSafeInteger(plan.seatLimit), plan.id).toBe(true)
    }
  })

  it('prices FREE at nothing and every paid plan above it', () => {
    expect(SUBSCRIPTION_PLANS.FREE.priceCents).toBe(0)
    expect(SUBSCRIPTION_PLANS.FREE.termDays).toBe(0)
    for (const plan of PAID_PLANS) {
      expect(SUBSCRIPTION_PLANS[plan].priceCents).toBeGreaterThan(0)
      expect(SUBSCRIPTION_PLANS[plan].termDays).toBeGreaterThan(0)
    }
  })

  it('never gives a paid plan less than FREE', () => {
    const free = SUBSCRIPTION_PLANS.FREE
    const ordered = PAID_PLANS.map((plan) => SUBSCRIPTION_PLANS[plan])
    for (const plan of ordered) {
      expect(plan.badgeIssuanceLimit).toBeGreaterThanOrEqual(free.badgeIssuanceLimit)
      expect(plan.seatLimit).toBeGreaterThanOrEqual(free.seatLimit)
    }
  })

  it('orders the paid plans by both limits, so the ladder is real', () => {
    const [first, second] = PAID_PLANS.map((plan) => SUBSCRIPTION_PLANS[plan])
    expect(second.badgeIssuanceLimit).toBeGreaterThan(first.badgeIssuanceLimit)
    expect(second.seatLimit).toBeGreaterThan(first.seatLimit)
    expect(second.priceCents).toBeGreaterThan(first.priceCents)
  })

  it('recognises exactly the known ids', () => {
    expect(isPaidPlan('ORG')).toBe(true)
    expect(isPaidPlan('ORG_PLUS')).toBe(true)
    expect(isPaidPlan('FREE')).toBe(false)
    expect(isSubscriptionPlan('FREE')).toBe(true)
    expect(isSubscriptionPlan('PLATINUM')).toBe(false)
    expect(planDefinition('ORG').id).toBe('ORG')
  })
})

describe('the issuance window', () => {
  it('starts a fixed number of days before now', () => {
    const now = new Date('2026-12-14T00:00:00.000Z')
    expect(issuanceWindowStart(now)).toBe(
      new Date(now.getTime() - ISSUANCE_WINDOW_DAYS * 86_400_000).toISOString(),
    )
  })
})

describe('isSubscriptionCurrent', () => {
  const now = new Date('2026-12-14T00:00:00.000Z')

  it('a grandfathered plan has no end and stays current', () => {
    expect(isSubscriptionCurrent({ status: 'ACTIVE', endsAt: null }, now)).toBe(true)
  })

  it('a term is current until its end, not through it', () => {
    expect(
      isSubscriptionCurrent({ status: 'ACTIVE', endsAt: '2026-12-15T00:00:00.000Z' }, now),
    ).toBe(true)
    expect(
      isSubscriptionCurrent({ status: 'ACTIVE', endsAt: '2026-12-13T00:00:00.000Z' }, now),
    ).toBe(false)
  })

  it('a cancelled or expired row entitles nothing even with a future end', () => {
    expect(
      isSubscriptionCurrent({ status: 'CANCELLED', endsAt: '2027-01-01T00:00:00.000Z' }, now),
    ).toBe(false)
    expect(
      isSubscriptionCurrent({ status: 'EXPIRED', endsAt: '2027-01-01T00:00:00.000Z' }, now),
    ).toBe(false)
  })
})

describe('nextTermEnd', () => {
  const now = new Date('2026-12-14T00:00:00.000Z')

  it('starts a term now when nothing is running', () => {
    expect(nextTermEnd(null, 30, now)).toBe('2027-01-13T00:00:00.000Z')
  })

  it('stacks onto an unexpired term rather than throwing it away', () => {
    expect(nextTermEnd('2027-01-01T00:00:00.000Z', 30, now)).toBe('2027-01-31T00:00:00.000Z')
  })

  it('ignores an end that already passed', () => {
    expect(nextTermEnd('2026-12-01T00:00:00.000Z', 30, now)).toBe('2027-01-13T00:00:00.000Z')
  })
})
