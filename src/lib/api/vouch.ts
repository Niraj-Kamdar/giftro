/**
 * Vouch endpoints: budgets, votes, contests, purchases and the admin console.
 *
 * Two gate styles, matching the rest of the API:
 *
 * - The member handlers authenticate the wallet themselves. A vouch is always
 *   cast AS the profile that wallet owns -- there is no profile id in any
 *   request body -- so "one wallet per voter" is a property of the lookup, not
 *   a check somebody could skip.
 * - The admin handlers authenticate nothing: `/api/admin/*` is refused by
 *   `src/middleware.ts` unless Cloudflare Access verified the caller, and the
 *   actor's identity is handed in from `locals`.
 *
 * Aura numbers in responses come from the store's derivations. Nothing here
 * trusts a client-supplied weight beyond the range the budget check enforces,
 * and nothing trusts a client-supplied price at all.
 */

import { resolveAuthenticatedWallet } from '../auth/ownership'
import type { SessionConfig } from '../auth/session'
import { findProfileByOwnerId, type Profile } from '../db/profile'
import { VOUCH_CONFIG, quotePurchase, type VouchConfig, type VouchQuoteKind } from '../aura/vouch'
import type { MintServerConfig } from '../mint/config'
import { isQuoteStale } from '../mint/price'
import { parsePaymentQuote, pricePayment } from '../payments/quote'
import { isLikelySignature, verifySolTransfer, type TransferFailure } from '../payments/solana'
import {
  applyPendingPaidPurchases,
  applyPurchase,
  auraForProfile,
  castVote,
  decideContest,
  findBudget,
  findCycleById,
  findOpenCycle,
  findPurchaseById,
  insertContest,
  insertPurchase,
  listContests,
  listContestsForProfile,
  listContestableMovements,
  listCycles,
  listPurchases,
  listVesting,
  listVotesByVoter,
  listVotesReceived,
  openCycle,
  previewCycle,
  provisionalAura,
  recordPurchasePayment,
  releaseDueVesting,
  resolveCycle,
  type CastVoteFailure,
  type VouchCycle,
} from '../aura/vouchStore'
import { FieldReader } from '../validation/field'
import { apiError, invalidBody, json, notFound, readJsonBody } from './http'

/* ── Identity ─────────────────────────────────────────────────────────── */

type VouchIdentity =
  { ok: true; profile: Profile; wallet: string } | { ok: false; response: Response }

/**
 * The member gate. A valid session proves which wallet is asking; owning a
 * profile is what makes it a voter. Ownerless profiles do not count: a vote
 * has to be attributable to somebody.
 *
 * One wallet per voter is a consequence of this lookup, not a separate check:
 * the voter is always the profile the session wallet owns, and a wallet owns
 * one profile. Wallet AGE is not checked -- the database has no wallet history
 * to age -- so the Aura floor on issuance is the sybil cost that exists today.
 * An age signal would slot in here when there is one.
 */
async function requireVouchIdentity(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<VouchIdentity> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth

  const profile = await findProfileByOwnerId(db, auth.wallet.walletAddress)
  if (!profile) {
    return {
      ok: false,
      response: apiError(403, 'FORBIDDEN', 'Claim a Giftro handle before voting.'),
    }
  }
  return { ok: true, profile, wallet: auth.wallet.walletAddress }
}

/* ── Shapes shared with the UI ────────────────────────────────────────── */

/** The cycle fields a member may see: timing, not the frozen config blob. */
export type PublicCycle = {
  id: string
  status: VouchCycle['status']
  openedAt: string | null
  closesAt: string | null
  resolvedAt: string | null
  contestEndsAt: string | null
  summary: VouchCycle['summary']
}

export function publicCycle(cycle: VouchCycle): PublicCycle {
  return {
    id: cycle.id,
    status: cycle.status,
    openedAt: cycle.openedAt,
    closesAt: cycle.closesAt,
    resolvedAt: cycle.resolvedAt,
    contestEndsAt: cycle.contestEndsAt,
    summary: cycle.summary,
  }
}

