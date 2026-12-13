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
  /**
   * Where the list of live sessions is kept (F-023), so a person can see where
   * they are signed in and revoke the rest. Same KV namespace as `revocations`
   * in production; separate here because a test may want one without the other.
   */
  sessions?: KvLike
}

const SESSION_COOKIE = 'giftro-session'
/** A profile-editing site is low-risk enough that a month of "stay signed in" is a reasonable default. */
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30

const REVOKED_TOKEN_PREFIX = 'auth-session-revoked:'
const REVOKED_BEFORE_PREFIX = 'auth-session-revoked-before:'

/** One JSON array per address; see `recordSession` for why it is not KV list(). */
const SESSION_INDEX_PREFIX = 'auth-sessions:'
/** Enough to recognise your devices, few enough to read in one KV value. */
const MAX_RECORDED_SESSIONS = 10
/** `lastSeenAt` is written at most this often, so a browse does not write per request. */
const LAST_SEEN_THROTTLE_SECONDS = 5 * 60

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

/* ── F-023: the list of live sessions ─────────────────────────────────── */

/**
 * One signed-in device. `fp` is a fingerprint of the bearer token and is
 * deliberately never returned to a client: a namespace read must not hand
 * somebody a working session (same rule as revocation keys).
 */
type SessionEntry = {
  id: string
  fp: string
  /** Unix seconds the token was issued, used for the wallet-wide cutoff. */
  issuedAt: number
  createdAt: string
  lastSeenAt: string
  userAgent: string | null
}

export type SessionSummary = {
  id: string
  createdAt: string
  lastSeenAt: string
  userAgent: string | null
  /** The browser asking. The one REVOKE OTHERS keeps. */
  current: boolean
}

function indexKey(address: string): string {
  return `${SESSION_INDEX_PREFIX}${address}`
}

function isEntry(value: unknown): value is SessionEntry {
  if (typeof value !== 'object' || value === null) return false
  const entry = value as Record<string, unknown>
  return (
    typeof entry.id === 'string' &&
    typeof entry.fp === 'string' &&
    typeof entry.issuedAt === 'number' &&
    typeof entry.createdAt === 'string' &&
    typeof entry.lastSeenAt === 'string' &&
    (entry.userAgent === null || typeof entry.userAgent === 'string')
  )
}

async function readSessionEntries(
  config: SessionConfig,
  address: string,
  now: number,
): Promise<SessionEntry[]> {
  if (!config.sessions) return []

  try {
    const raw = await config.sessions.get(indexKey(address))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []

    const expiry = Math.floor(now / 1000) - SESSION_TTL_SECONDS
    return parsed.filter(isEntry).filter((entry) => entry.issuedAt > expiry)
  } catch {
    // A corrupt value is treated as an empty list: losing the display of a
    // session must never make the session itself fail to verify.
    return []
  }
}

async function writeSessionEntries(
  config: SessionConfig,
  address: string,
  entries: SessionEntry[],
): Promise<void> {
  if (!config.sessions) return

  try {
    await config.sessions.put(indexKey(address), JSON.stringify(entries), {
      expirationTtl: SESSION_TTL_SECONDS,
    })
  } catch {
    console.warn('[auth] session list unavailable; the session itself is unaffected')
  }
}

/**
 * A short human label for the device. Pure, so it is tested without a browser
 * and never has to store the raw user agent, which is a fingerprint.
 */
export function summarizeUserAgent(raw: string | null | undefined): string | null {
  if (!raw) return null

  // Order matters: Edge and Chrome both say Safari, Chrome says Safari too.
  const browser = /Edg\//.test(raw)
    ? 'Edge'
    : /OPR\//.test(raw)
      ? 'Opera'
      : /Firefox\//.test(raw)
        ? 'Firefox'
        : /Chrome\//.test(raw)
          ? 'Chrome'
          : /Safari\//.test(raw)
            ? 'Safari'
            : 'Browser'

  const os = /iPhone|iPad|iPod/.test(raw)
    ? 'iOS'
    : /Android/.test(raw)
      ? 'Android'
      : /Windows/.test(raw)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(raw)
          ? 'macOS'
          : /Linux/.test(raw)
            ? 'Linux'
            : null

  return os ? `${browser} on ${os}` : browser
}

/**
 * Records a newly issued token so it can be listed later. Best effort: the
 * session is the signed cookie, and a KV outage must not stop sign-in.
 *
 * One JSON array per address rather than `KV.list()`: `KvLike` is deliberately
 * two methods, and listing a namespace on every sign-in would read every key
 * in it to find one address's.
 */
