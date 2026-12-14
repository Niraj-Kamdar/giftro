// Vouch cycles end to end against real D1: issuance, the vote guards, the
// atomic resolution, idempotency, contests, purchases and vesting.
//
// The engine's arithmetic is pinned in `test/unit/vouch-engine.test.ts`.
// What is exercised here is everything the engine cannot see: the schema's
// constraints, the batch that commits a resolution, and the session gate.

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  handleCastVote,
  handleContest,
  handleCreatePurchase,
  handleDecideContest,
  handleGetBudget,
  handleListContests,
  handleListCycles,
  handleListPurchases,
  handleOpenCycle,
  handlePreviewCycle,
  handleResolveCycle,
  handleVouchState,
  handleVotesReceived,
} from '../../src/lib/api/vouch'
import {
  applyPurchase,
  auraForProfile,
  currentAuraByProfile,
  findBudget,
  findOpenCycle,
  insertPurchase,
  listLedger,
  listVesting,
  provisionalAura,
  releaseDueVesting,
} from '../../src/lib/aura/vouchStore'
import { insertProfile, type Profile } from '../../src/lib/db/profile'
import { post, truncate, type ApiErrorBody, expectStatus } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const NIRAJ = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const PLOY = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const LATER = '4Nd1mBQtrMJVYVfKf2v8yiYvNGrPxVPRnDqbXQ9LxpXo'

const DAY = 86_400_000
const NOW = new Date('2026-12-13T00:00:00.000Z')

/**
 * The Solana half of a purchase, faked for the D1 suite: a treasury, an RPC URL
 * nothing dials (verification here is not exercised against the network), and a
 * price feed that answers like CoinGecko. The real transfer verification is in
 * test/integration/payment-api.test.ts with a stubbed JSON-RPC.
 */
const TREASURY = 'ARMfZBQW1ThM8GRbpSaiqBbwHpCW7JXfSrR65ivFEzWm'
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
    JSON.stringify({
      solana: { usd: 200, last_updated_at: Math.floor(Date.now() / 1000) },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )) as unknown as typeof fetch

let session: ReturnType<typeof createSessionFixture>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const seed = async (handle: string, ownerId: string | null = null): Promise<Profile> => {
  const result = await insertProfile(
    db(),
    { handle, kind: 'USER', displayName: handle.toUpperCase(), joinedOn: '2026-01-01' },
    ownerId,
  )
  if (!result.ok) throw new Error(`could not seed ${handle}`)
  return result.profile
}

/** A shipped quest is 500 (PROJECT) or 300 (CONTENT) Aura, by the sheet's own table. */
const addQuest = async (profileId: string, type: 'PROJECT' | 'CONTENT', times = 1) => {
  for (let i = 0; i < times; i += 1) {
    await db()
      .prepare(
        `INSERT INTO quest (id, profile_id, type, status, title, created_at, updated_at)
         VALUES (?, ?, ?, 'SHIPPED', 'seed', '2026-01-01', '2026-01-01')`,
      )
      .bind(crypto.randomUUID(), profileId, type)
      .run()
  }
}

const reset = async () => {
  await db().prepare('DELETE FROM vouch_cycle').run()
  await truncate(db())
}

const open = () => handleOpenCycle(db(), 'dev')

const vote = async (wallet: string, body: unknown): Promise<Response> =>
  handleCastVote(db(), post(body, await headersFor(wallet)), session.config)

type CycleBody = { cycle: { id: string; status: string; summary: Record<string, number> | null } }
type BudgetBody = {
  cycle: { id: string; status: string } | null
  budget: { votesIssued: number; votesSpent: number; remaining: number; auraAtIssue: number } | null
  aura: { settled: number; provisional: number }
}
type VoteBody = { vote: { weight: number; direction: string }; budget: { remaining: number } }
type PreviewBody = {
  preview: {
    profiles: {
      handle: string
      auraBefore: number
      targetDelta: number
      voterDelta: number
      delta: number
      auraAfter: number
    }[]
    totals: { countedVotes: number; rejectedVotes: number; auraGained: number }
  }
}

beforeEach(async () => {
  await reset()
  await seed('niraj', NIRAJ)
  await seed('ploy', PLOY)
})

