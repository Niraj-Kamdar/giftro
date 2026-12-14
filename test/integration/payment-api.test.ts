// Paid VOTEs and vesting Aura end to end against real D1.
//
// The chain is stubbed (a JSON-RPC answer), but everything after it is real:
// the server-priced quote, the receipt's replay guard, the guarded batch that
// marks a purchase PAID, and the apply step that moves Aura or a budget.
//
// What this suite is for: the client is untrusted. It cannot pick a price, it
// cannot name somebody else's wallet as payer, it cannot pay the wrong address,
// it cannot underpay, and it cannot spend one signature twice.

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  handleCreatePurchase,
  handleOpenCycle,
  handleVerifyPurchase,
  handleVouchState,
} from '../../src/lib/api/vouch'
import { findBudget, findOpenCycle, findPurchaseById } from '../../src/lib/aura/vouchStore'
import { insertProfile } from '../../src/lib/db/profile'
import { post, truncate, expectStatus, type ApiErrorBody } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const NIRAJ = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const OTHER = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const TREASURY = 'ARMfZBQW1ThM8GRbpSaiqBbwHpCW7JXfSrR65ivFEzWm'

const NOW_MS = Date.parse('2026-12-14T00:00:00.000Z')
const NOW_S = NOW_MS / 1000
const DAY = 86_400_000

const PAYMENT_CONFIG = {
  cluster: 'devnet' as const,
  rpcUrl: 'https://rpc.example.test',
  publicRpcUrl: 'https://public.example.test',
  treasury: TREASURY,
  priceKeys: {},
  collection: null,
}

/** $200/SOL, published at the injected clock so it is never stale by accident. */
const priceFetch = (async () =>
  new Response(
    JSON.stringify({ solana: { usd: 200, last_updated_at: NOW_S } }),
  )) as unknown as typeof fetch

type TransferFixture = {
  signature: string
  payer?: string
  recipient?: string
  lamports: number
  err?: unknown
}

