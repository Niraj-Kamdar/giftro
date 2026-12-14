/**
 * F-108 endpoints: read an org's plan, start a checkout, verify the payment.
 *
 * The order is the same as minting's and for the same reason -- the server
 * prices, the user's own wallet pays, the server checks the chain before
 * writing anything down:
 *
 *   GET  /api/subscription          what plan, what limits, what is pending
 *   POST /api/subscription/quote    server-priced PENDING_PAYMENT record
 *   POST /api/subscription/verify   prove the transfer, then apply it
 *
 * Nothing here takes custody or signs for anybody. The only key is the org
 * wallet's, in its own browser.
 */

import { resolveAuthenticatedWallet } from '../auth/ownership'
import type { SessionConfig } from '../auth/session'
import { findProfileByOwnerId, type Profile } from '../db/profile'
import type { MintServerConfig } from '../mint/config'
import { isQuoteStale } from '../mint/price'
import { parsePaymentQuote, pricePayment, type PaymentQuote } from '../payments/quote'
import { isLikelySignature, verifySolTransfer, type TransferFailure } from '../payments/solana'
import { FieldReader } from '../validation/field'
import { apiError, invalidBody, json, notFound, readJsonBody } from '../api/http'
import { resolveOrgEntitlement, type OrgEntitlement } from './entitlement'
import {
  PAID_PLANS,
  SUBSCRIPTION_PLANS,
  planDefinition,
  type PaidPlan,
  type SubscriptionPlan,
} from './plans'
import {
  applyPlanPurchase,
  findPendingPlanPurchase,
  findPlanPurchaseById,
  insertPendingPlanPurchase,
  type OrgPlanPurchase,
} from './store'

const PAYMENTS_OFF = 'Payments are not configured on this deployment.'

export type SubscriptionPaymentOptions = {
  config: MintServerConfig | null
  fetchImpl?: typeof fetch
  now?: () => number
}

type SubscriptionIdentity =
  { ok: true; profile: Profile; wallet: string } | { ok: false; response: Response }

/**
 * The session gate. Same lookup as the vouch handlers: a valid cookie proves
 * which wallet asks, and owning a profile is what makes it eligible. For plan
 * management the profile also has to be an org, which the callers check --
 * being a person is not a reason to be told about an org's billing.
 */
async function requireSubscriptionIdentity(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<SubscriptionIdentity> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth

  const profile = await findProfileByOwnerId(db, auth.wallet.walletAddress)
  if (!profile) {
    return {
      ok: false,
      response: apiError(403, 'FORBIDDEN', 'Claim a Giftro handle before managing a plan.'),
    }
  }
  return { ok: true, profile, wallet: auth.wallet.walletAddress }
}

/* ── Shapes shared with the UI ────────────────────────────────────────── */

export type PlanView = {
  id: SubscriptionPlan
  label: string
  priceCents: number
  termDays: number
  badgeIssuanceLimit: number
  seatLimit: number
  blurb: string
  purchasable: boolean
}

export function planViews(): PlanView[] {
  return (Object.keys(SUBSCRIPTION_PLANS) as SubscriptionPlan[]).map((id) => ({
    ...SUBSCRIPTION_PLANS[id],
    purchasable: id !== 'FREE',
  }))
}

export type PendingPlanView = {
  id: string
  plan: PaidPlan
  priceCents: number
  status: OrgPlanPurchase['status']
  createdAt: string
  /** Null when the stored quote is unreadable; such a row cannot be paid. */
  payment: PaymentQuote | null
}

export function pendingPlanView(purchase: OrgPlanPurchase | null): PendingPlanView | null {
  if (!purchase) return null
  return {
    id: purchase.id,
    plan: purchase.plan,
    priceCents: purchase.priceCents,
    status: purchase.status,
    createdAt: purchase.createdAt,
    payment: parsePaymentQuote(purchase.quote),
  }
}

