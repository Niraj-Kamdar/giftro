/**
 * Our own session, replacing Privy JWT verification now that the wallet that
 * signed a SIWS message — not whichever wallet Privy happened to list first —
 * is the authenticated identity. A cookie needs no client-side plumbing, so
 * this is what `src/lib/api/client.ts` no longer has to fetch a token for.
 *
 * The token is `address.exp.mac`: no header, no algorithm to negotiate, so
 * there is nothing for an `alg: none`-style forgery to exploit. `mac` is an
 * HMAC-SHA256 over `address.exp`, compared in constant time.
 */

import type { KvLike } from '../security/kv'
import { decodeBase64Url } from './jwt'

export type SessionConfig = {
  secret: string
  /**
   * Where revoked sessions are listed until they expire. Production passes the
   * SESSION KV binding; tests that only care about the token itself omit it, in
   * which case revocation is simply not enforced.
   */
  revocations?: KvLike
}

const SESSION_COOKIE = 'giftro-session'
/** A profile-editing site is low-risk enough that a month of "stay signed in" is a reasonable default. */
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30

const REVOKED_TOKEN_PREFIX = 'auth-session-revoked:'
const REVOKED_BEFORE_PREFIX = 'auth-session-revoked-before:'

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data))
  return new Uint8Array(signature)
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index += 1) diff |= a[index] ^ b[index]
  return diff === 0
}

export async function issueSession(
  address: string,
  secret: string,
  now = Date.now(),
): Promise<string> {
  const exp = Math.floor(now / 1000) + SESSION_TTL_SECONDS
  const payload = `${address}.${exp}`
  const mac = await hmac(secret, payload)
  return `${payload}.${encodeBase64Url(mac)}`
}

/**
 * `null` for anything wrong — expired, tampered, wrong secret, malformed.
 * An empty `secret` (the deployment has not set `SESSION_SECRET`) always
 * fails rather than HMAC-ing with an empty key, matching how the admin gate
 * fails closed on an unset `ACCESS_TEAM_DOMAIN`.
 */
export async function verifySession(
  token: string,
  secret: string,
  now = Date.now(),
): Promise<{ address: string } | null> {
  if (!secret) return null

  const parts = token.split('.')
  if (parts.length !== 3) return null

  const [address, rawExp, rawMac] = parts
  const exp = Number(rawExp)
  if (!address || !Number.isFinite(exp)) return null
  if (exp * 1000 <= now) return null

  let provided: Uint8Array
  try {
    provided = new Uint8Array(decodeBase64Url(rawMac))
  } catch {
    return null
  }

  const expected = await hmac(secret, `${address}.${rawExp}`)
  if (!constantTimeEqual(expected, provided)) return null

  return { address }
}

