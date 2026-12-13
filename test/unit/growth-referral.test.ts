/**
 * F-103: the attribution rules that do not need D1 -- the self-referral guard,
 * the cookie parsing, and the cookie's own bounds.
 */

import { describe, expect, it } from 'vitest'
import {
  canAttributeReferral,
  readCookie,
  readReferralCode,
  REFERRAL_COOKIE,
  REFERRAL_COOKIE_MAX_AGE,
  referralCookie,
} from '../../src/lib/growth/referral'

describe('canAttributeReferral', () => {
  const referrer = { id: 'p1', handle: 'niraj', ownerId: 'WALLET_A' }

  it('refuses the same wallet that owns the referrer', () => {
    expect(canAttributeReferral(referrer, 'WALLET_A')).toBe(false)
  })

  it('allows a different wallet', () => {
    expect(canAttributeReferral(referrer, 'WALLET_B')).toBe(true)
  })

  it('allows an ownerless referrer (nobody is being attributed to themselves)', () => {
    expect(canAttributeReferral({ ...referrer, ownerId: null }, 'WALLET_A')).toBe(true)
  })
})

describe('cookie parsing', () => {
  it('finds one named cookie among many', () => {
    const header = `a=1; ${REFERRAL_COOKIE}=abc123; giftro-session=xyz`
    expect(readCookie(header, REFERRAL_COOKIE)).toBe('abc123')
  })

  it('misses cleanly', () => {
    expect(readCookie(null, REFERRAL_COOKIE)).toBeNull()
    expect(readCookie('a=1', REFERRAL_COOKIE)).toBeNull()
  })

  it('treats malformed percent-encoding as a miss, not a throw', () => {
    expect(readCookie(`${REFERRAL_COOKIE}=%E0%A4%A`, REFERRAL_COOKIE)).toBeNull()
  })

  it('reads only a valid code off the request', () => {
    const withCookie = (value: string) =>
      new Request('https://giftro.fun/api', { headers: { cookie: `${REFERRAL_COOKIE}=${value}` } })

    expect(readReferralCode(withCookie('abcd1234'))).toBe('abcd1234')
    expect(readReferralCode(withCookie('NOT A CODE'))).toBeNull()
    expect(readReferralCode(withCookie(''))).toBeNull()
    expect(readReferralCode(new Request('https://giftro.fun/api'))).toBeNull()
  })
})

describe('referralCookie', () => {
  it('is bounded, host-scoped, httpOnly and same-site', () => {
    const value = referralCookie('abcd1234', true)
    expect(value).toContain(`${REFERRAL_COOKIE}=abcd1234`)
    expect(value).toContain(`Max-Age=${REFERRAL_COOKIE_MAX_AGE}`)
    expect(value).toContain('Path=/')
    expect(value).toContain('HttpOnly')
    expect(value).toContain('SameSite=Lax')
    expect(value).toContain('Secure')
  })

  it('does not set Secure over plain http (local dev)', () => {
    expect(referralCookie('abcd1234', false)).not.toContain('Secure')
  })
})
