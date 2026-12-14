/**
 * The mint endpoint against real D1.
 *
 * The interesting cases are all refusals: the endpoint's whole job is to say no
 * to a claim the chain does not back. The RPC is stubbed rather than reached —
 * `mint-das.test.ts` covers reading its responses, so what is under test here
 * is the endpoint's *reaction* to them, plus the ownership gate and the
 * double-submit behaviour that a real payment flow will actually hit.
 */

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleGetMintQuote, handlePostMint } from '../../src/lib/api/mint'
import type { MintServerConfig } from '../../src/lib/mint/config'
import { findProfileByHandle, insertProfile, type Profile } from '../../src/lib/db/profile'
import { SOL_USD_FEED_ID } from '../../src/lib/mint/price'
import { type ApiErrorBody, expectStatus, post, truncate } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const OTHER_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const ASSET = 'DGNAqCCHypUq5kQhRhxXpUj5pxxSpAqiXhbcWQCyaS1v'
const OTHER_ASSET = 'BFHnVCTLpJK5NEQV6Yy4KTAqrpCbmVJPqVh1Qh6HzUqW'
const COLLECTION = 'CoLLXK5YQyJv1s2GkmvNH9dCVKn5FZgnUqx9tYAXPvJm'
/** 64 bytes base58 — the shape the body validator insists on. */
const SIGNATURE =
  '5j7s6NiJS3JAkvgkoc18WVAsiSaci2pxB2A6ueCJP4tprA2TFg9wSyTLeYouxPBJEMzJinENTkpA52YStRW5Dia7'

const PYTH_KEY = 'test-pyth-key'

const CONFIG: MintServerConfig = {
  cluster: 'devnet',
  rpcUrl: 'https://rpc.test/das',
  publicRpcUrl: 'https://api.devnet.solana.com',
  treasury: 'TREZ5vB9pXvqPhFYPD4T8xQ2fYyYbTLKZ8dqVJ3nMwR',
  collection: COLLECTION,
  priceKeys: { pyth: PYTH_KEY, coingecko: 'test-cg-key' },
}

let session: Awaited<ReturnType<typeof createSessionFixture>>

beforeAll(() => {
  session = createSessionFixture()
})

beforeEach(async () => {
  // mint_event is not in the shared truncate, and its dedupe index is global:
  // a row from a previous test would swallow this one's event.
  await db().prepare('DELETE FROM mint_event').run()
  await truncate(db())
})

async function seedProfile(ownerId: string | null = WALLET): Promise<Profile> {
  const result = await insertProfile(
    db(),
    { handle: 'niraj', kind: 'USER', displayName: 'NIRAJ KAMDAR', joinedOn: '2021-03-01' },
    ownerId,
  )
  if (!result.ok) throw new Error('seed failed')
  return result.profile
}

/** A DAS `getAsset` result for a correctly minted, correctly owned sheet. */
function dasOk(owner = WALLET, overrides: Record<string, unknown> = {}) {
  return {
    result: {
      id: ASSET,
      burnt: false,
      ownership: { owner },
      grouping: [{ group_key: 'collection', group_value: COLLECTION }],
      plugins: { permanent_freeze_delegate: { data: { frozen: true } } },
      ...overrides,
    },
  }
}

function stubRpc(payload: unknown, ok = true): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(payload), { status: ok ? 200 : 500 })) as unknown as typeof fetch
}

const mintBody = (overrides: Record<string, unknown> = {}) => ({
  asset: ASSET,
  signature: SIGNATURE,
  donationCents: 100,
  donationLamports: 5_000_000,
  ...overrides,
})

const authed = (wallet: string, body: unknown = mintBody()) =>
  session.walletToken(wallet).then((token) => post(body, authHeaders(token)))

