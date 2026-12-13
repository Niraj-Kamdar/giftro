/**
 * F-135: how long each record lives.
 *
 * The numbers are here, in one object, because they are policy: the sweep
 * (`db/moderation.ts`), the docs and the tests all read this, and a period
 * changed in one place cannot drift from the others.
 *
 * `docs/retention.md` is the prose account of every row, including the ones
 * that expire on their own (KV sessions, rate-limit counters) and the ones this
 * sweep must never touch (reports, audit history of a decision, on-chain data).
 */

export const RETENTION_DAYS = {
  /** Per-visitor analytics hashes. HMAC pseudonyms, but still behaviour. */
  analytics: 400,
  /** Admin write trail: a year is enough to review a decision, bounded storage. */
  adminAudit: 365,
  /** Delivered or failed email rows. PENDING is never swept. */
  notificationOutbox: 90,
  /** Expired recovery magic links, by `expires_at`. */
  recoveryToken: 30,
  /** The address-screening log, kept long enough to show what was checked. */
  sanctionsScreen: 730,
  /** Reclaim ledger rows: two years of "this handle moved, and why". */
  handleReclaim: 730,
} as const

export type RetentionTarget = keyof typeof RETENTION_DAYS

/** One sentence per target, shown in the admin panel and the docs. */
export const RETENTION_NOTES: Record<RetentionTarget, string> = {
  analytics: 'Profile views and link clicks, per visitor hash and day.',
  adminAudit: 'Successful non-GET requests under /api/admin.',
  notificationOutbox: 'Delivered or failed notification emails (PENDING is kept).',
  recoveryToken: 'Expired single-use recovery links.',
  sanctionsScreen: 'Address screening results, allowed and denied.',
  handleReclaim: 'The ledger of handles reclaimed from an incumbent.',
}

/** ISO cutoff: rows strictly older than this are swept. */
export function retentionCutoff(target: RetentionTarget, now = new Date()): string {
  return new Date(now.getTime() - RETENTION_DAYS[target] * 86_400_000).toISOString()
}

/**
 * `profile_analytics.day` is a UTC date, not a timestamp, so it compares
 * against a date cutoff -- the same `YYYY-MM-DD` shape the writer stores.
 */
export function retentionDayCutoff(now = new Date()): string {
  return new Date(now.getTime() - RETENTION_DAYS.analytics * 86_400_000).toISOString().slice(0, 10)
}
