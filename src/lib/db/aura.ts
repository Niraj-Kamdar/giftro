/**
 * Linked-account queries.
 *
 * Two responsibilities beyond the SQL:
 *
 * - **`rev` stays honest.** A verified link is part of what a sheet renders
 *   (base Aura moves the level), so every write bumps the profile's `rev` in
 *   the SAME `batch()` as the write. This is the quest-write idiom again.
 * - **A duplicate is a result, not an exception.** The partial unique index is
 *   the concurrency guard for "one verified GitHub per profile"; its violation
 *   becomes `{ ok: false, reason: 'ALREADY_LINKED' }` so the API can answer 409
 *   instead of 500.
 *
 * `signals` is opaque JSON. This module parses it defensively to an object and
 * hands it on; only the Aura modules may interpret its shape.
 */

import { isRecord } from '../validation/field'
import { isUniqueViolation } from './profile'

export type LinkedAccountProvider = 'GITHUB' | 'X'

export type LinkedAccount = {
  profileId: string
  provider: LinkedAccountProvider
  username: string
  verified: boolean
  /**
   * The base score as of the last refresh. Diagnostics only -- readers derive
   * from `signals`, so this can never become the number a sheet shows.
   */
  score: number
  /** Raw provider payload (or the pending challenge), never a final Aura. */
  signals: Record<string, unknown> | null
  linkedAt: string
  refreshedAt: string | null
}

type LinkedAccountRow = {
  profile_id: string
  provider: LinkedAccountProvider
  username: string
  verified: number
  score: number
  signals: string | null
  linked_at: string
  refreshed_at: string | null
}

function decodeSignals(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

function toLinkedAccount(row: LinkedAccountRow): LinkedAccount {
  return {
    profileId: row.profile_id,
    provider: row.provider,
    username: row.username,
    verified: row.verified === 1,
    score: row.score,
    signals: decodeSignals(row.signals),
    linkedAt: row.linked_at,
    refreshedAt: row.refreshed_at,
  }
}

/** The same bump quests and badges use: one statement, always in the write's batch. */
function bumpProfileRev(db: D1Database, profileId: string, now: string): D1PreparedStatement {
  return db
    .prepare('UPDATE profile SET rev = rev + 1, updated_at = ? WHERE id = ?')
    .bind(now, profileId)
}

export async function findLinkedAccount(
  db: D1Database,
  profileId: string,
  provider: LinkedAccountProvider,
): Promise<LinkedAccount | null> {
  const row = await db
    .prepare('SELECT * FROM linked_account WHERE profile_id = ? AND provider = ?')
    .bind(profileId, provider)
    .first<LinkedAccountRow>()

  return row ? toLinkedAccount(row) : null
}

export async function listLinkedAccountsByProfileId(
  db: D1Database,
  profileId: string,
): Promise<LinkedAccount[]> {
  const { results } = await db
    .prepare('SELECT * FROM linked_account WHERE profile_id = ? ORDER BY provider')
    .bind(profileId)
    .all<LinkedAccountRow>()

  return results.map(toLinkedAccount)
}

export type LinkedAccountWrite = {
  profileId: string
  provider: LinkedAccountProvider
  username: string
  verified: boolean
  signals: Record<string, unknown>
  score: number
  /** When the provider last answered. `null` for a freshly issued challenge. */
  refreshedAt?: string | null
}

export type UpsertLinkedAccountResult =
  { ok: true; account: LinkedAccount } | { ok: false; reason: 'ALREADY_LINKED' }

/**
 * Inserts the first link or updates the existing one.
 *
 * `linked_at` is deliberately not in the update list: re-linking or refreshing
 * the same provider is not a new link, and the original date is the honest one.
 * `refreshed_at` is written by the caller's value, so a pending link leaves it
 * null until GitHub has actually answered.
 */
export async function upsertLinkedAccount(
  db: D1Database,
  input: LinkedAccountWrite,
  now = new Date().toISOString(),
): Promise<UpsertLinkedAccountResult> {
  try {
    const [written] = await db.batch<LinkedAccountRow>([
      db
        .prepare(
          `INSERT INTO linked_account (
             profile_id, provider, username, verified, score, signals, linked_at, refreshed_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (profile_id, provider) DO UPDATE SET
             username = excluded.username,
             verified = excluded.verified,
             score = excluded.score,
             signals = excluded.signals,
             refreshed_at = excluded.refreshed_at
           RETURNING *`,
        )
        .bind(
          input.profileId,
          input.provider,
          input.username,
          input.verified ? 1 : 0,
          input.score,
          JSON.stringify(input.signals),
          now,
          input.refreshedAt ?? null,
        ),
      bumpProfileRev(db, input.profileId, now),
    ])

    return { ok: true, account: toLinkedAccount(written.results[0]) }
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: 'ALREADY_LINKED' }
    throw error
  }
}

/**
 * Removes one provider's link. Idempotent: `false` means there was nothing to
 * remove, which the API treats as success. The bump only runs when a row
 * exists, so an unlink that did nothing does not invalidate a cache entry.
 */
export async function deleteLinkedAccount(
  db: D1Database,
  profileId: string,
  provider: LinkedAccountProvider,
  now = new Date().toISOString(),
): Promise<boolean> {
  const [, deleted] = await db.batch([
    // Bump first: after the DELETE the EXISTS would be false. The batch is one
    // transaction, so a failed delete cannot leave a bumped rev behind.
    db
      .prepare(
        `UPDATE profile SET rev = rev + 1, updated_at = ?
          WHERE id = ?
            AND EXISTS (
              SELECT 1 FROM linked_account WHERE profile_id = ? AND provider = ?
            )`,
      )
      .bind(now, profileId, profileId, provider),
    db
      .prepare('DELETE FROM linked_account WHERE profile_id = ? AND provider = ?')
      .bind(profileId, provider),
  ])

  return (deleted.meta.changes ?? 0) > 0
}
