/**
 * F-106: featured placement.
 *
 * Curation, not ranking. A row here puts a profile on the landing strip with
 * an explicit FEATURED or SPONSORED label; nothing reads it for Aura, level or
 * search order. `sponsored` exists so the label can be honest rather than
 * calling every editorial pick paid.
 */

import type { ProfileKind } from '../validation/profile'

export type FeaturedEntry = {
  profileId: string
  handle: string
  displayName: string
  title: string | null
  kind: ProfileKind
  seed: number | null
  blurb: string | null
  sort: number
  sponsored: boolean
  active: boolean
  createdAt: string
}

type FeaturedRow = {
  profile_id: string
  handle: string
  display_name: string
  title: string | null
  kind: ProfileKind
  seed: number | null
  blurb: string | null
  sort: number
  sponsored: number
  active: number
  created_at: string
}

const toEntry = (row: FeaturedRow): FeaturedEntry => ({
  profileId: row.profile_id,
  handle: row.handle,
  displayName: row.display_name,
  title: row.title,
  kind: row.kind,
  seed: row.seed,
  blurb: row.blurb,
  sort: row.sort,
  sponsored: row.sponsored === 1,
  active: row.active === 1,
  createdAt: row.created_at,
})

export const MAX_FEATURED_BLURB = 140
/** What the landing strip shows; more than this is a directory, not a strip. */
export const MAX_FEATURED_ACTIVE = 12

const SELECT_FEATURED = `
  SELECT f.profile_id, p.handle, p.display_name, p.title, p.kind, p.seed,
         f.blurb, f.sort, f.sponsored, f.active, f.created_at
    FROM featured_profile f
    JOIN profile p ON p.id = f.profile_id`

export async function listFeatured(
  db: D1Database,
  options: { activeOnly?: boolean; limit?: number } = {},
): Promise<FeaturedEntry[]> {
  const limit = Math.min(100, Math.max(1, options.limit ?? MAX_FEATURED_ACTIVE))
  const where = options.activeOnly ? 'WHERE f.active = 1' : ''
  const { results } = await db
    .prepare(`${SELECT_FEATURED} ${where} ORDER BY f.sort, f.created_at LIMIT ?`)
    .bind(limit)
    .all<FeaturedRow>()
  return results.map(toEntry)
}

export async function findFeatured(
  db: D1Database,
  profileId: string,
): Promise<FeaturedEntry | null> {
  const row = await db
    .prepare(`${SELECT_FEATURED} WHERE f.profile_id = ?`)
    .bind(profileId)
    .first<FeaturedRow>()
  return row ? toEntry(row) : null
}

export async function upsertFeatured(
  db: D1Database,
  input: {
    profileId: string
    blurb: string | null
    sort: number
    sponsored: boolean
    active: boolean
    now: string
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO featured_profile (profile_id, blurb, sort, sponsored, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(profile_id) DO UPDATE SET
         blurb = excluded.blurb,
         sort = excluded.sort,
         sponsored = excluded.sponsored,
         active = excluded.active,
         updated_at = excluded.updated_at`,
    )
    .bind(
      input.profileId,
      input.blurb,
      input.sort,
      input.sponsored ? 1 : 0,
      input.active ? 1 : 0,
      input.now,
      input.now,
    )
    .run()
}

export async function removeFeatured(
  db: D1Database,
  profileId: string,
): Promise<boolean> {
  const row = await db
    .prepare('DELETE FROM featured_profile WHERE profile_id = ? RETURNING profile_id')
    .bind(profileId)
    .first<{ profile_id: string }>()
  return row !== null
}

/** Partial edit of an existing row; `null` from a miss, never an upsert. */
export async function updateFeatured(
  db: D1Database,
  profileId: string,
  patch: { blurb?: string | null; sort?: number; sponsored?: boolean; active?: boolean },
  now: string,
): Promise<FeaturedEntry | null> {
  const current = await findFeatured(db, profileId)
  if (!current) return null

  await db
    .prepare(
      `UPDATE featured_profile
          SET blurb = ?, sort = ?, sponsored = ?, active = ?, updated_at = ?
        WHERE profile_id = ?`,
    )
    .bind(
      patch.blurb === undefined ? current.blurb : patch.blurb,
      patch.sort ?? current.sort,
      (patch.sponsored ?? current.sponsored) ? 1 : 0,
      (patch.active ?? current.active) ? 1 : 0,
      now,
      profileId,
    )
    .run()

  return findFeatured(db, profileId)
}

/** The active-placed count, so the cap is a fact the handler can check. */
export async function countActiveFeatured(db: D1Database): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM featured_profile WHERE active = 1')
    .first<{ n: number }>()
  return row?.n ?? 0
}
