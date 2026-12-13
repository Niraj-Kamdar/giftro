// Aura account linking end to end against real D1: the session ownership
// gate, the bio challenge, the three GitHub failure modes, the uniqueness of
// a verified account, and the rev invariant the sheet's ETag depends on.
//
// Every handler is called directly. GitHub is a stub passed as `fetchImpl`,
// so nothing here reaches the network.

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  handleLinkAura,
  handleListAuraAccounts,
  handleRefreshAura,
  handleUnlinkAura,
} from '../../src/lib/api/aura'
import { handleCreateProfile, handleGetProfile } from '../../src/lib/api/profile'
import type { AuraState } from '../../src/lib/aura/accounts'
import { isChallengeToken, type FetchLike } from '../../src/lib/aura/github'
import { listLinkedAccountsByProfileId } from '../../src/lib/db/aura'
import { deleteProfileByHandle, type Profile } from '../../src/lib/db/profile'
import { del, expectStatus, post, truncate, type ApiErrorBody } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const NIRAJ_WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const PLOY_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'

const NOW = Date.parse('2026-12-13T00:00:00.000Z')

let session: ReturnType<typeof createSessionFixture>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const createProfile = async (
  handle: string,
  kind: 'USER' | 'ORG',
  wallet: string,
): Promise<Profile> => {
  const response = await handleCreateProfile(
    db(),
    post(
      { handle, kind, displayName: handle.toUpperCase(), joinedOn: '2026-01-01' },
      await headersFor(wallet),
    ),
    session.config,
  )
  return expectStatus<Profile>(response, 201)
}

const link = async (
  wallet: string,
  body: unknown = { provider: 'GITHUB', username: 'octocat' },
): Promise<Response> => handleLinkAura(db(), post(body, await headersFor(wallet)), session.config)

const refresh = async (wallet: string, fetchImpl: FetchLike, now = NOW): Promise<Response> =>
  handleRefreshAura(db(), post({}, await headersFor(wallet)), session.config, fetchImpl, now)

const unlink = async (wallet: string, provider = 'GITHUB'): Promise<Response> =>
  handleUnlinkAura(db(), del(await headersFor(wallet)), session.config, provider)

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

type StubOptions = {
  bio?: string | null
  stars?: number[]
  userStatus?: number
  rateLimited?: boolean
  offline?: boolean
}

/** Answers the user and repos endpoints; nothing else is reachable. */
function githubStub(options: StubOptions = {}): FetchLike {
  return async (input) => {
    if (options.offline) throw new Error('connection refused')

    if (input.includes('/repos')) {
      return json(
        (options.stars ?? []).map((stars, index) => ({
          id: index,
          stargazers_count: stars,
        })),
      )
    }

    if (options.rateLimited) {
      const reset = Math.floor(Date.now() / 1000) + 120
      return json({ message: 'API rate limit exceeded' }, 403, {
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(reset),
      })
    }

    if (options.userStatus && options.userStatus !== 200) {
      return json({ message: 'nope' }, options.userStatus)
    }

    return json({
      login: 'octocat',
      created_at: '2015-12-13T00:00:00Z',
      followers: 10,
      following: 1,
      public_repos: 5,
      bio: options.bio ?? null,
    })
  }
}

/** Links, reads the challenge, and proves it with a bio. Returns the 414 Aura. */
async function linkAndVerify(wallet: string): Promise<AuraState> {
  const linked = await expectStatus<AuraState>(await link(wallet), 201)
  const challenge = linked.accounts[0].challenge

  return expectStatus<AuraState>(
    await refresh(wallet, githubStub({ bio: `builder · giftro:${challenge}`, stars: [3, 4] })),
    200,
  )
}

const rev = async (handle: string): Promise<number> =>
  (await expectStatus<Profile>(await handleGetProfile(db(), handle), 200)).rev

beforeEach(async () => {
  await truncate(db())
  await createProfile('niraj', 'USER', NIRAJ_WALLET)
  await createProfile('ploy', 'USER', PLOY_WALLET)
})

