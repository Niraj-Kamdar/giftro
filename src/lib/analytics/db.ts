/**
 * D1 side of profile analytics: one writer, two readers.
 *
 * The table is small by construction (one row per visitor per day per kind per
 * clicked host), so there is no rollup job and no counter to keep in sync --
 * aggregates are a GROUP BY over the rows, which cannot drift from the events
 * because they are the events.
 */

import type { AnalyticsKind } from './event'

export type AnalyticsSummary = {
  totals: { views: number; visitors: number; clicks: number }
  /** Newest first, at most one entry per active day. */
  viewsByDay: { day: string; views: number }[]
  /** Views with a known external referrer, most first. Direct traffic is the remainder. */
  referrers: { host: string; views: number }[]
  /** Clicks out to each host, most first. */
  links: { host: string; clicks: number }[]
}

export type RecordAnalyticsInput = {
  profileId: string
  kind: AnalyticsKind
  day: string
  visitorHash: string
  referrerHost: string | null
  targetHost: string
  createdAt?: string
}

const DAYS_SHOWN = 30
const TOP_LIMIT = 8

/**
 * `ON CONFLICT DO NOTHING`, not a read-then-write: the UNIQUE key is the
 * dedupe, and two beacons racing (a reload while the first is in flight) still
 * commit exactly one row. Returns whether this call was the one that wrote it.
 */
export async function recordAnalyticsEvent(
  db: D1Database,
  input: RecordAnalyticsInput,
): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT INTO profile_analytics
         (profile_id, kind, day, visitor_hash, referrer_host, target_host, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING`,
    )
    .bind(
      input.profileId,
      input.kind,
      input.day,
      input.visitorHash,
      input.referrerHost,
      input.targetHost,
      input.createdAt ?? new Date().toISOString(),
    )
    .run()

  return (result.meta.changes ?? 0) > 0
}

export async function readAnalyticsSummary(
  db: D1Database,
  profileId: string,
): Promise<AnalyticsSummary> {
  const [totals, byDay, referrers, links] = await Promise.all([
    db
      .prepare(
        `SELECT
           SUM(CASE WHEN kind = 'VIEW' THEN 1 ELSE 0 END) AS views,
           COUNT(DISTINCT CASE WHEN kind = 'VIEW' THEN visitor_hash END) AS visitors,
           SUM(CASE WHEN kind = 'LINK_CLICK' THEN 1 ELSE 0 END) AS clicks
         FROM profile_analytics WHERE profile_id = ?`,
      )
      .bind(profileId)
      .first<{ views: number | null; visitors: number | null; clicks: number | null }>(),

    db
      .prepare(
        `SELECT day, COUNT(*) AS views
           FROM profile_analytics
          WHERE profile_id = ? AND kind = 'VIEW'
          GROUP BY day
          ORDER BY day DESC
          LIMIT ?`,
      )
      .bind(profileId, DAYS_SHOWN)
      .all<{ day: string; views: number }>(),

    db
      .prepare(
        `SELECT referrer_host AS host, COUNT(*) AS views
           FROM profile_analytics
          WHERE profile_id = ? AND kind = 'VIEW' AND referrer_host IS NOT NULL
          GROUP BY referrer_host
          ORDER BY views DESC, host
          LIMIT ?`,
      )
      .bind(profileId, TOP_LIMIT)
      .all<{ host: string; views: number }>(),

    db
      .prepare(
        `SELECT target_host AS host, COUNT(*) AS clicks
           FROM profile_analytics
          WHERE profile_id = ? AND kind = 'LINK_CLICK' AND target_host <> ''
          GROUP BY target_host
          ORDER BY clicks DESC, host
          LIMIT ?`,
      )
      .bind(profileId, TOP_LIMIT)
      .all<{ host: string; clicks: number }>(),
  ])

  return {
    totals: {
      views: totals?.views ?? 0,
      visitors: totals?.visitors ?? 0,
      clicks: totals?.clicks ?? 0,
    },
    viewsByDay: byDay.results,
    referrers: referrers.results,
    links: links.results,
  }
}