describe('opening a cycle', () => {
  it('snapshots every profile and mints 10% of its Aura', async () => {
    const niraj = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'niraj'")
      .first<{ id: string }>())!
    await addQuest(niraj.id, 'PROJECT', 2) // 1000 Aura

    const opened = await expectStatus<CycleBody>(await open(), 201)
    expect(opened.cycle.status).toBe('OPEN')

    const budget = await handleGetBudget(db(), post({}, await headersFor(NIRAJ)), session.config)
    const body = await expectStatus<BudgetBody>(budget, 200)
    expect(body.budget).toMatchObject({ auraAtIssue: 1000, votesIssued: 100, remaining: 100 })
  })

  it('refuses a second open cycle', async () => {
    await expectStatus(await open(), 201)
    const again = await open()
    expect(again.status).toBe(409)
    await expectStatus<ApiErrorBody>(again, 409)
  })

  it('mints no votes below the sybil floor', async () => {
    const opened = await open()
    await expectStatus(opened, 201)

    // Ploy has no quests, badges or linked accounts: 0 Aura, 0 VOTEs.
    const ploy = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'ploy'")
      .first<{ id: string }>())!
    const budget = await findBudget(db(), (await findOpenCycle(db()))!.id, ploy.id)
    expect(budget!.votesIssued).toBe(0)

    // And with no weight to spend, voting is refused.
    const body = await expectStatus<ApiErrorBody>(
      await vote(PLOY, { handle: 'niraj', direction: 'UP', weight: 1 }),
      403,
    )
    expect(body.error.code).toBe('FORBIDDEN')
  })

  it('lists the cycle for the console', async () => {
    await expectStatus(await open(), 201)
    const listed = await expectStatus<{ cycles: unknown[]; open: { id: string } }>(
      await handleListCycles(db()),
      200,
    )
    expect(listed.cycles).toHaveLength(1)
    expect(listed.open.id).toBeTruthy()
  })
})

describe('casting a vote', () => {
  beforeEach(async () => {
    const niraj = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'niraj'")
      .first<{ id: string }>())!
    const ploy = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'ploy'")
      .first<{ id: string }>())!
    await addQuest(niraj.id, 'PROJECT') // 500
    await addQuest(ploy.id, 'PROJECT') // 500
    await expectStatus(await open(), 201)
  })

  it('spends the budget in the same transaction', async () => {
    const voted = await expectStatus<VoteBody>(
      await vote(NIRAJ, { handle: 'ploy', direction: 'UP', weight: 20 }),
      201,
    )
    expect(voted.vote).toMatchObject({ weight: 20, direction: 'UP' })
    expect(voted.budget.remaining).toBe(30) // 50 minted, 20 spent

    const niraj = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'niraj'")
      .first<{ id: string }>())!
    const budget = await findBudget(db(), (await findOpenCycle(db()))!.id, niraj.id)
    expect(budget).toMatchObject({ votesIssued: 50, votesSpent: 20, remaining: 30 })
  })

  it('defaults the weight to the whole remaining budget, capped per target', async () => {
    const voted = await expectStatus<VoteBody>(
      await vote(NIRAJ, { handle: 'ploy', direction: 'UP' }),
      201,
    )
    // 50 remaining, under the 250 per-target cap.
    expect(voted.vote.weight).toBe(50)
  })

  it('refuses a second vote on the same target', async () => {
    await expectStatus(await vote(NIRAJ, { handle: 'ploy', direction: 'UP', weight: 10 }), 201)
    const again = await expectStatus<ApiErrorBody>(
      await vote(NIRAJ, { handle: 'ploy', direction: 'DOWN', weight: 10 }),
      409,
    )
    expect(again.error.code).toBe('ALREADY_EXISTS')
  })

  it('refuses a self-vote', async () => {
    const body = await expectStatus<ApiErrorBody>(
      await vote(NIRAJ, { handle: 'niraj', direction: 'UP', weight: 10 }),
      422,
    )
    expect(body.error.fields).toEqual([{ field: 'handle', reason: 'SELF' }])
  })

  it('refuses a weight over the remaining budget, and spends nothing', async () => {
    const body = await expectStatus<ApiErrorBody>(
      await vote(NIRAJ, { handle: 'ploy', direction: 'UP', weight: 999 }),
      422,
    )
    expect(body.error.fields).toEqual([{ field: 'weight', reason: 'OUT_OF_RANGE' }])

    const cycle = (await findOpenCycle(db()))!
    const budget = await findBudget(
      db(),
      cycle.id,
      (await db().prepare("SELECT id FROM profile WHERE handle = 'niraj'").first<{ id: string }>())!
        .id,
    )
    expect(budget!.votesSpent).toBe(0)
  })

  it('refuses a vote on a profile that blocked the voter', async () => {
    const niraj = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'niraj'")
      .first<{ id: string }>())!
    const ploy = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'ploy'")
      .first<{ id: string }>())!
    await db()
      .prepare(
        'INSERT INTO block (owner_profile_id, blocked_profile_id, created_at) VALUES (?, ?, ?)',
      )
      .bind(ploy.id, niraj.id, '2026-01-01')
      .run()

    const body = await expectStatus<ApiErrorBody>(
      await vote(NIRAJ, { handle: 'ploy', direction: 'DOWN', weight: 10 }),
      403,
    )
    expect(body.error.code).toBe('FORBIDDEN')
  })

  it('refuses a profile created after the snapshot', async () => {
    await seed('later', LATER)
    const body = await expectStatus<ApiErrorBody>(
      await vote(LATER, { handle: 'ploy', direction: 'UP', weight: 1 }),
      403,
    )
    expect(body.error.message).toMatch(/not in this cycle/i)
  })

  it('refuses a signed-out request before anything else', async () => {
    const response = await handleCastVote(
      db(),
      post({ handle: 'ploy', direction: 'UP' }),
      session.config,
    )
    const body = await expectStatus<ApiErrorBody>(response, 401)
    expect(body.error.code).toBe('UNAUTHORIZED')
  })

  it('refuses when no cycle is open', async () => {
    await db().prepare("UPDATE vouch_cycle SET status = 'CANCELLED'").run()
    const body = await expectStatus<ApiErrorBody>(
      await vote(NIRAJ, { handle: 'ploy', direction: 'UP', weight: 1 }),
      404,
    )
    expect(body.error.code).toBe('NOT_FOUND')
  })
})

