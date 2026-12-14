/**
 * Search over `profile`, backed by the FTS5 index in
 * `migrations/0005_profile_search.sql`.
 *
 * Two lookups, unioned: an FTS5 `MATCH` for display name / title / bio / handle,
 * and a plain `handle LIKE 'q%'` prefix scan, which is what makes typing the
 * first few letters of a handle work even though FTS5 tokenises on hyphens. The
 * `UNIQUE` index on `handle` already serves the prefix scan, so this needs no
 * index of its own.
 *
 * The union is deduplicated in SQL rather than in JS because the page and the
 * total count have to agree: a profile that both halves match is one row, and
 * paginating an in-memory list would fetch every match just to return eight.
 */

import { HANDLE_MAX_LENGTH } from '../validation/handle'
import type { BadgeKind } from '../validation/badge'
import type { AvailabilityStatus, ProfileKind } from '../validation/profile'

export type ProfileSearchHit = {
  handle: string
  displayName: string
  title: string | null
  kind: ProfileKind
  seed: number | null
}

type SearchRow = {
  handle: string
  display_name: string
  title: string | null
  kind: ProfileKind
  seed: number | null
}

const toHit = (row: SearchRow): ProfileSearchHit => ({
  handle: row.handle,
  displayName: row.display_name,
  title: row.title,
  kind: row.kind,
  seed: row.seed,
})

export const SEARCH_KINDS = ['ALL', 'USER', 'ORG'] as const
export type SearchKind = (typeof SEARCH_KINDS)[number]

export const SEARCH_SORTS = ['relevance', 'newest', 'handle'] as const
export type SearchSort = (typeof SEARCH_SORTS)[number]

export const DEFAULT_SEARCH_PAGE_SIZE = 8
/**
 * A hard cap, not a suggestion: every extra row is a join against `profile` and
 * an anonymous caller picks the number. 50 is more than a panel ever shows at
 * once and small enough that a hostile `pageSize` cannot turn one request into a
 * table dump.
 */
export const MAX_SEARCH_PAGE_SIZE = 50
/**
 * Bounds the OFFSET. Deep pages are a full scan of the match set anyway, so an
 * unbounded page number is a cheap way to make the database do expensive work.
 * Past this, a caller gets an empty page with the real total attached.
 */
export const MAX_SEARCH_PAGE = 1000

export type SearchOptions = {
  kind?: SearchKind
  sort?: SearchSort
  /**
   * Narrows to profiles that list this skill (F-036). Skills are also in the
   * FTS index, so this is the exact-match half: a query for "rust" finds
   * anything indexed with it, while the filter is one canonical skill.
   */
  skill?: string
  /** 1-based. */
  page?: number
  pageSize?: number
  /**
   * The signed-in viewer's profile id. When set, profiles that viewer has
   * blocked are left out of both the page and the total. Search stays public:
   * without this (or with no valid session) everybody sees everything.
   */
  excludeBlockedFor?: string
} & ProfileFilters

/**
 * The filters that describe a person rather than the query string (F-048,
 * F-052, F-053). Shared by search and the directory pages so a link from
 * /badges or /places means exactly what it means in the search box.
 */
export type ProfileFilters = {
  /** One of `AVAILABILITY_STATUSES`, e.g. HIRING. */
  availability?: AvailabilityStatus
  /** Free-form city/region; matched case-insensitively on the stored field. */
  location?: string
  /** Any claimed badge whose template has this kind. */
  badgeKind?: BadgeKind
  /** A claimed badge from this exact template. */
  badgeTemplateId?: string
}

/**
 * The one normalisation of a location: trim the ends, fold case. Internal
 * spacing is left alone on purpose -- the same expression is an index
 * (`profile_by_location` in 0027), and SQLite only uses an expression index
 * when the query repeats it verbatim.
 */
export function normalizeLocation(value: string): string {
  return value.trim().toLowerCase()
}