describe('the ownership gate', () => {
  it('refuses every handler without a session', async () => {
    for (const response of [
      await handleListAuraAccounts(db(), post({}), session.config),
      await handleLinkAura(db(), post({ provider: 'GITHUB', username: 'octocat' }), session.config),
      await handleRefreshAura(db(), post({}), session.config, githubStub()),
      await handleUnlinkAura(db(), del(), session.config, 'GITHUB'),
    ]) {
      const body = await expectStatus<ApiErrorBody>(response, 401)
      expect(body.error.code).toBe('UNAUTHORIZED')
    }
  })

  it('scopes refresh and unlink to the session wallet, never a request parameter', async () => {
    const verified = await linkAndVerify(NIRAJ_WALLET)
    expect(verified.baseAura).toBe(414)

    // Ploy has no link. A refresh under her session must not touch Niraj's.
    const ployRefresh = await expectStatus<AuraState>(
      await refresh(PLOY_WALLET, githubStub({ bio: 'whatever' })),
      200,
    )
    expect(ployRefresh.accounts).toEqual([])
    expect(ployRefresh.baseAura).toBe(0)

    // Unlinking under Ploy's session removes nothing of Niraj's.
    const ployUnlink = await expectStatus<AuraState>(await unlink(PLOY_WALLET), 200)
    expect(ployUnlink.accounts).toEqual([])

    const niraj = await expectStatus<AuraState>(
      await handleListAuraAccounts(db(), post({}, await headersFor(NIRAJ_WALLET)), session.config),
      200,
    )
    expect(niraj.accounts).toHaveLength(1)
    expect(niraj.baseAura).toBe(414)
  })

  it('refuses to let one verified GitHub back a second profile', async () => {
    await linkAndVerify(NIRAJ_WALLET)

    const ployLinked = await expectStatus<AuraState>(await link(PLOY_WALLET), 201)
    const challenge = ployLinked.accounts[0].challenge

    const ployVerified = await expectStatus<AuraState>(
      await refresh(PLOY_WALLET, githubStub({ bio: `giftro:${challenge}` })),
      200,
    )

    expect(ployVerified.accounts[0].verified).toBe(false)
    expect(ployVerified.errors).toEqual([{ provider: 'GITHUB', reason: 'ALREADY_LINKED' }])
    expect(ployVerified.baseAura).toBe(0)
  })
})

describe('POST /api/aura/link', () => {
  it('stores a pending challenge, not Aura', async () => {
    const state = await expectStatus<AuraState>(await link(NIRAJ_WALLET), 201)

    expect(state.baseAura).toBe(0)
    expect(state.accounts).toHaveLength(1)
    expect(state.accounts[0]).toMatchObject({
      provider: 'GITHUB',
      username: 'octocat',
      verified: false,
      score: 0,
    })
    expect(isChallengeToken(state.accounts[0].challenge)).toBe(true)
  })

  it('refuses X with a documented stub rather than inventing a score', async () => {
    const body = await expectStatus<ApiErrorBody>(
      await link(NIRAJ_WALLET, { provider: 'X', username: 'octocat' }),
      422,
    )
    expect(body.error.fields).toEqual([{ field: 'provider', reason: 'UNSUPPORTED' }])
  })

  it('refuses an unknown provider and a username GitHub could not have', async () => {
    const provider = await expectStatus<ApiErrorBody>(
      await link(NIRAJ_WALLET, { provider: 'GITLAB', username: 'octocat' }),
      422,
    )
    expect(provider.error.fields).toEqual([{ field: 'provider', reason: 'NOT_ALLOWED' }])

    const username = await expectStatus<ApiErrorBody>(
      await link(NIRAJ_WALLET, { provider: 'GITHUB', username: 'not a username!' }),
      422,
    )
    expect(username.error.fields).toEqual([{ field: 'username', reason: 'INVALID' }])
  })

  it('bumps rev, because a verified link moves the level', async () => {
    const before = await rev('niraj')
    await expectStatus<AuraState>(await link(NIRAJ_WALLET), 201)
    expect(await rev('niraj')).toBe(before + 1)
  })

  it('re-linking the verified account is a no-op, not a reset to pending', async () => {
    const verified = await linkAndVerify(NIRAJ_WALLET)

    const again = await expectStatus<AuraState>(await link(NIRAJ_WALLET), 200)
    expect(again.accounts[0]).toMatchObject({ verified: true, challenge: null })
    expect(again.baseAura).toBe(verified.baseAura)
  })
})

