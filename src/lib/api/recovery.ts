/**
 * F-035: email magic-link recovery.
 *
 * Two endpoints, and the shape of both is a privacy decision:
 *
 *   POST /api/recovery/request  { email }
 *     Always answers the same thing for a reachable address, whether or not
 *     any profile has it. Otherwise this endpoint is an account-existence
 *     oracle. It writes one outbox row per matching profile -- the email body
 *     is the only place the token ever appears -- and no provider is bound in
 *     this deployment, so the row stays PENDING.
 *
 *   POST /api/recovery/verify   { token }
 *     Consumes the token exactly once (guarded UPDATE, expiry in the same
 *     statement) and issues the ordinary SIWS session cookie for the profile's
 *     primary wallet. Recovery is an alternate way to *authenticate*, not a
 *     second ownership model: everything after it is the same session.
 *
 * Known limit, said out loud: the address is set by the owner but never
 * verified by this deployment, and recovery trusts it. A wrong address is
 * therefore a recovery risk for that profile, which is why the email is
 * optional and never public.
 */

import {
  cookieOptionsFromRequest,
  issueSession,
  recordSession,
  sessionCookie,
  type SessionConfig,
} from '../auth/session'
import { findProfileById } from '../db/profile'
import {
  consumeRecoveryToken,
  findProfilesByEmail,
  insertRecoveryToken,
} from '../db/recovery'
import { enqueueNotificationEmail } from '../notification/store'
import { validateEmail } from '../onboarding/email'
import {
  generateRecoveryToken,
  hashRecoveryToken,
  RECOVERY_TTL_MINUTES,
  recoveryEmail,
  recoveryExpiry,
} from '../recovery/token'
import { isRecord } from '../validation/field'
import { apiError, invalidBody, json, readJsonBody } from './http'

/** One request per address per minute; the same best-effort KV as rate limiting. */
const REQUEST_THROTTLE_SECONDS = 60
/** A shared inbox with more profiles than this gets the first few links only. */
const MAX_LINKS_PER_REQUEST = 5

export async function handleRequestRecovery(
  db: D1Database,
  request: Request,
  config: SessionConfig,
  now = Date.now(),
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const raw = isRecord(body.body) ? body.body.email : undefined
  if (typeof raw !== 'string') {
    return invalidBody([{ field: 'email', reason: 'REQUIRED' }])
  }

  const parsed = validateEmail(raw)
  if (!parsed.ok) return invalidBody([{ field: 'email', reason: parsed.reason }])

  const emailHash = await hashRecoveryToken(parsed.email)
  const throttleKey = `recovery-request:${emailHash}`

  if (config.revocations) {
    try {
      if (await config.revocations.get(throttleKey)) return json({ ok: true })
      await config.revocations.put(throttleKey, '1', {
        expirationTtl: REQUEST_THROTTLE_SECONDS,
      })
    } catch {
      // Store down: the generic answer and single-use tokens still hold.
    }
  }

  const candidates = await findProfilesByEmail(db, parsed.email)
  const origin = new URL(request.url).origin
  const expiresAt = recoveryExpiry(now)

  for (const candidate of candidates.slice(0, MAX_LINKS_PER_REQUEST)) {
    const token = generateRecoveryToken()
    await insertRecoveryToken(db, candidate.profileId, await hashRecoveryToken(token), expiresAt)

    // The outbox is the whole delivery mechanism until a provider is bound.
    const message = recoveryEmail(token, candidate.handle, origin)
    await enqueueNotificationEmail(db, {
      profileId: candidate.profileId,
      notificationId: null,
      subject: message.subject,
      body: message.body,
    })
  }

  return json({ ok: true, expiresInMinutes: RECOVERY_TTL_MINUTES })
}

/**
 * Exchanges a magic link for a session cookie.
 *
 * The token is the only credential: it was mailed to an address the owner set,
 * and it proves nothing about a wallet. That is the point of recovery, and the
 * reason the token is single-use and short-lived.
 */
export async function handleVerifyRecovery(
  db: D1Database,
  request: Request,
  config: SessionConfig,
  now = Date.now(),
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const raw = isRecord(body.body) ? body.body.token : undefined
  if (typeof raw !== 'string' || !raw.trim()) {
    return invalidBody([{ field: 'token', reason: 'REQUIRED' }])
  }

  const consumed = await consumeRecoveryToken(
    db,
    await hashRecoveryToken(raw),
    new Date(now).toISOString(),
  )
  if (!consumed) {
    return apiError(400, 'INVALID_HANDLE', 'That recovery link is invalid or has expired.')
  }

  const profile = await findProfileById(db, consumed.profileId)
  if (!profile?.ownerId) {
    return apiError(400, 'INVALID_HANDLE', 'That recovery link is invalid or has expired.')
  }

  const token = await issueSession(profile.ownerId, config.secret, now)
  await recordSession(config, token, request.headers.get('user-agent'), now)

  return json(
    { ok: true, handle: profile.handle },
    200,
    { 'set-cookie': sessionCookie(token, cookieOptionsFromRequest(request)) },
  )
}
