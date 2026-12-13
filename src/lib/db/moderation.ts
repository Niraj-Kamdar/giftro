/**
 * Moderation queries: reports, blocks and the admin audit trail.
 *
 * The invariants this module owns, beyond the SQL:
 *
 * - **A duplicate report is a result, not an exception.** The partial unique
 *   index is the concurrency guard; its violation becomes
 *   `{ ok: false, reason: 'ALREADY_OPEN' }` so the API can answer 409.
 * - **A decision only applies once.** Every decision is
 *   `WHERE status = 'OPEN'`, so two admins (or two clicks) cannot overwrite
 *   each other, and the loser is told the report was already decided.
 * - **Blocking is one direction.** `block` is (owner, blocked), not a mutual
 *   relationship. See the migration for what it does and does not hide.
 */

import type { ReportReason, ReportStatus } from '../moderation/report'
import type { AdminAuditEntry } from '../moderation/audit'
import { isUniqueViolation } from './profile'

export type ModerationReport = {
  id: string
  subjectProfileId: string
  subjectHandle: string
  subjectDisplayName: string
  reporterProfileId: string | null
  reporterHandle: string | null
  reporterDisplayName: string | null
  reason: ReportReason
  note: string | null
  status: ReportStatus
  createdAt: string
  resolvedAt: string | null
  resolvedBy: string | null
  resolution: string | null
}

type ReportRow = {
  id: string
  subject_profile_id: string
  reporter_profile_id: string | null
  reason: ReportReason
  note: string | null
  status: ReportStatus
  created_at: string
  resolved_at: string | null
  resolved_by: string | null
  resolution: string | null
  subject_handle: string
  subject_display_name: string
  reporter_handle: string | null
  reporter_display_name: string | null
}

/**
 * The reporter join is LEFT on purpose: `reporter_profile_id` is SET NULL when
 * that profile is deleted, and a report must still be readable then.
 */
const SELECT_REPORT = `
  SELECT r.*,
         sp.handle       AS subject_handle,
         sp.display_name AS subject_display_name,
         rp.handle       AS reporter_handle,
         rp.display_name AS reporter_display_name
    FROM report r
    JOIN profile sp ON sp.id = r.subject_profile_id
    LEFT JOIN profile rp ON rp.id = r.reporter_profile_id`

function toReport(row: ReportRow): ModerationReport {
  return {
    id: row.id,
    subjectProfileId: row.subject_profile_id,
    subjectHandle: row.subject_handle,
    subjectDisplayName: row.subject_display_name,
    reporterProfileId: row.reporter_profile_id,
    reporterHandle: row.reporter_handle,
    reporterDisplayName: row.reporter_display_name,
    reason: row.reason,
    note: row.note,
    status: row.status,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by,
    resolution: row.resolution,
  }
}

export async function findReportById(
  db: D1Database,
  id: string,
): Promise<ModerationReport | null> {
  const row = await db
    .prepare(`${SELECT_REPORT} WHERE r.id = ?`)
    .bind(id)
    .first<ReportRow>()
  return row ? toReport(row) : null
}

/** The admin queue. `status` omitted lists everything, open first. */
export async function listReports(
  db: D1Database,
  status?: ReportStatus,
): Promise<ModerationReport[]> {
  const query = status
    ? db.prepare(`${SELECT_REPORT} WHERE r.status = ? ORDER BY r.created_at`)
    : db.prepare(`${SELECT_REPORT} ORDER BY r.status = 'OPEN' DESC, r.created_at DESC`)

  const { results } = await (status ? query.bind(status) : query).all<ReportRow>()
  return results.map(toReport)
}

export type InsertReportInput = {
  subjectProfileId: string
  reporterProfileId: string
  reason: ReportReason
  note: string | null
}

export type InsertReportResult =
  | { ok: true; report: ModerationReport }
  | { ok: false; reason: 'ALREADY_OPEN' }

export async function insertReport(
  db: D1Database,
  input: InsertReportInput,
  now = new Date().toISOString(),
): Promise<InsertReportResult> {
  const id = crypto.randomUUID()

  try {
    await db
      .prepare(
        `INSERT INTO report (
           id, subject_profile_id, reporter_profile_id, reason, note, status, created_at
         ) VALUES (?, ?, ?, ?, ?, 'OPEN', ?)`,
      )
      .bind(id, input.subjectProfileId, input.reporterProfileId, input.reason, input.note, now)
      .run()
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: 'ALREADY_OPEN' }
    throw error
  }

  return { ok: true, report: (await findReportById(db, id))! }
}

export type DecideReportInput = {
  status: Exclude<ReportStatus, 'OPEN'>
  resolution: string | null
  /** The Access identity that decided it ('dev' locally), not a profile. */
  actor: string | null
}

