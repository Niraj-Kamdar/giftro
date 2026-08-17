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

import { decodeBase64Url } from './jwt'

export type SessionConfig = { secret: string }

const SESSION_COOKIE = 'giftro-session'
/** A profile-editing site is low-risk enough that a month of "stay signed in" is a reasonable default. */
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30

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

export type CookieOptions = { secure: boolean; domain?: string }

/**
 * Scoped to `.giftro.fun` rather than the exact host in production, so any
 * subdomain of `giftro.fun` can share one session. Local dev has no such
 * subdomain split, and `Domain=localhost` is not a value browsers honour, so
 * it is omitted there — the cookie falls back to the exact host, which is
 * all one dev server needs.
 */
export function cookieOptionsFromRequest(request: Request): CookieOptions {
  const url = new URL(request.url)
  return {
    secure: url.protocol === 'https:',
    domain: url.hostname === 'giftro.fun' || url.hostname.endsWith('.giftro.fun') ? '.giftro.fun' : undefined,
  }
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
    domain?: string
    path?: string
  },
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${options.path ?? '/'}`, `Max-Age=${options.maxAge}`]
  if (options.httpOnly) parts.push('HttpOnly')
  if (options.sameSite) parts.push(`SameSite=${options.sameSite}`)
  if (options.secure) parts.push('Secure')
  if (options.domain) parts.push(`Domain=${options.domain}`)
  return parts.join('; ')
}

export function sessionCookie(token: string, options: CookieOptions): string {
  return serializeCookie(SESSION_COOKIE, token, {
    maxAge: SESSION_TTL_SECONDS,
    httpOnly: true,
    sameSite: 'Lax',
    secure: options.secure,
    domain: options.domain,
  })
}

export function clearSessionCookie(options: CookieOptions): string {
  return serializeCookie(SESSION_COOKIE, '', {
    maxAge: 0,
    httpOnly: true,
    sameSite: 'Lax',
    secure: options.secure,
    domain: options.domain,
  })
}

/**
 * Falls back to a fixed dev-only string under `import.meta.env.DEV`, matching
 * how the admin gate already bypasses in dev — local development still needs
 * no setup and no `.env` edit. In production an unset `SESSION_SECRET` yields
 * an empty secret, which `verifySession` always rejects: fails toward
 * "nobody is signed in," never toward "anybody is."
 */
export function sessionConfigFromEnv(env: { SESSION_SECRET: string }): SessionConfig {
  const DEV_SECRET = 'dev-only-insecure-session-secret'
  return { secret: env.SESSION_SECRET || (import.meta.env.DEV ? DEV_SECRET : '') }
}