export function readSession(request: Request): string | null {
  const cookie = request.headers.get('cookie') ?? ''
  const match = new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`).exec(cookie)
  return match ? decodeURIComponent(match[1]) : null
}

/**
 * The token is a bearer credential, so the KV key is a fingerprint of it
 * rather than the token itself: a namespace listing must not hand somebody a
 * working session.
 */
async function tokenFingerprint(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Unix seconds a token was issued at, derived from `exp` and the TTL `issueSession` bakes in. */
function issuedAtSeconds(token: string): number | null {
  const exp = Number(token.split('.')[1])
  return Number.isFinite(exp) ? exp - SESSION_TTL_SECONDS : null
}

function secondsUntilExpiry(token: string, now: number): number {
  const exp = Number(token.split('.')[1])
  return Number.isFinite(exp) ? Math.max(0, exp - Math.floor(now / 1000)) : 0
}

/**
 * Revokes one token. Best effort: a KV outage must not block signing out or
 * deleting a profile, and the token still expires on its own.
 */
export async function revokeSession(
  config: SessionConfig,
  token: string,
  now = Date.now(),
): Promise<void> {
  if (!config.revocations) return

  const ttl = secondsUntilExpiry(token, now)
  if (ttl === 0) return

  try {
    await config.revocations.put(
      `${REVOKED_TOKEN_PREFIX}${await tokenFingerprint(token)}`,
      '1',
      // KV's minimum TTL is 60s; a token closer than that to expiry is not
      // worth the write, and waiting 60s for it to lapse is not worth a bug.
      { expirationTtl: Math.max(60, ttl) },
    )
  } catch {
    console.warn('[auth] revocation store unavailable; token expires on its own')
  }
}

/**
 * Revokes every session for an address issued at or before `now`. The cutoff
 * is a timestamp, not a ban: signing in again after it issues a token with a
 * later `issuedAt`, which verifies normally. This is what a deleted profile
 * needs, since its outstanding tokens cannot be enumerated one by one.
 *
 * One-second granularity means a sign-in in the same second as the revoke is
 * caught too; the next attempt a second later succeeds.
 */
export async function revokeSessionsFor(
  config: SessionConfig,
  address: string,
  now = Date.now(),
): Promise<void> {
  if (!config.revocations) return

  try {
    await config.revocations.put(
      `${REVOKED_BEFORE_PREFIX}${address}`,
      String(Math.floor(now / 1000)),
      {
        expirationTtl: SESSION_TTL_SECONDS,
      },
    )
  } catch {
    console.warn('[auth] revocation store unavailable; sessions expire on their own')
  }
}

/**
 * Whether this token is on either revocation list. A KV failure fails open,
 * matching the rate limiter and the nonce store: a store outage must not sign
 * everybody out, and the MAC plus expiry still apply in full.
 */
async function isRevoked(config: SessionConfig, token: string): Promise<boolean> {
  if (!config.revocations) return false

  try {
    if (await config.revocations.get(`${REVOKED_TOKEN_PREFIX}${await tokenFingerprint(token)}`)) {
      return true
    }

    const address = token.split('.')[0]
    const cutoff = Number(await config.revocations.get(`${REVOKED_BEFORE_PREFIX}${address}`))
    if (!Number.isFinite(cutoff)) return false

    const issuedAt = issuedAtSeconds(token)
    return issuedAt !== null && issuedAt <= cutoff
  } catch {
    console.warn('[auth] revocation store unavailable; allowing the token on its own merits')
    return false
  }
}

/**
 * Read, verify and check revocation in one call. This is what a request path
 * should use instead of `readSession` + `verifySession`, so a revoked cookie
 * cannot be honoured by forgetting one of the steps.
 */
export async function verifyRequestSession(
  request: Request,
  config: SessionConfig,
  now = Date.now(),
): Promise<{ address: string } | null> {
  const token = readSession(request)
  if (!token) return null

  const session = await verifySession(token, config.secret, now)
  if (!session) return null

  return (await isRevoked(config, token)) ? null : session
}

export type CookieOptions = { secure: boolean }

/**
 * No `Domain` attribute, deliberately: the cookie stays host-only. Giftro
 * answers on one hostname — the signed-in surface is `giftro.fun/app`, not a
 * subdomain — so widening it to `.giftro.fun` would buy nothing and hand the
 * session to every subdomain that ever gets parked on the zone. If a second
 * hostname is ever added, widen it here rather than at the call sites, and note
 * that `verifySignIn` binds the SIWS message to the exact host it was issued
 * for (`src/lib/api/session.ts`), which would need the same treatment.
 */
export function cookieOptionsFromRequest(request: Request): CookieOptions {
  return { secure: new URL(request.url).protocol === 'https:' }
}

/** Low-level cookie serialiser shared with the nonce cookie in `src/lib/api/session.ts`. */
export function serializeCookie(
  name: string,
  value: string,
  options: {
    maxAge: number
    httpOnly?: boolean
    secure?: boolean
    sameSite?: 'Lax' | 'Strict' | 'None'
    path?: string
  },
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path ?? '/'}`,
    `Max-Age=${options.maxAge}`,
  ]
  if (options.httpOnly) parts.push('HttpOnly')
  if (options.sameSite) parts.push(`SameSite=${options.sameSite}`)
  if (options.secure) parts.push('Secure')
  return parts.join('; ')
}

export function sessionCookie(token: string, options: CookieOptions): string {
  return serializeCookie(SESSION_COOKIE, token, {
    maxAge: SESSION_TTL_SECONDS,
    httpOnly: true,
    sameSite: 'Lax',
    secure: options.secure,
  })
}

export function clearSessionCookie(options: CookieOptions): string {
  return serializeCookie(SESSION_COOKIE, '', {
    maxAge: 0,
    httpOnly: true,
    sameSite: 'Lax',
    secure: options.secure,
  })
}

/**
 * Falls back to a fixed dev-only string under `import.meta.env.DEV`, matching
 * how the admin gate already bypasses in dev — local development still needs
 * no setup and no `.env` edit. In production an unset `SESSION_SECRET` yields
 * an empty secret, which `verifySession` always rejects: fails toward
 * "nobody is signed in," never toward "anybody is."
 */
export function sessionConfigFromEnv(env: {
  SESSION_SECRET: string
  SESSION?: KvLike
}): SessionConfig {
  const DEV_SECRET = 'dev-only-insecure-session-secret'
  return {
    secret: env.SESSION_SECRET || (import.meta.env.DEV ? DEV_SECRET : ''),
    revocations: env.SESSION,
  }
}
