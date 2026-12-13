/**
 * The city/region directory (F-053), built on the free-form `profile.location`
 * field rather than a map or a geocoder.
 *
 * Grouping is by `lower(trim(location))` -- the same expression the
 * `profile_by_location` index in 0027 is defined on -- so "Bangkok" and
 * "bangkok " are one place, while "New York" and "New  York" stay two. That is
 * deliberate: internal spacing is what somebody typed, and folding it here
 * would disagree with the index the query has to use.
 *
 * The label is `MIN(location)` of the group: deterministic, and one of the
 * spellings that actually exists rather than a guessed canonical form.
 */

export const DEFAULT_PLACE_PAGE_SIZE = 24
export const MAX_PLACE_PAGE_SIZE = 100
/** Same reasoning as MAX_SEARCH_PAGE: a deep OFFSET is a scan for little gain. */
export const MAX_PLACE_PAGE = 1000

export type PlaceGroup = {
  /** Normalised key, used in the URL and by the profile filter. */
  key: string
  /** A stored spelling, for display. */
  label: string
  count: number
}

export type PlaceGroupPage = { places: PlaceGroup[]; total: number }

export async function listLocationGroups(
  db: D1Database,
  { page = 1, pageSize = DEFAULT_PLACE_PAGE_SIZE }: { page?: number; pageSize?: number } = {},
): Promise<PlaceGroupPage> {
  const requestedPage = Math.trunc(page)
  const boundedPage =
    Number.isFinite(requestedPage) && requestedPage > 0
      ? Math.min(MAX_PLACE_PAGE, requestedPage)
      : 1
  const requestedSize = Math.trunc(pageSize)
  const boundedSize =
    Number.isFinite(requestedSize) && requestedSize > 0
      ? Math.min(MAX_PLACE_PAGE_SIZE, requestedSize)
      : DEFAULT_PLACE_PAGE_SIZE

  const [countRow, pageRows] = await Promise.all([
    db
      .prepare(
        `SELECT COUNT(*) AS total FROM (
           SELECT 1 FROM profile
            WHERE location IS NOT NULL AND trim(location) != ''
            GROUP BY lower(trim(location))
         )`,
      )
      .first<{ total: number }>()
      .then((row) => row ?? { total: 0 }),
    db
      .prepare(
        `SELECT lower(trim(location)) AS key, MIN(location) AS label, COUNT(*) AS count
           FROM profile
          WHERE location IS NOT NULL AND trim(location) != ''
          GROUP BY lower(trim(location))
          ORDER BY count DESC, key ASC
          LIMIT ? OFFSET ?`,
      )
      .bind(boundedSize, (boundedPage - 1) * boundedSize)
      .all<{ key: string; label: string; count: number }>(),
  ])

  return { places: pageRows.results, total: countRow.total }
}

/** The stored spelling for one normalised key, or null if nobody is there. */
export async function findLocationLabel(db: D1Database, key: string): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT MIN(location) AS label
         FROM profile
        WHERE location IS NOT NULL AND lower(trim(location)) = ?`,
    )
    .bind(key.trim().toLowerCase())
    .first<{ label: string | null }>()
  return row?.label ?? null
}