/** The knobs a voter needs to understand their budget and its limits. */
export function publicLimits(config: VouchConfig = VOUCH_CONFIG) {
  return {
    budgetRate: config.budgetRate,
    minAuraToVote: config.minAuraToVote,
    maxWeightPerTarget: config.maxWeightPerTarget,
    voteUnit: config.voteUnit,
    targetCeilingRate: config.targetCeilingRate,
    targetFloorRate: config.targetFloorRate,
    contestWindowHours: config.contestWindowHours,
    vestingDays: config.vestingDays,
  }
}

/** The latest cycle whether or not it is open, for the member page. */
async function latestCycle(db: D1Database): Promise<VouchCycle | null> {
  const open = await findOpenCycle(db)
  if (open) return open
  const [latest] = await listCycles(db, 1)
  return latest ?? null
}

/* ── Budget and state ─────────────────────────────────────────────────── */

export async function handleGetBudget(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireVouchIdentity(db, request, config)
  if (!identity.ok) return identity.response

  const cycle = await latestCycle(db)
  const budget = cycle ? await findBudget(db, cycle.id, identity.profile.id) : null
  const aura = await auraForProfile(db, identity.profile.id)

  return json({
    cycle: cycle ? publicCycle(cycle) : null,
    budget,
    aura,
    limits: publicLimits(cycle?.config),
  })
}

/**
 * Everything the vouch page opens with: the cycle, my budget, my Aura, and the
 * short lists (what I cast, what I received, what I disputed, what is vesting).
 */
export async function handleVouchState(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireVouchIdentity(db, request, config)
  if (!identity.ok) return identity.response

  // Read-triggered settlement. There is no cron, so the page load is what
  // notices a vesting window that closed -- and what retries a VOTES purchase
  // that was paid while no cycle could hold it. Both are guarded batches
  // (see vouchStore), so this writes nothing on a normal read.
  const vestingReleased = await releaseDueVesting(db)
  const purchasesApplied = await applyPendingPaidPurchases(db, identity.profile.id)

  const cycle = await latestCycle(db)
  const [budget, aura, cast, received, contests, contestable, vesting, purchases] =
    await Promise.all([
      cycle ? findBudget(db, cycle.id, identity.profile.id) : Promise.resolve(null),
      auraForProfile(db, identity.profile.id),
      listVotesByVoter(db, identity.profile.id, 10),
      listVotesReceived(db, identity.profile.id, 10),
      listContestsForProfile(db, identity.profile.id),
      listContestableMovements(db, identity.profile.id),
      listVesting(db, identity.profile.id),
      listPurchases(db, identity.profile.id, 5),
    ])

  return json({
    profile: { handle: identity.profile.handle, displayName: identity.profile.displayName },
    cycle: cycle ? publicCycle(cycle) : null,
    budget,
    aura: { ...aura, total: aura.settled + aura.provisional },
    limits: publicLimits(cycle?.config),
    votesCast: cast,
    votesReceived: received,
    contests,
    contestable,
    vesting,
    purchases,
    vestingReleased,
    purchasesApplied,
  })
}

/* ── Voting ───────────────────────────────────────────────────────────── */

function voteFailure(reason: CastVoteFailure, config: VouchConfig): Response {
  switch (reason) {
    case 'NO_OPEN_CYCLE':
      return apiError(404, 'NOT_FOUND', 'There is no open vouch cycle.')
    case 'CYCLE_CLOSED':
      return apiError(409, 'ALREADY_DECIDED', 'That cycle is closed and awaiting resolution.')
    case 'TARGET_NOT_FOUND':
      return notFound('profile')
    case 'SELF':
      return apiError(422, 'VALIDATION_FAILED', 'You cannot vote on yourself.', [
        { field: 'handle', reason: 'SELF' },
      ])
    case 'BLOCKED':
      return apiError(403, 'FORBIDDEN', 'You cannot vote on that profile.')
    case 'NO_BUDGET':
      return apiError(
        403,
        'FORBIDDEN',
        'You were not in this cycle. A new budget is minted when the next one opens.',
      )
    case 'MIN_AURA':
      return apiError(
        403,
        'FORBIDDEN',
        `You need at least ${config.minAuraToVote} Aura at the cycle snapshot to vote.`,
      )
    case 'ALREADY_VOTED':
      return apiError(409, 'ALREADY_EXISTS', 'You already voted on that profile this cycle.')
    case 'INSUFFICIENT_BUDGET':
      return apiError(422, 'VALIDATION_FAILED', 'That is more than your remaining VOTEs.', [
        { field: 'weight', reason: 'INSUFFICIENT_BUDGET' },
      ])
    case 'INVALID_WEIGHT':
      return apiError(422, 'VALIDATION_FAILED', 'That is not a weight you can spend here.', [
        { field: 'weight', reason: 'OUT_OF_RANGE' },
      ])
  }
}