describe('preview and resolution', () => {
  let cycleId: string

  beforeEach(async () => {
    const niraj = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'niraj'")
      .first<{ id: string }>())!
    const ploy = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'ploy'")
      .first<{ id: string }>())!
    await addQuest(niraj.id, 'PROJECT') // 500 -> 50 votes
    await addQuest(ploy.id, 'PROJECT') // 500 -> 50 votes
    cycleId = (await expectStatus<CycleBody>(await open(), 201)).cycle.id

    await expectStatus(await vote(NIRAJ, { handle: 'ploy', direction: 'UP', weight: 30 }), 201)
    await expectStatus(await vote(PLOY, { handle: 'niraj', direction: 'DOWN', weight: 30 }), 201)
  })

  it('previews every profile and writes nothing', async () => {
    const ledgerBefore = await db()
      .prepare('SELECT COUNT(*) AS n FROM aura_ledger')
      .first<{ n: number }>()
    const body = await expectStatus<PreviewBody>(await handlePreviewCycle(db(), cycleId), 200)

    const ploy = body.preview.profiles.find((row) => row.handle === 'ploy')!
    expect(ploy).toMatchObject({
      auraBefore: 500,
      targetDelta: 30,
      voterDelta: 30,
      delta: 60,
      auraAfter: 560,
    })

    const niraj = body.preview.profiles.find((row) => row.handle === 'niraj')!
    expect(niraj).toMatchObject({ targetDelta: -30, voterDelta: 30, delta: 0 })

    const ledgerAfter = await db()
      .prepare('SELECT COUNT(*) AS n FROM aura_ledger')
      .first<{ n: number }>()
    expect(ledgerAfter!.n).toBe(ledgerBefore!.n)
  })

  it('commits exactly the preview, atomically', async () => {
    const preview = await expectStatus<PreviewBody>(await handlePreviewCycle(db(), cycleId), 200)
    const resolved = await expectStatus<CycleBody>(
      await handleResolveCycle(db(), cycleId, 'dev'),
      200,
    )

    expect(resolved.cycle.status).toBe('RESOLVED')
    expect(resolved.cycle.summary).toMatchObject({ countedVotes: 2, rejectedVotes: 0 })

    const ploy = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'ploy'")
      .first<{ id: string }>())!
    const niraj = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'niraj'")
      .first<{ id: string }>())!

    const ployLedger = await listLedger(db(), ploy.id)
    const ploySum = ployLedger.reduce((sum, entry) => sum + entry.delta, 0)
    const previewPloy = preview.preview.profiles.find((row) => row.handle === 'ploy')!
    expect(ploySum).toBe(previewPloy.delta)

    // Two ledger rows for Ploy (target, then voter), chained correctly.
    expect(ployLedger.map((entry) => entry.kind).sort()).toEqual(['VOUCH_TARGET', 'VOUCH_VOTER'])
    const target = ployLedger.find((entry) => entry.kind === 'VOUCH_TARGET')!
    expect(target).toMatchObject({ delta: 30, auraBefore: 0, auraAfter: 30 })

    // Niraj's halves are -30 and +30, so both rows exist and cancel.
    const nirajLedger = await listLedger(db(), niraj.id)
    expect(nirajLedger).toHaveLength(2)
    expect(nirajLedger.reduce((sum, entry) => sum + entry.delta, 0)).toBe(0)
  })

  it('refuses a second resolution and writes no second ledger', async () => {
    await expectStatus(await handleResolveCycle(db(), cycleId, 'dev'), 200)
    const count = await db().prepare('SELECT COUNT(*) AS n FROM aura_ledger').first<{ n: number }>()

    const again = await handleResolveCycle(db(), cycleId, 'dev')
    await expectStatus<ApiErrorBody>(again, 409)

    const after = await db().prepare('SELECT COUNT(*) AS n FROM aura_ledger').first<{ n: number }>()
    expect(after!.n).toBe(count!.n)
  })

  it('moves the Aura the next budget is minted from', async () => {
    await expectStatus(await handleResolveCycle(db(), cycleId, 'dev'), 200)

    const ploy = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'ploy'")
      .first<{ id: string }>())!
    expect((await auraForProfile(db(), ploy.id)).settled).toBe(560)
  })
})

