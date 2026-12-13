import {
  DEFAULT_SEARCH_PAGE_SIZE,
  MAX_SEARCH_PAGE,
  MAX_SEARCH_PAGE_SIZE,
  SEARCH_KINDS,
  SEARCH_SORTS,
  searchProfiles,
  type SearchKind,
  type SearchSort,
} from '../db/search'
import { findProfileByOwnerId, isHandleTaken } from '../db/profile'
import { verifyRequestSession, type SessionConfig } from '../auth/session'
import { normalizeHandle, validateHandle } from '../validation/handle'
import { invalidBody, json } from './http'

/**
 * Longer than any meaningful FTS query, and a bound on the parse the database
 * does for an anonymous caller. Truncated rather than rejected: search is a
 * read-only convenience, and a pasted paragraph should still find something.
 */
export const MAX_SEARCH_QUERY_LENGTH = 100

export type SearchParams = {
  query: string
  kind: SearchKind
  sort: SearchSort
  page: number
  pageSize: number
}

export type SearchParamResult =
  | { ok: true; value: SearchParams }
  | { ok: false; field: string; reason: string }

const oneOf = <T extends string>(allowed: readonly T[], value: string): value is T =>
  (allowed as readonly string[]).includes(value)

/**
 * The URL is untrusted input, so every knob is bounded here rather than in the
 * SQL: `pageSize` is capped, `page` cannot go negative or arbitrarily deep, and
 * an unknown `kind`/`sort` is a validation failure (matching the admin grid)
 * instead of silently searching for something else.
 */
export function parseSearchParams(params: URLSearchParams): SearchParamResult {
  const kind = (params.get('kind') ?? 'ALL').toUpperCase()
  if (!oneOf(SEARCH_KINDS, kind)) {
    return { ok: false, field: 'kind', reason: 'NOT_ALLOWED' }
  }

  const sort = (params.get('sort') ?? 'relevance').toLowerCase()
  if (!oneOf(SEARCH_SORTS, sort)) {
    return { ok: false, field: 'sort', reason: 'NOT_ALLOWED' }
  }

  const requestedPage = Math.trunc(Number(params.get('page') ?? '1'))
  const page =
    Number.isFinite(requestedPage) && requestedPage > 0
      ? Math.min(MAX_SEARCH_PAGE, requestedPage)
      : 1

  const requestedSize = Math.trunc(
    Number(params.get('pageSize') ?? String(DEFAULT_SEARCH_PAGE_SIZE)),
  )
  const pageSize =
    Number.isFinite(requestedSize) && requestedSize > 0
      ? Math.min(MAX_SEARCH_PAGE_SIZE, requestedSize)
      : DEFAULT_SEARCH_PAGE_SIZE

  return {
    ok: true,
    value: {
      query: (params.get('q') ?? '').slice(0, MAX_SEARCH_QUERY_LENGTH),
      kind,
      sort,
      page,
      pageSize,
    },
  }
}

/**
 * `GET /api/search?q=&kind=&sort=&page=&pageSize=` — public, and returns slim
 * rows rather than whole profiles. `total` is the match count for the query and
 * filter, independent of the page, so a client can render "n of m" honestly.
 *
 * `config` is optional because search must work signed out. When it is given
 * and the cookie verifies, the viewer's own blocked profiles are filtered out;
 * an invalid or absent session is simply an anonymous read, never an error.
 */
export async function handleSearchProfiles(
  db: D1Database,
  request: Request,
  config?: SessionConfig,
): Promise<Response> {
  const parsed = parseSearchParams(new URL(request.url).searchParams)
  if (!parsed.ok) {
    return invalidBody([{ field: parsed.field, reason: parsed.reason }])
  }

  let excludeBlockedFor: string | undefined
  if (config) {
    const session = await verifyRequestSession(request, config)
    if (session) {
      const viewer = await findProfileByOwnerId(db, session.address)
      if (viewer) excludeBlockedFor = viewer.id
    }
  }

  const { query, kind, sort, page, pageSize } = parsed.value
  const { hits, total } = await searchProfiles(db, query, {
    kind,
    sort,
    page,
    pageSize,
    excludeBlockedFor,
  })

  return json({
    results: hits,
    total,
    page,
    pageSize,
    pageCount: Math.ceil(total / pageSize),
  })
}

/**
 * `GET /api/handle/:handle` — reuses `validateHandle` rather than restating
 * its rules, so this always agrees with what `POST /api/profile` then does.
 * Always 200: an unusable handle is a fact about the handle, not an error.
 */
export async function handleCheckHandle(db: D1Database, rawHandle: string): Promise<Response> {
  const check = validateHandle(rawHandle)

  if (!check.ok) {
    return json({
      handle: normalizeHandle(rawHandle),
      valid: false,
      reason: check.reason,
      available: false,
    })
  }

  const taken = await isHandleTaken(db, check.handle)
  return json({ handle: check.handle, valid: true, available: !taken })
}
