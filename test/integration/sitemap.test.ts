import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { handleCreateProfile } from '../../src/lib/api/profile'
import { listHandlesForSitemap } from '../../src/lib/db/profile'
import { post, truncate } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const NIRAJ_WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const ORG_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'

const session = createSessionFixture()

const createProfile = async (body: unknown, wallet: string) =>
  handleCreateProfile(db(), post(body, authHeaders(await session.walletToken(wallet))), session.config)

beforeEach(() => truncate(db()))

describe('listHandlesForSitemap', () => {
  it('lists claimed handles, newest-updated first', async () => {
    await createProfile(
      { handle: 'niraj', kind: 'USER', displayName: 'NIRAJ', joinedOn: '2021-03-01' },
      NIRAJ_WALLET,
    )
    await createProfile(
      { handle: 'superteam-th', kind: 'ORG', displayName: 'SUPERTEAM', joinedOn: '2022-01-01' },
      ORG_WALLET,
    )

    const entries = await listHandlesForSitemap(db())

    expect(entries.map((entry) => entry.handle)).toEqual(
      expect.arrayContaining(['niraj', 'superteam-th']),
    )
    expect(entries).toHaveLength(2)
    for (const entry of entries) {
      expect(entry.updatedAt).toBeTruthy()
    }
  })

  it('returns nothing when no profile has been claimed', async () => {
    expect(await listHandlesForSitemap(db())).toEqual([])
  })

  it('respects the limit', async () => {
    await createProfile(
      { handle: 'niraj', kind: 'USER', displayName: 'NIRAJ', joinedOn: '2021-03-01' },
      NIRAJ_WALLET,
    )
    await createProfile(
      { handle: 'superteam-th', kind: 'ORG', displayName: 'SUPERTEAM', joinedOn: '2022-01-01' },
      ORG_WALLET,
    )

    expect(await listHandlesForSitemap(db(), 1)).toHaveLength(1)
  })
})