describe('contests', () => {
  let cycleId: string
  let ployId: string

  beforeEach(async () => {
    const niraj = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'niraj'")
      .first<{ id: string }>())!
    const ploy = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'ploy'")
      .first<{ id: string }>())!
    ployId = ploy.id
    await addQuest(niraj.id, 'PROJECT')
    await addQuest(ploy.id, 'PROJECT')
    cycleId = (await expectStatus<CycleBody>(await open(), 201)).cycle.id

    // Niraj upvotes Ploy; Ploy downvotes Niraj. Each target moves in the
    // direction its voter chose, so both voters score too.
    await expectStatus(await vote(NIRAJ, { handle: 'ploy', direction: 'UP', weight: 30 }), 201)
    await expectStatus(await vote(PLOY, { handle: 'niraj', direction: 'DOWN', weight: 30 }), 201)
    await expectStatus(await handleResolveCycle(db(), cycleId, 'dev'), 200)
  })

  it('files one contest per profile per cycle, with the delta read from the ledger', async () => {
    const contest = await expectStatus<{ delta: number; status: string }>(
      await handleContest(
        db(),
        post({ reason: 'That was a ring.' }, await headersFor(PLOY)),
        session.config,
      ),
      201,
    )
    // +30 as a target, +30 as a correct voter.
    expect(contest).toMatchObject({ delta: 60, status: 'OPEN' })

    const again = await expectStatus<ApiErrorBody>(
      await handleContest(db(), post({}, await headersFor(PLOY)), session.config),
      409,
    )
    expect(again.error.code).toBe('ALREADY_EXISTS')
  })

  it('refuses a contest from a profile the cycle did not move', async () => {
    const body = await expectStatus<ApiErrorBody>(
      await handleContest(db(), post({}, await headersFor(NIRAJ)), session.config),
      422,
    )
    expect(body.error.fields).toEqual([{ field: 'cycleId', reason: 'NOTHING_TO_CONTEST' }])
  })

  it('refuses a contest after the window', async () => {
    await db()
      .prepare("UPDATE vouch_cycle SET contest_ends_at = '2026-01-01T00:00:00.000Z' WHERE id = ?")
      .bind(cycleId)
      .run()

    const body = await expectStatus<ApiErrorBody>(
      await handleContest(db(), post({ cycleId }, await headersFor(PLOY)), session.config),
      409,
    )
    expect(body.error.code).toBe('ALREADY_DECIDED')
  })

  it('upholds a contest by reversing the movement in the ledger', async () => {
    const contest = await expectStatus<{ id: string }>(
      await handleContest(db(), post({}, await headersFor(PLOY)), session.config),
      201,
    )
    expect((await auraForProfile(db(), ployId)).settled).toBe(560)

    const decided = await expectStatus<{ status: string }>(
      await handleDecideContest(
        db(),
        contest.id,
        post({ decision: 'UPHELD', resolution: 'Confirmed a ring.' }),
        'dev',
      ),
      200,
    )
    expect(decided.status).toBe('UPHELD')
    expect((await auraForProfile(db(), ployId)).settled).toBe(500)

    const ledger = await listLedger(db(), ployId)
    expect(ledger[0]).toMatchObject({ kind: 'CONTEST', delta: -60 })
  })

  it('dismisses without moving anything, and decides once', async () => {
    const contest = await expectStatus<{ id: string }>(
      await handleContest(db(), post({}, await headersFor(PLOY)), session.config),
      201,
    )
    await expectStatus(
      await handleDecideContest(db(), contest.id, post({ decision: 'DISMISSED' }), 'dev'),
      200,
    )
    expect((await auraForProfile(db(), ployId)).settled).toBe(560)

    const again = await handleDecideContest(db(), contest.id, post({ decision: 'UPHELD' }), 'dev')
    await expectStatus<ApiErrorBody>(again, 409)

    const listed = await expectStatus<{ contests: unknown[] }>(
      await handleListContests(db(), new URL('https://giftro.fun/api/admin/vouch/contests')),
      200,
    )
    expect(listed.contests).toHaveLength(1)
  })
})

