// F-108 end to end against real D1: the plan/entitlement model, the honest
// PENDING_PAYMENT state, and the server-side gates on issuance and seats.
//
// The chain is stubbed; everything else is the real schema and the real
// handlers. The two properties worth defending here:
//
// - A purchase is not an entitlement. Quoting changes nothing, and only a
//   verified transfer moves the plan.
// - The gate is in the handler. A console that hides a button is a mirror; a
//   non-owner and an over-limit org are refused by the API itself.

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  handleGetSubscription,
  handleQuoteSubscription,
  handleVerifySubscriptionPayment,
} from '../../src/lib/subscription/api'
import {
  handleCreateBadgeTemplate,
  handleInviteOrgMember,
  handleIssueBadge,
} from '../../src/lib/api/badge'
import { insertProfile } from '../../src/lib/db/profile'
import { post, truncate, expectStatus, type ApiErrorBody } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const ORG_WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const OTHER_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const MEMBER_ONE = '4Nd1mBQtrMJVYVfKf2v8yiYvNGrPxVPRnDqbXQ9LxpXo'
const MEMBER_TWO = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'
const MEMBER_THREE = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1'

const TREASURY = 'ARMfZBQW1ThM8GRbpSaiqBbwHpCW7JXfSrR65ivFEzWm'

const NOW_MS = Date.parse('2026-12-14T00:00:00.000Z')
const NOW_S = NOW_MS / 1000

const PAYMENT_CONFIG = {
  cluster: 'devnet' as const,
  rpcUrl: 'https://rpc.example.test',
  publicRpcUrl: 'https://public.example.test',
  treasury: TREASURY,
  priceKeys: {},
  collection: null,
}

const priceFetch = (async () =>
  new Response(
    JSON.stringify({ solana: { usd: 200, last_updated_at: NOW_S } }),
  )) as unknown as typeof fetch

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const BASE58_SEED = (seed: number) => BASE58[seed % BASE58.length]
const signature = (seed: number) => BASE58_SEED(seed).repeat(88)

