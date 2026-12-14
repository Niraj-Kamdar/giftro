import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleCreateProfile } from '../../src/lib/api/profile'
import { handleCheckHandle, handleSearchProfiles } from '../../src/lib/api/search'
import { insertProfile, deleteProfileByHandle } from '../../src/lib/db/profile'
import {
  DEFAULT_SEARCH_PAGE_SIZE,
  MAX_SEARCH_PAGE,
  MAX_SEARCH_PAGE_SIZE,
} from '../../src/lib/db/search'
import type { ProfileKind } from '../../src/lib/validation/profile'
import { expectStatus, post, truncate, type ApiErrorBody } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const NIRAJ_WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const ORG_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'

let session: Awaited<ReturnType<typeof createSessionFixture>>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const createProfile = async (body: unknown, wallet: string) =>
  handleCreateProfile(db(), post(body, await headersFor(wallet)), session.config)

/**
 * Direct insert rather than the API: these tests care about ordering, and the
 * API stamps `created_at` from the clock, so two rows made in the same
 * millisecond would make "newest" a coin flip.
 */
const seedProfile = (
  seed: {
    handle: string
    kind?: ProfileKind
    displayName?: string
    title?: string | null
    bio?: string | null
  },
  now = '2026-01-01T00:00:00.000Z',
) =>
  insertProfile(
    db(),
    {
      handle: seed.handle,
      kind: seed.kind ?? 'USER',
      displayName: seed.displayName ?? seed.handle.toUpperCase(),
      title: seed.title ?? null,
      bio: seed.bio ?? null,
      joinedOn: '2021-03-01',
    },
    null,
    now,
  )

type SearchHit = {
  handle: string
  displayName: string
  title: string | null
  kind: string
  seed: number | null
}

type SearchBody = {
  results: SearchHit[]
  total: number
  page: number
  pageSize: number
  pageCount: number
}

const search = (params: Record<string, string> = {}) => {
  const url = new URL('https://giftro.fun/api/search')
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  return handleSearchProfiles(db(), new Request(url))
}

const searchBody = async (params: Record<string, string> = {}) =>
  expectStatus<SearchBody>(await search(params), 200)

beforeEach(() => truncate(db()))

