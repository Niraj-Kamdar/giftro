import { describe, expect, it } from 'vitest'
import {
  generateInviteCode,
  hashInviteCode,
  normalizeInviteCode,
} from '../../src/lib/invite/code'

describe('invite codes', () => {
  it('generates a readable, unambiguous format', () => {
    const code = generateInviteCode()
    expect(code).toMatch(/^GIFTRO(-[A-HJ-NP-Z2-9]{5}){4}$/)
  })

  it('does not repeat', () => {
    const codes = new Set(Array.from({ length: 50 }, generateInviteCode))
    expect(codes.size).toBe(50)
  })

  it('normalises formatting, so a typed code is the stored one', () => {
    expect(normalizeInviteCode(' giftro-abcd1-efgh2 ')).toBe('GIFTROABCD1EFGH2')
    expect(normalizeInviteCode('GIFTRO-ABCD1-EFGH2')).toBe('GIFTROABCD1EFGH2')
  })

  it('hashes deterministically and domain-separated', async () => {
    const formatted = await hashInviteCode('GIFTRO-ABCD1-EFGH2')
    const plain = await hashInviteCode('giftro abcd1 efgh2')

    expect(formatted).toBe(plain)
    expect(formatted).toMatch(/^[0-9a-f]{64}$/)
    expect(await hashInviteCode('GIFTRO-OTHER')).not.toBe(formatted)
  })
})
