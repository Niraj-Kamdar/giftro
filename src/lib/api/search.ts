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
import { findBadgeTemplateWithIssuer } from '../db/badge'
import { findProfileByOwnerId, isHandleTaken } from '../db/profile'
import { verifyRequestSession, type SessionConfig } from '../auth/session'
import {
  deleteSavedSearch,
  insertSavedSearch,
  listSavedSearches,
} from '../db/discovery'
import { normalizeHandle, validateHandle } from '../validation/handle'
import { BADGE_KINDS, type BadgeKind } from '../validation/badge'
import {
  AVAILABILITY_STATUSES,
  MAX_LOCATION,
  normalizeSkill,
  type AvailabilityStatus,
} from '../validation/profile'
import { apiError, invalidBody, json, noContent, notFound, readJsonBody, runWrite } from './http'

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
  /** Canonical skill to filter on, when the caller asked for one. */
  skill?: string
  /** F-048/F-052/F-053: badge, availability and location narrowing. */
  badgeKind?: BadgeKind
  badgeTemplateId?: string
  availability?: AvailabilityStatus
  location?: string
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

  const rawSkill = (params.get('skill') ?? '').trim()
  const skill = rawSkill ? normalizeSkill(rawSkill) : undefined
  if (rawSkill && !skill) {
    return { ok: false, field: 'skill', reason: 'INVALID' }
  }

  // Badge kind and availability are closed sets, so an unknown value is a
  // validation failure rather than a filter that silently matches nothing.
  const rawBadgeKind = (params.get('badgeKind') ?? '').trim().toUpperCase()
  if (rawBadgeKind && !(BADGE_KINDS as readonly string[]).includes(rawBadgeKind)) {
    return { ok: false, field: 'badgeKind', reason: 'NOT_ALLOWED' }
  }

  const rawAvailability = (params.get('availability') ?? '').trim().toUpperCase()
  if (
    rawAvailability &&
    !(AVAILABILITY_STATUSES as readonly string[]).includes(rawAvailability)
  ) {
    return { ok: false, field: 'availability', reason: 'NOT_ALLOWED' }
  }

  // A template id is opaque here -- an unknown one is an empty result, not an
  // error. Only its length is bounded, since it is bound into SQL.
  const badgeTemplateId = (params.get('badge') ?? '').trim()
  if (badgeTemplateId.length > 64) {
    return { ok: false, field: 'badge', reason: 'TOO_LONG' }
  }

  const location = (params.get('location') ?? '').trim()
  if (location.length > MAX_LOCATION) {
    return { ok: false, field: 'location', reason: 'TOO_LONG' }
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
      ...(skill ? { skill } : {}),
      ...(rawBadgeKind ? { badgeKind: rawBadgeKind as BadgeKind } : {}),
      ...(badgeTemplateId ? { badgeTemplateId } : {}),
      ...(rawAvailability ? { availability: rawAvailability as AvailabilityStatus } : {}),
      ...(location ? { location } : {}),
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

  const { query, kind, sort, skill, badgeKind, badgeTemplateId, availability, location, page, pageSize } =
    parsed.value
  const { hits, total } = await searchProfiles(db, query, {
    kind,
    sort,
    skill,
    badgeKind,
    badgeTemplateId,
    availability,
    location,
    page,
    pageSize,
    excludeBlockedFor,
  })

  // What the active badge filter is, so the search box can label the chip it
  // shows instead of printing a uuid. One indexed lookup, only when filtered.
  const badgeFilter = badgeTemplateId
    ? await findBadgeTemplateWithIssuer(db, badgeTemplateId)
    : null

  return json({
    results: hits,
    total,
    page,
    pageSize,
    pageCount: Math.ceil(total / pageSize),
    ...(badgeFilter ? { filters: { badge: badgeFilter } } : {}),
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

/* ── Saved searches (F-045) ───────────────────────────────────────────── */

/**
 * The signed-in viewer's profile, or the response that says why there isn't
 * one. Saved searches are the only part of search that needs an identity: the
 * cookie proves the wallet, and the profile is what actually owns the rows.
 */
async function requireViewerProfile(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<{ ok: true; profileId: string } | { ok: false; response: Response }> {
  const session = await verifyRequestSession(request, config)
  if (!session) {
    return {
      ok: false,
      response: apiError(401, 'UNAUTHORIZED', 'Sign in to save searches.'),
    }
  }

  const viewer = await findProfileByOwnerId(db, session.address)
  if (!viewer) {
    return {
      ok: false,
      response: apiError(403, 'FORBIDDEN', 'Claim a profile before saving searches.'),
    }
  }

  return { ok: true, profileId: viewer.id }
}

export async function handleListSavedSearches(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const viewer = await requireViewerProfile(db, request, config)
  if (!viewer.ok) return viewer.response

  return json(await listSavedSearches(db, viewer.profileId))
}

export const MAX_SAVED_SEARCH_NAME_LENGTH = 40

type SavedSearchInput = {
  name: string
  query: string
  kind: SearchKind
  sort: SearchSort
}

/** Body → saved search fields. The same bounds as the live search params. */
export function parseSavedSearchInput(
  body: unknown,
): { ok: true; value: SavedSearchInput } | { ok: false; fields: { field: string; reason: string }[] } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, fields: [{ field: '_body', reason: 'EXPECTED_OBJECT' }] }
  }

  const record = body as Record<string, unknown>
  const fields: { field: string; reason: string }[] = []

  const readText = (field: string, max: number): string => {
    const raw = record[field]
    if (typeof raw !== 'string') {
      fields.push({ field, reason: raw === undefined ? 'REQUIRED' : 'EXPECTED_STRING' })
      return ''
    }
    const value = raw.trim()
    if (value.length === 0) fields.push({ field, reason: 'EMPTY' })
    else if (value.length > max) fields.push({ field, reason: 'TOO_LONG' })
    return value.slice(0, max)
  }

  const name = readText('name', MAX_SAVED_SEARCH_NAME_LENGTH)
  const query = readText('query', MAX_SEARCH_QUERY_LENGTH)

  const kind = String(record.kind ?? 'ALL').toUpperCase()
  if (!oneOf(SEARCH_KINDS, kind)) fields.push({ field: 'kind', reason: 'NOT_ALLOWED' })

  const sort = String(record.sort ?? 'relevance').toLowerCase()
  if (!oneOf(SEARCH_SORTS, sort)) fields.push({ field: 'sort', reason: 'NOT_ALLOWED' })

  if (fields.length > 0) return { ok: false, fields }

  return {
    ok: true,
    value: { name, query, kind: kind as SearchKind, sort: sort as SearchSort },
  }
}

export async function handleCreateSavedSearch(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const viewer = await requireViewerProfile(db, request, config)
  if (!viewer.ok) return viewer.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseSavedSearchInput(body.body)
  if (!parsed.ok) return invalidBody(parsed.fields)

  const written = await runWrite(() => insertSavedSearch(db, viewer.profileId, parsed.value))
  if (!written.ok) return written.response

  if (!written.value.ok) {
    return written.value.reason === 'TOO_MANY'
      ? apiError(409, 'ALREADY_EXISTS', 'You have saved the maximum number of searches.')
      : apiError(409, 'ALREADY_EXISTS', 'A saved search with that name already exists.')
  }

  return json(written.value.saved, 201, { location: `/api/saved-searches/${written.value.saved.id}` })
}

export async function handleDeleteSavedSearch(
  db: D1Database,
  id: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const viewer = await requireViewerProfile(db, request, config)
  if (!viewer.ok) return viewer.response

  const written = await runWrite(() => deleteSavedSearch(db, viewer.profileId, id))
  if (!written.ok) return written.response

  return written.value ? noContent() : notFound('saved search')
}
