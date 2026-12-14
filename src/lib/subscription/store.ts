/**
 * F-108 storage: the org's current plan, the pending purchase that would
 * change it, and the one batch that applies a verified payment.
 *
 * The invariants this module owns beyond the SQL:
 *
 * - **A purchase never applies itself.** A quote writes PENDING_PAYMENT; only
 *   `applyPlanPurchase`, called after a transfer is verified on-chain, moves
 *   it to APPLIED and the entitlement with it.
 * - **One payment, one purchase.** The receipt's primary key is the signature,
 *   shared with aura purchases, so a proof replayed -- against this purchase,
 *   another one, or an Aura purchase -- is a constraint violation.
 * - **The entitlement and the purchase agree.** The subscription upsert is
 *   guarded on the purchase being APPLIED at this exact instant, in the same
 *   batch, so a pair of statements can never disagree.
 */

import { isUniqueViolation } from '../db/profile'
import { planDefinition, type PaidPlan, isSubscriptionCurrent, nextTermEnd } from './plans'

export type OrgSubscriptionStatus = 'ACTIVE' | 'EXPIRED' | 'CANCELLED'
export type OrgSubscriptionSource = 'GRANDFATHERED' | 'PURCHASE'

export type OrgSubscriptionRow = {
  orgProfileId: string
  plan: PaidPlan
  status: OrgSubscriptionStatus
  source: OrgSubscriptionSource
  startedAt: string
  endsAt: string | null
  paidAt: string | null
  signature: string | null
  createdAt: string
  updatedAt: string
}

type OrgSubscriptionDbRow = {
  org_profile_id: string
  plan: PaidPlan
  status: OrgSubscriptionStatus
  source: OrgSubscriptionSource
  started_at: string
  ends_at: string | null
  paid_at: string | null
  signature: string | null
  created_at: string
  updated_at: string
}

function toSubscription(row: OrgSubscriptionDbRow): OrgSubscriptionRow {
  return {
    orgProfileId: row.org_profile_id,
    plan: row.plan,
    status: row.status,
    source: row.source,
    startedAt: row.started_at,
    endsAt: row.ends_at,
    paidAt: row.paid_at,
    signature: row.signature,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function findOrgSubscription(
  db: D1Database,
  orgProfileId: string,
): Promise<OrgSubscriptionRow | null> {
  const row = await db
    .prepare('SELECT * FROM org_subscription WHERE org_profile_id = ?')
    .bind(orgProfileId)
    .first<OrgSubscriptionDbRow>()
  return row ? toSubscription(row) : null
}

/** Badges this org issued since an instant -- the issuance window's usage. */
export async function countOrgIssuedSince(
  db: D1Database,
  orgProfileId: string,
  since: string,
): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM badge WHERE issuer_profile_id = ? AND issued_at >= ?')
    .bind(orgProfileId, since)
    .first<{ n: number }>()
  return row?.n ?? 0
}

/** People with access besides the owner: the `org_member` rows. */
export async function countOrgMembers(db: D1Database, orgProfileId: string): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM org_member WHERE org_profile_id = ?')
    .bind(orgProfileId)
    .first<{ n: number }>()
  return row?.n ?? 0
}

/* ── Pending plan purchases ───────────────────────────────────────────── */

export type OrgPlanPurchaseStatus = 'PENDING_PAYMENT' | 'PAID' | 'APPLIED' | 'CANCELLED' | 'EXPIRED'

export type OrgPlanPurchase = {
  id: string
  orgProfileId: string
  plan: PaidPlan
  priceCents: number
  status: OrgPlanPurchaseStatus
  /** The opaque payment quote JSON, parsed by the API with `parsePaymentQuote`. */
  quote: string | null
  wallet: string | null
  signature: string | null
  createdAt: string
  paidAt: string | null
  appliedAt: string | null
}

type OrgPlanPurchaseDbRow = {
  id: string
  org_profile_id: string
  plan: PaidPlan
  price_cents: number
  status: OrgPlanPurchaseStatus
  quote: string | null
  wallet: string | null
  signature: string | null
  created_at: string
  paid_at: string | null
  applied_at: string | null
}

function toPurchase(row: OrgPlanPurchaseDbRow): OrgPlanPurchase {
  return {
    id: row.id,
    orgProfileId: row.org_profile_id,
    plan: row.plan,
    priceCents: row.price_cents,
    status: row.status,
    quote: row.quote,
    wallet: row.wallet,
    signature: row.signature,
    createdAt: row.created_at,
    paidAt: row.paid_at,
    appliedAt: row.applied_at,
  }
}

const PURCHASE_COLUMNS =
  'id, org_profile_id, plan, price_cents, status, quote, wallet, signature, created_at, paid_at, applied_at'

export async function findPlanPurchaseById(
  db: D1Database,
  id: string,
): Promise<OrgPlanPurchase | null> {
  const row = await db
    .prepare(`SELECT ${PURCHASE_COLUMNS} FROM org_plan_purchase WHERE id = ?`)
    .bind(id)
    .first<OrgPlanPurchaseDbRow>()
  return row ? toPurchase(row) : null
}

