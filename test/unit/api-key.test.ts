// The pure half of API keys: format, hashing, comparison, scopes and the
// per-key rate-limit window. The D1 half is exercised in
// test/integration/api-key-v1.test.ts.

import { describe, expect, it } from 'vitest'
import {
  API_KEY_PREFIX,
  API_RATE_LIMITS,
  API_SCOPES,
  apiKeyTier,
  apiRateLimitKey,
  checkApiRateLimit,
  constantTimeEqual,
  encodeScopes,
  generateApiKey,
  hashApiKey,
  isApiScope,
  parseApiKey,
  verifyApiKeySecret,
} from '../../src/lib/auth/apiKey'
import { memoryKv } from '../helpers/kv'

describe('key format', () => {
  it('is gft_<12 hex>_<64 hex>', async () => {
    const generated = await generateApiKey()
    expect(generated.key).toMatch(new RegExp(`^${API_KEY_PREFIX}_[0-9a-f]{12}_[0-9a-f]{64}$`))
    expect(generated.prefix).toBe(generated.key.split('_')[1])
  })

  it('parses only the exact shape', async () => {
    const { key, prefix } = await generateApiKey()
    expect(parseApiKey(key)).toEqual({ prefix, key })

    expect(parseApiKey('')).toBeNull()
    expect(parseApiKey('gft_short_secret')).toBeNull()
    expect(parseApiKey(key.toUpperCase())).toBeNull()
    expect(parseApiKey(`${key}_extra`)).toBeNull()
    expect(parseApiKey(`gft_${prefix}_${'z'.repeat(64)}`)).toBeNull()
  })

  it('mints a different key every time', async () => {
    const a = await generateApiKey()
    const b = await generateApiKey()
    expect(a.key).not.toBe(b.key)
    expect(a.prefix).not.toBe(b.prefix)
    expect(a.secretHash).not.toBe(b.secretHash)
  })
})

describe('hashing and verification', () => {
  it('is a deterministic hex SHA-256, never the key itself', async () => {
    const { key, secretHash } = await generateApiKey()
    expect(secretHash).toMatch(/^[0-9a-f]{64}$/)
    expect(secretHash).not.toContain(key)
    expect(await hashApiKey(key)).toBe(secretHash)
  })

  it('accepts the key it hashed and rejects a different one', async () => {
    const { key, secretHash } = await generateApiKey()
    const other = await generateApiKey()

    expect(await verifyApiKeySecret(key, secretHash)).toBe(true)
    expect(await verifyApiKeySecret(other.key, secretHash)).toBe(false)
    // Same prefix, wrong secret: the prefix alone must buy nothing. The last
    // character is flipped rather than overwritten with '0', because a key
    // that already ends in '0' would otherwise be compared with itself.
    expect(
      await verifyApiKeySecret(
        `${key.slice(0, -1)}${key.endsWith('0') ? '1' : '0'}`,
        secretHash,
      ),
    ).toBe(false)
  })

  it('rejects a malformed stored hash instead of throwing', async () => {
    expect(await verifyApiKeySecret('gft_x_y', 'not-hex')).toBe(false)
  })

  it('compares bytes and treats different lengths as unequal', () => {
    expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true)
    expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false)
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false)
  })
})

describe('scopes', () => {
  it('knows exactly the read scopes v1 uses', () => {
    expect(API_SCOPES).toEqual([
      'profiles:read',
      'badges:read',
      'orgs:read',
      'search:read',
      'badges:issue',
    ])
    expect(isApiScope('profiles:read')).toBe(true)
    expect(isApiScope('profiles:write')).toBe(false)
    expect(isApiScope('admin')).toBe(false)
  })

  it('round-trips through the stored space-separated form', () => {
    expect(encodeScopes(['profiles:read', 'search:read'])).toBe('profiles:read search:read')
  })
})

describe('rate-limit tiers', () => {
  it('gives org-owned keys the partner tier and everyone else standard', () => {
    expect(apiKeyTier({ kind: 'ORG' })).toBe('PARTNER')
    expect(apiKeyTier({ kind: 'USER' })).toBe('STANDARD')
    expect(API_RATE_LIMITS.PARTNER.limit).toBeGreaterThan(API_RATE_LIMITS.STANDARD.limit)
    expect(API_RATE_LIMITS.STANDARD.limit).toBeGreaterThan(API_RATE_LIMITS.ANONYMOUS.limit)
  })

  it('keys the window to the tier, the subject and the aligned window start', () => {
    const now = 1_700_000_030_000
    const windowMs = API_RATE_LIMITS.STANDARD.windowSeconds * 1000
    const start = Math.floor(now / windowMs) * windowMs

    expect(apiRateLimitKey('STANDARD', 'key-1', now)).toBe(
      `api-rate:STANDARD:key-1:${start}`,
    )
    // Same window, same key.
    expect(apiRateLimitKey('STANDARD', 'key-1', now + 1_000)).toBe(
      apiRateLimitKey('STANDARD', 'key-1', now),
    )
    // Different window, tier or subject, different counter.
    expect(apiRateLimitKey('STANDARD', 'key-1', now + windowMs)).not.toBe(
      apiRateLimitKey('STANDARD', 'key-1', now),
    )
    expect(apiRateLimitKey('PARTNER', 'key-1', now)).not.toBe(
      apiRateLimitKey('STANDARD', 'key-1', now),
    )
    expect(apiRateLimitKey('STANDARD', 'key-2', now)).not.toBe(
      apiRateLimitKey('STANDARD', 'key-1', now),
    )
  })

  it('counts to the limit and then refuses, with a retry hint', async () => {
    const store = memoryKv()
    const now = 1_700_000_000_000
    const limit = API_RATE_LIMITS.STANDARD.limit

    const allowed = await checkApiRateLimit(store, 'STANDARD', 'key-1', now)
    expect(allowed).toEqual({ allowed: true, remaining: limit - 1 })

    // Pre-fill the window rather than making 120 calls.
    await store.put(apiRateLimitKey('STANDARD', 'key-1', now), String(limit))
    const refused = await checkApiRateLimit(store, 'STANDARD', 'key-1', now)
    expect(refused.allowed).toBe(false)
    if (!refused.allowed) expect(refused.retryAfterSeconds).toBeGreaterThan(0)
  })

  it('fails open when the counter store is down', async () => {
    const broken = {
      get: async () => {
        throw new Error('kv down')
      },
      put: async () => {
        throw new Error('kv down')
      },
    }

    await expect(checkApiRateLimit(broken, 'STANDARD', 'key-1')).resolves.toEqual({
      allowed: true,
      remaining: API_RATE_LIMITS.STANDARD.limit,
    })
  })
})
