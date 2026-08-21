/**
 * The donation rules, which are the part of minting that handles money the user
 * typed. Every case here is one where being wrong takes an amount the donor did
 * not agree to, or refuses one they did.
 */

import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DONATION_CENTS,
  DONATION_TIERS,
  MAX_DONATION_CENTS,
  MIN_CUSTOM_DONATION_CENTS,
  formatUsd,
  isStorableDonation,
  parseCustomDonation,
} from '../../src/lib/mint/donation'

describe('donation tiers', () => {
  it('leads with $1 and defaults to it', () => {
    expect(DONATION_TIERS[0].cents).toBe(100)
    expect(DEFAULT_DONATION_CENTS).toBe(DONATION_TIERS[0].cents)
  })

  it('offers $1, $5 and $10', () => {
    expect(DONATION_TIERS.map((tier) => tier.cents)).toEqual([100, 500, 1000])
  })
})

describe('parseCustomDonation', () => {
  it('reads a plain dollar amount', () => {
    expect(parseCustomDonation('25')).toEqual({ ok: true, cents: 2500 })
  })

  it('reads cents', () => {
    expect(parseCustomDonation('1.50')).toEqual({ ok: true, cents: 150 })
  })

  it('tolerates how people actually type currency', () => {
    expect(parseCustomDonation('  $2 ')).toEqual({ ok: true, cents: 200 })
    expect(parseCustomDonation('$1,500')).toEqual({ ok: true, cents: 150_000 })
  })

  it('requires more than the cheapest tier', () => {
    // $1 exactly is a tier, not a custom amount — the button already says it.
    expect(parseCustomDonation('1')).toEqual({ ok: false, reason: 'TOO_SMALL' })
    expect(parseCustomDonation('1.01')).toEqual({ ok: true, cents: MIN_CUSTOM_DONATION_CENTS })
  })

  it('rejects zero and negatives rather than reading them as a free mint', () => {
    // Skipping the donation is a different control. A typed 0 is a typo.
    expect(parseCustomDonation('0')).toEqual({ ok: false, reason: 'TOO_SMALL' })
    expect(parseCustomDonation('-5')).toEqual({ ok: false, reason: 'NEGATIVE' })
  })

  it('rejects sub-cent precision instead of silently rounding it', () => {
    expect(parseCustomDonation('19.999')).toEqual({ ok: false, reason: 'FRACTIONAL_CENTS' })
  })

  it('rejects a fat-fingered amount above the ceiling', () => {
    expect(parseCustomDonation('10001')).toEqual({ ok: false, reason: 'TOO_LARGE' })
    expect(parseCustomDonation(String(MAX_DONATION_CENTS / 100))).toEqual({
      ok: true,
      cents: MAX_DONATION_CENTS,
    })
  })

  it('rejects anything that is not a number', () => {
    for (const input of ['', '   ', 'abc', '1.2.3', 'NaN', '1e', '$']) {
      expect(parseCustomDonation(input).ok).toBe(false)
    }
  })

  it('rejects Infinity, which Number() would otherwise happily return', () => {
    // Caught by the finiteness guard before the ceiling is ever consulted,
    // which is why this is NOT_A_NUMBER rather than TOO_LARGE.
    expect(parseCustomDonation('Infinity')).toEqual({ ok: false, reason: 'NOT_A_NUMBER' })
  })
})

describe('isStorableDonation', () => {
  it('accepts zero, because a free mint is a real outcome', () => {
    expect(isStorableDonation(0)).toBe(true)
  })

  it('accepts tier amounts the custom parser would reject', () => {
    expect(isStorableDonation(100)).toBe(true)
  })

  it('rejects non-integers, negatives and non-numbers', () => {
    expect(isStorableDonation(1.5)).toBe(false)
    expect(isStorableDonation(-1)).toBe(false)
    expect(isStorableDonation('100')).toBe(false)
    expect(isStorableDonation(null)).toBe(false)
    expect(isStorableDonation(Number.NaN)).toBe(false)
  })

  it('rejects an amount above the ceiling arriving over the wire', () => {
    expect(isStorableDonation(MAX_DONATION_CENTS + 1)).toBe(false)
  })
})

describe('formatUsd', () => {
  it('drops the decimals on whole dollars', () => {
    expect(formatUsd(100)).toBe('$1')
    expect(formatUsd(1000)).toBe('$10')
  })

  it('keeps them when there are cents', () => {
    expect(formatUsd(150)).toBe('$1.50')
    expect(formatUsd(101)).toBe('$1.01')
  })
})