const DIRECTIONS = ['UP', 'DOWN'] as const

export async function handleCastVote(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireVouchIdentity(db, request, config)
  if (!identity.ok) return identity.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const reader = new FieldReader(body.body)
  const handle = reader.text('handle', 32)
  const direction = reader.enum('direction', DIRECTIONS)
  const weight = reader.int('weight', 1, Number.MAX_SAFE_INTEGER)

  const errors = [...reader.errors]
  if (handle === undefined && !reader.has('handle')) {
    errors.push({ field: 'handle', reason: 'REQUIRED' })
  }
  if (direction === undefined && !reader.has('direction')) {
    errors.push({ field: 'direction', reason: 'REQUIRED' })
  }
  if (errors.length > 0 || handle === undefined || direction === undefined) {
    return invalidBody(errors)
  }

  const result = await castVote(db, {
    voter: identity.profile,
    targetHandle: handle,
    direction,
    weight,
  })

  if (!result.ok) {
    const cycle = await findOpenCycle(db)
    return voteFailure(result.reason, cycle?.config ?? VOUCH_CONFIG)
  }
  return json({ vote: result.vote, budget: result.budget }, 201)
}

/* ── Received and contests ───────────────────────────────────────────── */

export async function handleVotesReceived(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireVouchIdentity(db, request, config)
  if (!identity.ok) return identity.response

  const [votes, contests, contestable, provisional] = await Promise.all([
    listVotesReceived(db, identity.profile.id),
    listContestsForProfile(db, identity.profile.id),
    listContestableMovements(db, identity.profile.id),
    provisionalAura(db, identity.profile.id),
  ])

  return json({ votes, contests, contestable, provisional })
}

export async function handleContest(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireVouchIdentity(db, request, config)
  if (!identity.ok) return identity.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const reader = new FieldReader(body.body)
  const cycleId = reader.text('cycleId', 64)
  const reason = reader.nullableText('reason', 500)
  if (!reader.ok) return invalidBody(reader.errors)

  const result = await insertContest(db, {
    profileId: identity.profile.id,
    cycleId,
    reason: reason ?? null,
  })

  if (!result.ok) {
    switch (result.reason) {
      case 'NO_CYCLE':
        return apiError(404, 'NOT_FOUND', 'There is no resolved cycle to contest.')
      case 'WINDOW_CLOSED':
        return apiError(409, 'ALREADY_DECIDED', 'The contest window for that cycle is closed.')
      case 'NOTHING_TO_CONTEST':
        return apiError(422, 'VALIDATION_FAILED', 'That cycle moved nothing on this profile.', [
          { field: 'cycleId', reason: 'NOTHING_TO_CONTEST' },
        ])
      case 'ALREADY_CONTESTED':
        return apiError(409, 'ALREADY_EXISTS', 'You already contested that cycle.')
    }
  }

  return json(result.contest, 201)
}

/* ── Purchases (F-081, F-082) ────────────────────────────────────────── */

const PURCHASE_KINDS = ['VOTES', 'VESTING_AURA'] as const satisfies readonly VouchQuoteKind[]

const PAYMENTS_OFF = 'Payments are not configured on this deployment.'

/**
 * What the payment half needs. `config` is the same Solana configuration the
 * mint uses -- one treasury, one cluster, one price feed -- and is null when
 * the deployment has not set it, which is a 503 rather than a guess.
 *
 * `fetchImpl` and `now` are injected so the quote, expiry and verification
 * paths are testable without a network or a clock.
 */
export type VouchPaymentOptions = {
  config: MintServerConfig | null
  fetchImpl?: typeof fetch
  now?: () => number
}

