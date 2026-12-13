/**
 * F-100/F-098: settings validation and defaults. The failure that matters is a
 * stored tier list the quote cannot price, so every rejection here is paired
 * with what the reader does instead (falls back to the shipped tiers).
 */

import { describe, expect, it } from 'vitest'
import { DONATION_TIERS } from '../../src/lib/mint/donation'
import {
  DEFAULT_MINT_SETTINGS,
  MAX_DONATION_TIERS,
  MAX_TIER_BLURB_LENGTH,
  onRampUrl,
  parseDonationTierInput,
  parseOnRamp,
} from '../../src/lib/mint/settings'

describe('parseDonationTierInput', () => {
  it('accepts a list and derives the label from the amount', () => {
    const parsed = parseDonationTierInput([
      { cents: 200, blurb: 'two' },
      { cents: 1000 },
    ])
    expect(parsed).toEqual({
      ok: true,
      value: [
        { cents: 200, label: '$2', blurb: 'two' },
        { cents: 1000, label: '$10', blurb: '' },
      ],
    })
  })

  it('rejects a list that is not strictly ascending', () => {
    const parsed = parseDonationTierInput([{ cents: 500 }, { cents: 100 }])
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.errors[0].reason).toBe('NOT_ASCENDING')
  })

  it('rejects duplicates', () => {
    const parsed = parseDonationTierInput([{ cents: 100 }, { cents: 100 }])
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.errors[0].reason).toBe('DUPLICATE')
  })

  it('rejects zero, fractional and over-max cents', () => {
    for (const cents of [0, -100, 1.5, 1_000_001]) {
      const parsed = parseDonationTierInput([{ cents }])
      expect(parsed.ok, String(cents)).toBe(false)
    }
  })

  it('rejects an empty list and one over the display limit', () => {
    expect(parseDonationTierInput([]).ok).toBe(false)
    const tooMany = Array.from({ length: MAX_DONATION_TIERS + 1 }, (_, index) => ({
      cents: (index + 1) * 100,
    }))
    const parsed = parseDonationTierInput(tooMany)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.errors[0].reason).toBe('TOO_MANY')
  })

  it('rejects a blurb that is too long or not a string', () => {
    expect(
      parseDonationTierInput([{ cents: 100, blurb: 'x'.repeat(MAX_TIER_BLURB_LENGTH + 1) }]).ok,
    ).toBe(false)
    expect(parseDonationTierInput([{ cents: 100, blurb: 7 }]).ok).toBe(false)
  })
})

describe('parseOnRamp', () => {
  it('accepts null, meaning no provider', () => {
    expect(parseOnRamp(null)).toEqual({ ok: true, value: null })
  })

  it('accepts an https provider', () => {
    expect(parseOnRamp({ provider: 'moonpay', url: 'https://buy.example/sol' })).toEqual({
      ok: true,
      value: { provider: 'moonpay', url: 'https://buy.example/sol' },
    })
  })

  it('rejects a non-https URL, because it becomes an href', () => {
    const parsed = parseOnRamp({ provider: 'x', url: 'javascript:alert(1)' })
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.errors[0].field).toBe('onramp.url')
  })

  it('rejects a missing provider or a non-URL', () => {
    expect(parseOnRamp({ url: 'https://buy.example' }).ok).toBe(false)
    expect(parseOnRamp({ provider: 'x', url: 'not a url' }).ok).toBe(false)
  })
})

describe('onRampUrl', () => {
  it('is null when nothing is configured -- the seam, not a fake checkout', () => {
    expect(onRampUrl(null, 'wallet')).toBeNull()
  })

  it('fills a {wallet} placeholder only when there is one', () => {
    expect(
      onRampUrl({ provider: 'x', url: 'https://buy.example/?w={wallet}' }, 'abc'),
    ).toBe('https://buy.example/?w=abc')
    expect(onRampUrl({ provider: 'x', url: 'https://buy.example/' }, 'abc')).toBe(
      'https://buy.example/',
    )
  })
})

describe('defaults', () => {
  it('are the tiers this project shipped with', () => {
    expect(DEFAULT_MINT_SETTINGS.tiers).toBe(DONATION_TIERS)
    expect(DEFAULT_MINT_SETTINGS.onRamp).toBeNull()
  })
})
