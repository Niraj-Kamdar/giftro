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

import type { ImpersonationOutcome, ReportReason, ReportStatus } from '../moderation/report'
import type { AdminAuditEntry } from '../moderation/audit'
import { RECLAIM_COOLDOWN_DAYS, generatedAlias, type ReclaimReason } from '../moderation/reclaim'
import { retentionCutoff, retentionDayCutoff, type RetentionTarget } from '../moderation/retention'
import {
  normalizeSanctionsAddress,
  decideSanctions,
  type SanctionsVerdict,
} from '../moderation/sanctions'
import { validateHandle } from '../validation/handle'
import {
  findProfileByHandle,
  isHandleTaken,
  isUniqueViolation,
  type Profile,
  type ProfileRow,
  toProfile,
} from './profile'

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
  /** F-130: the impersonation answer, null on every other reason. */
  outcome: ImpersonationOutcome | null
  /** Absolute http(s) links, already validated by the API. */
  evidence: string[]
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
  outcome: ImpersonationOutcome | null
  evidence: string | null
  created_at: string
  resolved_at: string | null
  resolved_by: string | null
  resolution: string | null
  subject_handle: string
  subject_display_name: string
  reporter_handle: string | null
  reporter_display_name: string | null
}

/** Evidence is written by this module from validated URLs, so a bad row is a bug, not input. */
function decodeEvidence(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === 'string')
      : []
  } catch {
    return []
  }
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
    outcome: row.outcome,
    evidence: decodeEvidence(row.evidence),
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by,
    resolution: row.resolution,
  }
}

export async function findReportById(db: D1Database, id: string): Promise<ModerationReport | null> {
  const row = await db.prepare(`${SELECT_REPORT} WHERE r.id = ?`).bind(id).first<ReportRow>()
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
  /** Validated absolute URLs; the API caps and checks them. */
  evidence: string[]
}

