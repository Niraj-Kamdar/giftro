/**
 * F-108: the one place that answers "what may this org do right now".
 *
 * The plan is stored; the limits are code (`plans.ts`); the usage is counted
 * from live rows. So an entitlement is a pure resolution over three reads, and
 * every gate -- issuance, seats -- asks this rather than re-deriving a limit.
 *
 * Absence is FREE, and an ACTIVE row whose term has ended is FREE too: there is
 * no cron to flip `status`, so the read has to be the thing that notices. That
 * is also why the returned `status`/`current` are reported separately from the
 * effective `plan`: the UI can say "your ORG term ended" instead of pretending
 * the org never had one.
 */

import {
  ISSUANCE_WINDOW_DAYS,
  issuanceWindowStart,
  planDefinition,
  type SubscriptionPlan,
} from './plans'
import {
  countOrgIssuedSince,
  countOrgMembers,
  findOrgSubscription,
  type OrgSubscriptionRow,
  type OrgSubscriptionSource,
  type OrgSubscriptionStatus,
} from './store'

export type OrgEntitlement = {
  orgProfileId: string
  /** What the gate enforces: the stored plan only while it is current. */
  plan: SubscriptionPlan
  label: string
  /** Where the plan came from, or DEFAULT when there is no current row. */
  source: OrgSubscriptionSource | 'DEFAULT'
  /** The stored row's status, even when it has lapsed. NONE means no row. */
  status: OrgSubscriptionStatus | 'NONE'
  /** Whether the stored row still entitles anything at `now`. */
  current: boolean
  startedAt: string | null
  endsAt: string | null
  paidAt: string | null
  /** Start of the rolling issuance window the usage below is counted over. */
  windowStart: string
  limits: { badgeIssuanceLimit: number; seatLimit: number }
  usage: { badgesIssued: number; seats: number }
  remaining: { badges: number; seats: number }
}

function rowFields(row: OrgSubscriptionRow | null): {
  source: OrgSubscriptionSource | 'DEFAULT'
  status: OrgSubscriptionStatus | 'NONE'
  startedAt: string | null
  endsAt: string | null
  paidAt: string | null
} {
  if (!row) {
    return { source: 'DEFAULT', status: 'NONE', startedAt: null, endsAt: null, paidAt: null }
  }
  return {
    source: row.source,
    status: row.status,
    startedAt: row.startedAt,
    endsAt: row.endsAt,
    paidAt: row.paidAt,
  }
}

/** Everything a plan gates, resolved for one org at one instant. */
export async function resolveOrgEntitlement(
  db: D1Database,
  orgProfileId: string,
  now = new Date(),
): Promise<OrgEntitlement> {
  const windowStart = issuanceWindowStart(now)
  const [row, badgesIssued, members] = await Promise.all([
    findOrgSubscription(db, orgProfileId),
    countOrgIssuedSince(db, orgProfileId, windowStart),
    countOrgMembers(db, orgProfileId),
  ])

  const current =
    row !== null &&
    row.status === 'ACTIVE' &&
    (row.endsAt === null || row.endsAt > now.toISOString())

  const plan: SubscriptionPlan = current ? row!.plan : 'FREE'
  const definition = planDefinition(plan)
  const seats = members + 1 // the owner always has access

  return {
    orgProfileId,
    plan,
    label: definition.label,
    ...rowFields(row),
    current,
    windowStart,
    limits: {
      badgeIssuanceLimit: definition.badgeIssuanceLimit,
      seatLimit: definition.seatLimit,
    },
    usage: { badgesIssued, seats },
    remaining: {
      badges: Math.max(0, definition.badgeIssuanceLimit - badgesIssued),
      seats: Math.max(0, definition.seatLimit - seats),
    },
  }
}

export type EntitlementRefusal = {
  ok: false
  entitlement: OrgEntitlement
  message: string
}

export type EntitlementCheck = { ok: true; entitlement: OrgEntitlement } | EntitlementRefusal

function upgradeHint(entitlement: OrgEntitlement): string {
  return `This org is on the ${entitlement.label} plan. Upgrade it in Settings to raise the limit.`
}

/**
 * The issuance gate. Called by the one issuance path (`issueBadgeForOrg`), so
 * the console, the batch and the org API are covered together -- and it is a
 * server check in a handler, not a hidden button.
 */
export async function requireIssuanceEntitlement(
  db: D1Database,
  orgProfileId: string,
  now = new Date(),
): Promise<EntitlementCheck> {
  const entitlement = await resolveOrgEntitlement(db, orgProfileId, now)
  if (entitlement.remaining.badges > 0) return { ok: true, entitlement }

  return {
    ok: false,
    entitlement,
    message: `The ${entitlement.label} plan allows ${entitlement.limits.badgeIssuanceLimit} badge issuances per ${ISSUANCE_WINDOW_DAYS} days, and all of them are used. ${upgradeHint(entitlement)}`,
  }
}

/**
 * The seat gate, called before an org member is invited. The owner counts as a
 * seat, so FREE = 3 is "you and two collaborators".
 */
export async function requireSeatEntitlement(
  db: D1Database,
  orgProfileId: string,
  now = new Date(),
): Promise<EntitlementCheck> {
  const entitlement = await resolveOrgEntitlement(db, orgProfileId, now)
  if (entitlement.remaining.seats > 0) return { ok: true, entitlement }

  return {
    ok: false,
    entitlement,
    message: `The ${entitlement.label} plan includes ${entitlement.limits.seatLimit} seats, and they are all in use. ${upgradeHint(entitlement)}`,
  }
}