/**
 * The purchase menu and this profile's rows. Each row carries its decoded
 * payment quote (or null when it has none), so the UI can offer to pay an
 * existing PENDING_PAYMENT purchase instead of creating a second one.
 */
export async function handleListPurchases(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireVouchIdentity(db, request, config)
  if (!identity.ok) return identity.response

  const [purchases, vesting] = await Promise.all([
    listPurchases(db, identity.profile.id),
    listVesting(db, identity.profile.id),
  ])

  return json({
    menu: {
      votes: {
        kind: 'VOTES',
        packSize: VOUCH_CONFIG.votePackSize,
        priceCents: VOUCH_CONFIG.votePackPriceCents,
        spendOn: 'OTHERS_ONLY',
      },
      vestingAura: {
        kind: 'VESTING_AURA',
        packSize: VOUCH_CONFIG.auraPackSize,
        priceCents: VOUCH_CONFIG.auraPackPriceCents,
        vestsOverDays: VOUCH_CONFIG.vestingDays,
      },
      maxPacks: VOUCH_CONFIG.maxPurchasePacks,
    },
    purchases: purchases.map((purchase) => ({
      ...purchase,
      payment: parsePaymentQuote(purchase.quote),
    })),
    vesting,
  })
}

/**
 * Creates the PENDING_PAYMENT record AND prices its Solana half.
 *
 * The price is the server's: cents from `quotePurchase`, lamports from the
 * live SOL/USD feed. The client is told what to transfer and never sends an
 * amount back that we would trust. Nothing is applied here -- the row is
 * created, priced and visible, and stays that way until a verified transfer.
 */
export async function handleCreatePurchase(
  db: D1Database,
  request: Request,
  sessionConfig: SessionConfig,
  options: VouchPaymentOptions,
): Promise<Response> {
  const identity = await requireVouchIdentity(db, request, sessionConfig)
  if (!identity.ok) return identity.response
  if (!options.config) return apiError(503, 'MINT_UNAVAILABLE', PAYMENTS_OFF)

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const reader = new FieldReader(body.body)
  const kind = reader.enum('kind', PURCHASE_KINDS)
  const packs = reader.int('packs', 1, VOUCH_CONFIG.maxPurchasePacks)
  const errors = [...reader.errors]
  if (kind === undefined && !reader.has('kind')) errors.push({ field: 'kind', reason: 'REQUIRED' })
  if (packs === undefined && !reader.has('packs'))
    errors.push({ field: 'packs', reason: 'REQUIRED' })
  if (errors.length > 0 || kind === undefined || packs === undefined) {
    return invalidBody(errors)
  }

  const quote = quotePurchase(kind, packs)
  if (!quote) return invalidBody([{ field: 'packs', reason: 'OUT_OF_RANGE' }])

  const now = options.now ?? Date.now
  const priced = await pricePayment({
    priceCents: quote.priceCents,
    config: options.config,
    fetchImpl: options.fetchImpl,
    now,
  })
  if (!priced.ok) {
    return apiError(
      503,
      'MINT_UNAVAILABLE',
      'Could not get a current SOL price. Try again in a moment.',
    )
  }

  const purchase = await insertPurchase(
    db,
    {
      profileId: identity.profile.id,
      kind,
      votes: quote.votes,
      aura: quote.aura,
      priceCents: quote.priceCents,
      wallet: identity.wallet,
      // The stored quote IS the payment quote, so one parser reads every row.
      quote: priced.quote,
    },
    new Date(now()),
  )

  return json(
    {
      purchase: { ...purchase, payment: priced.quote },
      quote: {
        ...quote,
        payment: { ...quote.payment, lamports: priced.quote.lamports },
      },
      payment: priced.quote,
      // Said in the response, not only in the docs: nothing has been Aura yet.
      note:
        quote.kind === 'VOTES'
          ? 'VOTEs are added only after payment is verified, and only to an open cycle.'
          : 'Bought Aura is provisional when it lands: it vests and can be contested.',
    },
    201,
  )
}

