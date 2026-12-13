/**
 * Nonce → verify → cookie: the three requests that turn a wallet signature
 * into a session. `GET /api/auth/session` — the sign-up-vs-sign-in fork the
 * landing page and onboarding already depend on — lives in `auth.ts`.
 */

import { isFreshIssuedAt, parseSiwsMessage, verifySiwsSignature } from '../auth/siws'
import {
  clearSessionCookie,
  cookieOptionsFromRequest,
  issueSession,
  sessionCookie,
  serializeCookie,
  type SessionConfig,
} from '../auth/session'
import { findProfileByOwnerId } from '../db/profile'
import { apiError, readJsonBody } from './http'

const NONCE_COOKIE = 'giftro-nonce'
/** Matches `MAX_AGE_MS` in `siws.ts` — a nonce that outlives the message it guards is pointless. */
const NONCE_TTL_SECONDS = 5 * 60

/**
 * Denial-of-service bounds, not format rules. A SIWS message is a few hundred
 * characters and a base64 Ed25519 signature is 88; anything far past that is
 * refused before the message regex or base64 decode runs over it.
 */
const MAX_MESSAGE_LENGTH = 1024
const MAX_SIGNATURE_LENGTH = 256

function readNonceCookie(request: Request): string | null {
  const cookie = request.headers.get('cookie') ?? ''
  const match = /(?:^|;\s*)giftro-nonce=([^;]+)/.exec(cookie)
  return match ? decodeURIComponent(match[1]) : null
}

/** Every route here answers JSON and sets at least one cookie — `json()` in `http.ts` can't carry two `Set-Cookie` headers through an object literal. */
function jsonWithCookies(body: unknown, status: number, cookies: string[]): Response {
  const headers = new Headers({ 'content-type': 'application/json; charset=utf-8' })
  for (const cookie of cookies) headers.append('set-cookie', cookie)
  return new Response(JSON.stringify(body), { status, headers })
}

/**
 * Hands out a nonce and stamps it in a cookie so `verify` can check the
 * message it receives asked for a nonce this server actually issued, without
 * a table to store and clean up. One-time use comes from `verify` clearing
 * this cookie, not from marking the nonce spent anywhere.
 */
export function handleNonce(request: Request): Response {
  const nonce = crypto.randomUUID()
  const issuedAt = new Date().toISOString()

  const cookie = serializeCookie(NONCE_COOKIE, nonce, {
    maxAge: NONCE_TTL_SECONDS,
    httpOnly: true,
    sameSite: 'Lax',
    secure: cookieOptionsFromRequest(request).secure,
  })

  return jsonWithCookies({ nonce, issuedAt }, 200, [cookie])
}

export async function handleVerify(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  if (!config.secret) {
    return apiError(401, 'UNAUTHORIZED', 'Sign-in is not configured on this deployment.')
  }

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const { message, signature } = (body.body ?? {}) as { message?: unknown; signature?: unknown }
  if (typeof message !== 'string' || typeof signature !== 'string') {
    return apiError(400, 'INVALID_JSON', 'message and signature are required.')
  }
  if (message.length > MAX_MESSAGE_LENGTH || signature.length > MAX_SIGNATURE_LENGTH) {
    return apiError(400, 'INVALID_JSON', 'message or signature is too long.')
  }

  const fields = parseSiwsMessage(message)
  if (!fields) return apiError(401, 'UNAUTHORIZED', 'Malformed sign-in message.')

  const cookieOptions = cookieOptionsFromRequest(request)
  const clearedNonce = serializeCookie(NONCE_COOKIE, '', {
    maxAge: 0,
    httpOnly: true,
    sameSite: 'Lax',
    secure: cookieOptions.secure,
  })

  const nonceCookie = readNonceCookie(request)
  if (!nonceCookie || nonceCookie !== fields.nonce) {
    return jsonWithCookies(
      { error: { code: 'UNAUTHORIZED', message: 'This sign-in request has expired. Try again.' } },
      401,
      [clearedNonce],
    )
  }

  // Clearing the nonce cookie here makes replay fail on the "no nonce cookie"
  // branch above regardless of what happens next — a nonce is spent the
  // moment it is checked, not only once the whole request succeeds.
  const host = new URL(request.url).host
  if (fields.domain !== host || !isFreshIssuedAt(fields.issuedAt)) {
    return jsonWithCookies(
      { error: { code: 'UNAUTHORIZED', message: 'This sign-in message is stale or was not for this site.' } },
      401,
      [clearedNonce],
    )
  }

  const verified = await verifySiwsSignature({ message, signature, address: fields.address })
  if (!verified) {
    return jsonWithCookies(
      { error: { code: 'UNAUTHORIZED', message: 'Invalid signature.' } },
      401,
      [clearedNonce],
    )
  }

  const token = await issueSession(fields.address, config.secret)
  const profile = await findProfileByOwnerId(db, fields.address)

  return jsonWithCookies({ address: fields.address, profile }, 200, [
    clearedNonce,
    sessionCookie(token, cookieOptions),
  ])
}

export function handleLogout(request: Request): Response {
  return jsonWithCookies({ ok: true }, 200, [clearSessionCookie(cookieOptionsFromRequest(request))])
}