describe('purchases and vesting', () => {
  it('creates a PENDING_PAYMENT vote purchase and changes nothing', async () => {
    const before = await currentAuraByProfile(db())
    const body = await expectStatus<{
      purchase: { status: string; votes: number; priceCents: number; payment: { lamports: number } }
      quote: { payment: { status: string; lamports: number } }
    }>(
      await handleCreatePurchase(
        db(),
        post({ kind: 'VOTES', packs: 2 }, await headersFor(NIRAJ)),
        session.config,
        { config: PAYMENT_CONFIG, fetchImpl: priceFetch },
      ),
      201,
    )

    expect(body.purchase).toMatchObject({ status: 'PENDING_PAYMENT', votes: 200, priceCents: 1000 })
    // $10 at $200/SOL is 0.05 SOL; the server priced it, the client never did.
    expect(body.purchase.payment.lamports).toBe(50_000_000)
    expect(body.quote.payment).toMatchObject({ status: 'PENDING_PAYMENT', lamports: 50_000_000 })
    expect(await currentAuraByProfile(db())).toEqual(before)
  })

  it('rejects nonsense pack counts and kinds', async () => {
    for (const request of [
      { kind: 'VOTES', packs: 0 },
      { kind: 'VOTES', packs: 1.5 },
      { kind: 'AURA', packs: 1 },
    ]) {
      const response = await handleCreatePurchase(
        db(),
        post(request, await headersFor(NIRAJ)),
        session.config,
        { config: PAYMENT_CONFIG, fetchImpl: priceFetch },
      )
      expect(response.status).toBe(422)
    }
  })

  it('refuses to quote when the deployment has no Solana configuration', async () => {
    const response = await handleCreatePurchase(
      db(),
      post({ kind: 'VOTES', packs: 1 }, await headersFor(NIRAJ)),
      session.config,
      { config: null },
    )
    expect(response.status).toBe(503)
  })

  it('lists the quote menu and this profile purchases', async () => {
    await expectStatus(
      await handleCreatePurchase(
        db(),
        post({ kind: 'VESTING_AURA', packs: 1 }, await headersFor(NIRAJ)),
        session.config,
        { config: PAYMENT_CONFIG, fetchImpl: priceFetch },
      ),
      201,
    )
    const body = await expectStatus<{
      menu: { votes: { packSize: number }; vestingAura: { vestsOverDays: number } }
      purchases: { kind: string }[]
    }>(await handleListPurchases(db(), post({}, await headersFor(NIRAJ)), session.config), 200)

    expect(body.menu.votes.packSize).toBeGreaterThan(0)
    expect(body.menu.vestingAura.vestsOverDays).toBeGreaterThan(0)
    expect(body.purchases.map((row) => row.kind)).toEqual(['VESTING_AURA'])
  })

  it('never lets a bought Aura apply instantly', async () => {
    const niraj = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'niraj'")
      .first<{ id: string }>())!
    const purchase = await insertPurchase(db(), {
      profileId: niraj.id,
      kind: 'VESTING_AURA',
      votes: 0,
      aura: 100,
      priceCents: 1000,
      wallet: NIRAJ,
      quote: {},
    })

    const applied = await applyPurchase(db(), purchase.id, { signature: 'sig' }, NOW)
    expect(applied.ok).toBe(true)
    if (!applied.ok) return

    expect(applied.purchase.status).toBe('APPLIED')
    expect(applied.vesting).toMatchObject({
      aura: 100,
      vested: 0,
      provisional: 100,
      status: 'VESTING',
    })
    // Visible immediately, settled not at all.
    expect(await provisionalAura(db(), niraj.id)).toBe(100)
    expect((await auraForProfile(db(), niraj.id)).settled).toBe(0)
  })

  it('settles vesting only once its window closes, and only once', async () => {
    const niraj = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'niraj'")
      .first<{ id: string }>())!
    const purchase = await insertPurchase(db(), {
      profileId: niraj.id,
      kind: 'VESTING_AURA',
      votes: 0,
      aura: 100,
      priceCents: 1000,
      wallet: NIRAJ,
      quote: {},
    })
    await applyPurchase(db(), purchase.id, { signature: 'sig' }, NOW)

    expect(await releaseDueVesting(db(), new Date(NOW.getTime() + DAY))).toBe(0)
    expect(await provisionalAura(db(), niraj.id)).toBe(100)

    const later = new Date(NOW.getTime() + 31 * DAY)
    expect(await releaseDueVesting(db(), later)).toBe(1)
    expect(await provisionalAura(db(), niraj.id)).toBe(0)
    expect((await auraForProfile(db(), niraj.id)).settled).toBe(100)
    // A second pass finds nothing VESTING.
    expect(await releaseDueVesting(db(), later)).toBe(0)

    const vesting = await listVesting(db(), niraj.id)
    expect(vesting[0]).toMatchObject({ status: 'VESTED', vested: 100 })
  })

  it('adds paid VOTEs to an open cycle budget only', async () => {
    const niraj = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'niraj'")
      .first<{ id: string }>())!
    await addQuest(niraj.id, 'PROJECT')
    await expectStatus(await open(), 201)
    const cycle = (await findOpenCycle(db()))!

    const purchase = await insertPurchase(db(), {
      profileId: niraj.id,
      kind: 'VOTES',
      votes: 100,
      aura: 0,
      priceCents: 500,
      wallet: NIRAJ,
      quote: {},
    })

    const applied = await applyPurchase(db(), purchase.id, { signature: 'sig' }, NOW)
    expect(applied.ok).toBe(true)

    const budget = await findBudget(db(), cycle.id, niraj.id)
    expect(budget).toMatchObject({ votesIssued: 50, votesBought: 100, remaining: 150 })
  })

  it('keeps a paid VOTES purchase waiting when no cycle is open', async () => {
    const niraj = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'niraj'")
      .first<{ id: string }>())!
    const purchase = await insertPurchase(db(), {
      profileId: niraj.id,
      kind: 'VOTES',
      votes: 100,
      aura: 0,
      priceCents: 500,
      wallet: NIRAJ,
      quote: {},
    })
    const applied = await applyPurchase(db(), purchase.id, { signature: 'sig' }, NOW)
    expect(applied).toEqual({ ok: false, reason: 'NO_OPEN_CYCLE' })
  })
})