/** A minimal `getTransaction` answer with one parsed system transfer. */
function rpcFetch(fixture: TransferFixture): typeof fetch {
  const payer = fixture.payer ?? NIRAJ
  const recipient = fixture.recipient ?? TREASURY

  return (async (_url: unknown, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body ?? '{}')) as { id?: string }
    const result = {
      slot: 7,
      blockTime: NOW_S,
      meta: { err: fixture.err ?? null, innerInstructions: [] },
      transaction: {
        signatures: [fixture.signature],
        message: {
          accountKeys: [
            { pubkey: payer, signer: true, writable: true },
            { pubkey: recipient, signer: false, writable: true },
          ],
          header: { numRequiredSignatures: 1 },
          instructions: [
            {
              program: 'system',
              programId: '11111111111111111111111111111111',
              parsed: {
                type: 'transfer',
                info: { source: payer, destination: recipient, lamports: fixture.lamports },
              },
            },
          ],
        },
      },
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as unknown as typeof fetch
}

/** 88 characters of valid base58. Each payment uses a different one. */
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const signature = (seed: number) => BASE58[seed % BASE58.length].repeat(88)

let session: ReturnType<typeof createSessionFixture>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const seedNiraj = async () => {
  const result = await insertProfile(
    db(),
    { handle: 'niraj', kind: 'USER', displayName: 'NIRAJ', joinedOn: '2026-01-01' },
    NIRAJ,
  )
  if (!result.ok) throw new Error('could not seed niraj')
  return result.profile
}

type Created = {
  purchase: { id: string; status: string; priceCents: number; payment: { lamports: number } }
  payment: { lamports: number; treasury: string; expiresAt: number; priceCents: number }
}

async function createPurchase(
  body: Record<string, unknown>,
  options: { wallet?: string; now?: () => number } = {},
): Promise<Created> {
  return expectStatus<Created>(
    await handleCreatePurchase(
      db(),
      post(body, await headersFor(options.wallet ?? NIRAJ)),
      session.config,
      {
        config: PAYMENT_CONFIG,
        fetchImpl: priceFetch,
        now: options.now ?? (() => NOW_MS),
      },
    ),
    201,
  )
}

const verify = async (
  purchaseId: string,
  sig: string,
  fetchImpl: typeof fetch,
  options: { wallet?: string; now?: () => number } = {},
) =>
  handleVerifyPurchase(
    db(),
    purchaseId,
    post({ signature: sig }, await headersFor(options.wallet ?? NIRAJ)),
    session.config,
    {
      config: PAYMENT_CONFIG,
      fetchImpl,
      now: options.now ?? (() => NOW_MS),
    },
  )

beforeEach(async () => {
  await db().prepare('DELETE FROM vouch_cycle').run()
  await truncate(db())
  await seedNiraj()
})

describe('quoting a purchase', () => {
  it('prices the SOL half on the server and leaves the purchase pending', async () => {
    const created = await createPurchase({ kind: 'VOTES', packs: 2 })

    expect(created.purchase.status).toBe('PENDING_PAYMENT')
    expect(created.purchase.priceCents).toBe(1_000)
    // $10 at $200/SOL.
    expect(created.payment.lamports).toBe(50_000_000)
    expect(created.payment.treasury).toBe(TREASURY)
    expect(created.payment.expiresAt).toBe(NOW_S + 300)
    // Stored on the row, so an existing pending purchase can be paid later.
    expect((await findPurchaseById(db(), created.purchase.id))!.quote).toContain('50000000')
  })

  it('ignores price fields the client sends', async () => {
    const created = await createPurchase({
      kind: 'VOTES',
      packs: 1,
      priceCents: 1,
      lamports: 1,
    })
    expect(created.purchase.priceCents).toBe(500)
    expect(created.payment.lamports).toBe(25_000_000)
  })

  it('refuses to quote with no Solana configuration', async () => {
    const response = await handleCreatePurchase(
      db(),
      post({ kind: 'VOTES', packs: 1 }, await headersFor(NIRAJ)),
      session.config,
      { config: null },
    )
    expect(response.status).toBe(503)
  })
})

describe('verifying a purchase', () => {
  it('records a vesting Aura payment and creates a provisional schedule', async () => {
    const created = await createPurchase({ kind: 'VESTING_AURA', packs: 1 })
    const sig = signature(2)

    const verified = await expectStatus<{
      purchase: { status: string }
      vesting: { aura: number; vested: number; provisional: number; status: string }
    }>(
      await verify(
        created.purchase.id,
        sig,
        rpcFetch({ signature: sig, lamports: created.payment.lamports }),
      ),
      200,
    )

    expect(verified.purchase.status).toBe('APPLIED')
    expect(verified.vesting).toMatchObject({
      aura: 100,
      vested: 0,
      provisional: 100,
      status: 'VESTING',
    })

    const receipt = await db()
      .prepare('SELECT purpose, lamports, wallet FROM payment_receipt WHERE signature = ?')
      .bind(sig)
      .first<{ purpose: string; lamports: number; wallet: string }>()
    expect(receipt).toEqual({
      purpose: 'AURA_PURCHASE',
      lamports: created.payment.lamports,
      wallet: NIRAJ,
    })
  })

  it('adds a verified VOTE pack to the open cycle budget', async () => {
    await expectStatus(await handleOpenCycle(db(), 'dev'), 201)
    const cycle = (await findOpenCycle(db()))!
    const created = await createPurchase({ kind: 'VOTES', packs: 2 })
    const sig = signature(3)

    await expectStatus(
      await verify(
        created.purchase.id,
        sig,
        rpcFetch({ signature: sig, lamports: created.payment.lamports }),
      ),
      200,
    )

    const budget = await findBudget(db(), cycle.id, await seedProfileId('niraj'))
    expect(budget).toMatchObject({ votesBought: 200 })
  })

  it('keeps a paid VOTE pack waiting when no cycle is open, then applies it on the next read', async () => {
    const created = await createPurchase({ kind: 'VOTES', packs: 1 })
    const sig = signature(4)
    const waiting = await expectStatus<{ purchase: { status: string } }>(
      await verify(
        created.purchase.id,
        sig,
        rpcFetch({ signature: sig, lamports: created.payment.lamports }),
      ),
      202,
    )
    expect(waiting.purchase.status).toBe('PAID')

    await expectStatus(await handleOpenCycle(db(), 'dev'), 201)
    const cycle = (await findOpenCycle(db()))!

    // The vouch read is the retry: no cron exists, and a paid purchase must
    // not be stranded by the timing.
    const state = await expectStatus<{ purchasesApplied: number }>(
      await handleVouchState(db(), post({}, await headersFor(NIRAJ)), session.config),
      200,
    )
    expect(state.purchasesApplied).toBe(1)

    const budget = await findBudget(db(), cycle.id, await seedProfileId('niraj'))
    expect(budget).toMatchObject({ votesBought: 100 })
  })

  it('refuses a transfer to the wrong recipient and leaves the purchase pending', async () => {
    const real = await createPurchase({ kind: 'VOTES', packs: 1 })
    const sig = signature(5)
    const response = await verify(
      real.purchase.id,
      sig,
      rpcFetch({ signature: sig, recipient: OTHER, lamports: real.payment.lamports }),
    )
    await expectStatus<ApiErrorBody>(response, 422)
    expect((await findPurchaseById(db(), real.purchase.id))!.status).toBe('PENDING_PAYMENT')
  })

  it('refuses an underpayment even when the body claims otherwise', async () => {
    const created = await createPurchase({ kind: 'VOTES', packs: 1 })
    const sig = signature(6)
    const response = await verify(
      created.purchase.id,
      sig,
      rpcFetch({ signature: sig, lamports: created.payment.lamports - 1 }),
    )
    const body = await expectStatus<ApiErrorBody>(response, 422)
    expect(body.error.code).toBe('PAYMENT_UNVERIFIED')
    expect((await findPurchaseById(db(), created.purchase.id))!.status).toBe('PENDING_PAYMENT')
  })

  it('refuses a transfer signed by another wallet', async () => {
    const created = await createPurchase({ kind: 'VOTES', packs: 1 })
    const sig = signature(7)
    const response = await verify(
      created.purchase.id,
      sig,
      rpcFetch({ signature: sig, payer: OTHER, lamports: created.payment.lamports }),
    )
    await expectStatus<ApiErrorBody>(response, 403)
  })

  it('refuses a failed transaction', async () => {
    const created = await createPurchase({ kind: 'VOTES', packs: 1 })
    const sig = signature(8)
    const response = await verify(
      created.purchase.id,
      sig,
      rpcFetch({
        signature: sig,
        lamports: created.payment.lamports,
        err: { InstructionError: [0, 'Custom'] },
      }),
    )
    await expectStatus<ApiErrorBody>(response, 422)
  })

  it('cannot spend one signature twice', async () => {
    const first = await createPurchase({ kind: 'VOTES', packs: 1 })
    const second = await createPurchase({ kind: 'VOTES', packs: 1 })
    const sig = signature(9)
    const rpc = rpcFetch({ signature: sig, lamports: first.payment.lamports })

    await expectStatus(await verify(first.purchase.id, sig, rpc), 202)
    const replay = await expectStatus<ApiErrorBody>(await verify(second.purchase.id, sig, rpc), 409)
    expect(replay.error.code).toBe('ALREADY_EXISTS')
    expect((await findPurchaseById(db(), second.purchase.id))!.status).toBe('PENDING_PAYMENT')
  })

  it('refuses an expired quote before asking the chain', async () => {
    const created = await createPurchase({ kind: 'VOTES', packs: 1 })
    const sig = signature(10)
    let rpcCalled = false
    const spy = (async () => {
      rpcCalled = true
      return new Response('{}')
    }) as unknown as typeof fetch

    const response = await verify(created.purchase.id, sig, spy, {
      now: () => (NOW_S + 301) * 1000,
    })
    const body = await expectStatus<ApiErrorBody>(response, 409)
    expect(body.error.message).toMatch(/expired/i)
    expect(rpcCalled).toBe(false)
  })

  it('refuses another profile purchase', async () => {
    const created = await createPurchase({ kind: 'VOTES', packs: 1 })
    const sig = signature(11)
    const response = await verify(
      created.purchase.id,
      sig,
      rpcFetch({ signature: sig, lamports: created.payment.lamports }),
      { wallet: OTHER },
    )
    // OTHER owns no profile, so the member gate refuses first.
    await expectStatus<ApiErrorBody>(response, 403)
  })
})

describe('vesting release on a read', () => {
  it('releases only once the window closed, and only once', async () => {
    const created = await createPurchase({ kind: 'VESTING_AURA', packs: 1 })
    const sig = signature(12)
    await expectStatus(
      await verify(
        created.purchase.id,
        sig,
        rpcFetch({ signature: sig, lamports: created.payment.lamports }),
      ),
      200,
    )

    // Not due yet: the read reports nothing released and Aura stays provisional.
    const before = await expectStatus<{
      vestingReleased: number
      aura: { settled: number; provisional: number }
    }>(await handleVouchState(db(), post({}, await headersFor(NIRAJ)), session.config), 200)
    expect(before.vestingReleased).toBe(0)
    expect(before.aura).toMatchObject({ settled: 0, provisional: 100 })

    // Close the window in the database (the test clock is not the Worker's).
    await db()
      .prepare(
        "UPDATE aura_vesting SET starts_at = '2019-01-01T00:00:00.000Z', ends_at = '2020-01-01T00:00:00.000Z'",
      )
      .run()

    const after = await expectStatus<{
      vestingReleased: number
      aura: { settled: number; provisional: number }
    }>(await handleVouchState(db(), post({}, await headersFor(NIRAJ)), session.config), 200)
    expect(after.vestingReleased).toBe(1)
    expect(after.aura).toMatchObject({ settled: 100, provisional: 0 })

    // A second read has nothing left to release.
    const again = await expectStatus<{ vestingReleased: number }>(
      await handleVouchState(db(), post({}, await headersFor(NIRAJ)), session.config),
      200,
    )
    expect(again.vestingReleased).toBe(0)
  })

  it('does not move Aura a day early', async () => {
    const created = await createPurchase({ kind: 'VESTING_AURA', packs: 1 })
    const sig = signature(13)
    await expectStatus(
      await verify(
        created.purchase.id,
        sig,
        rpcFetch({ signature: sig, lamports: created.payment.lamports }),
      ),
      200,
    )

    await db()
      .prepare('UPDATE aura_vesting SET ends_at = ?')
      .bind(new Date(Date.now() + DAY).toISOString())
      .run()

    const state = await expectStatus<{ vestingReleased: number }>(
      await handleVouchState(db(), post({}, await headersFor(NIRAJ)), session.config),
      200,
    )
    expect(state.vestingReleased).toBe(0)
  })
})

async function seedProfileId(handle: string): Promise<string> {
  const row = await db()
    .prepare('SELECT id FROM profile WHERE handle = ?')
    .bind(handle)
    .first<{ id: string }>()
  return row!.id
}
