/**
 * Search over `profile`, backed by the FTS5 index in
 * `migrations/0005_profile_search.sql`.
 *
 * Two lookups, unioned: an FTS5 `MATCH` for display name / title / bio, and a
 * plain `handle LIKE 'q%'` prefix scan, which is what makes typing the first
 * few letters of a handle work even though FTS5 tokenises on hyphens. The
 * `UNIQUE` index on `handle` already serves the prefix scan, so this needs no
 * index of its own.
 */

import { HANDLE_MAX_LENGTH } from '../validation/handle'

export type ProfileSearchHit = {
  handle: string
  displayName: string
  title: string | null
  seed: number | null
}

type SearchRow = {
  handle: string
  display_name: string
  title: string | null
  seed: number | null
}

const toHit = (row: SearchRow): ProfileSearchHit => ({
  handle: row.handle,
  displayName: row.display_name,
  title: row.title,
  seed: row.seed,
})

/** Backslash-escapes LIKE's own wildcards so a query containing them is literal. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`)
}

/**
 * Quoting the whole query as one FTS5 phrase, then marking it a prefix match,
 * means arbitrary input can never be read as FTS5 query syntax (`AND`, `NOT`,
 * column filters, ...) — a search box has to accept anything typed into it.
 */
function toFtsMatchQuery(raw: string): string {
  return `"${raw.replace(/"/g, '""')}"*`
}

export async function searchProfiles(
  db: D1Database,
  query: string,
  limit = 8,
): Promise<ProfileSearchHit[]> {
  const trimmed = query.trim()
  if (!trimmed) return []

  // The LIKE half is a handle-prefix scan, so only a handle-shaped query can
  // match it at all. Bounding it matters: SQLite refuses a LIKE pattern past a
  // few dozen characters (`LIKE or GLOB pattern too complex`), and an
  // unbounded pasted paragraph was a 500 from the prefix scan alone. Handles
  // are lowercase, at most HANDLE_MAX_LENGTH, and contain no spaces.
  const prefix = /^[a-z0-9-]+$/i.test(trimmed) ? trimmed.slice(0, HANDLE_MAX_LENGTH) : null

  const [prefixRows, ftsRows] = await Promise.all([
    prefix
      ? db
          .prepare(
            `SELECT handle, display_name, title, seed FROM profile
              WHERE handle LIKE ? ESCAPE '\\'
              ORDER BY handle
              LIMIT ?`,
          )
          .bind(`${escapeLike(prefix)}%`, limit)
          .all<SearchRow>()
      : Promise.resolve({ results: [] as SearchRow[] }),
    db
      .prepare(
        `SELECT p.handle, p.display_name, p.title, p.seed
           FROM profile_fts
           JOIN profile p ON p.rowid = profile_fts.rowid
          WHERE profile_fts MATCH ?
          ORDER BY rank
          LIMIT ?`,
      )
      .bind(toFtsMatchQuery(trimmed), limit)
      .all<SearchRow>(),
  ])

  const seen = new Set<string>()
  const hits: ProfileSearchHit[] = []

  for (const row of [...prefixRows.results, ...ftsRows.results]) {
    if (seen.has(row.handle)) continue
    seen.add(row.handle)
    hits.push(toHit(row))
    if (hits.length >= limit) break
  }

  return hits
}