describe('the member state', () => {
  it('reports budget, provisional Aura and the received votes', async () => {
    const niraj = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'niraj'")
      .first<{ id: string }>())!
    const ploy = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'ploy'")
      .first<{ id: string }>())!
    await addQuest(niraj.id, 'PROJECT')
    await addQuest(ploy.id, 'PROJECT')
    await expectStatus(await open(), 201)
    await expectStatus(await vote(NIRAJ, { handle: 'ploy', direction: 'UP', weight: 20 }), 201)

    const state = await expectStatus<{
      budget: { remaining: number }
      votesReceived: { direction: string; weight: number; voterHandle: string }[]
    }>(await handleVouchState(db(), post({}, await headersFor(PLOY)), session.config), 200)

    // Ploy has not spent anything; she received Niraj's vote.
    expect(state.budget.remaining).toBe(50)
    expect(state.votesReceived).toEqual([
      expect.objectContaining({ direction: 'UP', weight: 20, voterHandle: 'niraj' }),
    ])

    const received = await expectStatus<{ votes: unknown[] }>(
      await handleVotesReceived(db(), post({}, await headersFor(PLOY)), session.config),
      200,
    )
    expect(received.votes).toHaveLength(1)
  })
})

describe('the schema', () => {
  it('refuses a double vote even when the handler is bypassed', async () => {
    const niraj = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'niraj'")
      .first<{ id: string }>())!
    const ploy = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'ploy'")
      .first<{ id: string }>())!
    await addQuest(niraj.id, 'PROJECT')
    await expectStatus(await open(), 201)
    const cycle = (await findOpenCycle(db()))!

    const insert = (id: string) =>
      db()
        .prepare(
          `INSERT INTO vouch_vote
             (id, cycle_id, voter_profile_id, target_profile_id, direction, weight, created_at)
           VALUES (?, ?, ?, ?, 'UP', 1, '2026-01-01')`,
        )
        .bind(id, cycle.id, niraj.id, ploy.id)
        .run()

    await insert('a')
    await expect(insert('b')).rejects.toThrow(/UNIQUE/i)
  })

  it('refuses a vote with no budget row', async () => {
    const niraj = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'niraj'")
      .first<{ id: string }>())!
    await expectStatus(await open(), 201)
    const cycle = (await findOpenCycle(db()))!

    // Created after the snapshot: a profile with no budget row.
    const late = await seed('late', null)

    await expect(
      db()
        .prepare(
          `INSERT INTO vouch_vote
             (id, cycle_id, voter_profile_id, target_profile_id, direction, weight, created_at)
           VALUES ('x', ?, ?, ?, 'UP', 1, '2026-01-01')`,
        )
        .bind(cycle.id, late.id, niraj.id)
        .run(),
    ).rejects.toThrow(/FOREIGN KEY/i)
  })

  it('refuses overspending the budget at the database level', async () => {
    const niraj = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'niraj'")
      .first<{ id: string }>())!
    await addQuest(niraj.id, 'PROJECT')
    await expectStatus(await open(), 201)
    const cycle = (await findOpenCycle(db()))!

    await expect(
      db()
        .prepare(
          'UPDATE vouch_budget SET votes_spent = votes_issued + 1 WHERE cycle_id = ? AND profile_id = ?',
        )
        .bind(cycle.id, niraj.id)
        .run(),
    ).rejects.toThrow(/CHECK/i)
  })

  it('refuses two OPEN cycles and two ledger rows of the same kind', async () => {
    await expectStatus(await open(), 201)
    await expect(
      db()
        .prepare(
          `INSERT INTO vouch_cycle (id, status, config, opened_at, closes_at, created_at)
           VALUES ('sneaky', 'OPEN', '{}', '2026-01-01', '2027-01-01', '2026-01-01')`,
        )
        .run(),
    ).rejects.toThrow(/UNIQUE/i)

    const niraj = (await db()
      .prepare("SELECT id FROM profile WHERE handle = 'niraj'")
      .first<{ id: string }>())!
    const cycle = (await findOpenCycle(db()))!
    const insert = (before: number, after: number) =>
      db()
        .prepare(
          `INSERT INTO aura_ledger (profile_id, cycle_id, kind, delta, aura_before, aura_after, created_at)
           VALUES (?, ?, 'VOUCH_TARGET', 10, ?, ?, '2026-01-01')`,
        )
        .bind(niraj.id, cycle.id, before, after)
        .run()

    await insert(0, 10)
    await expect(insert(10, 20)).rejects.toThrow(/UNIQUE/i)
  })
})