describe('POST /api/mint/:handle — the gate', () => {
  it('refuses an unauthenticated caller', async () => {
    await seedProfile()
    const response = await handlePostMint(
      db(), 'niraj', post(mintBody()), session.config, CONFIG, stubRpc(dasOk()),
    )
    const body = await expectStatus<ApiErrorBody>(response, 401)
    expect(body.error.code).toBe('UNAUTHORIZED')
  })

  it('refuses a wallet that does not own the profile', async () => {
    await seedProfile(WALLET)
    const response = await handlePostMint(
      db(), 'niraj', await authed(OTHER_WALLET), session.config, CONFIG, stubRpc(dasOk(OTHER_WALLET)),
    )
    const body = await expectStatus<ApiErrorBody>(response, 403)
    expect(body.error.code).toBe('FORBIDDEN')
  })

  it('404s an unknown handle', async () => {
    const response = await handlePostMint(
      db(), 'nobody', await authed(WALLET), session.config, CONFIG, stubRpc(dasOk()),
    )
    await expectStatus(response, 404)
  })

  it('refuses when minting is not configured, without touching the chain', async () => {
    await seedProfile()
    const exploding = (async () => {
      throw new Error('the RPC should never be called')
    }) as unknown as typeof fetch

    const response = await handlePostMint(
      db(), 'niraj', await authed(WALLET), session.config, null, exploding,
    )
    const body = await expectStatus<ApiErrorBody>(response, 503)
    expect(body.error.code).toBe('MINT_UNAVAILABLE')
  })
})

describe('POST /api/mint/:handle — verification', () => {
  it('records a mint the chain confirms', async () => {
    await seedProfile()
    const response = await handlePostMint(
      db(), 'niraj', await authed(WALLET), session.config, CONFIG, stubRpc(dasOk()),
    )

    const profile = await expectStatus<Profile>(response, 201)
    expect(profile.mint).toMatchObject({
      asset: ASSET,
      signature: SIGNATURE,
      donationCents: 100,
      donationLamports: 5_000_000,
    })

    // Persisted, not just returned.
    const stored = await findProfileByHandle(db(), 'niraj')
    expect(stored?.mint?.asset).toBe(ASSET)
  })

  it('bumps rev, because a minted sheet renders differently', async () => {
    const seeded = await seedProfile()
    const response = await handlePostMint(
      db(), 'niraj', await authed(WALLET), session.config, CONFIG, stubRpc(dasOk()),
    )
    const profile = await expectStatus<Profile>(response, 201)
    expect(profile.rev).toBe(seeded.rev + 1)
  })

  it('refuses an asset the caller does not own on-chain', async () => {
    await seedProfile()
    // The session says WALLET, but the asset belongs to somebody else — the
    // exact shape of "I minted this" pointed at a stranger's asset.
    const response = await handlePostMint(
      db(), 'niraj', await authed(WALLET), session.config, CONFIG, stubRpc(dasOk(OTHER_WALLET)),
    )
    const body = await expectStatus<ApiErrorBody>(response, 403)
    expect(body.error.code).toBe('MINT_UNVERIFIED')

    expect((await findProfileByHandle(db(), 'niraj'))?.mint).toBeNull()
  })

  it('refuses a transferable asset', async () => {
    await seedProfile()
    const payload = dasOk(WALLET, {
      plugins: { permanent_freeze_delegate: { data: { frozen: false } } },
    })
    const response = await handlePostMint(
      db(), 'niraj', await authed(WALLET), session.config, CONFIG, stubRpc(payload),
    )
    const body = await expectStatus<ApiErrorBody>(response, 422)
    expect(body.error.code).toBe('MINT_UNVERIFIED')
  })

  it('asks the caller to retry while the indexer catches up', async () => {
    await seedProfile()
    const response = await handlePostMint(
      db(), 'niraj', await authed(WALLET), session.config, CONFIG, stubRpc({ result: null }),
    )
    // 409, not 404: the mint probably did happen, it is just not indexed yet.
    await expectStatus(response, 409)
  })

  it('reports an unreachable RPC as unavailable rather than as a bad mint', async () => {
    await seedProfile()
    const response = await handlePostMint(
      db(), 'niraj', await authed(WALLET), session.config, CONFIG, stubRpc({}, false),
    )
    const body = await expectStatus<ApiErrorBody>(response, 503)
    expect(body.error.code).toBe('MINT_UNAVAILABLE')
  })
})

