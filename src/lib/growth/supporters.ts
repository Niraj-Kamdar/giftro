/**
 * F-109: the supporter wall.
 *
 * The wall is the set of profiles that minted -- the mint records already in
 * D1 -- shown as handles and dates. It deliberately shows no donation amount:
 * the donation is on-chain and public there, but a wall sorted or sized by
 * money would turn support into a leaderboard, which is exactly what Aura is
 * not. No emails, no wallets, no transaction signatures either; the sheet is
 * the link.
 */

export type Supporter = {
  handle: string
  displayName: string
  title: string | null
  seed: number | null
  /** The day the mint was recorded. */
  mintedAt: string
}

type SupporterRow = {
  handle: string
  display_name: string
  title: string | null
  seed: number | null
  minted_at: string | null
  updated_at: string
}

export async function listSupporters(db: D1Database, limit = 200): Promise<Supporter[]> {
  const { results } = await db
    .prepare(
      `SELECT handle, display_name, title, seed, minted_at, updated_at
         FROM profile
        WHERE mint_asset IS NOT NULL
        ORDER BY COALESCE(minted_at, updated_at) DESC, handle
        LIMIT ?`,
    )
    .bind(Math.min(500, Math.max(1, limit)))
    .all<SupporterRow>()

  return results.map((row) => ({
    handle: row.handle,
    displayName: row.display_name,
    title: row.title,
    seed: row.seed,
    mintedAt: row.minted_at ?? row.updated_at,
  }))
}

export async function countSupporters(db: D1Database): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM profile WHERE mint_asset IS NOT NULL')
    .first<{ n: number }>()
  return row?.n ?? 0
}
