/**
 * The contact email's storage and its one endpoint.
 *
 * Privacy shape, deliberately: the address lives in its own table keyed by
 * profile id (migration 0009), the only reader is `GET`/`PATCH` through an
 * authenticated session, and the response contains nothing but the caller's
 * own address. It is never joined into a sheet, search, sitemap or metadata
 * read, so there is no public response it could ride along in.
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

export async function setAccountEmail(
  db: D1Database,
  profileId: string,
  email: string,
  now = new Date().toISOString(),
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO account_email (profile_id, email, created_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (profile_id) DO UPDATE SET email = excluded.email, updated_at = excluded.updated_at`,
    )
    .bind(profileId, email, now, now)
    .run()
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
