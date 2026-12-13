// The dice button: a random claimed sheet, or /new when nobody has claimed
// one yet. SSR, so the pick is made per request rather than baked into the
// build — and never cached, since the same click twice should not land on the
// same handle.
export const prerender = false

import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'

/**
 * One row, picked by walking the rowid index instead of sorting the table.
 *
 * `ORDER BY RANDOM() LIMIT 1` has to read and sort every profile before it can
 * answer, which is a full scan on every dice click. A rowid table already has a
 * total order, so a random rowid in `[0, MAX(rowid)]` plus one index seek lands
 * on a row in O(log n). `MAX(rowid)` is itself an index seek (the plan is
 * `SEARCH profile USING INTEGER PRIMARY KEY (rowid>?)` with a scalar subquery
 * `SEARCH profile`), and gaps left by deletes only skew the odds between rows,
 * never the result's validity.
 *
 * The modulo range is `[0, max]`, so a non-empty table always has a row at or
 * after the target (the one at `max`) and no second query is needed. An empty
 * table yields no row, which is the caller's `/new` case.
 *
 * `& 0x7fff…` clears random()'s sign bit: `abs(random())` can overflow on the
 * one 64-bit value SQLite cannot negate.
 */
export const PICK_RANDOM_HANDLE_SQL = `SELECT handle FROM profile
  WHERE rowid >= ((random() & 9223372036854775807) % ((SELECT MAX(rowid) FROM profile) + 1))
  ORDER BY rowid
  LIMIT 1`

export async function pickRandomHandle(db: D1Database): Promise<string | null> {
  const row = await db.prepare(PICK_RANDOM_HANDLE_SQL).first<{ handle: string }>()
  return row?.handle ?? null
}

export const GET: APIRoute = async () => {
  const handle = await pickRandomHandle(env.DB)

  return new Response(null, {
    status: 302,
    headers: {
      Location: handle ? `/${handle}` : '/new',
      'Cache-Control': 'no-store',
    },
  })
}
