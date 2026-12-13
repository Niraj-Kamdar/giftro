/**
 * Nonce → verify → cookie: the three requests that turn a wallet signature
 * into a session. `GET /api/auth/session` — the sign-up-vs-sign-in fork the
 * landing page and onboarding already depend on — lives in `auth.ts`.
 */

import { isFreshIssuedAt, parseSiwsMessage, verifySiwsSignature } from '../auth/siws'
import type { KvLike } from '../security/kv'
import {
  clearSessionCookie,
  cookieOptionsFromRequest,
  forgetSession,
  issueSession,
  listSessions,
  readSession,
  recordSession,
  revokeOtherSessions,
  revokeSession,
  sessionCookie,
  serializeCookie,
  touchSession,
  verifyRequestSession,
  verifySession,
  type SessionConfig,
} from '../auth/session'
import { findProfileByOwnerId } from '../db/profile'
import { apiError, json, readJsonBody } from './http'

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

export function readNonceCookie(request: Request): string | null {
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
 * a table to store and clean up. One-time use comes from two places: `verify`
 * clears this cookie in its response, and it marks the nonce spent in KV (when
 * a store is wired in) so a replayer who ignores `Set-Cookie` still fails.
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

const SPENT_NONCE_PREFIX = 'auth-nonce:'

/**
 * Marks a nonce spent and reports whether this caller was the one that spent
 * it. `false` means it was already there: a replay.
 *
 * The cookie check alone is not replay protection. Clearing the cookie is an
 * instruction to a browser, and a replayer is not a browser — it can send the
 * same captured request again for the whole five-minute freshness window and
 * pass every check. This is the server-side half that makes the nonce
 * single-use.
 *
 * Like the rate limiter, this is KV and therefore eventually consistent: two
 * simultaneous replays can both read "unspent". It closes the realistic case
 * (a captured request replayed later), not a race. A KV failure fails open,
 * deliberately, so a store outage does not take sign-in down with it.
 */
async function consumeNonce(store: KvLike, nonce: string): Promise<boolean> {
  const key = `${SPENT_NONCE_PREFIX}${nonce}`
  try {
    if (await store.get(key)) return false
    await store.put(key, '1', { expirationTtl: NONCE_TTL_SECONDS })
    return true
  } catch {
    // Never log the nonce itself: it is a bearer token for one sign-in.
    console.warn('[auth] nonce store unavailable; replay protection degraded')
    return true
  }
}

export async function handleVerify(
  db: D1Database,
  request: Request,
  config: SessionConfig,
  nonceStore?: KvLike,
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
  // branch above for anything that honours Set-Cookie. The KV marker covers
  // the rest: a captured request sent again verbatim.
  if (nonceStore && !(await consumeNonce(nonceStore, fields.nonce))) {
    return jsonWithCookies(
      {
        error: {
          code: 'UNAUTHORIZED',
          message: 'This sign-in request has already been used. Try again.',
        },
      },
      401,
      [clearedNonce],
    )
  }

  const host = new URL(request.url).host
  if (fields.domain !== host || !isFreshIssuedAt(fields.issuedAt)) {
    return jsonWithCookies(
      {
        error: {
          code: 'UNAUTHORIZED',
          message: 'This sign-in message is stale or was not for this site.',
        },
      },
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

  // A different wallet is a different session: the old cookie is replaced
  // below, but replacing it only tells the browser. If the old token was
  // captured, it would otherwise stay valid for its full 30 days, so it is
  // revoked in KV too. Same wallet re-signing in is a refresh, not a switch.
  const previousToken = readSession(request)
  if (previousToken) {
    const previous = await verifySession(previousToken, config.secret)
    if (previous && previous.address !== fields.address) {
      await revokeSession(config, previousToken)
      await forgetSession(config, previousToken)
    }
  }

  const token = await issueSession(fields.address, config.secret)
  await recordSession(config, token, request.headers.get('user-agent'))
  const profile = await findProfileByOwnerId(db, fields.address)

  return jsonWithCookies({ address: fields.address, profile }, 200, [
    clearedNonce,
    sessionCookie(token, cookieOptions),
  ])
}

/**
 * Signs out this browser: the cookie is cleared, and the token is revoked and
 * dropped from the session list so the device disappears from F-023's view
 * immediately rather than at expiry. Both KV halves are best effort by design
 * (a store outage must not trap somebody signed in).
 */
export async function handleLogout(
  request: Request,
  config?: SessionConfig,
): Promise<Response> {
  const token = readSession(request)
  if (token && config) {
    await revokeSession(config, token)
    await forgetSession(config, token)
  }

  return jsonWithCookies({ ok: true }, 200, [clearSessionCookie(cookieOptionsFromRequest(request))])
}

/* ── F-023: where am I signed in ──────────────────────────────────────── */

/** `GET /api/account/sessions` -- every live device for this cookie's wallet. */
export async function handleListSessions(
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const auth = await verifyRequestSession(request, config)
  if (!auth) return apiError(401, 'UNAUTHORIZED', 'Sign in with your wallet to do this.')

  const token = readSession(request)!
  // Also the write path for lastSeenAt, throttled in the auth layer.
  await touchSession(config, token)

  return json({ sessions: await listSessions(config, token) })
}

/**
 * `POST /api/account/sessions/revoke-others` -- ends every other device and
 * re-issues this one. The replacement cookie is set here, so the caller stays
 * signed in; a client that ignores `Set-Cookie` revokes itself too, which is
 * the safe direction.
 */
export async function handleRevokeOtherSessions(
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const auth = await verifyRequestSession(request, config)
  if (!auth) return apiError(401, 'UNAUTHORIZED', 'Sign in with your wallet to do this.')

  const token = readSession(request)!
  const fresh = await revokeOtherSessions(
    config,
    token,
    request.headers.get('user-agent'),
  )
  if (!fresh) return apiError(401, 'UNAUTHORIZED', 'Sign in with your wallet to do this.')

  return jsonWithCookies({ ok: true }, 200, [
    sessionCookie(fresh, cookieOptionsFromRequest(request)),
  ])
}