export async function recordSession(
  config: SessionConfig,
  token: string,
  userAgent: string | null = null,
  now = Date.now(),
): Promise<void> {
  if (!config.sessions) return

  const address = token.split('.')[0]
  const issuedAt = issuedAtSeconds(token)
  if (!address || issuedAt === null) return

  const fp = await tokenFingerprint(token)
  const stamp = new Date(now).toISOString()
  const entries = await readSessionEntries(config, address, now)

  await writeSessionEntries(config, address, [
    {
      id: crypto.randomUUID(),
      fp,
      issuedAt,
      createdAt: new Date(issuedAt * 1000).toISOString(),
      lastSeenAt: stamp,
      userAgent: summarizeUserAgent(userAgent),
    },
    ...entries.filter((entry) => entry.fp !== fp),
  ].slice(0, MAX_RECORDED_SESSIONS))
}

/**
 * Moves `lastSeenAt` for this token, at most once per throttle window. Also
 * adds the entry when it is missing, which is how a session issued before the
 * registry existed becomes visible on its next page load.
 */
export async function touchSession(
  config: SessionConfig,
  token: string,
  now = Date.now(),
): Promise<void> {
  if (!config.sessions) return

  const address = token.split('.')[0]
  if (!address) return

  const fp = await tokenFingerprint(token)
  const entries = await readSessionEntries(config, address, now)
  const entry = entries.find((candidate) => candidate.fp === fp)

  if (!entry) {
    await recordSession(config, token, null, now)
    return
  }

  const lastSeen = Date.parse(entry.lastSeenAt)
  if (Number.isFinite(lastSeen) && now - lastSeen < LAST_SEEN_THROTTLE_SECONDS * 1000) return

  await writeSessionEntries(
    config,
    address,
    entries.map((candidate) =>
      candidate.fp === fp ? { ...candidate, lastSeenAt: new Date(now).toISOString() } : candidate,
    ),
  )
}

/** Revoked by token or by wallet-wide cutoff, checked per listed entry. */
async function entryRevoked(
  config: SessionConfig,
  address: string,
  entry: SessionEntry,
): Promise<boolean> {
  if (!config.revocations) return false

  try {
    if (await config.revocations.get(`${REVOKED_TOKEN_PREFIX}${entry.fp}`)) return true

    const raw = await config.revocations.get(`${REVOKED_BEFORE_PREFIX}${address}`)
    if (raw === null) return false

    const cutoff = Number(raw)
    return Number.isFinite(cutoff) && entry.issuedAt <= cutoff
  } catch {
    return false
  }
}

/** Every live device for this token's wallet, newest first, current marked. */
export async function listSessions(
  config: SessionConfig,
  token: string,
  now = Date.now(),
): Promise<SessionSummary[]> {
  const address = token.split('.')[0]
  if (!address) return []

  const fp = await tokenFingerprint(token)
  const entries = await readSessionEntries(config, address, now)
  const live: SessionSummary[] = []

  for (const entry of entries) {
    if (await entryRevoked(config, address, entry)) continue
    live.push({
      id: entry.id,
      createdAt: entry.createdAt,
      lastSeenAt: entry.lastSeenAt,
      userAgent: entry.userAgent,
      current: entry.fp === fp,
    })
  }

  return live.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/**
 * Revokes every other session for this wallet and returns a replacement token
 * for the current browser.
 *
 * The replacement is issued one second in the future on purpose: the cutoff is
 * a whole second and "issued at or before" revokes, so a token minted in the
 * same second as the cutoff would revoke itself. The response re-sets the
 * cookie, so the current device never notices.
 */
export async function revokeOtherSessions(
  config: SessionConfig,
  token: string,
  userAgent: string | null = null,
  now = Date.now(),
): Promise<string | null> {
  const address = token.split('.')[0]
  if (!address) return null

  await revokeSessionsFor(config, address, now)
  await writeSessionEntries(config, address, [])

  const fresh = await issueSession(address, config.secret, now + 1000)
  await recordSession(config, fresh, userAgent, now + 1000)
  return fresh
}

/** Drops this token from the list (logout). The revocation entry is separate. */
export async function forgetSession(
  config: SessionConfig,
  token: string,
  now = Date.now(),
): Promise<void> {
  if (!config.sessions) return

  const address = token.split('.')[0]
  if (!address) return

  const fp = await tokenFingerprint(token)
  const entries = await readSessionEntries(config, address, now)
  await writeSessionEntries(
    config,
    address,
    entries.filter((entry) => entry.fp !== fp),
  )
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
    sessions: env.SESSION,
  }
}