export type InsertReportResult =
  { ok: true; report: ModerationReport } | { ok: false; reason: 'ALREADY_OPEN' }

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
           id, subject_profile_id, reporter_profile_id, reason, note, evidence, status, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'OPEN', ?)`,
      )
      .bind(
        id,
        input.subjectProfileId,
        input.reporterProfileId,
        input.reason,
        input.note,
        input.evidence.length > 0 ? JSON.stringify(input.evidence) : null,
        now,
      )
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
  /** F-130: set only on an IMPERSONATION report. */
  outcome: ImpersonationOutcome | null
  /** The Access identity that decided it ('dev' locally), not a profile. */
  actor: string | null
}

export type DecideReportResult =
  { ok: true; report: ModerationReport } | { ok: false; reason: 'NOT_FOUND' | 'ALREADY_DECIDED' }

export async function decideReport(
  db: D1Database,
  id: string,
  input: DecideReportInput,
  now = new Date().toISOString(),
): Promise<DecideReportResult> {
  const result = await db
    .prepare(
      `UPDATE report
          SET status = ?, resolved_at = ?, resolved_by = ?, resolution = ?, outcome = ?
        WHERE id = ? AND status = 'OPEN'`,
    )
    .bind(input.status, now, input.actor, input.resolution, input.outcome, id)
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

/** Appends nothing: the caller has the whole list and the report must be OPEN. */
export async function updateReportEvidence(
  db: D1Database,
  id: string,
  evidence: string[],
): Promise<ModerationReport | null> {
  const updated = await db
    .prepare(`UPDATE report SET evidence = ? WHERE id = ? AND status = 'OPEN' RETURNING id`)
    .bind(evidence.length > 0 ? JSON.stringify(evidence) : null, id)
    .first<{ id: string }>()

  return updated ? findReportById(db, id) : null
}

/* ── Handle reclaim ─────────────────────────────────────────────────────── */

/** The subject plus every count `assessReclaim` reads, from one snapshot. */
export type ReclaimCandidate = {
  profile: Profile
  verified: boolean
  questCount: number
  openImpersonationReports: number
  reclaimsInCooldown: number
}

export async function findReclaimCandidate(
  db: D1Database,
  handle: string,
  now = new Date(),
): Promise<ReclaimCandidate | null> {
  const profile = await findProfileByHandle(db, handle)
  if (!profile) return null

  const since = new Date(now.getTime() - RECLAIM_COOLDOWN_DAYS * 86_400_000).toISOString()
  const row = await db
    .prepare(
      `SELECT p.verified,
              (SELECT COUNT(*) FROM quest q WHERE q.profile_id = p.id) AS quest_count,
              (SELECT COUNT(*) FROM report r
                WHERE r.subject_profile_id = p.id
                  AND r.reason = 'IMPERSONATION' AND r.status = 'OPEN') AS open_impersonation,
              (SELECT COUNT(*) FROM handle_reclaim h
                WHERE h.profile_id = p.id AND h.created_at > ?) AS recent_reclaims
         FROM profile p
        WHERE p.id = ?`,
    )
    .bind(since, profile.id)
    .first<{
      verified: number
      quest_count: number
      open_impersonation: number
      recent_reclaims: number
    }>()

  return {
    profile,
    verified: row?.verified === 1,
    questCount: row?.quest_count ?? 0,
    openImpersonationReports: row?.open_impersonation ?? 0,
    reclaimsInCooldown: row?.recent_reclaims ?? 0,
  }
}

/**
 * A free alias for a renamed incumbent, or `null` after five tries. Random
 * rather than derived from the old handle alone: two reclaims of the same
 * handle (a year apart) must not collide with the first alias.
 */
export async function allocateReclaimedHandle(
  db: D1Database,
  handle: string,
): Promise<string | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 6)
    const candidate = generatedAlias(handle, suffix)
    if (!validateHandle(candidate).ok) continue
    if (!(await isHandleTaken(db, candidate))) return candidate
  }
  return null
}

export type HandleReclaimRecord = {
  id: string
  handle: string
  profileId: string | null
  newHandle: string
  reason: ReclaimReason
  reportId: string | null
  note: string | null
  actor: string | null
  createdAt: string
}

export type ReclaimWriteResult =
  | { ok: true; profile: Profile; reclaim: HandleReclaimRecord }
  | { ok: false; reason: 'NOT_FOUND' | 'NO_ALIAS' }

/**
 * Renames the incumbent and writes the ledger row in one transaction.
 *
 * The old handle is deliberately not aliased (the opposite of a self-service
 * rename): an alias would keep it unclaimable forever, and freeing it is the
 * whole point. The guarded UPDATE means two admins racing produce one rename,
 * and the ledger INSERT only fires when that UPDATE matched -- it selects on
 * the row already being at the new handle.
 */
export async function reclaimHandle(
  db: D1Database,
  input: {
    profile: Profile
    reason: ReclaimReason
    reportId: string | null
    note: string | null
    actor: string | null
    now?: string
  },
): Promise<ReclaimWriteResult> {
  const now = input.now ?? new Date().toISOString()
  const newHandle = await allocateReclaimedHandle(db, input.profile.handle)
  if (!newHandle) return { ok: false, reason: 'NO_ALIAS' }

  const id = crypto.randomUUID()
  const [renamed] = await db.batch<ProfileRow>([
    db
      .prepare(
        `UPDATE profile
            SET handle = ?, rev = rev + 1, updated_at = ?
          WHERE id = ? AND handle = ?
          RETURNING *`,
      )
      .bind(newHandle, now, input.profile.id, input.profile.handle),
    db
      .prepare(
        `INSERT INTO handle_reclaim (
           id, handle, profile_id, new_handle, reason, report_id, note, actor, created_at
         )
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
          WHERE EXISTS (SELECT 1 FROM profile WHERE id = ? AND handle = ?)`,
      )
      .bind(
        id,
        input.profile.handle,
        input.profile.id,
        newHandle,
        input.reason,
        input.reportId,
        input.note,
        input.actor,
        now,
        input.profile.id,
        newHandle,
      ),
  ])

  const row = (renamed.results as ProfileRow[])[0]
  if (!row || (renamed.meta.changes ?? 0) === 0) return { ok: false, reason: 'NOT_FOUND' }

  return {
    ok: true,
    profile: toProfile(row),
    reclaim: {
      id,
      handle: input.profile.handle,
      profileId: input.profile.id,
      newHandle,
      reason: input.reason,
      reportId: input.reportId,
      note: input.note,
      actor: input.actor,
      createdAt: now,
    },
  }
}

/* ── Sanctions screening ────────────────────────────────────────────────── */

export type SanctionsEntry = {
  address: string
  source: string
  reason: string | null
  addedBy: string | null
  addedAt: string
}

type SanctionsRow = {
  address: string
  source: string
  reason: string | null
  added_by: string | null
  added_at: string
}

function toSanctionsEntry(row: SanctionsRow): SanctionsEntry {
  return {
    address: row.address,
    source: row.source,
    reason: row.reason,
    addedBy: row.added_by,
    addedAt: row.added_at,
  }
}

export async function listSanctionsEntries(db: D1Database): Promise<SanctionsEntry[]> {
  const { results } = await db
    .prepare('SELECT * FROM sanctions_list ORDER BY added_at DESC, address')
    .all<SanctionsRow>()
  return results.map(toSanctionsEntry)
}

export async function upsertSanctionsEntry(
  db: D1Database,
  input: { address: string; source: string; reason: string | null; addedBy: string | null },
  now = new Date().toISOString(),
): Promise<SanctionsEntry> {
  const address = normalizeSanctionsAddress(input.address)
  const row = await db
    .prepare(
      `INSERT INTO sanctions_list (address, source, reason, added_by, added_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (address) DO UPDATE SET
         source = excluded.source,
         reason = excluded.reason,
         added_by = excluded.added_by,
         added_at = excluded.added_at
       RETURNING *`,
    )
    .bind(address, input.source, input.reason, input.addedBy, now)
    .first<SanctionsRow>()

  return toSanctionsEntry(row!)
}

export async function deleteSanctionsEntry(db: D1Database, address: string): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM sanctions_list WHERE address = ?')
    .bind(normalizeSanctionsAddress(address))
    .run()
  return (result.meta.changes ?? 0) > 0
}

/**
 * The payment boundary's check. Fails **closed** (see `sanctions.ts`): a list
 * that cannot be read refuses the payment rather than waving it through.
 *
 * The screening log is written either way, but a failure to write it is
 * swallowed -- the verdict is the decision, the log is a record of it, and a
 * logging outage must not turn an allowed mint into a denied one.
 */
export async function screenAddress(
  db: D1Database,
  address: string,
  now = new Date(),
): Promise<SanctionsVerdict> {
  const normalized = normalizeSanctionsAddress(address)

  let lookup: Parameters<typeof decideSanctions>[0]
  try {
    const row = await db
      .prepare('SELECT source FROM sanctions_list WHERE address = ?')
      .bind(normalized)
      .first<{ source: string }>()
    lookup = row ? { matched: true, source: row.source } : { matched: false }
  } catch (error) {
    console.error('[sanctions] list unavailable; refusing payment', error)
    lookup = { error: true }
  }

  const verdict = decideSanctions(lookup)

  try {
    const decision = verdict.allowed ? 'ALLOW' : verdict.reason === 'LISTED' ? 'DENY' : 'ERROR'
    await db
      .prepare(
        `INSERT INTO sanctions_screen (address, decision, matched_source, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .bind(normalized, decision, verdict.allowed ? null : verdict.source, now.toISOString())
      .run()
  } catch (error) {
    console.warn('[sanctions] could not record screening', error)
  }

  return verdict
}

