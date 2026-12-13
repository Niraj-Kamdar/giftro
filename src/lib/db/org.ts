/**
 * Org-level reads that are not badge CRUD (F-041, F-074).
 *
 * Analytics here is an aggregate over rows the product already writes, never a
 * new tracking pipeline:
 *
 * - templates / issued / claimed / pending -- `badge_template` and `badge`,
 *   both indexed by issuer since 0011;
 * - attendance check-ins -- `event_checkin` joined through the org's events
 *   (`event_by_org`);
 * - sheet views -- `profile_analytics` rows for the org's own profile, which
 *   the existing beacon writes (0010). There is no badge-view event in the
 *   schema, so none is reported: the panel says "sheet views", not "badge
 *   views".
 *
 * Every statement is bounded by an issuer id, a LIMIT, or both.
 */

import type { BadgeKind } from '../validation/badge'

/** Templates listed per read. An org with more sees the first page and a flag. */
export const ORG_ANALYTICS_TEMPLATE_LIMIT = 100
/** The window the "recent views" figure covers. */
export const ORG_ANALYTICS_WINDOW_DAYS = 30

export type OrgAnalyticsTemplate = {
  id: string
  name: string
  kind: BadgeKind
  /** Every badge row from this template, revoked included. */
  issued: number
  claimed: number
  pending: number
}

export type OrgAnalytics = {
  templates: number
  badges: {
    /** Every badge this org ever issued, revoked included. */
    issued: number
    claimed: number
    pending: number
    revoked: number
  }
  /** Check-ins at this org's events, all time. */
  attendanceCheckins: number
  /** The org sheet's own views from the existing beacon; no per-badge views exist. */
  sheetViews: { total: number; last30Days: number }
  byTemplate: OrgAnalyticsTemplate[]
  /** The template list was cut at `ORG_ANALYTICS_TEMPLATE_LIMIT`. */
  truncated: boolean
}

const dayOf = (instant: Date): string => instant.toISOString().slice(0, 10)

export async function readOrgAnalytics(
  db: D1Database,
  orgProfileId: string,
  now = new Date(),
): Promise<OrgAnalytics> {
  const cutoffDay = dayOf(new Date(now.getTime() - ORG_ANALYTICS_WINDOW_DAYS * 86_400_000))

  const [templateCount, statusRows, checkinRow, viewRow, templateRows] = await Promise.all([
    db
      .prepare('SELECT COUNT(*) AS n FROM badge_template WHERE issuer_profile_id = ?')
      .bind(orgProfileId)
      .first<{ n: number }>()
      .then((row) => row?.n ?? 0),

    db
      .prepare(
        `SELECT status, COUNT(*) AS n
           FROM badge
          WHERE issuer_profile_id = ?
          GROUP BY status`,
      )
      .bind(orgProfileId)
      .all<{ status: 'PENDING' | 'CLAIMED' | 'REVOKED'; n: number }>(),

    db
      .prepare(
        `SELECT COUNT(*) AS n
           FROM event_checkin c
           JOIN event e ON e.id = c.event_id
          WHERE e.org_profile_id = ?`,
      )
      .bind(orgProfileId)
      .first<{ n: number }>()
      .then((row) => row?.n ?? 0),

    db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN day >= ? THEN 1 ELSE 0 END) AS recent
           FROM profile_analytics
          WHERE profile_id = ? AND kind = 'VIEW'`,
      )
      .bind(cutoffDay, orgProfileId)
      .first<{ total: number | null; recent: number | null }>(),

    // LIMIT + 1: the extra row is how "there are more" is known without a
    // second COUNT over the same join.
    db
      .prepare(
        `SELECT t.id, t.name, t.kind,
                COUNT(b.id) AS issued,
                COALESCE(SUM(CASE WHEN b.status = 'CLAIMED' THEN 1 ELSE 0 END), 0) AS claimed,
                COALESCE(SUM(CASE WHEN b.status = 'PENDING' THEN 1 ELSE 0 END), 0) AS pending
           FROM badge_template t
      LEFT JOIN badge b ON b.template_id = t.id
          WHERE t.issuer_profile_id = ?
          GROUP BY t.id
          ORDER BY issued DESC, t.created_at DESC
          LIMIT ?`,
      )
      .bind(orgProfileId, ORG_ANALYTICS_TEMPLATE_LIMIT + 1)
      .all<{
        id: string
        name: string
        kind: BadgeKind
        issued: number
        claimed: number
        pending: number
      }>(),
  ])

  const byStatus = new Map(statusRows.results.map((row) => [row.status, row.n]))
  const claimed = byStatus.get('CLAIMED') ?? 0
  const pending = byStatus.get('PENDING') ?? 0
  const revoked = byStatus.get('REVOKED') ?? 0

  const truncated = templateRows.results.length > ORG_ANALYTICS_TEMPLATE_LIMIT

  return {
    templates: templateCount,
    badges: { issued: claimed + pending + revoked, claimed, pending, revoked },
    attendanceCheckins: checkinRow,
    sheetViews: { total: viewRow?.total ?? 0, last30Days: viewRow?.recent ?? 0 },
    byTemplate: templateRows.results.slice(0, ORG_ANALYTICS_TEMPLATE_LIMIT),
    truncated,
  }
}