describe('POST /api/aura/refresh', () => {
  it('verifies only when the bio contains the challenge', async () => {
    const linked = await expectStatus<AuraState>(await link(NIRAJ_WALLET), 201)
    const challenge = linked.accounts[0].challenge

    const mismatch = await expectStatus<AuraState>(
      await refresh(NIRAJ_WALLET, githubStub({ bio: 'no token here' })),
      200,
    )
    expect(mismatch.accounts[0].verified).toBe(false)
    expect(mismatch.baseAura).toBe(0)
    expect(mismatch.errors).toEqual([{ provider: 'GITHUB', reason: 'BIO_MISMATCH' }])

    const verified = await expectStatus<AuraState>(
      await refresh(NIRAJ_WALLET, githubStub({ bio: `GIFTRO:${challenge}`, stars: [3, 4] })),
      200,
    )
    expect(verified.errors).toEqual([])
    expect(verified.accounts[0]).toMatchObject({
      verified: true,
      challenge: null,
      score: 414,
    })
    expect(verified.baseAura).toBe(414)
  })

  it('keeps a verified link when GitHub later fails, and says which failure', async () => {
    await linkAndVerify(NIRAJ_WALLET)

    const missing = await expectStatus<AuraState>(
      await refresh(NIRAJ_WALLET, githubStub({ userStatus: 404 })),
      200,
    )
    expect(missing.errors).toEqual([{ provider: 'GITHUB', reason: 'NOT_FOUND' }])
    expect(missing.accounts[0].verified).toBe(true)

    const limited = await expectStatus<AuraState>(
      await refresh(NIRAJ_WALLET, githubStub({ rateLimited: true })),
      200,
    )
    expect(limited.errors[0]).toMatchObject({ provider: 'GITHUB', reason: 'RATE_LIMITED' })
    expect(limited.errors[0].retryAfterSeconds ?? 0).toBeGreaterThan(0)

    const offline = await expectStatus<AuraState>(
      await refresh(NIRAJ_WALLET, githubStub({ offline: true })),
      200,
    )
    expect(offline.errors).toEqual([{ provider: 'GITHUB', reason: 'UNAVAILABLE' }])

    // None of the failures changed the stored claim.
    expect(offline.baseAura).toBe(414)
  })

  it('bumps rev on a successful refresh but not on a failed one', async () => {
    const linked = await expectStatus<AuraState>(await link(NIRAJ_WALLET), 201)
    const afterLink = await rev('niraj')

    await refresh(NIRAJ_WALLET, githubStub({ bio: 'nothing' }))
    expect(await rev('niraj')).toBe(afterLink)

    await refresh(NIRAJ_WALLET, githubStub({ bio: `giftro:${linked.accounts[0].challenge}` }))
    expect(await rev('niraj')).toBe(afterLink + 1)
  })
})

describe('DELETE /api/aura/link/:provider', () => {
  it('removes the link and the Aura it contributed', async () => {
    await linkAndVerify(NIRAJ_WALLET)

    const state = await expectStatus<AuraState>(await unlink(NIRAJ_WALLET), 200)
    expect(state.accounts).toEqual([])
    expect(state.baseAura).toBe(0)
  })

  it('is idempotent, so a stale tab is not an error', async () => {
    await linkAndVerify(NIRAJ_WALLET)
    await expectStatus<AuraState>(await unlink(NIRAJ_WALLET), 200)
    await expectStatus<AuraState>(await unlink(NIRAJ_WALLET), 200)
  })

  it('404s an unknown provider', async () => {
    const body = await expectStatus<ApiErrorBody>(await unlink(NIRAJ_WALLET, 'MYSPACE'), 404)
    expect(body.error.code).toBe('NOT_FOUND')
  })
})

describe('the schema', () => {
  it('allows one verified account per provider, case-insensitively', async () => {
    const first = await db()
      .prepare(
        `INSERT INTO linked_account (profile_id, provider, username, verified, score, signals, linked_at)
         SELECT id, 'GITHUB', 'Octocat', 1, 0, '{}', '2026-01-01' FROM profile WHERE handle = 'niraj'`,
      )
      .run()
    expect(first.meta.changes).toBe(1)

    await expect(
      db()
        .prepare(
          `INSERT INTO linked_account (profile_id, provider, username, verified, score, signals, linked_at)
           SELECT id, 'GITHUB', 'octocat', 1, 0, '{}', '2026-01-01' FROM profile WHERE handle = 'ploy'`,
        )
        .run(),
    ).rejects.toThrow(/UNIQUE/i)
  })

  it('cascades with the profile', async () => {
    const state = await linkAndVerify(NIRAJ_WALLET)
    expect(state.accounts).toHaveLength(1)

    const profile = await db()
      .prepare("SELECT id FROM profile WHERE handle = 'niraj'")
      .first<{ id: string }>()
    expect(await deleteProfileByHandle(db(), 'niraj')).toBe(true)
    expect(await listLinkedAccountsByProfileId(db(), profile!.id)).toEqual([])
  })
})