function rpcFetch(fixture: {
  signature: string
  payer?: string
  recipient?: string
  lamports: number
}): typeof fetch {
  const payer = fixture.payer ?? ORG_WALLET
  const recipient = fixture.recipient ?? TREASURY

  return (async (_url: unknown, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body ?? '{}')) as { id?: string }
    const result = {
      slot: 9,
      blockTime: NOW_S,
      meta: { err: null, innerInstructions: [] },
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

let session: ReturnType<typeof createSessionFixture>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const seed = async (handle: string, kind: 'USER' | 'ORG', owner: string) => {
  const result = await insertProfile(
    db(),
    { handle, kind, displayName: handle.toUpperCase(), joinedOn: '2026-01-01' },
    owner,
  )
  if (!result.ok) throw new Error(`could not seed ${handle}`)
  return result.profile
}

type SubscriptionBody = {
  applies: boolean
  plan: string
  label: string
  source: string
  status: string
  current: boolean
  endsAt: string | null
  paidAt: string | null
  limits: { badgeIssuanceLimit: number; seatLimit: number }
  usage: { badgesIssued: number; seats: number }
  pending: { id: string; plan: string; status: string; payment: { lamports: number } | null } | null
}

const readSubscription = async (wallet = ORG_WALLET) =>
  expectStatus<SubscriptionBody>(
    await handleGetSubscription(db(), post({}, await headersFor(wallet)), session.config),
    200,
  )

async function quote(plan: 'ORG' | 'ORG_PLUS', wallet = ORG_WALLET) {
  return handleQuoteSubscription(db(), post({ plan }, await headersFor(wallet)), session.config, {
    config: PAYMENT_CONFIG,
    fetchImpl: priceFetch,
    now: () => NOW_MS,
  })
}

async function verify(purchaseId: string, sig: string, fetchImpl: typeof fetch, now = NOW_MS) {
  return handleVerifySubscriptionPayment(
    db(),
    post({ purchaseId, signature: sig }, await headersFor(ORG_WALLET)),
    session.config,
    { config: PAYMENT_CONFIG, fetchImpl, now: () => now },
  )
}

beforeEach(async () => {
  await truncate(db())
  await seed('acme', 'ORG', ORG_WALLET)
  await seed('other', 'USER', OTHER_WALLET)
  await seed('niraj', 'USER', MEMBER_ONE)
})

describe('reading a plan', () => {
  it('defaults an org with no row to FREE, with the catalog', async () => {
    const body = await readSubscription()
    expect(body).toMatchObject({
      applies: true,
      plan: 'FREE',
      source: 'DEFAULT',
      status: 'NONE',
      current: false,
    })
    expect(body.limits).toEqual({ badgeIssuanceLimit: 10, seatLimit: 3 })
    expect(body.usage).toEqual({ badgesIssued: 0, seats: 1 })
  })

  it('says org plans do not apply to a personal profile', async () => {
    const body = await readSubscription(OTHER_WALLET)
    expect(body.applies).toBe(false)
    expect(body.plan).toBe('FREE')
  })

  it('reads a grandfathered row as ORG with no payment invented', async () => {
    const org = await orgId()
    await db()
      .prepare(
        `INSERT INTO org_subscription
           (org_profile_id, plan, status, source, started_at, ends_at, paid_at, signature,
            created_at, updated_at)
         VALUES (?, 'ORG', 'ACTIVE', 'GRANDFATHERED', '2026-01-01', NULL, NULL, NULL,
                 '2026-01-01', '2026-01-01')`,
      )
      .bind(org)
      .run()

    const body = await readSubscription()
    expect(body).toMatchObject({ plan: 'ORG', source: 'GRANDFATHERED', current: true })
    expect(body.paidAt).toBeNull()
    expect(body.endsAt).toBeNull()
    expect(body.limits).toEqual({ badgeIssuanceLimit: 100, seatLimit: 5 })
  })
})

describe('buying a plan', () => {
  it('quotes a PENDING_PAYMENT record and changes nothing yet', async () => {
    const response = await quote('ORG')
    const body = await expectStatus<{
      purchase: { id: string; plan: string; status: string }
      payment: { lamports: number; treasury: string; expiresAt: number }
      priceCents: number
    }>(response, 201)

    expect(body.purchase).toMatchObject({ plan: 'ORG', status: 'PENDING_PAYMENT' })
    expect(body.priceCents).toBe(1_900)
    // $19 at $200/SOL is 0.095 SOL.
    expect(body.payment.lamports).toBe(95_000_000)
    expect(body.payment.treasury).toBe(TREASURY)

    // The row is a checkout, not an entitlement.
    expect((await readSubscription()).plan).toBe('FREE')
  })

  it('refuses a quote from a non-owner wallet', async () => {
    const response = await quote('ORG', OTHER_WALLET)
    const body = await expectStatus<ApiErrorBody>(response, 403)
    expect(body.error.code).toBe('FORBIDDEN')
  })

  it('applies a verified transfer and extends the term', async () => {
    const quoted = await expectStatus<{ purchase: { id: string }; payment: { lamports: number } }>(
      await quote('ORG'),
      201,
    )
    const sig = signature(2)

    const verified = await expectStatus<SubscriptionBody>(
      await verify(
        quoted.purchase.id,
        sig,
        rpcFetch({ signature: sig, lamports: quoted.payment.lamports }),
      ),
      200,
    )
    expect(verified).toMatchObject({ plan: 'ORG', current: true, source: 'PURCHASE' })
    expect(verified.limits).toEqual({ badgeIssuanceLimit: 100, seatLimit: 5 })
    // One 30-day term from the injected clock.
    expect(verified.endsAt).toBe('2027-01-13T00:00:00.000Z')

    const receipt = await db()
      .prepare('SELECT purpose, lamports, wallet FROM payment_receipt WHERE signature = ?')
      .bind(sig)
      .first<{ purpose: string; lamports: number; wallet: string }>()
    expect(receipt).toEqual({
      purpose: 'ORG_SUBSCRIPTION',
      lamports: quoted.payment.lamports,
      wallet: ORG_WALLET,
    })
  })

  it('stacks a second term onto an unexpired one', async () => {
    const first = await expectStatus<{ purchase: { id: string }; payment: { lamports: number } }>(
      await quote('ORG'),
      201,
    )
    const sigOne = signature(3)
    await expectStatus(
      await verify(
        first.purchase.id,
        sigOne,
        rpcFetch({ signature: sigOne, lamports: first.payment.lamports }),
      ),
      200,
    )

    const second = await expectStatus<{ purchase: { id: string }; payment: { lamports: number } }>(
      await quote('ORG_PLUS'),
      201,
    )
    const sigTwo = signature(4)
    const body = await expectStatus<SubscriptionBody>(
      await verify(
        second.purchase.id,
        sigTwo,
        rpcFetch({ signature: sigTwo, lamports: second.payment.lamports }),
      ),
      200,
    )
    expect(body.plan).toBe('ORG_PLUS')
    // 2027-01-13 plus 30 days.
    expect(body.endsAt).toBe('2027-02-12T00:00:00.000Z')
  })

  it('refuses a replayed signature', async () => {
    const first = await expectStatus<{ purchase: { id: string }; payment: { lamports: number } }>(
      await quote('ORG'),
      201,
    )
    const sig = signature(5)
    await expectStatus(
      await verify(
        first.purchase.id,
        sig,
        rpcFetch({ signature: sig, lamports: first.payment.lamports }),
      ),
      200,
    )

    const second = await expectStatus<{ purchase: { id: string } }>(await quote('ORG'), 201)
    const replay = await expectStatus<ApiErrorBody>(
      await verify(
        second.purchase.id,
        sig,
        rpcFetch({ signature: sig, lamports: first.payment.lamports }),
      ),
      409,
    )
    expect(replay.error.code).toBe('ALREADY_EXISTS')
  })

  it('refuses an underpayment and an expired quote', async () => {
    const quoted = await expectStatus<{ purchase: { id: string }; payment: { lamports: number } }>(
      await quote('ORG'),
      201,
    )
    const sig = signature(6)

    await expectStatus(
      await verify(
        quoted.purchase.id,
        sig,
        rpcFetch({ signature: sig, lamports: quoted.payment.lamports - 1 }),
      ),
      422,
    )
    await expectStatus(
      await verify(
        quoted.purchase.id,
        sig,
        rpcFetch({ signature: sig, recipient: MEMBER_TWO, lamports: quoted.payment.lamports }),
      ),
      422,
    )
    await expectStatus(
      await verify(
        quoted.purchase.id,
        sig,
        rpcFetch({ signature: sig, lamports: quoted.payment.lamports }),
        NOW_MS + 301_000,
      ),
      409,
    )
    expect((await readSubscription()).plan).toBe('FREE')
  })
})

describe('the entitlement gates', () => {
  it('refuses issuance past the plan limit, and the plan raises it', async () => {
    const org = await orgId()
    const template = await expectStatus<{ id: string }>(
      await handleCreateBadgeTemplate(
        db(),
        'acme',
        post({ kind: 'MEMBERSHIP', name: 'member' }, await headersFor(ORG_WALLET)),
        session.config,
      ),
      201,
    )

    // Ten rows is exactly FREE's window limit.
    const insert = db().prepare(
      `INSERT INTO badge (id, template_id, issuer_profile_id, recipient_wallet, status, issued_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'CLAIMED', ?, ?, ?)`,
    )
    const at = new Date().toISOString()
    await db().batch(
      Array.from({ length: 10 }, (_, index) =>
        insert.bind(crypto.randomUUID(), template.id, org, `wallet-${index}`, at, at, at),
      ),
    )

    const refused = await handleIssueBadge(
      db(),
      'acme',
      post({ templateId: template.id, recipient: 'niraj' }, await headersFor(ORG_WALLET)),
      session.config,
    )
    const body = await expectStatus<ApiErrorBody>(refused, 402)
    expect(body.error.code).toBe('PAYMENT_REQUIRED')

    // A plan lifts the same limit, without touching the rows.
    await db()
      .prepare(
        `INSERT INTO org_subscription
           (org_profile_id, plan, status, source, started_at, ends_at, paid_at, signature,
            created_at, updated_at)
         VALUES (?, 'ORG', 'ACTIVE', 'GRANDFATHERED', '2026-01-01', NULL, NULL, NULL,
                 '2026-01-01', '2026-01-01')`,
      )
      .bind(org)
      .run()

    const issued = await handleIssueBadge(
      db(),
      'acme',
      post({ templateId: template.id, recipient: 'niraj' }, await headersFor(ORG_WALLET)),
      session.config,
    )
    expect(issued.status).toBe(201)
  })

  it('refuses an invite past the seat limit', async () => {
    const invite = async (wallet: string) =>
      handleInviteOrgMember(
        db(),
        'acme',
        post({ wallet, role: 'VIEWER' }, await headersFor(ORG_WALLET)),
        session.config,
      )

    // FREE is three seats including the owner: two invites fit.
    await expectStatus(await invite(MEMBER_ONE), 201)
    await expectStatus(await invite(MEMBER_TWO), 201)

    const refused = await expectStatus<ApiErrorBody>(await invite(MEMBER_THREE), 402)
    expect(refused.error.code).toBe('PAYMENT_REQUIRED')
    expect(refused.error.message).toMatch(/seats/i)
  })

  it('refuses a viewer who tries to issue, before any plan question', async () => {
    await expectStatus(
      await handleInviteOrgMember(
        db(),
        'acme',
        post({ wallet: MEMBER_ONE, role: 'VIEWER' }, await headersFor(ORG_WALLET)),
        session.config,
      ),
      201,
    )
    await expectStatus(
      await handleCreateBadgeTemplate(
        db(),
        'acme',
        post({ kind: 'MEMBERSHIP', name: 'member' }, await headersFor(ORG_WALLET)),
        session.config,
      ),
      201,
    )

    const templates = await db()
      .prepare('SELECT id FROM badge_template WHERE issuer_profile_id = ?')
      .bind(await orgId())
      .first<{ id: string }>()

    const response = await handleIssueBadge(
      db(),
      'acme',
      post({ templateId: templates!.id, recipient: 'niraj' }, await headersFor(MEMBER_ONE)),
      session.config,
    )
    expect(response.status).toBe(403)
  })
})

async function orgId(): Promise<string> {
  const row = await db()
    .prepare("SELECT id FROM profile WHERE handle = 'acme'")
    .first<{ id: string }>()
  return row!.id
}
