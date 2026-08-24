/**
 * Aggregate reads for the admin overview — dashboard numbers, not profile
 * CRUD, so kept separate from `profile.ts`.
 */

export type ProfileStats = {
  total: number
  byKind: { USER: number; ORG: number }
  mintedCount: number
}

export async function getProfileStats(db: D1Database): Promise<ProfileStats> {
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

  return {
    total: row?.total ?? 0,
    byKind: { USER: row?.user_count ?? 0, ORG: row?.org_count ?? 0 },
    mintedCount: row?.minted_count ?? 0,
  }
}

export type SignupsByDay = { day: string; count: number }

/**
 * Groups on the date prefix of the stored ISO string rather than a `Date` —
 * `created_at` is date-prefixed text, and parsing it as an instant would shift
 * the day west of Greenwich (the same trap `formatMonth` avoids in
 * `sheet/view.ts`).
 */
export async function getSignupsByDay(db: D1Database, days: number): Promise<SignupsByDay[]> {
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString()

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

  return results
}
