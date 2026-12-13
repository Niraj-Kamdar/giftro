/**
 * Aggregate reads for the admin overview — dashboard numbers, not profile
 * CRUD, so kept separate from `profile.ts`.
 *
 * Both queries below read the whole `profile` table (`COUNT(*)`/`SUM` has no
 * index to lean on, and the signups window groups over it), and the overview
 * polls the endpoint. A short per-isolate cache keeps a poll from becoming a
 * table scan, at the cost of a bounded staleness window:
 *
 * - an admin sees numbers at most `STATS_CACHE_TTL_MS` old;
 * - the cache is a module-level WeakMap, not shared storage, so two Worker
 *   isolates (or a deploy) can disagree by up to one TTL. Nothing here is a
 *   correctness decision, only a dashboard figure, so that is acceptable.
 */

/** How long an aggregate stays fresh. Short enough that a decision shows up. */
export const STATS_CACHE_TTL_MS = 15_000

type CacheEntry<T> = { value: T; expiresAt: number }

const profileStatsCache = new WeakMap<D1Database, CacheEntry<ProfileStats>>()
const signupsCache = new WeakMap<D1Database, Map<number, CacheEntry<SignupsByDay[]>>>()

/** Drops this database's cached aggregates. For tests after mutating rows. */
export function clearStatsCache(db: D1Database): void {
  profileStatsCache.delete(db)
  signupsCache.delete(db)
}

export type ProfileStats = {
  total: number
  byKind: { USER: number; ORG: number }
  mintedCount: number
}

export async function getProfileStats(
  db: D1Database,
  now = Date.now(),
): Promise<ProfileStats> {
  const cached = profileStatsCache.get(db)
  if (cached && cached.expiresAt > now) return cached.value

  const row = await db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN kind = 'USER' THEN 1 ELSE 0 END) AS user_count,
         SUM(CASE WHEN kind = 'ORG' THEN 1 ELSE 0 END) AS org_count,
         SUM(CASE WHEN mint_asset IS NOT NULL THEN 1 ELSE 0 END) AS minted_count
       FROM profile`,
    )
    .first<{ total: number; user_count: number; org_count: number; minted_count: number }>()

  const value = {
    total: row?.total ?? 0,
    byKind: { USER: row?.user_count ?? 0, ORG: row?.org_count ?? 0 },
    mintedCount: row?.minted_count ?? 0,
  }
  profileStatsCache.set(db, { value, expiresAt: now + STATS_CACHE_TTL_MS })
  return value
}

export type SignupsByDay = { day: string; count: number }

/**
 * Groups on the date prefix of the stored ISO string rather than a `Date` —
 * `created_at` is date-prefixed text, and parsing it as an instant would shift
 * the day west of Greenwich (the same trap `formatMonth` avoids in
 * `sheet/view.ts`).
 */
export async function getSignupsByDay(
  db: D1Database,
  days: number,
  now = Date.now(),
): Promise<SignupsByDay[]> {
  const perWindow = signupsCache.get(db) ?? new Map<number, CacheEntry<SignupsByDay[]>>()
  signupsCache.set(db, perWindow)

  const cached = perWindow.get(days)
  if (cached && cached.expiresAt > now) return cached.value

  const cutoff = new Date(now - days * 86_400_000).toISOString()

  const { results } = await db
    .prepare(
      `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS count
         FROM profile
        WHERE created_at >= ?
        GROUP BY day
        ORDER BY day`,
    )
    .bind(cutoff)
    .all<{ day: string; count: number }>()

  perWindow.set(days, { value: results, expiresAt: now + STATS_CACHE_TTL_MS })
  return results
}