/* ── Retention sweep ────────────────────────────────────────────────────── */

export type RetentionSweepResult = Record<RetentionTarget, number>

/**
 * Deletes rows past their retention period and returns how many of each.
 *
 * One `batch`, so a sweep is all-or-nothing. The cutoffs come from
 * `moderation/retention.ts`; nothing here decides a period. What is NOT swept
 * matters as much as what is: reports and decisions are kept until their
 * subject is deleted, PENDING outbox mail is never dropped, and on-chain mints
 * are not ours to delete.
 */
export async function runRetentionSweep(
  db: D1Database,
  now = new Date(),
): Promise<RetentionSweepResult> {
  const results = await db.batch([
    db.prepare('DELETE FROM profile_analytics WHERE day < ?').bind(retentionDayCutoff(now)),
    db
      .prepare('DELETE FROM admin_audit WHERE created_at < ?')
      .bind(retentionCutoff('adminAudit', now)),
    db
      .prepare(
        `DELETE FROM notification_outbox
          WHERE status IN ('SENT', 'FAILED') AND created_at < ?`,
      )
      .bind(retentionCutoff('notificationOutbox', now)),
    db
      .prepare('DELETE FROM recovery_token WHERE expires_at < ?')
      .bind(retentionCutoff('recoveryToken', now)),
    db
      .prepare('DELETE FROM sanctions_screen WHERE created_at < ?')
      .bind(retentionCutoff('sanctionsScreen', now)),
    db
      .prepare('DELETE FROM handle_reclaim WHERE created_at < ?')
      .bind(retentionCutoff('handleReclaim', now)),
  ])

  const targets: RetentionTarget[] = [
    'analytics',
    'adminAudit',
    'notificationOutbox',
    'recoveryToken',
    'sanctionsScreen',
    'handleReclaim',
  ]

  return Object.fromEntries(
    targets.map((target, index) => [target, results[index]?.meta.changes ?? 0]),
  ) as RetentionSweepResult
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
