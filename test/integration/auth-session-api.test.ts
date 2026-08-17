import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleGetSession } from '../../src/lib/api/auth'
import { handleCreateProfile } from '../../src/lib/api/profile'
import type { Profile } from '../../src/lib/db/profile'
import { expectStatus, post, truncate, type ApiErrorBody } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const OTHER_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'

let session: Awaited<ReturnType<typeof createSessionFixture>>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const sessionFor = async (wallet: string) => {
  const request = new Request('https://giftro.fun/api/auth/session', {
    headers: await headersFor(wallet),
  })
  return handleGetSession(db(), request, session.config)
}

beforeEach(() => truncate(db()))

describe('GET /api/auth/session', () => {
  it('rejects a request with no wallet at all', async () => {
    const response = await handleGetSession(
      db(),
      new Request('https://giftro.fun/api/auth/session'),
      session.config,
    )
    const body = await expectStatus<ApiErrorBody>(response, 401)
    expect(body.error.code).toBe('UNAUTHORIZED')
  })

  it('reports no profile for a wallet that has not claimed one', async () => {
    const body = await expectStatus<{ profile: Profile | null }>(await sessionFor(WALLET), 200)
    expect(body.profile).toBeNull()
  })

  it('finds the profile a wallet owns, for the sign-in branch', async () => {
    await handleCreateProfile(
      db(),
      post(
        { handle: 'niraj', kind: 'USER', displayName: 'NIRAJ KAMDAR', joinedOn: '2021-03-01' },
        await headersFor(WALLET),
      ),
      session.config,
    )

    const body = await expectStatus<{ profile: Profile | null }>(await sessionFor(WALLET), 200)
    expect(body.profile?.handle).toBe('niraj')

    // A different wallet, same request shape, sees no profile of its own.
    const other = await expectStatus<{ profile: Profile | null }>(await sessionFor(OTHER_WALLET), 200)
    expect(other.profile).toBeNull()
  })
})