/**
 * The SQL half of `ProfileFilters`, always aliased to `p`. Badge conditions
 * are EXISTS rather than a join: a profile with three badges from one template
 * must stay one row, and `badge_by_recipient_profile` makes each lookup an
 * index probe. Only CLAIMED counts -- a pending badge is not on a sheet.
 */
function profileFilterSql(filters: ProfileFilters): {
  conditions: string[]
  params: (string | number)[]
} {
  const conditions: string[] = []
  const params: (string | number)[] = []

  if (filters.availability) {
    conditions.push('p.availability = ?')
    params.push(filters.availability)
  }

  if (filters.location) {
    conditions.push('lower(trim(p.location)) = ?')
    params.push(normalizeLocation(filters.location))
  }

  if (filters.badgeKind) {
    conditions.push(
      `EXISTS (
         SELECT 1 FROM badge b
           JOIN badge_template t ON t.id = b.template_id
          WHERE b.recipient_profile_id = p.id AND b.status = 'CLAIMED' AND t.kind = ?
       )`,
    )
    params.push(filters.badgeKind)
  }

  if (filters.badgeTemplateId) {
    conditions.push(
      `EXISTS (
         SELECT 1 FROM badge b
          WHERE b.recipient_profile_id = p.id AND b.status = 'CLAIMED' AND b.template_id = ?
       )`,
    )
    params.push(filters.badgeTemplateId)
  }

  return { conditions, params }
}

export const DEFAULT_DIRECTORY_PAGE_SIZE = 24
export const MAX_DIRECTORY_PAGE_SIZE = 100
/** Same reasoning as MAX_SEARCH_PAGE: a deep OFFSET is a scan for little gain. */
export const MAX_DIRECTORY_PAGE = 1000

export type ProfileDirectoryPage = { hits: ProfileSearchHit[]; total: number }

/**
 * A paginated profile list for the directory pages (/badges, /places), where
 * there is no query string to rank against -- only filters.
 *
 * No filters returns nothing rather than every profile: these pages exist to
 * narrow, and an unfiltered call would be the table dump this is bounded to
 * avoid. The COUNT is over the same filtered set as the page, and both are
 * capped by the LIMIT/OFFSET bounds above.
 */
export async function listProfilesByFilters(
  db: D1Database,
  filters: ProfileFilters,
  { page = 1, pageSize = DEFAULT_DIRECTORY_PAGE_SIZE }: { page?: number; pageSize?: number } = {},
): Promise<ProfileDirectoryPage> {
  const { conditions, params } = profileFilterSql(filters)
  if (conditions.length === 0) return { hits: [], total: 0 }

  const requestedPage = Math.trunc(page)
  const boundedPage =
    Number.isFinite(requestedPage) && requestedPage > 0
      ? Math.min(MAX_DIRECTORY_PAGE, requestedPage)
      : 1

  const requestedSize = Math.trunc(pageSize)
  const boundedSize =
    Number.isFinite(requestedSize) && requestedSize > 0
      ? Math.min(MAX_DIRECTORY_PAGE_SIZE, requestedSize)
      : DEFAULT_DIRECTORY_PAGE_SIZE

  const where = `WHERE ${conditions.join(' AND ')}`

  const [countRow, pageRows] = await Promise.all([
    db
      .prepare(`SELECT COUNT(*) AS total FROM profile p ${where}`)
      .bind(...params)
      .first<{ total: number }>()
      .then((row) => row ?? { total: 0 }),
    db
      .prepare(
        `SELECT p.handle, p.display_name, p.title, p.kind, p.seed
           FROM profile p
           ${where}
          ORDER BY p.updated_at DESC, p.handle ASC
          LIMIT ? OFFSET ?`,
      )
      .bind(...params, boundedSize, (boundedPage - 1) * boundedSize)
      .all<SearchRow>(),
  ])

  return { hits: pageRows.results.map(toHit), total: countRow.total }
}

export type ProfileSearchPage = { hits: ProfileSearchHit[]; total: number }

/** Backslash-escapes LIKE's own wildcards so a query containing them is literal. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`)
}

/**
 * Quoting the whole query as one FTS5 phrase, then marking it a prefix match,
 * means arbitrary input can never be read as FTS5 query syntax (`AND`, `NOT`,
 * column filters, ...) — a search box has to accept anything typed into it.
 */
