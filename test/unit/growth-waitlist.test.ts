/**
 * F-114: the waitlist accepts exactly one contact -- an email or a wallet --
 * and one client cannot flood it. Both are tested at the handler's own level,
 * with the in-memory KV the feedback tests use.
 */

import { describe, expect, it } from 'vitest'
import {
  enforceWaitlistRateLimit,
  parseWaitlistBody,
  WAITLIST_RATE_LIMIT,
} from '../../src/lib/growth/waitlist'
import { memoryKv } from '../helpers/kv'

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

describe('parseWaitlistBody', () => {
  it('lowercases and trims an email', () => {
    expect(parseWaitlistBody({ contact: '  Foo@Example.COM  ' })).toEqual({
      ok: true,
      value: { email: 'foo@example.com', wallet: null, note: null },
    })
  })

  it('stores a wallet as typed (base58 is case-sensitive)', () => {
    expect(parseWaitlistBody({ contact: WALLET })).toEqual({
      ok: true,
      value: { email: null, wallet: WALLET, note: null },
    })
  })

  it('keeps a bounded optional note', () => {
    const parsed = parseWaitlistBody({ contact: 'a@b.co', note: '  building a thing  ' })
    expect(parsed.ok && parsed.value.note).toBe('building a thing')
  })

  it.each([
    ['missing', {}],
    ['empty', { contact: '   ' }],
    ['not a string', { contact: 42 }],
    ['a malformed email', { contact: 'not@an@email' }],
    ['a malformed wallet', { contact: '0OIl-not-base58' }],
    ['too long', { contact: 'a'.repeat(321) }],
  ])('refuses %s', (_name, body) => {
    const parsed = parseWaitlistBody(body)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.errors[0].field).toBe('contact')
  })

  it('refuses an over-long note by field', () => {
    const parsed = parseWaitlistBody({ contact: 'a@b.co', note: 'x'.repeat(281) })
    expect(parsed).toEqual({
      ok: false,
      errors: [{ field: 'note', reason: 'TOO_LONG' }],
    })
  })
})

describe('enforceWaitlistRateLimit', () => {
  const request = (ip: string) =>
    new Request('https://giftro.fun/api/waitlist', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': ip },
    })

  it('allows the policy limit, then refuses with retry-after, per client', async () => {
    const kv = memoryKv()
    for (let index = 0; index < WAITLIST_RATE_LIMIT.limit; index += 1) {
      expect(await enforceWaitlistRateLimit(kv, request('203.0.113.9'))).toBeNull()
    }

    const refused = await enforceWaitlistRateLimit(kv, request('203.0.113.9'))
    expect(refused?.status).toBe(429)
    expect(refused?.headers.get('retry-after')).toBeTruthy()
    expect(await refused?.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })

    // A different client keeps its own budget.
    expect(await enforceWaitlistRateLimit(kv, request('198.51.100.9'))).toBeNull()
  })

  it('sets a TTL on every counter and fails open when KV throws', async () => {
    const kv = memoryKv()
    await enforceWaitlistRateLimit(kv, request('203.0.113.9'))
    expect(kv.puts[0]?.ttl).toBeGreaterThanOrEqual(60)

    const broken = {
      get: async () => {
        throw new Error('KV down')
      },
      put: async () => {},
    }
    expect(await enforceWaitlistRateLimit(broken, request('203.0.113.9'))).toBeNull()
  })
})