export type DecideReportResult =
  | { ok: true; report: ModerationReport }
  | { ok: false; reason: 'NOT_FOUND' | 'ALREADY_DECIDED' }

export async function decideReport(
  db: D1Database,
  id: string,
  input: DecideReportInput,
  now = new Date().toISOString(),
): Promise<DecideReportResult> {
  const result = await db
    .prepare(
      `UPDATE report
          SET status = ?, resolved_at = ?, resolved_by = ?, resolution = ?
        WHERE id = ? AND status = 'OPEN'`,
    )
    .bind(input.status, now, input.actor, input.resolution, id)
    .run()

  if ((result.meta.changes ?? 0) === 0) {
    // Two different answers: never existed, or already decided.
    return (await findReportById(db, id))
      ? { ok: false, reason: 'ALREADY_DECIDED' }
      : { ok: false, reason: 'NOT_FOUND' }
  }

  return { ok: true, report: (await findReportById(db, id))! }
}

/* ── Blocks ─────────────────────────────────────────────────────────────── */

export type BlockedProfile = {
  handle: string
  displayName: string
  createdAt: string
}

/**
 * Idempotent: blocking twice is not an error, it is the state the caller asked
 * for. `INSERT OR IGNORE` also makes two tabs racing harmless.
 */
export async function insertBlock(
  db: D1Database,
  ownerProfileId: string,
  blockedProfileId: string,
  now = new Date().toISOString(),
): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO block (owner_profile_id, blocked_profile_id, created_at)
       VALUES (?, ?, ?)`,
    )
    .bind(ownerProfileId, blockedProfileId, now)
    .run()
}

/** `true` when a row was removed; unblocking something not blocked is a no-op. */
export async function deleteBlock(
  db: D1Database,
  ownerProfileId: string,
  blockedProfileId: string,
): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM block WHERE owner_profile_id = ? AND blocked_profile_id = ?')
    .bind(ownerProfileId, blockedProfileId)
    .run()
  return (result.meta.changes ?? 0) > 0
}

export async function isBlocked(
  db: D1Database,
  ownerProfileId: string,
  blockedProfileId: string,
): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 FROM block WHERE owner_profile_id = ? AND blocked_profile_id = ?')
    .bind(ownerProfileId, blockedProfileId)
    .first()
  return row !== null
}

/** What the signed-in surface lists, newest first. */
export async function listBlockedProfiles(
  db: D1Database,
  ownerProfileId: string,
): Promise<BlockedProfile[]> {
  const { results } = await db
    .prepare(
      `SELECT p.handle, p.display_name, b.created_at
         FROM block b
         JOIN profile p ON p.id = b.blocked_profile_id
        WHERE b.owner_profile_id = ?
        ORDER BY b.created_at DESC`,
    )
    .bind(ownerProfileId)
    .all<{ handle: string; display_name: string; created_at: string }>()

  return results.map((row) => ({
    handle: row.handle,
    displayName: row.display_name,
    createdAt: row.created_at,
  }))
}

/* ── Admin audit ────────────────────────────────────────────────────────── */

export type AdminAuditRecord = AdminAuditEntry & {
  id: number
  createdAt: string
}

/**
 * Appends one entry. Middleware decides what to log and swallows a failure:
 * a log write must never turn a successful admin action into a 500.
 */
export async function writeAdminAudit(
  db: D1Database,
  entry: AdminAuditEntry,
  now = new Date().toISOString(),
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO admin_audit (actor, action, subject, detail, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(entry.actor, entry.action, entry.subject, entry.detail, now)
    .run()
}

export const DEFAULT_AUDIT_LIMIT = 50
export const MAX_AUDIT_LIMIT = 200

export async function listAdminAudit(
  db: D1Database,
  limit = DEFAULT_AUDIT_LIMIT,
): Promise<AdminAuditRecord[]> {
  const bounded = Math.min(MAX_AUDIT_LIMIT, Math.max(1, Math.trunc(limit) || DEFAULT_AUDIT_LIMIT))

  const { results } = await db
    .prepare(
      `SELECT id, actor, action, subject, detail, created_at
         FROM admin_audit
        ORDER BY created_at DESC, id DESC
        LIMIT ?`,
    )
    .bind(bounded)
    .all<{
      id: number
      actor: string | null
      action: string
      subject: string | null
      detail: string | null
      created_at: string
    }>()

  return results.map((row) => ({
    id: row.id,
    actor: row.actor,
    action: row.action,
    subject: row.subject,
    detail: row.detail,
    createdAt: row.created_at,
  }))
}