export async function findPendingPlanPurchase(
  db: D1Database,
  orgProfileId: string,
): Promise<OrgPlanPurchase | null> {
  const row = await db
    .prepare(
      `SELECT ${PURCHASE_COLUMNS} FROM org_plan_purchase
        WHERE org_profile_id = ? AND status = 'PENDING_PAYMENT'
        ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(orgProfileId)
    .first<OrgPlanPurchaseDbRow>()
  return row ? toPurchase(row) : null
}

/**
 * Starts one checkout. Any earlier pending one is cancelled in the same
 * transaction first: the partial unique index allows exactly one, and a stale
 * quote that could still be paid later is a trap, not a feature.
 */
export async function insertPendingPlanPurchase(
  db: D1Database,
  input: {
    orgProfileId: string
    plan: PaidPlan
    priceCents: number
    quote: string
    wallet: string
  },
  now = new Date(),
): Promise<OrgPlanPurchase> {
  const at = now.toISOString()
  const id = crypto.randomUUID()

  await db.batch([
    db
      .prepare(
        `UPDATE org_plan_purchase SET status = 'CANCELLED'
          WHERE org_profile_id = ? AND status = 'PENDING_PAYMENT'`,
      )
      .bind(input.orgProfileId),
    db
      .prepare(
        `INSERT INTO org_plan_purchase
           (id, org_profile_id, plan, price_cents, status, quote, wallet, created_at)
         VALUES (?, ?, ?, ?, 'PENDING_PAYMENT', ?, ?, ?)`,
      )
      .bind(id, input.orgProfileId, input.plan, input.priceCents, input.quote, input.wallet, at),
  ])

  return (await findPlanPurchaseById(db, id))!
}

export type ApplyPlanPurchaseResult =
  | { ok: true; purchase: OrgPlanPurchase; subscription: OrgSubscriptionRow }
  | { ok: false; reason: 'NOT_FOUND' | 'ALREADY_APPLIED' | 'NOT_PENDING' | 'REPLAYED' }

/**
 * The only door from a verified transfer to an entitlement.
 *
 * The receipt insert is guarded on the purchase still being payable, the
 * purchase update is guarded on the same, and the subscription upsert is
 * guarded on the purchase update having happened at this instant. So a
 * concurrent or replayed call writes nothing, and a signature already spent
 * anywhere hits the receipt's primary key.
 */
export async function applyPlanPurchase(
  db: D1Database,
  input: {
    purchaseId: string
    signature: string
    lamports: number
    wallet: string
  },
  now = new Date(),
): Promise<ApplyPlanPurchaseResult> {
  const purchase = await findPlanPurchaseById(db, input.purchaseId)
  if (!purchase) return { ok: false, reason: 'NOT_FOUND' }
  if (purchase.status === 'APPLIED') return { ok: false, reason: 'ALREADY_APPLIED' }
  if (purchase.status !== 'PENDING_PAYMENT' && purchase.status !== 'PAID') {
    return { ok: false, reason: 'NOT_PENDING' }
  }

  const at = now.toISOString()
  const current = await findOrgSubscription(db, purchase.orgProfileId)
  const currentEndsAt = current && isSubscriptionCurrent(current, now) ? current.endsAt : null
  const endsAt = nextTermEnd(currentEndsAt, planDefinition(purchase.plan).termDays, now)

  let updatedChanges = 0
  try {
    const [, updated] = await db.batch([
      db
        .prepare(
          `INSERT INTO payment_receipt
             (signature, purpose, reference_id, profile_id, wallet, lamports, price_cents, created_at)
           SELECT ?, 'ORG_SUBSCRIPTION', ?, ?, ?, ?, ?, ?
            WHERE EXISTS (
              SELECT 1 FROM org_plan_purchase
               WHERE id = ? AND status IN ('PENDING_PAYMENT', 'PAID')
            )`,
        )
        .bind(
          input.signature,
          purchase.id,
          purchase.orgProfileId,
          input.wallet,
          input.lamports,
          purchase.priceCents,
          at,
          purchase.id,
        ),
      db
        .prepare(
          `UPDATE org_plan_purchase
              SET status = 'APPLIED', paid_at = COALESCE(paid_at, ?),
                  applied_at = ?, signature = ?
            WHERE id = ? AND status IN ('PENDING_PAYMENT', 'PAID')`,
        )
        .bind(at, at, input.signature, purchase.id),
      db
        .prepare(
          `INSERT INTO org_subscription
             (org_profile_id, plan, status, source, started_at, ends_at, paid_at,
              signature, created_at, updated_at)
           SELECT ?, ?, 'ACTIVE', 'PURCHASE', ?, ?, ?, ?, ?, ?
            WHERE EXISTS (
              SELECT 1 FROM org_plan_purchase
               WHERE id = ? AND status = 'APPLIED' AND applied_at = ?
            )
           ON CONFLICT (org_profile_id) DO UPDATE SET
             plan = excluded.plan,
             status = 'ACTIVE',
             source = 'PURCHASE',
             started_at = excluded.started_at,
             ends_at = excluded.ends_at,
             paid_at = excluded.paid_at,
             signature = excluded.signature,
             updated_at = excluded.updated_at`,
        )
        .bind(
          purchase.orgProfileId,
          purchase.plan,
          at,
          endsAt,
          at,
          input.signature,
          at,
          at,
          purchase.id,
          at,
        ),
    ])
    updatedChanges = updated.meta.changes ?? 0
  } catch (error) {
    if (isUniqueViolation(error)) {
      const latest = await findPlanPurchaseById(db, purchase.id)
      return { ok: false, reason: latest?.status === 'APPLIED' ? 'ALREADY_APPLIED' : 'REPLAYED' }
    }
    throw error
  }

  if (updatedChanges === 0) {
    const latest = await findPlanPurchaseById(db, purchase.id)
    return { ok: false, reason: latest?.status === 'APPLIED' ? 'ALREADY_APPLIED' : 'NOT_PENDING' }
  }

  return {
    ok: true,
    purchase: (await findPlanPurchaseById(db, purchase.id))!,
    subscription: (await findOrgSubscription(db, purchase.orgProfileId))!,
  }
}