function paymentFailure(reason: TransferFailure): Response {
  switch (reason) {
    case 'WRONG_PAYER':
      return apiError(403, 'FORBIDDEN', 'That transfer was not signed by your wallet.')
    case 'NO_TRANSFER':
      return apiError(422, 'PAYMENT_UNVERIFIED', 'That transaction contains no transfer.')
    case 'WRONG_RECIPIENT':
      return apiError(422, 'PAYMENT_UNVERIFIED', 'That transfer did not go to the Giftro treasury.')
    case 'UNDERPAID':
      return apiError(
        422,
        'PAYMENT_UNVERIFIED',
        'That transfer was for less than the quoted amount.',
      )
    case 'FAILED':
      return apiError(422, 'PAYMENT_UNVERIFIED', 'That transaction failed on-chain.')
    case 'NOT_FOUND':
      return apiError(
        409,
        'PAYMENT_UNVERIFIED',
        'That transaction is not confirmed yet. Try again in a moment.',
      )
    case 'MALFORMED':
      return apiError(422, 'PAYMENT_UNVERIFIED', 'That is not a readable Solana transaction.')
    case 'RPC_UNAVAILABLE':
      return apiError(503, 'MINT_UNAVAILABLE', 'Could not reach Solana. Try again in a moment.')
  }
}

/**
 * Proves the transfer and then applies the purchase.
 *
 * The chain is asked, not the client: the signature must be a confirmed
 * successful transaction, signed by this session's wallet, paying the treasury
 * at least the quoted lamports. Only then is it recorded -- and the receipt
 * table makes the same signature unusable a second time. Applying is a
 * separate step because a paid VOTES purchase may have no cycle to join yet;
 * it stays PAID (not lost) and the vouch read retries it.
 */
export async function handleVerifyPurchase(
  db: D1Database,
  purchaseId: string,
  request: Request,
  sessionConfig: SessionConfig,
  options: VouchPaymentOptions,
): Promise<Response> {
  const identity = await requireVouchIdentity(db, request, sessionConfig)
  if (!identity.ok) return identity.response
  if (!options.config) return apiError(503, 'MINT_UNAVAILABLE', PAYMENTS_OFF)

  const purchase = await findPurchaseById(db, purchaseId)
  if (!purchase) return notFound('purchase')
  if (purchase.profileId !== identity.profile.id) {
    return apiError(403, 'FORBIDDEN', 'That purchase belongs to another profile.')
  }

  // Idempotent reads first: a retry of a request that already landed should
  // report the purchase, not an error about a quote that has since aged out.
  if (purchase.status === 'APPLIED') return json({ purchase })
  if (purchase.status === 'PAID') {
    return json({ purchase, note: 'Paid. It applies as soon as a cycle can hold the VOTEs.' }, 202)
  }

  const payment = parsePaymentQuote(purchase.quote)
  if (!payment) {
    return apiError(409, 'PAYMENT_UNVERIFIED', 'That purchase has no payable quote.')
  }

  const now = options.now ?? Date.now
  if (isQuoteStale(payment.expiresAt, Math.floor(now() / 1000))) {
    return apiError(409, 'PAYMENT_UNVERIFIED', 'That quote expired. Start a new purchase.')
  }

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const reader = new FieldReader(body.body)
  const signature = reader.text('signature', 96)
  if (!reader.ok || signature === undefined) {
    return invalidBody(
      reader.errors.length > 0 ? reader.errors : [{ field: 'signature', reason: 'REQUIRED' }],
    )
  }
  if (!isLikelySignature(signature)) {
    return invalidBody([{ field: 'signature', reason: 'INVALID' }])
  }

  const verified = await verifySolTransfer(
    {
      rpcUrl: options.config.rpcUrl,
      signature,
      expectedPayer: identity.wallet,
      expectedRecipient: payment.treasury,
      minimumLamports: payment.lamports,
    },
    options.fetchImpl,
  )
  if (!verified.ok) return paymentFailure(verified.reason)

  const recorded = await recordPurchasePayment(
    db,
    {
      purchaseId: purchase.id,
      signature,
      lamports: verified.lamports,
      wallet: identity.wallet,
    },
    new Date(now()),
  )

  if (!recorded.ok) {
    switch (recorded.reason) {
      case 'NOT_FOUND':
        return notFound('purchase')
      case 'REPLAYED':
        return apiError(409, 'ALREADY_EXISTS', 'That payment was already used.')
      case 'ALREADY_PAID':
        return json({ purchase: await findPurchaseById(db, purchase.id) })
      case 'NOT_PENDING':
        return apiError(409, 'ALREADY_DECIDED', 'That purchase is no longer payable.')
    }
  }

  const applied = await applyPurchase(db, purchase.id, { signature }, new Date(now()))
  if (!applied.ok) {
    if (applied.reason === 'NO_OPEN_CYCLE' || applied.reason === 'NO_BUDGET') {
      return json(
        {
          purchase: await findPurchaseById(db, purchase.id),
          note: 'Paid. It applies as soon as a cycle can hold the VOTEs.',
        },
        202,
      )
    }
    if (applied.reason === 'ALREADY_APPLIED') {
      return json({ purchase: await findPurchaseById(db, purchase.id) })
    }
    return apiError(409, 'ALREADY_DECIDED', 'That purchase is no longer payable.')
  }

  return json({ purchase: applied.purchase, vesting: applied.vesting })
}

