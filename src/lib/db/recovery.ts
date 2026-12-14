/**
 * F-035: the database half of email recovery.
 *
 * Only a hash of the token is stored. Consumption is one UPDATE with
 * `used_at IS NULL` and an expiry check in the same statement, so a replay --
 * or two clicks racing -- matches at most one caller and no sweep has to have
 * run first.
 */

export type RecoveryCandidate = {
  profileId: string
  handle: string
}

/**
 * Profiles reachable at this address, oldest first. More than one is real: an
 * org and the person who runs it can share an inbox, and recovery issues one
 * link per profile rather than guessing which was meant.
 */
export async function findProfilesByEmail(
  db: D1Database,
  email: string,
): Promise<RecoveryCandidate[]> {
  const { results } = await db
    .prepare(
      `SELECT p.id AS profile_id, p.handle
         FROM account_email e
         JOIN profile p ON p.id = e.profile_id
        WHERE e.email = ?
        ORDER BY p.created_at`,
    )
    .bind(email)
    .all<{ profile_id: string; handle: string }>()

  return results.map((row) => ({ profileId: row.profile_id, handle: row.handle }))
}

export async function insertRecoveryToken(
  db: D1Database,
  profileId: string,
  tokenHash: string,
  expiresAt: string,
  emailHash: string | null = null,
  now = new Date().toISOString(),
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO recovery_token (id, profile_id, token_hash, created_at, expires_at, used_at, email_hash)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`,
    )
    .bind(crypto.randomUUID(), profileId, tokenHash, now, expiresAt, emailHash)
    .run()
}

/**
 * Marks the token used and returns whose it was, or `null` for unknown,
 * expired or already-used -- deliberately the same answer for all three, since
 * distinguishing them would be an oracle for valid links.
 *
 * `emailHash` is returned so the caller can verify the address the link was
 * actually mailed to, not whichever address is on the profile now.
 */
export async function consumeRecoveryToken(
  db: D1Database,
  tokenHash: string,
  now = new Date().toISOString(),
): Promise<{ profileId: string; emailHash: string | null } | null> {
  const row = await db
    .prepare(
      `UPDATE recovery_token
          SET used_at = ?
        WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
        RETURNING profile_id, email_hash`,
    )
    .bind(now, tokenHash, now)
    .first<{ profile_id: string; email_hash: string | null }>()

  return row ? { profileId: row.profile_id, emailHash: row.email_hash } : null
}