export function toFtsMatchQuery(raw: string): string {
  return `"${raw.replace(/"/g, '""')}"*`
}

/**
 * A phrase of pure punctuation tokenises to nothing, so it can neither match nor
 * error. Skipping that half is an optimisation and keeps `%` from being sent to
 * FTS5 at all, where the answer would be "no rows" anyway.
 */
function hasToken(value: string): boolean {
  return /[\p{L}\p{N}]/u.test(value)
}

const ORDER_BY: Record<SearchSort, string> = {
  // Prefix hits first (source 0), then FTS by rank. `handle` breaks ties so the
  // order is total and a row can never appear on two pages.
  relevance: 'd.source ASC, d.score ASC, p.handle ASC',
  newest: 'p.created_at DESC, p.handle ASC',
  handle: 'p.handle ASC',
}

type SearchPlan = {
  /** The `WITH ...` half for the page query, which orders by the FTS score. */
  cte: string
  /**
   * The same match set without the score, for the count query.
   *
   * `bm25()` may only be evaluated inside the FTS query that produced it, and
   * the count's outer aggregate flattens the CTE far enough that SQLite
   * refuses it ("unable to use function bm25 in the requested context"). The
   * count never reads the score, so it does not ask for one.
   */
  countCte: string
  params: (string | number)[]
}

const matchCte = (branches: string[]): string => `WITH matched AS (
  ${branches.join('\n  UNION ALL\n  ')}
),
deduped AS (
  SELECT rid, MIN(source) AS source
    FROM matched
   GROUP BY rid
)`

/**
 * MATERIALIZED is load-bearing, not a hint: without it SQLite flattens the FTS
 * branch into the `MIN(score)` aggregate and refuses bm25 ("unable to use
 * function bm25 in the requested context") whenever a query has no handle-prefix
 * half to force a compound subquery. Measured on the real D1: the same query
 * with MATERIALIZED answers, without it 500s.
 */
const scoredMatchCte = (branches: string[]): string => `WITH matched AS MATERIALIZED (
  ${branches.join('\n  UNION ALL\n  ')}
),
deduped AS (
  SELECT rid, MIN(source) AS source, MIN(score) AS score
    FROM matched
   GROUP BY rid
)`

function planSearch(trimmed: string): SearchPlan | null {
  if (!trimmed) return null

  // The LIKE half is a handle-prefix scan, so only a handle-shaped query can
  // match it at all. Bounding it matters: SQLite refuses a LIKE pattern past a
  // few dozen characters (`LIKE or GLOB pattern too complex`), and an
  // unbounded pasted paragraph was a 500 from the prefix scan alone. Handles
  // are lowercase, at most HANDLE_MAX_LENGTH, and contain no spaces.
  const prefix = /^[a-z0-9-]+$/i.test(trimmed) ? trimmed.slice(0, HANDLE_MAX_LENGTH) : null
  const fts = hasToken(trimmed)

  if (!prefix && !fts) return null

  const branches: string[] = []
  const countBranches: string[] = []
  const params: (string | number)[] = []

  if (prefix) {
    // A half-open range, not `LIKE 'prefix%'`. Measured with EXPLAIN QUERY PLAN
    // on 5,000 profiles:
    //
    //   handle LIKE 'user-1%'
    //     SCAN profile USING COVERING INDEX sqlite_autoindex_profile_2
    //   handle >= 'user-1' AND handle < 'user-1\uffff'
    //     SEARCH profile USING COVERING INDEX sqlite_autoindex_profile_2
    //            (handle>? AND handle<?)
    //
    // SQLite can only turn a LIKE into an index range when the column is
    // NOCASE (or case_sensitive_like is on); `handle` is BINARY, so the LIKE
    // spelling read every handle in the table on every search. Handles are
    // stored lowercase by validation, so lowercasing the prefix and comparing
    // ranges selects exactly the same rows. `\uffff` sorts after every ASCII
    // character a handle can contain, so it is a safe exclusive upper bound.
    const lower = prefix.toLowerCase()
    branches.push(
      `SELECT rowid AS rid, 0 AS source, 0.0 AS score
         FROM profile
        WHERE handle >= ? AND handle < ?`,
    )
    countBranches.push(
      `SELECT rowid AS rid, 0 AS source
         FROM profile
        WHERE handle >= ? AND handle < ?`,
    )
    params.push(lower, `${lower}\uffff`)
  }

  if (fts) {
    branches.push(
      `SELECT rowid AS rid, 1 AS source, bm25(profile_fts) AS score
         FROM profile_fts
        WHERE profile_fts MATCH ?`,
    )
    countBranches.push(
      `SELECT rowid AS rid, 1 AS source
         FROM profile_fts
        WHERE profile_fts MATCH ?`,
    )
    params.push(toFtsMatchQuery(trimmed))
  }

  return { cte: scoredMatchCte(branches), countCte: matchCte(countBranches), params }
}

