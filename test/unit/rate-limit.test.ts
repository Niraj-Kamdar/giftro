/**
 * The rate limiter, against an in-memory KV fake.
 *
 * KV itself is the real deployment's store and is not being re-tested here;
 * what these pin is the policy arithmetic (when a request is refused, what
 * `Retry-After` says, when the window rolls over) and the failure modes that
 * are easy to get backwards: which surfaces are limited, and that a KV outage
 * fails open rather than locking sign-in.
 */

import { describe, expect, it } from 'vitest'
import type { KvLike } from '../../src/lib/security/kv'
import {
  RATE_LIMIT_POLICIES,
  checkRateLimit,
  clientKey,
  enforceRateLimit,
  rateLimitBucketFor,
} from '../../src/lib/security/rateLimit'

type MemoryKv = KvLike & { data: Map<string, string>; puts: { key: string; ttl?: number }[] }

function memoryKv(): MemoryKv {
  const data = new Map<string, string>()
  const puts: { key: string; ttl?: number }[] = []
  return {
    data,
    puts,
    get: async (key) => data.get(key) ?? null,
    put: async (key, value, options) => {
      data.set(key, value)
      puts.push({ key, ttl: options?.expirationTtl })
    },
  }
}

const request = (headers: HeadersInit = {}, url = 'https://giftro.fun/api/auth/nonce') =>
  new Request(url, { method: 'POST', headers })

const ip = (address: string) => ({ 'CF-Connecting-IP': address })

const NOW = 1_800_000_000_000 // an exact minute boundary; windows align to it

describe('checkRateLimit', () => {
  it('allows exactly the limit, then refuses with the time left in the window', async () => {
    const kv = memoryKv()
    const policy = RATE_LIMIT_POLICIES['auth:verify']

    for (let index = 0; index < policy.limit; index += 1) {
      const result = await checkRateLimit(kv, request(ip('203.0.113.7')), 'auth:verify', NOW)
      expect(result.allowed).toBe(true)
    }

    // 15 seconds into the window: 45 to go.
    const refused = await checkRateLimit(kv, request(ip('203.0.113.7')), 'auth:verify', NOW + 15_000)
    expect(refused).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 45 })
  })

  it('keeps one client from spending another client’s budget', async () => {
    const kv = memoryKv()
    for (let index = 0; index < RATE_LIMIT_POLICIES['auth:verify'].limit; index += 1) {
      await checkRateLimit(kv, request(ip('203.0.113.7')), 'auth:verify', NOW)
    }

    expect((await checkRateLimit(kv, request(ip('203.0.113.7')), 'auth:verify', NOW)).allowed).toBe(
      false,
    )
    expect((await checkRateLimit(kv, request(ip('198.51.100.9')), 'auth:verify', NOW)).allowed).toBe(
      true,
    )
  })

  it('keeps buckets separate, so OG traffic cannot exhaust login', async () => {
    const kv = memoryKv()
    for (let index = 0; index < RATE_LIMIT_POLICIES['auth:verify'].limit; index += 1) {
      await checkRateLimit(kv, request(ip('203.0.113.7')), 'auth:verify', NOW)
    }

    const og = await checkRateLimit(
      kv,
      request(ip('203.0.113.7'), 'https://giftro.fun/api/og/niraj.png'),
      'og',
      NOW,
    )
    expect(og.allowed).toBe(true)
  })

  it('resets at the next window boundary', async () => {
    const kv = memoryKv()
    const policy = RATE_LIMIT_POLICIES['auth:nonce']
    for (let index = 0; index < policy.limit; index += 1) {
      await checkRateLimit(kv, request(ip('203.0.113.7')), 'auth:nonce', NOW)
    }
    expect((await checkRateLimit(kv, request(ip('203.0.113.7')), 'auth:nonce', NOW)).allowed).toBe(
      false,
    )

    const next = NOW + policy.windowSeconds * 1000
    expect((await checkRateLimit(kv, request(ip('203.0.113.7')), 'auth:nonce', next)).allowed).toBe(
      true,
    )
  })

  it('treats a malformed counter as zero rather than trusting it', async () => {
    const kv = memoryKv()
    const key = `rate-limit:auth:verify:203.0.113.7:${NOW}`
    kv.data.set(key, 'not-a-number')

    const result = await checkRateLimit(kv, request(ip('203.0.113.7')), 'auth:verify', NOW)
    expect(result.allowed).toBe(true)
  })

  it('fails open when the store throws', async () => {
    const broken: KvLike = {
      get: async () => {
        throw new Error('KV unavailable')
      },
      put: async () => {},
    }

    const result = await checkRateLimit(broken, request(ip('203.0.113.7')), 'auth:verify', NOW)
    expect(result.allowed).toBe(true)
  })

  it('gives every counter a TTL KV will accept', async () => {
    const kv = memoryKv()
    await checkRateLimit(kv, request(ip('203.0.113.7')), 'auth:verify', NOW)
    expect(kv.puts).toHaveLength(1)
    expect(kv.puts[0].ttl).toBeGreaterThanOrEqual(60)
  })
})

