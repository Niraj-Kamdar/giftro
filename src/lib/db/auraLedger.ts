/**
 * Reads over `aura_ledger`, the append-only record of what vouching moved.
 *
 * Aura itself is derived (see `0012_linked_account.sql` and
 * `0018_vouch.sql`): this table stores deltas and their running balance, never
 * a profile's total. The sheet adds the sum to its other derived sources, and
 * the leaderboard ranks by the same derivation.
 */

/**
 * The vouch ledger's running sum, for one profile or all of them.
 *
 * The sum may be negative -- downvotes can outweigh earlier vouches -- so the
 * caller clamps the whole Aura total, never this component. The sheet uses the
 * one-profile form; the leaderboard reads the map.
 */
export async function ledgerAuraByProfile(
  db: D1Database,
  onlyProfileId?: string,
): Promise<Map<string, number>> {
  const statement = onlyProfileId
    ? db
        .prepare(
          `SELECT profile_id, COALESCE(SUM(delta), 0) AS aura
             FROM aura_ledger WHERE profile_id = ? GROUP BY profile_id`,
        )
        .bind(onlyProfileId)
    : db.prepare(
        `SELECT profile_id, COALESCE(SUM(delta), 0) AS aura
           FROM aura_ledger GROUP BY profile_id`,
      )

  const { results } = await statement.all<{ profile_id: string; aura: number }>()
  return new Map(results.map((row) => [row.profile_id, row.aura]))
}
