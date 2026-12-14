/**
 * F-108: what an org plan is, and what it entitles.
 *
 * One catalog, in code, because every consumer needs the same numbers: the
 * Settings panel renders them, the issuance gate compares against them, and
 * the quote prices from them. A plan row in D1 names a plan; it never carries
 * its own limits, so an operator cannot quietly grant themselves ORG_PLUS by
 * editing one column.
 *
 * The model is deliberately small and honest about what it is not:
 *
 * - **No auto-renew.** A purchase buys one term (`termDays`). When it ends the
 *   entitlement resolver returns FREE; the UI says the term has ended rather
 *   than claiming a renewal happened.
 * - **No billing provider.** There is no Stripe, no card, no mandate. The only
 *   way to pay is a Solana transfer the org's own wallet signs, verified
 *   server-side (see `src/lib/payments/`). A plan change is PENDING_PAYMENT
 *   until that verification exists.
 * - **Absence means FREE.** An org with no `org_subscription` row is on FREE,
 *   not on some implicit trial.
 *
 * `badgeIssuanceLimit` is a rolling-window cap, not a lifetime one: issuance is
 * counted over the last `ISSUANCE_WINDOW_DAYS` days, so a busy month does not
 * permanently exhaust an org. The window is fixed here rather than stored per
 * plan because there is exactly one policy today.
 */

export type SubscriptionPlan = 'FREE' | 'ORG' | 'ORG_PLUS'

/** The plans somebody can buy. FREE is the default, never a purchase. */
export type PaidPlan = Exclude<SubscriptionPlan, 'FREE'>

export type PlanDefinition = {
  id: SubscriptionPlan
  label: string
  /** Integer cents for one term. FREE is 0 and is not purchasable. */
  priceCents: number
  /** Length of one purchased term. FREE has no term. */
  termDays: number
  /** Badge issuances allowed per rolling window. */
  badgeIssuanceLimit: number
  /**
   * People with access to the org, owner included. So FREE = 3 means "you and
   * two collaborators", not "you and three".
   */
  seatLimit: number
  blurb: string
}

/**
 * The catalog.
 *
 * The numbers are a starting point, chosen to be explainable rather than
 * calibrated: a free org can run a small event and try the console, ORG covers
 * a real community issuing monthly, ORG_PLUS covers a programme with several
 * people on the team. They are the only knobs the gate reads.
 */
export const SUBSCRIPTION_PLANS: Record<SubscriptionPlan, PlanDefinition> = {
  FREE: {
    id: 'FREE',
    label: 'FREE',
    priceCents: 0,
    termDays: 0,
    badgeIssuanceLimit: 10,
    seatLimit: 3,
    blurb: 'Try the console: a small event and a couple of collaborators.',
  },
  ORG: {
    id: 'ORG',
    label: 'ORG',
    priceCents: 1_900,
    termDays: 30,
    badgeIssuanceLimit: 100,
    seatLimit: 5,
    blurb: 'A working community: monthly issuance and a small team.',
  },
  ORG_PLUS: {
    id: 'ORG_PLUS',
    label: 'ORG_PLUS',
    priceCents: 4_900,
    termDays: 30,
    badgeIssuanceLimit: 500,
    seatLimit: 15,
    blurb: 'A programme: high issuance volume and a larger team.',
  },
}

/** Purchase order for the catalog list: cheapest paid plan first. */
export const PAID_PLANS: readonly PaidPlan[] = ['ORG', 'ORG_PLUS']

/** Issuance is counted over this many days, ending now. */
export const ISSUANCE_WINDOW_DAYS = 30

const DAY_MS = 86_400_000

export function planDefinition(plan: SubscriptionPlan): PlanDefinition {
  return SUBSCRIPTION_PLANS[plan]
}

export function isPaidPlan(value: unknown): value is PaidPlan {
  return value === 'ORG' || value === 'ORG_PLUS'
}

export function isSubscriptionPlan(value: unknown): value is SubscriptionPlan {
  return value === 'FREE' || isPaidPlan(value)
}

/** The start of the rolling issuance window, as an ISO instant. */
export function issuanceWindowStart(now: Date): string {
  return new Date(now.getTime() - ISSUANCE_WINDOW_DAYS * DAY_MS).toISOString()
}

/**
 * Whether a stored plan row still entitles anything.
 *
 * An ACTIVE row whose `ends_at` is in the past is expired in fact even if no
 * writer has flipped its column -- there is no cron, so the read is the only
 * thing that can be trusted to notice.
 */
export function isSubscriptionCurrent(
  row: { status: 'ACTIVE' | 'EXPIRED' | 'CANCELLED'; endsAt: string | null },
  now: Date,
): boolean {
  if (row.status !== 'ACTIVE') return false
  return row.endsAt === null || row.endsAt > now.toISOString()
}

/** A plan's end after buying one term, stacking onto an unexpired one. */
export function nextTermEnd(currentEndsAt: string | null, termDays: number, now: Date): string {
  const from =
    currentEndsAt && currentEndsAt > now.toISOString() ? Date.parse(currentEndsAt) : now.getTime()
  return new Date(from + termDays * DAY_MS).toISOString()
}