describe('clientKey', () => {
  it('prefers Cloudflare’s client IP', () => {
    expect(clientKey(request({ 'CF-Connecting-IP': '203.0.113.7' }))).toBe('203.0.113.7')
  })

  it('falls back through the dev proxies, then to one local bucket', () => {
    expect(clientKey(request({ 'X-Real-IP': '10.0.0.2' }))).toBe('10.0.0.2')
    expect(clientKey(request({ 'X-Forwarded-For': '10.0.0.3, 10.0.0.4' }))).toBe('10.0.0.3')
    expect(clientKey(request())).toBe('local')
  })
})

describe('rateLimitBucketFor', () => {
  const cases = [
    ['POST', '/api/auth/nonce', 'auth:nonce'],
    ['POST', '/api/auth/verify', 'auth:verify'],
    ['POST', '/api/profile', 'profile:create'],
    ['GET', '/api/search?q=niraj', 'search'],
    ['GET', '/api/mint/quote', 'mint:quote'],
    ['GET', '/api/og/niraj.png', 'og'],
  ] as const

  it.each(cases)('maps %s %s to %s', (method, path, bucket) => {
    expect(rateLimitBucketFor(new Request(`https://giftro.fun${path}`, { method }))).toBe(bucket)
  })

  it('does not limit a method that does no work', () => {
    expect(rateLimitBucketFor(new Request('https://giftro.fun/api/auth/nonce'))).toBeNull()
    expect(rateLimitBucketFor(new Request('https://giftro.fun/api/search'))).toBe('search')
    expect(
      rateLimitBucketFor(new Request('https://giftro.fun/api/search', { method: 'POST' })),
    ).toBeNull()
  })

  it('leaves unrelated and admin paths alone', () => {
    expect(rateLimitBucketFor(new Request('https://giftro.fun/'))).toBeNull()
    expect(rateLimitBucketFor(new Request('https://giftro.fun/api/profile/niraj'))).toBeNull()
    expect(rateLimitBucketFor(new Request('https://giftro.fun/api/admin/stats'))).toBeNull()
  })

  it('tolerates a trailing slash', () => {
    expect(rateLimitBucketFor(new Request('https://giftro.fun/api/search/'))).toBe('search')
  })
})

describe('enforceRateLimit', () => {
  it('returns null while allowed', async () => {
    expect(
      await enforceRateLimit(memoryKv(), request(ip('203.0.113.7')), 'auth:nonce', NOW),
    ).toBeNull()
  })

  it('returns the standard 429 envelope with Retry-After once exhausted', async () => {
    const kv = memoryKv()
    for (let index = 0; index < RATE_LIMIT_POLICIES['auth:nonce'].limit; index += 1) {
      await enforceRateLimit(kv, request(ip('203.0.113.7')), 'auth:nonce', NOW + 30_000)
    }

    const response = await enforceRateLimit(
      kv,
      request(ip('203.0.113.7')),
      'auth:nonce',
      NOW + 30_000,
    )
    expect(response).not.toBeNull()
    expect(response!.status).toBe(429)
    expect(response!.headers.get('content-type')).toContain('application/json')
    expect(response!.headers.get('retry-after')).toBe('30')
    expect(await response!.json()).toEqual({
      error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again in a moment.' },
    })
  })
})
