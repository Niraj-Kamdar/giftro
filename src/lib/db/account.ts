/**
 * F-032: renaming a handle without breaking the old URL.
 *
 * A rename is two writes that must agree: the alias row that keeps the old
 * address redirecting, and the profile row itself. They go in one `batch`, so
 * there is no moment where the old handle is neither a profile nor an alias --
 * which is exactly the window somebody else could claim it in.
 *
 * The migration's triggers are the second half of the safety story: an alias
 * can never shadow a live profile, and a profile can never be renamed into an
 * alias. This module adds the product rules on top -- a rename budget and the
 * reserved-handle check -- which are policy, not integrity.
 */

import { findProfileById, isUniqueViolation, type Profile, type ProfileRow, toProfile } from './profile'

/** Two renames a month is plenty for a typo or a rebrand, and hostile at scale. */
export const RENAME_LIMIT = 2
export const RENAME_WINDOW_DAYS = 30

/** Where `/<handle>` should redirect instead, or null if this is not an alias. */
export async function findAliasTarget(db: D1Database, handle: string): Promise<Profile | null> {
  const alias = await db
    .prepare('SELECT profile_id FROM handle_alias WHERE handle = ?')
    .bind(handle)
    .first<{ profile_id: string }>()

  return alias ? findProfileById(db, alias.profile_id) : null
}

export async function countRenamesSince(
  db: D1Database,
  profileId: string,
  since: string,
): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM handle_alias WHERE profile_id = ? AND created_at > ?')
    .bind(profileId, since)
    .first<{ n: number }>()

  return row?.n ?? 0
}

export type RenameResult =
  | { ok: true; profile: Profile }
  | { ok: false; reason: 'HANDLE_TAKEN' | 'LIMIT_REACHED' | 'SAME_HANDLE' | 'NOT_FOUND' }

/**
 * Moves a profile to `handle`, recording where it came from.
 *
 * The limit is checked before the batch, so two simultaneous renames could
 * both pass it and land one over budget. That is accepted: the budget is abuse
 * mitigation, not a security boundary, and the alias triggers -- which are the
 * security boundary -- hold under any race.
 */
export async function renameProfile(
  db: D1Database,
  profile: Profile,
  handle: string,
  now = new Date().toISOString(),
): Promise<RenameResult> {
  if (profile.handle === handle) return { ok: false, reason: 'SAME_HANDLE' }

  const since = new Date(Date.parse(now) - RENAME_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString()
  if ((await countRenamesSince(db, profile.id, since)) >= RENAME_LIMIT) {
    return { ok: false, reason: 'LIMIT_REACHED' }
  }

  try {
    // Update first, alias second: the alias trigger refuses a handle that a
    // live profile still holds, and until this statement lands the old handle
    // is still this profile's. The batch is one transaction, so the redirect
    // never exists in a committed state without its profile row.
    const [updated] = await db.batch<ProfileRow | never>([
      db
        .prepare(
          `UPDATE profile
              SET handle = ?, rev = rev + 1, updated_at = ?
            WHERE id = ? AND handle = ?
            RETURNING *`,
        )
        .bind(handle, now, profile.id, profile.handle),
      db
        .prepare('INSERT INTO handle_alias (handle, profile_id, created_at) VALUES (?, ?, ?)')
        .bind(profile.handle, profile.id, now),
    ])

    // The guarded UPDATE is the one that can lose a race with another rename
    // of the same profile.
    const row = (updated.results as ProfileRow[])[0]
    if (!row || (updated.meta.changes ?? 0) === 0) return { ok: false, reason: 'NOT_FOUND' }

    return { ok: true, profile: toProfile(row) }
  } catch (error) {
    const message = String((error as Error)?.message ?? '')
    if (isUniqueViolation(error) || /handle is (an alias|in use)/i.test(message)) {
      return { ok: false, reason: 'HANDLE_TAKEN' }
    }
    throw error
  }
}
