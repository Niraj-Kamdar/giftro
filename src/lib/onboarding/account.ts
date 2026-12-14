/**
 * The contact email's storage and its one endpoint.
 *
 * Privacy shape, deliberately: the address lives in its own table keyed by
 * profile id (migration 0009), the only reader is `GET`/`PATCH` through an
 * authenticated session, and the response contains nothing but the caller's
 * own address. It is never joined into a sheet, search, sitemap or metadata
 * read, so there is no public response it could ride along in.
 *
 * Two internal readers exist and both are scoped: the recovery flow decides
 * whether a spent link may mark this address verified, and the notification
 * writer only queues email to an address that already has been. Neither
 * returns the address to anybody but its owner.
 */

import type { SessionConfig } from '../auth/session'
import { resolveAuthenticatedWallet } from '../auth/ownership'
import { findProfileByOwnerId } from '../db/profile'
import { isRecord } from '../validation/field'
import { apiError, invalidBody, json, readJsonBody } from '../api/http'
import { validateEmail } from './email'

export async function findAccountEmail(
  db: D1Database,
  profileId: string,
): Promise<string | null> {
  const row = await db
    .prepare('SELECT email FROM account_email WHERE profile_id = ?')
    .bind(profileId)
    .first<{ email: string }>()
  return row?.email ?? null
}

export type AccountEmail = {
  email: string
  /** `null` until a recovery link sent to this address was actually spent. */
  verifiedAt: string | null
}

export async function findAccountEmailRecord(
  db: D1Database,
  profileId: string,
): Promise<AccountEmail | null> {
  const row = await db
    .prepare('SELECT email, verified_at FROM account_email WHERE profile_id = ?')
    .bind(profileId)
    .first<{ email: string; verified_at: string | null }>()

  return row ? { email: row.email, verifiedAt: row.verified_at } : null
}

/**
 * Sets the address. A CHANGED address starts unverified again -- the old proof
 * was about the old inbox -- while re-saving the same one keeps its proof.
 */
export async function setAccountEmail(
  db: D1Database,
  profileId: string,
  email: string,
  now = new Date().toISOString(),
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO account_email (profile_id, email, created_at, updated_at, verified_at)
       VALUES (?, ?, ?, ?, NULL)
       ON CONFLICT (profile_id) DO UPDATE SET
         email = excluded.email,
         verified_at = CASE
           WHEN account_email.email = excluded.email THEN account_email.verified_at
           ELSE NULL
         END,
         updated_at = excluded.updated_at`,
    )
    .bind(profileId, email, now, now)
    .run()
}

/**
 * Proof of control, recorded only by spending a recovery link. The `email`
 * match is the point: a link mailed to the old address must not verify a new
 * one typed in between. Returns whether anything changed.
 */
export async function markAccountEmailVerified(
  db: D1Database,
  profileId: string,
  email: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE account_email
          SET verified_at = ?, updated_at = ?
        WHERE profile_id = ? AND email = ? AND verified_at IS NULL`,
    )
    .bind(now, now, profileId, email)
    .run()

  return (result.meta.changes ?? 0) > 0
}

export async function clearAccountEmail(db: D1Database, profileId: string): Promise<void> {
  await db.prepare('DELETE FROM account_email WHERE profile_id = ?').bind(profileId).run()
}

/**
 * `PATCH /api/account/email` with `{ email: string | null }`.
 *
 * Resolves the profile from the session wallet rather than a handle in the
 * URL: there is nothing to authorise beyond "your own account", and taking the
 * handle from the caller would invite a check that could be forgotten. `null`
 * or an empty string clears the address.
 */
export async function handleUpdateEmail(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth.response

  const profile = await findProfileByOwnerId(db, auth.wallet.walletAddress)
  if (!profile) return apiError(404, 'NOT_FOUND', 'This wallet does not own a giftro.')

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const raw = isRecord(body.body) ? body.body.email : undefined
  if (raw === null || raw === '') {
    await clearAccountEmail(db, profile.id)
    return json({ email: null })
  }
  if (typeof raw !== 'string') {
    return invalidBody([{ field: 'email', reason: 'EXPECTED_STRING' }])
  }

  const parsed = validateEmail(raw)
  if (!parsed.ok) return invalidBody([{ field: 'email', reason: parsed.reason }])

  await setAccountEmail(db, profile.id, parsed.email)
  return json({ email: parsed.email })
}
