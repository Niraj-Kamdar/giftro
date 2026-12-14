/**
 * API keys: the bearer credential for the public `/api/v1` surface.
 *
 * A key is `gft_<prefix>_<secret>`:
 *
 *   - `prefix` is 12 hex chars (6 random bytes) and is the only half stored in
 *     the clear. It is what the auth lookup indexes, so a request costs one
 *     indexed read rather than a scan over every key.
 *   - `secret` is 64 hex chars (32 random bytes). Only a SHA-256 of the WHOLE
 *     key is stored, so a leaked database does not hand anybody a working key,
 *     and the key itself can never be recovered from it.
 *
 * Comparison is constant time over the digest bytes. The key is high-entropy
 * (256 bits) so a plain hash is the right primitive here -- there is nothing
 * to brute-force -- and no slow KDF is needed the way it would be for a
 * password.
 *
 * This module also owns the per-key rate limit (F-122): the same fixed-window
 * counter shape as `lib/security/rateLimit.ts`, but keyed by API key rather
 * than client IP, with a tier derived from what the key belongs to.
 */

import { apiError } from '../api/http'
import { findProfileById, type Profile } from '../db/profile'
import { clientKey } from '../security/rateLimit'
import type { KvLike } from '../security/kv'

/* ── Scopes ────────────────────────────────────────────────────────────── */

/**
 * What a key may do. Mostly read: v1's one write is issuing a badge, and key
 * or webhook management stays the wallet session's job, never a bearer token's.
 */
export const API_SCOPES = [
  'profiles:read',
  'badges:read',
  'orgs:read',
  'search:read',
  'badges:issue',
] as const

export type ApiScope = (typeof API_SCOPES)[number]

/**
 * What a key gets when the caller does not choose: the read scopes only.
 * `badges:issue` is deliberately opt-in -- a key created by an older client,
 * or one handed to a read-only integration, must not gain the power to write.
 */
export const DEFAULT_API_KEY_SCOPES: readonly ApiScope[] = [
  'profiles:read',
  'badges:read',
  'orgs:read',
  'search:read',
]

export function isApiScope(value: string): value is ApiScope {
  return (API_SCOPES as readonly string[]).includes(value)
}

/* ── The key itself ────────────────────────────────────────────────────── */

export const API_KEY_PREFIX = 'gft'
const PREFIX_BYTES = 6 // 12 hex chars
const SECRET_BYTES = 32 // 64 hex chars
/** Domain separation: this digest is never interchangeable with a plain SHA-256 elsewhere. */
const HASH_DOMAIN = 'giftro-api-key:v1:'

const KEY_PATTERN = /^gft_([0-9a-f]{12})_([0-9a-f]{64})$/

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  return toHex(bytes)
}

export type GeneratedApiKey = { key: string; prefix: string; secretHash: string }

/** Mints a key. The caller shows `key` once and stores only the other two. */
export async function generateApiKey(): Promise<GeneratedApiKey> {
  const prefix = randomHex(PREFIX_BYTES)
  const key = `${API_KEY_PREFIX}_${prefix}_${randomHex(SECRET_BYTES)}`
  return { key, prefix, secretHash: await hashApiKey(key) }
}

export async function hashApiKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(HASH_DOMAIN + key),
  )
  return toHex(new Uint8Array(digest))
}

/** Strict shape check first, so malformed input never reaches a lookup. */
export function parseApiKey(raw: string): { prefix: string; key: string } | null {
  const match = KEY_PATTERN.exec(raw)
  return match ? { prefix: match[1], key: raw } : null
}

/**
 * The length check is not a secret (both operands are fixed-size digests), and
 * the loop touches every byte whatever the outcome.
 */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index += 1) diff |= a[index] ^ b[index]
  return diff === 0
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/.test(hex)) return null
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