describe('POST /api/mint/:handle — replays and races', () => {
  it('treats a repeat POST as success, not as an error', async () => {
    await seedProfile()
    await handlePostMint(db(), 'niraj', await authed(WALLET), session.config, CONFIG, stubRpc(dasOk()))

    // The retry a flaky network produces. The mint happened; saying "already
    // minted" as a 409 would send the user hunting for a problem that is not there.
    const second = await handlePostMint(
      db(), 'niraj', await authed(WALLET), session.config, CONFIG, stubRpc(dasOk()),
    )
    const profile = await expectStatus<Profile>(second, 200)
    expect(profile.mint?.asset).toBe(ASSET)
  })

  it('does not let a second mint overwrite the first', async () => {
    await seedProfile()
    await handlePostMint(db(), 'niraj', await authed(WALLET), session.config, CONFIG, stubRpc(dasOk()))

    const second = await handlePostMint(
      db(),
      'niraj',
      await authed(WALLET, mintBody({ asset: OTHER_ASSET })),
      session.config,
      CONFIG,
      stubRpc(dasOk()),
    )
    await expectStatus<Profile>(second, 200)

    expect((await findProfileByHandle(db(), 'niraj'))?.mint?.asset).toBe(ASSET)
  })

  it('refuses an asset already recorded against another profile', async () => {
    await seedProfile(WALLET)
    await insertProfile(
      db(),
      { handle: 'ploy', kind: 'USER', displayName: 'PLOY', joinedOn: '2022-01-01' },
      OTHER_WALLET,
    )

    await handlePostMint(db(), 'niraj', await authed(WALLET), session.config, CONFIG, stubRpc(dasOk()))

    // OTHER_WALLET owns `ploy` and points it at an asset that is already spoken
    // for. DAS would agree they own it; the database must not.
    const response = await handlePostMint(
      db(), 'ploy', await authed(OTHER_WALLET), session.config, CONFIG, stubRpc(dasOk(OTHER_WALLET)),
    )
    const body = await expectStatus<ApiErrorBody>(response, 409)
    expect(body.error.code).toBe('ASSET_TAKEN')
  })
})

describe('POST /api/mint/:handle — body validation', () => {
  it('rejects a malformed asset address', async () => {
    await seedProfile()
    const response = await handlePostMint(
      db(), 'niraj', await authed(WALLET, mintBody({ asset: 'not-an-address' })),
      session.config, CONFIG, stubRpc(dasOk()),
    )
    await expectStatus(response, 422)
  })

  it('rejects a donation that is not whole cents', async () => {
    await seedProfile()
    const response = await handlePostMint(
      db(), 'niraj', await authed(WALLET, mintBody({ donationCents: 1.5 })),
      session.config, CONFIG, stubRpc(dasOk()),
    )
    await expectStatus(response, 422)
  })

  it('accepts a free mint', async () => {
    await seedProfile()
    const response = await handlePostMint(
      db(), 'niraj', await authed(WALLET, mintBody({ donationCents: 0, donationLamports: 0 })),
      session.config, CONFIG, stubRpc(dasOk()),
    )
    const profile = await expectStatus<Profile>(response, 201)
    expect(profile.mint?.donationCents).toBe(0)
  })
})