export type SubscriptionView = {
  /** False for a personal profile: org plans are an org's, not a person's. */
  applies: boolean
  plan: SubscriptionPlan
  label: string
  source: OrgEntitlement['source'] | 'DEFAULT'
  status: OrgEntitlement['status'] | 'NONE'
  current: boolean
  startedAt: string | null
  endsAt: string | null
  paidAt: string | null
  windowStart: string
  limits: { badgeIssuanceLimit: number; seatLimit: number }
  usage: { badgesIssued: number; seats: number }
  remaining: { badges: number; seats: number }
  plans: PlanView[]
  /** The checkout in progress, if any. It is not an entitlement. */
  pending: PendingPlanView | null
}

function personalView(): SubscriptionView {
  const free = planDefinition('FREE')
  return {
    applies: false,
    plan: 'FREE',
    label: free.label,
    source: 'DEFAULT',
    status: 'NONE',
    current: false,
    startedAt: null,
    endsAt: null,
    paidAt: null,
    windowStart: '',
    limits: { badgeIssuanceLimit: free.badgeIssuanceLimit, seatLimit: free.seatLimit },
    usage: { badgesIssued: 0, seats: 1 },
    remaining: { badges: free.badgeIssuanceLimit, seats: free.seatLimit - 1 },
    plans: planViews(),
    pending: null,
  }
}

async function orgView(db: D1Database, entitlement: OrgEntitlement): Promise<SubscriptionView> {
  const pending = await findPendingPlanPurchase(db, entitlement.orgProfileId)
  return {
    applies: true,
    plan: entitlement.plan,
    label: entitlement.label,
    source: entitlement.source,
    status: entitlement.status,
    current: entitlement.current,
    startedAt: entitlement.startedAt,
    endsAt: entitlement.endsAt,
    paidAt: entitlement.paidAt,
    windowStart: entitlement.windowStart,
    limits: entitlement.limits,
    usage: entitlement.usage,
    remaining: entitlement.remaining,
    plans: planViews(),
    pending: pendingPlanView(pending),
  }
}

/* ── GET /api/subscription ────────────────────────────────────────────── */

export async function handleGetSubscription(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireSubscriptionIdentity(db, request, config)
  if (!identity.ok) return identity.response

  if (identity.profile.kind !== 'ORG') return json(personalView())

  const entitlement = await resolveOrgEntitlement(db, identity.profile.id)
  return json(await orgView(db, entitlement))
}

/* ── POST /api/subscription/quote ─────────────────────────────────────── */

const PURCHASE_PLANS = [...PAID_PLANS] as const