/** Does this presented key match the stored digest? */
export async function verifyApiKeySecret(key: string, storedHash: string): Promise<boolean> {
  const expected = hexToBytes(storedHash)
  if (!expected) return false
  const actual = hexToBytes(await hashApiKey(key))
  return actual !== null && constantTimeEqual(expected, actual)
}

/* ── Rows ──────────────────────────────────────────────────────────────── */

export type ApiKeyRecord = {
  id: string
  profileId: string
  name: string
  prefix: string
  /** Never leaves the server. */
  secretHash: string
  scopes: ApiScope[]
  lastUsedAt: string | null
  createdAt: string
  revokedAt: string | null
}

/** What a client is shown: everything but the hash. */
export type ApiKeyView = Omit<ApiKeyRecord, 'secretHash'>

/**
 * Explicit field by field, not a spread-minus-hash: a column added later must
 * be a deliberate decision about whether it is public, not a leak by default.
 */
export function toApiKeyView(record: ApiKeyRecord): ApiKeyView {
  return {
    id: record.id,
    profileId: record.profileId,
    name: record.name,
    prefix: record.prefix,
    scopes: record.scopes,
    lastUsedAt: record.lastUsedAt,
    createdAt: record.createdAt,
    revokedAt: record.revokedAt,
  }
}

type ApiKeyRow = {
  id: string
  profile_id: string
  name: string
  prefix: string
  secret_hash: string
  scopes: string
  last_used_at: string | null
  created_at: string
  revoked_at: string | null
}

function decodeScopes(raw: string): ApiScope[] {
  // Unknown names in the column are dropped rather than trusted: a scope this
  // build does not implement must not silently grant something.
  return raw.split(/\s+/).filter(isApiScope)
}

function toApiKey(row: ApiKeyRow): ApiKeyRecord {
  return {
    id: row.id,
    profileId: row.profile_id,
    name: row.name,
    prefix: row.prefix,
    secretHash: row.secret_hash,
    scopes: decodeScopes(row.scopes),
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
  }
}

export function encodeScopes(scopes: readonly ApiScope[]): string {
  return scopes.join(' ')
}

export async function findApiKeyByPrefix(
  db: D1Database,
  prefix: string,
): Promise<ApiKeyRecord | null> {
  const row = await db
    .prepare('SELECT * FROM api_key WHERE prefix = ?')
    .bind(prefix)
    .first<ApiKeyRow>()
  return row ? toApiKey(row) : null
}

export async function findApiKeyById(db: D1Database, id: string): Promise<ApiKeyRecord | null> {
  const row = await db.prepare('SELECT * FROM api_key WHERE id = ?').bind(id).first<ApiKeyRow>()
  return row ? toApiKey(row) : null
}

export async function listApiKeysByProfile(
  db: D1Database,
  profileId: string,
  limit = 100,
): Promise<ApiKeyRecord[]> {
  const { results } = await db
    .prepare('SELECT * FROM api_key WHERE profile_id = ? ORDER BY created_at DESC LIMIT ?')
    .bind(profileId, limit)
    .all<ApiKeyRow>()
  return results.map(toApiKey)
}

export async function insertApiKey(
  db: D1Database,
  input: {
    profileId: string
    name: string
    prefix: string
    secretHash: string
    scopes: readonly ApiScope[]
    now?: string
  },
): Promise<ApiKeyRecord> {
  const now = input.now ?? new Date().toISOString()
  const row = await db
    .prepare(
      `INSERT INTO api_key (id, profile_id, name, prefix, secret_hash, scopes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       RETURNING *`,
    )
    .bind(
      crypto.randomUUID(),
      input.profileId,
      input.name,
      input.prefix,
      input.secretHash,
      encodeScopes(input.scopes),
      now,
    )
    .first<ApiKeyRow>()

  return toApiKey(row!)
}