describe('GET /api/mint/quote', () => {  const NOW_SECONDS = 1_800_000_000
  const now = () => NOW_SECONDS * 1000

  const hermes = stubRpc({
    parsed: [
      {
        id: SOL_USD_FEED_ID,
        price: { price: '20000000000', expo: -8, publish_time: NOW_SECONDS },
      },
    ],
  })

  it('prices every tier and publishes only the safe config', async () => {
    const response = await handleGetMintQuote(CONFIG, hermes, now)
    const quote = await expectStatus<{
      config: Record<string, unknown>
      solUsd: number
      tiers: { cents: number; lamports: number }[]
      expiresAt: number
    }>(response, 200)

    expect(quote.solUsd).toBe(200)
    expect(quote.tiers.map((tier) => tier.lamports)).toEqual([5_000_000, 25_000_000, 50_000_000])
    expect(quote.config).toEqual({
      cluster: 'devnet',
      rpcUrl: 'https://api.devnet.solana.com',
      treasury: CONFIG.treasury,
      collection: COLLECTION,
    })
    // The server's own DAS endpoint is not the browser's business, and neither
    // are the upstream price credentials.
    expect(JSON.stringify(quote.config)).not.toContain('rpc.test')
    expect(await (await handleGetMintQuote(CONFIG, hermes, now)).text()).not.toContain(PYTH_KEY)
    expect(quote.expiresAt).toBeGreaterThan(NOW_SECONDS)
  })

  it('refuses to quote when minting is not configured', async () => {
    const body = await expectStatus<ApiErrorBody>(await handleGetMintQuote(null, hermes, now), 503)
    expect(body.error.code).toBe('MINT_UNAVAILABLE')
  })

  it('refuses to quote off a stale price rather than showing a guess', async () => {
    const stale = stubRpc({
      parsed: [{ price: { price: '20000000000', expo: -8, publish_time: NOW_SECONDS - 3600 } }],
    })
    await expectStatus(await handleGetMintQuote(CONFIG, stale, now), 503)
  })

  it('records the price failure, so the alert has a row behind it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    // Neither upstream answers: the same fetch is used for both.
    await expectStatus(
      await handleGetMintQuote(CONFIG, stubRpc({}, false), now, { db: db() }),
      503,
    )

    const row = await db()
      .prepare("SELECT stage, reason FROM mint_event WHERE stage = 'FAILURE'")
      .first<{ stage: string; reason: string }>()
    expect(row).toEqual({ stage: 'FAILURE', reason: 'PRICE_UNAVAILABLE' })

    warn.mockRestore()
    error.mockRestore()
  })
})

describe('POST /api/mint/:handle — conversion events (F-097)', () => {
  const stages = async () => {
    const { results } = await db()
      .prepare('SELECT stage, COUNT(*) AS n FROM mint_event GROUP BY stage')
      .all<{ stage: string; n: number }>()
    return Object.fromEntries(results.map((row) => [row.stage, row.n]))
  }

  it('records signed, verified and success exactly once for one mint', async () => {
    await seedProfile()
    await handlePostMint(
      db(), 'niraj', await authed(WALLET), session.config, CONFIG, stubRpc(dasOk()),
    )
    expect(await stages()).toEqual({ SIGNED: 1, VERIFIED: 1, SUCCESS: 1 })
  })

  it('does not double-count a replay of the same POST', async () => {
    await seedProfile()
    await handlePostMint(
      db(), 'niraj', await authed(WALLET), session.config, CONFIG, stubRpc(dasOk()),
    )
    // The second POST returns the already-minted profile before any chain work.
    await handlePostMint(
      db(), 'niraj', await authed(WALLET), session.config, CONFIG, stubRpc(dasOk()),
    )
    expect(await stages()).toEqual({ SIGNED: 1, VERIFIED: 1, SUCCESS: 1 })
  })

  it('records a verification failure with its fixed reason', async () => {
    await seedProfile()
    await handlePostMint(
      db(), 'niraj', await authed(WALLET), session.config, CONFIG, stubRpc(dasOk(OTHER_WALLET)),
    )
    expect(await stages()).toEqual({ SIGNED: 1, FAILURE: 1 })

    const row = await db()
      .prepare("SELECT reason, profile_id FROM mint_event WHERE stage = 'FAILURE'")
      .first<{ reason: string; profile_id: string }>()
    expect(row?.reason).toBe('WRONG_OWNER')
  })

  it('records nothing for an unauthenticated attempt', async () => {
    await seedProfile()
    await handlePostMint(db(), 'niraj', post(mintBody()), session.config, CONFIG, stubRpc(dasOk()))
    expect(await stages()).toEqual({})
  })
})