/* ── Admin console (F-087) ───────────────────────────────────────────── */

export async function handleListCycles(db: D1Database): Promise<Response> {
  const [cycles, open] = await Promise.all([listCycles(db), findOpenCycle(db)])
  return json({
    cycles,
    open: open ? publicCycle(open) : null,
    config: VOUCH_CONFIG,
    limits: publicLimits(),
  })
}

/**
 * Opens a cycle. Settles any vesting whose window already closed first, so the
 * snapshot counts Aura that has actually locked in -- the same "settle, then
 * read" order resolution uses.
 */
export async function handleOpenCycle(db: D1Database, actor: string | null): Promise<Response> {
  const released = await releaseDueVesting(db)
  const result = await openCycle(db, actor)

  if (!result.ok) {
    return apiError(409, 'ALREADY_EXISTS', 'A vouch cycle is already open.', undefined, {
      'x-vouch-cycle': result.cycle.id,
    })
  }
  return json({ cycle: result.cycle, vestingReleased: released }, 201)
}

export async function handlePreviewCycle(db: D1Database, cycleId: string): Promise<Response> {
  const cycle = await findCycleById(db, cycleId)
  if (!cycle) return notFound('vouch cycle')

  const preview = await previewCycle(db, cycleId)
  if (!preview) return notFound('vouch cycle')

  return json({ cycle, preview })
}

export async function handleResolveCycle(
  db: D1Database,
  cycleId: string,
  actor: string | null,
): Promise<Response> {
  const result = await resolveCycle(db, cycleId, actor)

  if (!result.ok) {
    if (result.reason === 'NOT_FOUND') return notFound('vouch cycle')
    return apiError(
      409,
      result.reason === 'ALREADY_RESOLVED' ? 'ALREADY_DECIDED' : 'VALIDATION_FAILED',
      result.reason === 'ALREADY_RESOLVED'
        ? 'That cycle was already resolved.'
        : 'That cycle is not open.',
      undefined,
      { 'x-vouch-cycle': result.cycle.id },
    )
  }

  return json({ cycle: result.cycle })
}

export async function handleListContests(db: D1Database, url: URL): Promise<Response> {
  const cycleId = url.searchParams.get('cycleId') ?? undefined
  return json({ contests: await listContests(db, cycleId) })
}

const CONTEST_DECISIONS = ['UPHELD', 'DISMISSED'] as const

export async function handleDecideContest(
  db: D1Database,
  contestId: string,
  request: Request,
  actor: string | null,
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const reader = new FieldReader(body.body)
  const decision = reader.enum('decision', CONTEST_DECISIONS)
  const resolution = reader.nullableText('resolution', 500)

  const errors = [...reader.errors]
  if (decision === undefined && !reader.has('decision')) {
    errors.push({ field: 'decision', reason: 'REQUIRED' })
  }
  if (errors.length > 0 || decision === undefined) return invalidBody(errors)

  const result = await decideContest(db, contestId, decision, actor, resolution ?? null)
  if (!result.ok) {
    return result.reason === 'NOT_FOUND'
      ? notFound('contest')
      : apiError(409, 'ALREADY_DECIDED', 'That contest was already decided.')
  }

  return json(result.contest)
}