export async function revokeApiKey(
  db: D1Database,
  id: string,
  profileId: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE api_key SET revoked_at = ?
        WHERE id = ? AND profile_id = ? AND revoked_at IS NULL`,
    )
    .bind(now, id, profileId)
    .run()
  return (result.meta.changes ?? 0) > 0
}

/** One minute is short enough to be useful and long enough that a hot key is not a write per request. */
const LAST_USED_RESOLUTION_MS = 60_000

/**
 * Best effort: a key that authenticated did authenticate, and a failed
 * bookkeeping write must not turn a read into a 500. Throttled by what the row
 * already says, so this is one UPDATE per key per minute at most.
 */
export async function touchApiKeyLastUsed(
  db: D1Database,
  key: Pick<ApiKeyRecord, 'id' | 'lastUsedAt'>,
  now = Date.now(),
): Promise<void> {
  if (key.lastUsedAt && now - Date.parse(key.lastUsedAt) < LAST_USED_RESOLUTION_MS) return
  try {
    await db
      .prepare('UPDATE api_key SET last_used_at = ? WHERE id = ?')
      .bind(new Date(now).toISOString(), key.id)
      .run()
  } catch {
    console.warn('[api-key] could not record last use')
  }
}

/* ── Rate limits (F-122) ──────────────────────────────────────────────── */

/**
 * Tiers, not one number:
 *
 *   - ANONYMOUS -- no valid key (missing, malformed, unknown, revoked). Keyed
 *     by client IP, so guessing keys costs something. Deliberately the
 *     tightest: nothing it protects does useful work for anybody.
 *   - STANDARD  -- a key on a USER profile.
 *   - PARTNER   -- a key on an ORG profile. Orgs are the API consumers the
 *     roadmap means, and they only exist after an admin approves the request,
 *     so this tier is not something a script can self-grant.
 *
 * The same honest caveats as the IP limiter apply: KV is eventually
 * consistent, so a burst can undercount and a multi-colo spray gets more than
 * its window. This is abuse protection, not a billable quota.
 */
export const API_RATE_LIMITS = {
  ANONYMOUS: { limit: 30, windowSeconds: 60 },
  STANDARD: { limit: 120, windowSeconds: 60 },
  PARTNER: { limit: 600, windowSeconds: 60 },
} as const

export type ApiRateTier = keyof typeof API_RATE_LIMITS

export function apiKeyTier(profile: Pick<Profile, 'kind'>): ApiRateTier {
  return profile.kind === 'ORG' ? 'PARTNER' : 'STANDARD'
}

/** Exported so a test can pre-fill a window rather than making `limit + 1` calls. */
export function apiRateLimitKey(tier: ApiRateTier, subject: string, now: number): string {
  const windowMs = API_RATE_LIMITS[tier].windowSeconds * 1000
  const windowStart = Math.floor(now / windowMs) * windowMs
  return `api-rate:${tier}:${subject}:${windowStart}`
}

export type ApiRateLimitResult =
  | { allowed: true; remaining: number }
  | { allowed: false; remaining: 0; retryAfterSeconds: number }

const MIN_KV_TTL_SECONDS = 60

/** Fails open, like every other limiter here: a KV outage must not take the API down. */
export async function checkApiRateLimit(
  store: KvLike,
  tier: ApiRateTier,
  subject: string,
  now = Date.now(),
): Promise<ApiRateLimitResult> {
  const policy = API_RATE_LIMITS[tier]
  const windowMs = policy.windowSeconds * 1000
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((Math.floor(now / windowMs) * windowMs + windowMs - now) / 1000),
  )
  const key = apiRateLimitKey(tier, subject, now)

  try {
    const raw = await store.get(key)
    const parsed = raw === null ? 0 : Number(raw)
    const count = Number.isInteger(parsed) && parsed >= 0 ? parsed : 0

    if (count >= policy.limit) return { allowed: false, remaining: 0, retryAfterSeconds }

    await store.put(key, String(count + 1), {
      expirationTtl: Math.max(MIN_KV_TTL_SECONDS, policy.windowSeconds),
    })
    return { allowed: true, remaining: policy.limit - count - 1 }
  } catch {
    console.warn('[api-key] rate-limit store unavailable; allowing request')
    return { allowed: true, remaining: policy.limit }
  }
}

function rateLimited(tier: ApiRateTier, retryAfterSeconds: number): Response {
  return apiError(429, 'RATE_LIMITED', 'Too many requests. Try again in a moment.', undefined, {
    'retry-after': String(retryAfterSeconds),
    'x-ratelimit-limit': String(API_RATE_LIMITS[tier].limit),
    'x-ratelimit-remaining': '0',
  })
}

/* ── Authentication ───────────────────────────────────────────────────── */

export type ApiKeyAuth = {
  key: ApiKeyRecord
  profile: Profile
  tier: ApiRateTier
  limit: number
  remaining: number
}

export type ApiKeyAuthResult =
  | { ok: true; auth: ApiKeyAuth }
  | { ok: false; response: Response }

export type ApiKeyAuthOptions = {
  /** The SESSION KV binding. Omitted means no rate limiting (tests, or a KV-less deployment). */
  kv?: KvLike | null
  now?: number
}

/** `Authorization: Bearer <key>`, scheme case-insensitive per RFC 9110. */
export function readBearerToken(request: Request): string | null {
  const header = request.headers.get('authorization')
  if (!header) return null
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim())
  return match ? match[1] : null
}

function unauthorized(): Response {
  return apiError(
    401,
    'UNAUTHORIZED',
    'A valid API key is required.',
    undefined,
    { 'www-authenticate': 'Bearer realm="giftro"' },
  )
}

function forbidden(scope: ApiScope): Response {
  return apiError(403, 'FORBIDDEN', `This API key lacks the "${scope}" scope.`)
}

/**
 * The whole gate for one v1 request, answered in this order:
 *
 *   1. Is there a valid key? (401 otherwise -- revoked, unknown and malformed
 *      all get the same answer, so the response is not an oracle.)
 *   2. Is it under its rate limit? (429; checked before the scope so a limited
 *      client learns nothing about what it could have done.)
 *   3. Does it hold the scope this endpoint needs? (403.)
 *
 * `last_used_at` is written only after all three pass, so a rejected request
 * does not make a key look used.
 */
export async function requireApiKey(
  db: D1Database,
  request: Request,
  scope: ApiScope,
  options: ApiKeyAuthOptions = {},
): Promise<ApiKeyAuthResult> {
  const now = options.now ?? Date.now()
  const presented = readBearerToken(request)

  if (presented) {
    const parsed = parseApiKey(presented)
    if (parsed) {
      const key = await findApiKeyByPrefix(db, parsed.prefix)
      if (
        key &&
        key.revokedAt === null &&
        (await verifyApiKeySecret(presented, key.secretHash))
      ) {
        const profile = await findProfileById(db, key.profileId)
        if (profile) {
          const tier = apiKeyTier(profile)
          const limit = options.kv
            ? await checkApiRateLimit(options.kv, tier, key.id, now)
            : { allowed: true as const, remaining: API_RATE_LIMITS[tier].limit }

          if (!limit.allowed) return { ok: false, response: rateLimited(tier, limit.retryAfterSeconds) }
          if (!key.scopes.includes(scope)) return { ok: false, response: forbidden(scope) }

          await touchApiKeyLastUsed(db, key, now)
          return {
            ok: true,
            auth: {
              key,
              profile,
              tier,
              limit: API_RATE_LIMITS[tier].limit,
              remaining: limit.remaining,
            },
          }
        }
      }
    }
  }

  // A bad key is billed against the anonymous budget too, so brute-forcing one
  // is bounded by the same counter as an unauthenticated caller.
  if (options.kv) {
    const limited = await checkApiRateLimit(
      options.kv,
      'ANONYMOUS',
      clientKey(request),
      now,
    )
    if (!limited.allowed) return { ok: false, response: rateLimited('ANONYMOUS', limited.retryAfterSeconds) }
  }

  return { ok: false, response: unauthorized() }
}