describe('GET /api/search', () => {
  beforeEach(async () => {
    await seedProfile(
      { handle: 'niraj', displayName: 'NIRAJ KAMDAR', title: 'BUILDER' },
      '2026-01-01T00:00:00.000Z',
    )
    await seedProfile(
      { handle: 'superteam-th', kind: 'ORG', displayName: 'SUPERTEAM THAILAND' },
      '2026-02-01T00:00:00.000Z',
    )
  })

  it('finds a profile by handle prefix', async () => {
    const body = await searchBody({ q: 'nir' })
    expect(body.results.map((r) => r.handle)).toContain('niraj')
  })

  it('matches a handle prefix typed in any case', async () => {
    // The prefix half is a binary range over stored-lowercase handles, so the
    // query is lowercased first; this keeps the old case-insensitive LIKE
    // behaviour visible.
    const body = await searchBody({ q: 'NIR' })
    expect(body.results.map((r) => r.handle)).toContain('niraj')
  })

  it('finds a profile by display name', async () => {
    const body = await searchBody({ q: 'thailand' })
    expect(body.results.map((r) => r.handle)).toContain('superteam-th')
  })

  it('returns slim rows carrying the kind, so an org is distinguishable', async () => {
    const body = await searchBody({ q: 'niraj' })
    expect(Object.keys(body.results[0]).sort()).toEqual(
      ['displayName', 'handle', 'kind', 'seed', 'title'].sort(),
    )
    expect(body.results[0].kind).toBe('USER')

    const org = await searchBody({ q: 'superteam' })
    expect(org.results[0].kind).toBe('ORG')
  })

  it('returns an empty page for an empty query', async () => {
    const body = await searchBody()
    expect(body).toEqual({
      results: [],
      total: 0,
      page: 1,
      pageSize: DEFAULT_SEARCH_PAGE_SIZE,
      pageCount: 0,
    })
  })

  it('never matches a deleted profile', async () => {
    await deleteProfileByHandle(db(), 'niraj')

    const body = await searchBody({ q: 'nir' })
    expect(body.results.map((r) => r.handle)).not.toContain('niraj')
  })

  it('does not error on FTS5 query syntax typed by a person', async () => {
    for (const q of [
      '"unterminated OR NOT AND *',
      'NEAR(',
      'title:niraj',
      'niraj OR superteam',
      '(((',
      'a AND b',
      '',
    ]) {
      const response = await search({ q })
      expect(response.status, q).toBe(200)
      await response.json()
    }
  })

  it('treats FTS operators and column filters as literal text', async () => {
    // If `title:niraj` leaked through as FTS syntax this row would match; as a
    // quoted phrase, "title" and "niraj" have to be adjacent tokens.
    await seedProfile({ handle: 'column-bait', displayName: 'PLAIN', title: 'NIRAJ' })
    expect((await searchBody({ q: 'title:niraj' })).results).toEqual([])

    // `OR` is not an operator: the phrase "niraj OR superteam" matches neither.
    expect((await searchBody({ q: 'niraj OR superteam' })).results).toEqual([])
  })

  it('treats LIKE wildcards as literal characters, not wildcards', async () => {
    for (const q of ['%', '_', '\\', '%%', '\\%', '_%_']) {
      const body = await searchBody({ q })
      expect(body.results, q).toEqual([])
      expect(body.total, q).toBe(0)
    }
  })

  it('accepts a pasted paragraph, bounded to the query cap', async () => {
    const response = await search({ q: 'niraj '.repeat(500) })
    expect(response.status).toBe(200)
  })

  it('filters by kind and counts only the matching kind', async () => {
    await seedProfile({ handle: 'person-one', displayName: 'COMMON ALPHA' })
    await seedProfile({ handle: 'org-one', kind: 'ORG', displayName: 'COMMON BETA' })

    const all = await searchBody({ q: 'common' })
    expect(all.total).toBe(2)

    const users = await searchBody({ q: 'common', kind: 'USER' })
    expect(users.results.map((r) => r.handle)).toEqual(['person-one'])
    expect(users.total).toBe(1)

    const orgs = await searchBody({ q: 'common', kind: 'ORG' })
    expect(orgs.results.map((r) => r.handle)).toEqual(['org-one'])
    expect(orgs.total).toBe(1)
  })

  it('rejects an unknown kind or sort instead of searching for something else', async () => {
    for (const [params, field] of [
      [{ kind: 'ADMIN' }, 'kind'],
      [{ sort: 'aura' }, 'sort'],
    ] as const) {
      const error = await expectStatus<ApiErrorBody>(await search(params), 422)
      expect(error.error.code).toBe('VALIDATION_FAILED')
      expect(error.error.fields?.[0]).toMatchObject({ field, reason: 'NOT_ALLOWED' })
    }
  })

  it('orders by relevance, newest or handle', async () => {
    await seedProfile({ handle: 'page-1', displayName: 'PAGE ONE' }, '2026-03-01T00:00:00.000Z')
    await seedProfile({ handle: 'page-2', displayName: 'PAGE TWO' }, '2026-03-02T00:00:00.000Z')
    await seedProfile({ handle: 'page-3', displayName: 'PAGE THREE' }, '2026-03-03T00:00:00.000Z')
    // FTS-only: no handle prefix, but the display name matches, and it is the
    // newest row. Relevance must still put the prefix hits first.
    await seedProfile({ handle: 'zzz-extra', displayName: 'PAGE EXTRA' }, '2026-04-01T00:00:00.000Z')

    const relevance = await searchBody({ q: 'page', sort: 'relevance' })
    expect(relevance.results[0].handle).toBe('page-1')

    const newest = await searchBody({ q: 'page', sort: 'newest' })
    expect(newest.results.map((r) => r.handle)).toEqual([
      'zzz-extra',
      'page-3',
      'page-2',
      'page-1',
    ])

    const byHandle = await searchBody({ q: 'page', sort: 'handle' })
    expect(byHandle.results.map((r) => r.handle)).toEqual([
      'page-1',
      'page-2',
      'page-3',
      'zzz-extra',
    ])
  })

  it('paginates without losing the total', async () => {
    for (let i = 1; i <= 5; i += 1) {
      await seedProfile(
        { handle: `page-${i}`, displayName: `PAGE ${i}` },
        `2026-03-0${i}T00:00:00.000Z`,
      )
    }

    const first = await searchBody({ q: 'page', pageSize: '2' })
    expect(first).toMatchObject({ total: 5, page: 1, pageSize: 2, pageCount: 3 })
    expect(first.results.map((r) => r.handle)).toEqual(['page-1', 'page-2'])

    const second = await searchBody({ q: 'page', pageSize: '2', page: '2' })
    expect(second.results.map((r) => r.handle)).toEqual(['page-3', 'page-4'])
    expect(second.total).toBe(5)

    const third = await searchBody({ q: 'page', pageSize: '2', page: '3' })
    expect(third.results.map((r) => r.handle)).toEqual(['page-5'])
    expect(third.total).toBe(5)

    // Past the last page: no rows, but the count is still the honest one.
    const past = await searchBody({ q: 'page', pageSize: '2', page: '4' })
    expect(past.results).toEqual([])
    expect(past.total).toBe(5)
  })

  it('caps pageSize and page, and clamps junk to the first page', async () => {
    const capped = await searchBody({ q: 'niraj', pageSize: '999' })
    expect(capped.pageSize).toBe(MAX_SEARCH_PAGE_SIZE)

    const deep = await searchBody({ q: 'niraj', page: '99999' })
    expect(deep.page).toBe(MAX_SEARCH_PAGE)
    expect(deep.results).toEqual([])
    expect(deep.total).toBe(1)

    const junk = await searchBody({ q: 'niraj', page: '0', pageSize: '-4' })
    expect(junk.page).toBe(1)
    expect(junk.pageSize).toBe(DEFAULT_SEARCH_PAGE_SIZE)
    expect(junk.results.map((r) => r.handle)).toEqual(['niraj'])
  })

  /* ── X-033: the edges of ranking and pagination ───────────────────────── */

  it('ranks a handle-prefix hit first, then the better bm25 match', async () => {
    await seedProfile({ handle: 'rank-prefix', displayName: 'PREFIX ONLY' })
    await seedProfile({
      handle: 'zzz-bio',
      displayName: 'UNRELATED',
      // One occurrence, buried in a long field: same term frequency as the
      // name match below, but a much worse length penalty.
      bio: `${'filler '.repeat(40)}rank`,
    })
    await seedProfile({ handle: 'aaa-name', displayName: 'RANK NAME' })

    const body = await searchBody({ q: 'rank' })
    const handles = body.results.map((r) => r.handle)

    expect(body.total).toBe(3)
    // Source 0 (the handle-prefix half) always sorts before FTS matches.
    expect(handles[0]).toBe('rank-prefix')
    // bm25 rewards the short display-name field over a long bio.
    expect(handles.indexOf('aaa-name')).toBeLessThan(handles.indexOf('zzz-bio'))
  })

  it('walks every row exactly once across pages when pageSize is 1', async () => {
    for (let i = 1; i <= 5; i += 1) {
      await seedProfile({ handle: `walk-${i}`, displayName: `WALK ${i}` })
    }

    const full = await searchBody({ q: 'walk', pageSize: String(MAX_SEARCH_PAGE_SIZE) })
    const seen: string[] = []

    for (let page = 1; page <= 6; page += 1) {
      const body = await searchBody({ q: 'walk', page: String(page), pageSize: '1' })
      expect(body.total).toBe(5)
      expect(body.pageCount).toBe(5)
      seen.push(...body.results.map((r) => r.handle))
    }

    // The ordering is total, so pages concatenate to the unpaginated answer
    // with no row on two pages and none missing.
    expect(seen).toEqual(full.results.map((r) => r.handle))
    expect(new Set(seen).size).toBe(5)
  })

  it('treats an exact pageSize multiple as the last page, not an extra empty one', async () => {
    for (let i = 1; i <= 4; i += 1) {
      await seedProfile({ handle: `four-${i}`, displayName: `FOUR ${i}` })
    }

    const first = await searchBody({ q: 'four', pageSize: '2' })
    const second = await searchBody({ q: 'four', pageSize: '2', page: '2' })
    const third = await searchBody({ q: 'four', pageSize: '2', page: '3' })

    expect(first.results).toHaveLength(2)
    expect(second.results).toHaveLength(2)
    expect(third.results).toEqual([])
    expect(third.total).toBe(4)
    expect(third.pageCount).toBe(2)
  })

  it('returns an empty page with the honest total at the page cap', async () => {
    await seedProfile({ handle: 'deep', displayName: 'DEEP' })

    const body = await searchBody({ q: 'deep', page: String(MAX_SEARCH_PAGE), pageSize: '1' })

    expect(body.page).toBe(MAX_SEARCH_PAGE)
    expect(body.results).toEqual([])
    expect(body.total).toBe(1)
    expect(body.pageCount).toBe(1)
  })

  it('returns an empty page for whitespace- and punctuation-only queries', async () => {
    await seedProfile({ handle: 'niraj', displayName: 'NIRAJ KAMDAR' })

    for (const q of ['   ', '\t\n', '...', '!!!', '😀', '-', '_', '%']) {
      const body = await searchBody({ q })
      expect(body.results, q).toEqual([])
      expect(body.total, q).toBe(0)
    }
  })

  it.each(['(thailand)', '"thailand"', 'acme (thailand)'])(
    'matches a display name with FTS punctuation by its words: %s',
    async (q) => {
      await seedProfile({ handle: 'acme-th', displayName: 'ACME (THAILAND)' })

      expect((await searchBody({ q })).results.map((r) => r.handle)).toContain('acme-th')
    },
  )

  it('treats boolean-looking words as a phrase, never as operators', async () => {
    await seedProfile({ handle: 'acme-th', displayName: 'ACME (THAILAND)' })

    expect((await searchBody({ q: 'acme AND thailand' })).results).toEqual([])
  })

  it('keeps the filtered total and every page consistent', async () => {
    for (let i = 1; i <= 3; i += 1) {
      await seedProfile({ handle: `common-user-${i}`, displayName: `COMMON USER ${i}` })
    }
    for (let i = 1; i <= 2; i += 1) {
      await seedProfile({
        handle: `common-org-${i}`,
        kind: 'ORG',
        displayName: `COMMON ORG ${i}`,
      })
    }

    const seen: string[] = []
    for (let page = 1; page <= 4; page += 1) {
      const body = await searchBody({
        q: 'common',
        kind: 'USER',
        page: String(page),
        pageSize: '1',
      })
      expect(body.total).toBe(3)
      expect(body.pageCount).toBe(3)
      seen.push(...body.results.map((r) => r.handle))
    }

    expect(seen).toEqual(['common-user-1', 'common-user-2', 'common-user-3'])
  })

  it('never 500s on a handle-shaped query longer than any handle', async () => {
    await seedProfile({ handle: 'a'.repeat(32), displayName: 'LONG HANDLE' })

    // The prefix half is sliced to HANDLE_MAX_LENGTH and the FTS half to the
    // query cap; neither may reach SQLite as a pattern it refuses.
    const response = await search({ q: 'a'.repeat(500) })
    expect(response.status).toBe(200)
    await response.json()
  })
})

