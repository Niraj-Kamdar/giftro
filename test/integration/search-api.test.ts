import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleCreateProfile } from '../../src/lib/api/profile'
import { handleCheckHandle, handleSearchProfiles } from '../../src/lib/api/search'
import { deleteProfileByHandle } from '../../src/lib/db/profile'
import { expectStatus, post, truncate } from '../helpers/api'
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

const search = (q: string) =>
  handleSearchProfiles(db(), new Request(`https://giftro.fun/api/search?q=${encodeURIComponent(q)}`))

beforeEach(() => truncate(db()))

describe('GET /api/search', () => {
  beforeEach(async () => {
    await createProfile(
      {
        handle: 'niraj',
        kind: 'USER',
        displayName: 'NIRAJ KAMDAR',
        title: 'BUILDER',
        joinedOn: '2021-03-01',
      },
      NIRAJ_WALLET,
    )
    await createProfile(
      {
        handle: 'superteam-th',
        kind: 'ORG',
        displayName: 'SUPERTEAM THAILAND',
        joinedOn: '2022-01-01',
      },
      ORG_WALLET,
    )
  })

  it('finds a profile by handle prefix', async () => {
    const results = await expectStatus<{ results: { handle: string }[] }>(await search('nir'), 200)
    expect(results.results.map((r) => r.handle)).toContain('niraj')
  })

  it('finds a profile by display name', async () => {
    const results = await expectStatus<{ results: { handle: string }[] }>(
      await search('thailand'),
      200,
    )
    expect(results.results.map((r) => r.handle)).toContain('superteam-th')
  })

  it('returns slim rows, not whole profiles', async () => {
    const results = await expectStatus<{ results: Record<string, unknown>[] }>(
      await search('niraj'),
      200,
    )
    expect(Object.keys(results.results[0]).sort()).toEqual(
      ['displayName', 'handle', 'seed', 'title'].sort(),
    )
  })

  it('returns nothing for an empty query', async () => {
    const results = await expectStatus<{ results: unknown[] }>(await search(''), 200)
    expect(results.results).toEqual([])
  })

  it('never matches a deleted profile', async () => {
    await deleteProfileByHandle(db(), 'niraj')

    const results = await expectStatus<{ results: { handle: string }[] }>(await search('nir'), 200)
    expect(results.results.map((r) => r.handle)).not.toContain('niraj')
  })

  it('does not error on FTS5 query syntax typed by a person', async () => {
    const response = await search('"unterminated OR NOT AND *')
    expect(response.status).toBe(200)
  })

  it('accepts a pasted paragraph, bounded to the query cap', async () => {
    const response = await search('niraj '.repeat(500))
    expect(response.status).toBe(200)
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