export async function handleQuoteSubscription(
  db: D1Database,
  request: Request,
  sessionConfig: SessionConfig,
  options: SubscriptionPaymentOptions,
): Promise<Response> {
  const identity = await requireSubscriptionIdentity(db, request, sessionConfig)
  if (!identity.ok) return identity.response

  if (identity.profile.kind !== 'ORG') {
    return apiError(403, 'FORBIDDEN', 'Only orgs have subscription plans.')
  }
  if (!options.config) return apiError(503, 'MINT_UNAVAILABLE', PAYMENTS_OFF)

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const reader = new FieldReader(body.body)
  const plan = reader.enum('plan', PURCHASE_PLANS)
  if (!reader.ok || plan === undefined) {
    return invalidBody(
      reader.errors.length > 0 ? reader.errors : [{ field: 'plan', reason: 'REQUIRED' }],
    )
  }

  const now = options.now ?? Date.now
  const current = await resolveOrgEntitlement(db, identity.profile.id, new Date(now()))
  if (current.plan === 'ORG_PLUS' && plan === 'ORG') {
    return apiError(
      409,
      'ALREADY_EXISTS',
      'This org already has ORG_PLUS. A lower plan would replace it, so it is refused.',
    )
  }

  const priceCents = planDefinition(plan).priceCents
  const priced = await pricePayment({
    priceCents,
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

  const purchase = await insertPendingPlanPurchase(
    db,
    {
      orgProfileId: identity.profile.id,
      plan,
      priceCents,
      quote: JSON.stringify(priced.quote),
      wallet: identity.wallet,
    },
    new Date(now()),
  )

  return json(
    {
      purchase: pendingPlanView(purchase),
      payment: priced.quote,
      plan,
      priceCents,
      // Said in the response, not only in the docs: nothing has changed yet.
      note: 'The plan changes only after the transfer is verified. One term, no auto-renew.',
    },
    201,
  )
}

/* ── POST /api/subscription/verify ────────────────────────────────────── */

function transferFailure(reason: TransferFailure): Response {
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

export async function handleVerifySubscriptionPayment(
  db: D1Database,
  request: Request,
  sessionConfig: SessionConfig,
  options: SubscriptionPaymentOptions,
): Promise<Response> {
  const identity = await requireSubscriptionIdentity(db, request, sessionConfig)
  if (!identity.ok) return identity.response
  if (!options.config) return apiError(503, 'MINT_UNAVAILABLE', PAYMENTS_OFF)

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const reader = new FieldReader(body.body)
  const purchaseId = reader.text('purchaseId', 64)
  const signature = reader.text('signature', 96)
  if (!reader.ok || purchaseId === undefined || signature === undefined) {
    return invalidBody(
      reader.errors.length > 0
        ? reader.errors
        : [
            ...(purchaseId === undefined ? [{ field: 'purchaseId', reason: 'REQUIRED' }] : []),
            ...(signature === undefined ? [{ field: 'signature', reason: 'REQUIRED' }] : []),
          ],
    )
  }
  if (!isLikelySignature(signature)) {
    return invalidBody([{ field: 'signature', reason: 'INVALID' }])
  }

  const purchase = await findPlanPurchaseById(db, purchaseId)
  if (!purchase) return notFound('plan purchase')
  if (purchase.orgProfileId !== identity.profile.id) {
    return apiError(403, 'FORBIDDEN', 'That purchase belongs to another org.')
  }

  // A pending lower plan can outlive a higher one (quote ORG, buy ORG_PLUS,
  // then pay the first). Paying it would replace the better plan, so it is
  // refused before the transfer is even checked -- the money is not sent yet.
  const current = await resolveOrgEntitlement(
    db,
    identity.profile.id,
    new Date((options.now ?? Date.now)()),
  )
  if (current.plan === 'ORG_PLUS' && purchase.plan === 'ORG') {
    return apiError(
      409,
      'ALREADY_EXISTS',
      'This org already has ORG_PLUS. That ORG purchase would replace it, so it is refused.',
    )
  }

  const quote = parsePaymentQuote(purchase.quote)
  if (!quote) return apiError(409, 'PAYMENT_UNVERIFIED', 'That purchase has no payable quote.')

  const now = options.now ?? Date.now
  if (isQuoteStale(quote.expiresAt, Math.floor(now() / 1000))) {
    return apiError(409, 'PAYMENT_UNVERIFIED', 'That quote expired. Start a new one.')
  }

  const verified = await verifySolTransfer(
    {
      rpcUrl: options.config.rpcUrl,
      signature,
      expectedPayer: identity.wallet,
      expectedRecipient: quote.treasury,
      minimumLamports: quote.lamports,
    },
    options.fetchImpl,
  )
  if (!verified.ok) return transferFailure(verified.reason)

  const applied = await applyPlanPurchase(
    db,
    {
      purchaseId: purchase.id,
      signature,
      lamports: verified.lamports,
      wallet: identity.wallet,
    },
    new Date(now()),
  )

  if (!applied.ok) {
    switch (applied.reason) {
      case 'NOT_FOUND':
        return notFound('plan purchase')
      case 'REPLAYED':
        return apiError(409, 'ALREADY_EXISTS', 'That payment was already used.')
      case 'ALREADY_APPLIED':
        return json(
          await orgView(db, await resolveOrgEntitlement(db, identity.profile.id, new Date(now()))),
        )
      case 'NOT_PENDING':
        return apiError(409, 'ALREADY_DECIDED', 'That purchase is no longer payable.')
    }
  }

  return json(
    await orgView(db, await resolveOrgEntitlement(db, identity.profile.id, new Date(now()))),
  )
}