export async function searchProfiles(
  db: D1Database,
  query: string,
  options: SearchOptions = {},
): Promise<ProfileSearchPage> {
  const kind = options.kind ?? 'ALL'
  const sort = options.sort ?? 'relevance'

  const requestedPage = Math.trunc(options.page ?? 1)
  const page =
    Number.isFinite(requestedPage) && requestedPage > 0
      ? Math.min(MAX_SEARCH_PAGE, requestedPage)
      : 1

  const requestedSize = Math.trunc(options.pageSize ?? DEFAULT_SEARCH_PAGE_SIZE)
  const pageSize =
    Number.isFinite(requestedSize) && requestedSize > 0
      ? Math.min(MAX_SEARCH_PAGE_SIZE, requestedSize)
      : DEFAULT_SEARCH_PAGE_SIZE

  const plan = planSearch(query.trim())
  if (!plan) return { hits: [], total: 0 }

  // Filters are ANDed after the match, so they apply to the count and the page
  // identically -- a page that said 8 of 12 while showing 6 would be worse than
  // either.
  const conditions: string[] = []
  const filterParams: (string | number)[] = []

  // Badge, availability and location first, then the search-specific ones.
  const profileFilters = profileFilterSql(options)
  conditions.push(...profileFilters.conditions)
  filterParams.push(...profileFilters.params)

  if (kind !== 'ALL') {
    conditions.push('p.kind = ?')
    filterParams.push(kind)
  }

  if (options.skill) {
    // NOCASE is the column's collation, so this agrees with the PK.
    conditions.push(
      'EXISTS (SELECT 1 FROM profile_skill s WHERE s.profile_id = p.id AND s.skill = ?)',
    )
    filterParams.push(options.skill)
  }

  if (options.excludeBlockedFor) {
    // One direction, by design: only the blocker stops seeing the blocked
    // profile. The other way round is not a "block" and is not pretended here.
    conditions.push(
      `NOT EXISTS (
         SELECT 1 FROM block b
          WHERE b.owner_profile_id = ? AND b.blocked_profile_id = p.id
       )`,
    )
    filterParams.push(options.excludeBlockedFor)
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  const from = `FROM deduped d
  JOIN profile p ON p.rowid = d.rid
  ${where}`

  const countSql = `${plan.countCte}
SELECT COUNT(*) AS total
  ${from}`

  const pageSql = `${plan.cte}
SELECT p.handle, p.display_name, p.title, p.kind, p.seed
  ${from}
 ORDER BY ${ORDER_BY[sort]}
 LIMIT ? OFFSET ?`

  const params = [...plan.params, ...filterParams]
  const offset = (page - 1) * pageSize

  const [countRow, pageRows] = await Promise.all([
    db
      .prepare(countSql)
      .bind(...params)
      .first<{ total: number }>()
      .then((row) => row ?? { total: 0 }),
    db
      .prepare(pageSql)
      .bind(...params, pageSize, offset)
      .all<SearchRow>(),
  ])

  return { hits: pageRows.results.map(toHit), total: countRow.total }
}