describe('GET /api/handle/:handle', () => {
  beforeEach(() =>
    createProfile(
      { handle: 'niraj', kind: 'USER', displayName: 'NIRAJ KAMDAR', joinedOn: '2021-03-01' },
      NIRAJ_WALLET,
    ),
  )

  it('reports a taken handle as unavailable', async () => {
    const body = await expectStatus<{ handle: string; valid: boolean; available: boolean }>(
      await handleCheckHandle(db(), 'niraj'),
      200,
    )
    expect(body).toEqual({ handle: 'niraj', valid: true, available: false })
  })

  it('reports a free handle as available', async () => {
    const body = await expectStatus<{ handle: string; valid: boolean; available: boolean }>(
      await handleCheckHandle(db(), 'someone-new'),
      200,
    )
    expect(body).toEqual({ handle: 'someone-new', valid: true, available: true })
  })

  it('reports a reserved word as invalid, not available', async () => {
    const body = await expectStatus<{
      handle: string
      valid: boolean
      reason: string
      available: boolean
    }>(await handleCheckHandle(db(), 'admin'), 200)
    expect(body).toEqual({ handle: 'admin', valid: false, reason: 'RESERVED', available: false })
  })

  it('agrees with what POST /api/profile then does for a taken handle', async () => {
    const check = await expectStatus<{ available: boolean }>(
      await handleCheckHandle(db(), 'niraj'),
      200,
    )
    expect(check.available).toBe(false)

    const response = await createProfile(
      { handle: 'niraj', kind: 'USER', displayName: 'IMPOSTOR', joinedOn: '2026-01-01' },
      ORG_WALLET,
    )
    expect(response.status).toBe(409)
  })
})
