/**
 * X-118: migrations must produce the same database from scratch and
 * incrementally.
 *
 * `DB` is migrated by the setup file in one go -- the fresh-database path.
 * `DB_INCREMENTAL` starts empty, and this test applies the real migration
 * files one at a time -- the path an existing deployment takes when only the
 * new migrations run. Both end at the same files, so any difference means a
 * migration depends on how it was applied rather than on what it says: an
 * edited migration, a statement that only works in a batch, or a rebuild that
 * leaves an index behind.
 *
 * It also pins the count in `d1_migrations`, so a setup that silently skips a
 * file cannot make the two schemas agree by both being incomplete.
 */

import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'

/**
 * Everything a restore or a query planner would see. Excludes SQLite's own
 * tables and `d1_migrations`, whose bookkeeping rows differ by construction.
 */
const SCHEMA_QUERY = `
  SELECT type, name, tbl_name, sql
  FROM sqlite_master
  WHERE name NOT LIKE 'sqlite_%' AND name != 'd1_migrations'
  ORDER BY type, name
`

async function schema(db: D1Database) {
  const { results } = await db.prepare(SCHEMA_QUERY).all()
  return results
}

describe('migrations', () => {
  it('converge from scratch and incrementally', async () => {
    const incremental = env.DB_INCREMENTAL

    // The fresh database is migrated; the incremental one must start empty,
    // or this test would compare a database with itself.
    expect((await schema(env.DB)).length).toBeGreaterThan(0)
    expect(await schema(incremental)).toEqual([])

    expect(env.TEST_MIGRATIONS.length).toBeGreaterThan(0)
    for (const migration of env.TEST_MIGRATIONS) {
      expect(migration.queries.length, `${migration.name} is empty`).toBeGreaterThan(0)
      // One statement at a time, one migration at a time, exactly as an
      // existing deployment receives it.
      for (const statement of migration.queries) {
        await incremental.prepare(statement).run()
      }
    }

    expect(await schema(incremental)).toEqual(await schema(env.DB))

    const applied = await env.DB.prepare('SELECT count(*) AS n FROM d1_migrations').first<{ n: number }>()
    expect(applied?.n).toBe(env.TEST_MIGRATIONS.length)
  })
})
