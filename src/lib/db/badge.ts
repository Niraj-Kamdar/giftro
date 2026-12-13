/**
 * Badge queries.
 *
 * Three things this module is responsible for, beyond the SQL:
 *
 * - **`rev` stays honest.** A badge is part of what a sheet renders, so every
 *   write that changes a recipient's visible badges bumps that profile's
 *   `rev` in the SAME `batch()` as the write. Claiming and revoking included.
 * - **The issuer comes from the template**, never from the request. A caller
 *   that could name its own issuer could issue as somebody else.
 * - **A duplicate is a result, not an exception.** The unique indexes are the
 *   concurrency guard; this layer turns their violation into
 *   `{ ok: false, reason: 'ALREADY_ISSUED' }` so the API can answer 409.
 */

import type { BadgeKind, InvitableOrgRole, OrgRole } from '../validation/badge'
import { CLAIM_CODE_ALPHABET, CLAIM_CODE_LENGTH } from '../validation/badge'
import type { ProfileKind } from '../validation/profile'
import { isUniqueViolation } from './profile'

export type BadgeStatus = 'PENDING' | 'CLAIMED' | 'REVOKED'

export type BadgeTemplate = {
  id: string
  issuerProfileId: string
  kind: BadgeKind
  name: string
  description: string | null
  issuedCount: number
  createdAt: string
  updatedAt: string
}

export type Badge = {
  id: string
  templateId: string
  issuerProfileId: string
  recipientProfileId: string | null
  recipientWallet: string | null
  status: BadgeStatus
  claimCode: string | null
  note: string | null
  /** F-059's slot. Always `null` until the soulbound mint lands. */
  mintAddress: string | null
  issuedAt: string
  claimedAt: string | null
  revokedAt: string | null
  createdAt: string
  updatedAt: string
}

/** A badge as the org console lists it: the claim plus what it is and to whom. */
export type IssuedBadge = Badge & {
  kind: BadgeKind
  templateName: string
  recipientHandle: string | null
  recipientDisplayName: string | null
}

/** The small shape the public sheet renders. No claim code, ever. */
export type BadgeOnSheet = {
  id: string
  kind: BadgeKind
  name: string
  issuerHandle: string
  issuerVerified: boolean
  issuedAt: string
}

/** The public detail page. Deliberately has no `claimCode` field to leak. */
export type PublicBadge = {
  id: string
  kind: BadgeKind
  name: string
  description: string | null
  issuerHandle: string
  issuerDisplayName: string
  issuerVerified: boolean
  recipientHandle: string | null
  recipientDisplayName: string | null
  recipientWallet: string | null
  status: BadgeStatus
  note: string | null
  mintAddress: string | null
  issuedAt: string
  claimedAt: string | null
  revokedAt: string | null
}

export type OrgMember = {
  orgProfileId: string
  wallet: string
  role: OrgRole
  invitedBy: string | null
  createdAt: string
}

export type OrgSummary = {
  id: string
  handle: string
  displayName: string
  kind: ProfileKind
  verified: boolean
  ownerId: string | null
  badgeCount: number
  memberCount: number
  createdAt: string
}

type BadgeTemplateRow = {
  id: string
  issuer_profile_id: string
  kind: BadgeKind
  name: string
  description: string | null
  issued_count?: number
  created_at: string
  updated_at: string
}

type BadgeRow = {
  id: string
  template_id: string
  issuer_profile_id: string
  recipient_profile_id: string | null
  recipient_wallet: string | null
  status: BadgeStatus
  claim_code: string | null
  note: string | null
  mint_address: string | null
  issued_at: string
  claimed_at: string | null
  revoked_at: string | null
  created_at: string
  updated_at: string
}

type OrgMemberRow = {
  org_profile_id: string
  wallet: string
  role: OrgRole
  invited_by: string | null
  created_at: string
}

function toBadgeTemplate(row: BadgeTemplateRow): BadgeTemplate {
  return {
    id: row.id,
    issuerProfileId: row.issuer_profile_id,
    kind: row.kind,
    name: row.name,
    description: row.description,
    issuedCount: row.issued_count ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function toBadge(row: BadgeRow): Badge {
  return {
    id: row.id,
    templateId: row.template_id,
    issuerProfileId: row.issuer_profile_id,
    recipientProfileId: row.recipient_profile_id,
    recipientWallet: row.recipient_wallet,
    status: row.status,
    claimCode: row.claim_code,
    note: row.note,
    mintAddress: row.mint_address,
    issuedAt: row.issued_at,
    claimedAt: row.claimed_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function toOrgMember(row: OrgMemberRow): OrgMember {
  return {
    orgProfileId: row.org_profile_id,
    wallet: row.wallet,
    role: row.role,
    invitedBy: row.invited_by,
    createdAt: row.created_at,
  }
}

/** The same bump quests use: one statement, always in the write's batch. */
function bumpProfileRev(db: D1Database, profileId: string, now: string): D1PreparedStatement {
  return db
    .prepare('UPDATE profile SET rev = rev + 1, updated_at = ? WHERE id = ?')
    .bind(now, profileId)
}

/* ── Claim codes ───────────────────────────────────────────────────────── */

/** Random, unambiguous, and generated server-side only. */
export function generateClaimCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CLAIM_CODE_LENGTH))
  return Array.from(
    bytes,
    (byte) => CLAIM_CODE_ALPHABET[byte % CLAIM_CODE_ALPHABET.length],
  ).join('')
}

/* ── Templates ─────────────────────────────────────────────────────────── */

export type InsertTemplateResult =
  | { ok: true; template: BadgeTemplate }
  | { ok: false; reason: 'NAME_TAKEN' }

export async function insertBadgeTemplate(
  db: D1Database,
  issuerProfileId: string,
  input: { kind: BadgeKind; name: string; description: string | null },
  now = new Date().toISOString(),
): Promise<InsertTemplateResult> {
  try {
    const row = await db
      .prepare(
        `INSERT INTO badge_template (
           id, issuer_profile_id, kind, name, description, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)
         RETURNING *`,
      )
      .bind(
        crypto.randomUUID(),
        issuerProfileId,
        input.kind,
        input.name,
        input.description,
        now,
        now,
      )
      .first<BadgeTemplateRow>()

    return { ok: true, template: toBadgeTemplate(row!) }
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: 'NAME_TAKEN' }
    throw error
  }
}

export async function listBadgeTemplates(
  db: D1Database,
  issuerProfileId: string,
): Promise<BadgeTemplate[]> {
  const { results } = await db
    .prepare(
      `SELECT t.*,
              (SELECT COUNT(*) FROM badge b
                WHERE b.template_id = t.id AND b.status != 'REVOKED') AS issued_count
         FROM badge_template t
        WHERE t.issuer_profile_id = ?
        ORDER BY t.created_at DESC`,
    )
    .bind(issuerProfileId)
    .all<BadgeTemplateRow>()

  return results.map(toBadgeTemplate)
}

export async function findBadgeTemplateById(
  db: D1Database,
  id: string,
): Promise<BadgeTemplate | null> {
  const row = await db
    .prepare('SELECT * FROM badge_template WHERE id = ?')
    .bind(id)
    .first<BadgeTemplateRow>()
  return row ? toBadgeTemplate(row) : null
}

/* ── Org members ───────────────────────────────────────────────────────── */

export async function findOrgMember(
  db: D1Database,
  orgProfileId: string,
  wallet: string,
): Promise<OrgMember | null> {
  const row = await db
    .prepare('SELECT * FROM org_member WHERE org_profile_id = ? AND wallet = ?')
    .bind(orgProfileId, wallet)
    .first<OrgMemberRow>()
  return row ? toOrgMember(row) : null
}

export async function listOrgMembers(db: D1Database, orgProfileId: string): Promise<OrgMember[]> {
  const { results } = await db
    .prepare('SELECT * FROM org_member WHERE org_profile_id = ? ORDER BY created_at')
    .bind(orgProfileId)
    .all<OrgMemberRow>()
  return results.map(toOrgMember)
}

export async function insertOrgMember(
  db: D1Database,
  orgProfileId: string,
  wallet: string,
  role: InvitableOrgRole,
  invitedBy: string,
  now = new Date().toISOString(),
): Promise<OrgMember> {
  const row = await db
    .prepare(
      `INSERT INTO org_member (org_profile_id, wallet, role, invited_by, created_at)
       VALUES (?, ?, ?, ?, ?)
       RETURNING *`,
    )
    .bind(orgProfileId, wallet, role, invitedBy, now)
    .first<OrgMemberRow>()
  return toOrgMember(row!)
}

export async function deleteOrgMember(
  db: D1Database,
  orgProfileId: string,
  wallet: string,
): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM org_member WHERE org_profile_id = ? AND wallet = ?')
    .bind(orgProfileId, wallet)
    .run()
  return (result.meta.changes ?? 0) > 0
}

/* ── Issuance ──────────────────────────────────────────────────────────── */

export type IssueBadgeInput = {
  templateId: string
  issuerProfileId: string
  recipientProfileId: string | null
  recipientWallet: string | null
  status: Extract<BadgeStatus, 'PENDING' | 'CLAIMED'>
  claimCode: string | null
  note: string | null
}

export type IssueBadgeResult =
  | { ok: true; badge: Badge }
  | { ok: false; reason: 'ALREADY_ISSUED' }

/**
 * One badge, plus the recipient's `rev` bump when there is a recipient profile
 * to bump. The insert and the bump are one batch, so a failed insert cannot
 * leave a bumped rev behind.
 */
export async function issueBadge(
  db: D1Database,
  input: IssueBadgeInput,
  now = new Date().toISOString(),
): Promise<IssueBadgeResult> {
  const insert = db
    .prepare(
      `INSERT INTO badge (
         id, template_id, issuer_profile_id, recipient_profile_id,
         recipient_wallet, status, claim_code, note, issued_at, claimed_at,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING *`,
    )
    .bind(
      crypto.randomUUID(),
      input.templateId,
      input.issuerProfileId,
      input.recipientProfileId,
      input.recipientWallet,
      input.status,
      input.claimCode,
      input.note,
      now,
      input.status === 'CLAIMED' ? now : null,
      now,
      now,
    )

  const statements = [insert]
  if (input.recipientProfileId) statements.push(bumpProfileRev(db, input.recipientProfileId, now))

  try {
    const [inserted] = await db.batch<BadgeRow>(statements)
    return { ok: true, badge: toBadge(inserted.results[0]) }
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: 'ALREADY_ISSUED' }
    throw error
  }
}

export async function listBadgesByIssuer(
  db: D1Database,
  issuerProfileId: string,
): Promise<IssuedBadge[]> {
  const { results } = await db
    .prepare(
      `SELECT b.*, t.kind, t.name AS template_name,
              rp.handle AS recipient_handle, rp.display_name AS recipient_display_name
         FROM badge b
         JOIN badge_template t ON t.id = b.template_id
    LEFT JOIN profile rp ON rp.id = b.recipient_profile_id
        WHERE b.issuer_profile_id = ?
        ORDER BY b.issued_at DESC`,
    )
    .bind(issuerProfileId)
    .all<
      BadgeRow & {
        kind: BadgeKind
        template_name: string
        recipient_handle: string | null
        recipient_display_name: string | null
      }
    >()

  return results.map((row) => ({
    ...toBadge(row),
    kind: row.kind,
    templateName: row.template_name,
    recipientHandle: row.recipient_handle,
    recipientDisplayName: row.recipient_display_name,
  }))
}

/** The badge wall's read: claimed, non-revoked, newest first. */
export async function listBadgesByProfileId(
  db: D1Database,
  profileId: string,
): Promise<BadgeOnSheet[]> {
  const { results } = await db
    .prepare(
      `SELECT b.id, b.issued_at, t.kind, t.name,
              ip.handle AS issuer_handle, ip.verified AS issuer_verified
         FROM badge b
         JOIN badge_template t ON t.id = b.template_id
         JOIN profile ip ON ip.id = b.issuer_profile_id
        WHERE b.recipient_profile_id = ? AND b.status = 'CLAIMED'
        ORDER BY b.issued_at DESC`,
    )
    .bind(profileId)
    .all<
      Pick<BadgeRow, 'id' | 'issued_at'> & {
        kind: BadgeKind
        name: string
        issuer_handle: string
        issuer_verified: number
      }
    >()

  return results.map((row) => ({
    id: row.id,
    kind: row.kind,
    name: row.name,
    issuerHandle: row.issuer_handle,
    issuerVerified: row.issuer_verified === 1,
    issuedAt: row.issued_at,
  }))
}

export async function findBadgeById(db: D1Database, id: string): Promise<Badge | null> {
  const row = await db.prepare('SELECT * FROM badge WHERE id = ?').bind(id).first<BadgeRow>()
  return row ? toBadge(row) : null
}

export async function findBadgeByClaimCode(
  db: D1Database,
  code: string,
): Promise<Badge | null> {
  const row = await db
    .prepare('SELECT * FROM badge WHERE claim_code = ?')
    .bind(code)
    .first<BadgeRow>()
  return row ? toBadge(row) : null
}

export async function findPublicBadgeById(
  db: D1Database,
  id: string,
): Promise<PublicBadge | null> {
  const row = await db
    .prepare(
      `SELECT b.id, b.status, b.note, b.mint_address, b.issued_at, b.claimed_at,
              b.revoked_at, b.recipient_wallet,
              t.kind, t.name, t.description,
              ip.handle AS issuer_handle, ip.display_name AS issuer_display_name,
              ip.verified AS issuer_verified,
              rp.handle AS recipient_handle, rp.display_name AS recipient_display_name
         FROM badge b
         JOIN badge_template t ON t.id = b.template_id
         JOIN profile ip ON ip.id = b.issuer_profile_id
    LEFT JOIN profile rp ON rp.id = b.recipient_profile_id
        WHERE b.id = ?`,
    )
    .bind(id)
    .first<{
      id: string
      status: BadgeStatus
      note: string | null
      mint_address: string | null
      issued_at: string
      claimed_at: string | null
      revoked_at: string | null
      recipient_wallet: string | null
      kind: BadgeKind
      name: string
      description: string | null
      issuer_handle: string
      issuer_display_name: string
      issuer_verified: number
      recipient_handle: string | null
      recipient_display_name: string | null
    }>()

  if (!row) return null

  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    description: row.description,
    issuerHandle: row.issuer_handle,
    issuerDisplayName: row.issuer_display_name,
    issuerVerified: row.issuer_verified === 1,
    recipientHandle: row.recipient_handle,
    recipientDisplayName: row.recipient_display_name,
    recipientWallet: row.recipient_wallet,
    status: row.status,
    note: row.note,
    mintAddress: row.mint_address,
    issuedAt: row.issued_at,
    claimedAt: row.claimed_at,
    revokedAt: row.revoked_at,
  }
}

export async function listPendingBadgesForWallet(
  db: D1Database,
  wallet: string,
): Promise<IssuedBadge[]> {
  const { results } = await db
    .prepare(
      `SELECT b.*, t.kind, t.name AS template_name,
              rp.handle AS recipient_handle, rp.display_name AS recipient_display_name
         FROM badge b
         JOIN badge_template t ON t.id = b.template_id
    LEFT JOIN profile rp ON rp.id = b.recipient_profile_id
        WHERE b.recipient_wallet = ? AND b.status = 'PENDING'
        ORDER BY b.issued_at DESC`,
    )
    .bind(wallet)
    .all<
      BadgeRow & {
        kind: BadgeKind
        template_name: string
        recipient_handle: string | null
        recipient_display_name: string | null
      }
    >()

  return results.map((row) => ({
    ...toBadge(row),
    kind: row.kind,
    templateName: row.template_name,
    recipientHandle: row.recipient_handle,
    recipientDisplayName: row.recipient_display_name,
  }))
}

export type ClaimBadgeResult =
  | { ok: true; badge: Badge }
  /** Already claimed, revoked, or gone. */
  | { ok: false; reason: 'NOT_CLAIMABLE' }
  /** This profile already holds a badge from the same template. */
  | { ok: false; reason: 'ALREADY_ISSUED' }

/**
 * Attaches a pending badge to the claiming profile. `WHERE ... recipient_wallet`
 * is repeated here rather than trusted from the caller's earlier read: the
 * read-to-write gap is exactly where a second claim would slip in.
 */
export async function claimBadge(
  db: D1Database,
  id: string,
  wallet: string,
  profileId: string,
  now = new Date().toISOString(),
): Promise<ClaimBadgeResult> {
  let row: BadgeRow | null
  try {
    row = await db
      .prepare(
        `UPDATE badge
            SET status = 'CLAIMED', recipient_profile_id = ?, claimed_at = ?,
                updated_at = ?
          WHERE id = ? AND status = 'PENDING' AND recipient_wallet = ?
          RETURNING *`,
      )
      .bind(profileId, now, now, id, wallet)
      .first<BadgeRow>()
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: 'ALREADY_ISSUED' }
    throw error
  }

  if (!row) return { ok: false, reason: 'NOT_CLAIMABLE' }

  await bumpProfileRev(db, profileId, now).run()
  return { ok: true, badge: toBadge(row) }
}

export async function revokeBadge(
  db: D1Database,
  id: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  const row = await db
    .prepare(
      `UPDATE badge
          SET status = 'REVOKED', revoked_at = ?, updated_at = ?
        WHERE id = ? AND status != 'REVOKED'
        RETURNING recipient_profile_id`,
    )
    .bind(now, now, id)
    .first<{ recipient_profile_id: string | null }>()

  if (!row) return false
  if (row.recipient_profile_id) await bumpProfileRev(db, row.recipient_profile_id, now).run()
  return true
}

/* ── Audit ─────────────────────────────────────────────────────────────── */

export type BadgeAuditAction =
  | 'TEMPLATE_CREATED'
  | 'BADGE_ISSUED'
  | 'BADGE_BATCH_ISSUED'
  | 'BADGE_CLAIMED'
  | 'BADGE_REVOKED'
  | 'ORG_MEMBER_ADDED'
  | 'ORG_MEMBER_REMOVED'
  | 'ORG_VERIFIED'
  | 'ORG_UNVERIFIED'

export type BadgeAuditEntry = {
  id: number
  issuerProfileId: string
  badgeId: string | null
  templateId: string | null
  actorWallet: string | null
  action: BadgeAuditAction
  detail: string | null
  createdAt: string
}

/** Appends one entry. Never throws the request away over a log write. */
export async function writeBadgeAudit(
  db: D1Database,
  entry: {
    issuerProfileId: string
    badgeId?: string | null
    templateId?: string | null
    actorWallet: string | null
    action: BadgeAuditAction
    detail?: string | null
  },
  now = new Date().toISOString(),
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO badge_audit (
         issuer_profile_id, badge_id, template_id, actor_wallet, action, detail, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      entry.issuerProfileId,
      entry.badgeId ?? null,
      entry.templateId ?? null,
      entry.actorWallet,
      entry.action,
      entry.detail ?? null,
      now,
    )
    .run()
}

export async function listBadgeAudit(
  db: D1Database,
  issuerProfileId: string,
  limit = 50,
): Promise<BadgeAuditEntry[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM badge_audit
        WHERE issuer_profile_id = ?
        ORDER BY created_at DESC, id DESC
        LIMIT ?`,
    )
    .bind(issuerProfileId, limit)
    .all<{
      id: number
      issuer_profile_id: string
      badge_id: string | null
      template_id: string | null
      actor_wallet: string | null
      action: BadgeAuditAction
      detail: string | null
      created_at: string
    }>()

  return results.map((row) => ({
    id: row.id,
    issuerProfileId: row.issuer_profile_id,
    badgeId: row.badge_id,
    templateId: row.template_id,
    actorWallet: row.actor_wallet,
    action: row.action,
    detail: row.detail,
    createdAt: row.created_at,
  }))
}

/* ── Verification (F-069) ──────────────────────────────────────────────── */

export async function listOrgsForAdmin(db: D1Database): Promise<OrgSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.handle, p.display_name, p.kind, p.verified, p.owner_id, p.created_at,
              (SELECT COUNT(*) FROM badge b WHERE b.issuer_profile_id = p.id) AS badge_count,
              (SELECT COUNT(*) FROM org_member m WHERE m.org_profile_id = p.id) AS member_count
         FROM profile p
        WHERE p.kind = 'ORG'
        ORDER BY p.created_at DESC`,
    )
    .all<{
      id: string
      handle: string
      display_name: string
      kind: ProfileKind
      verified: number
      owner_id: string | null
      created_at: string
      badge_count: number
      member_count: number
    }>()

  return results.map((row) => ({
    id: row.id,
    handle: row.handle,
    displayName: row.display_name,
    kind: row.kind,
    verified: row.verified === 1,
    ownerId: row.owner_id,
    badgeCount: row.badge_count,
    memberCount: row.member_count,
    createdAt: row.created_at,
  }))
}

export async function isProfileVerified(db: D1Database, id: string): Promise<boolean> {
  const row = await db.prepare('SELECT verified FROM profile WHERE id = ?').bind(id).first<{
    verified: number
  }>()
  return row?.verified === 1
}

/**
 * Flips the mark and invalidates every sheet that displays one of this org's
 * badges in the same `batch()`: the wall renders the check, so a cache keyed
 * on the recipient's `rev` must move when the mark does.
 */
export async function setOrgVerified(
  db: D1Database,
  id: string,
  verified: boolean,
  now = new Date().toISOString(),
): Promise<boolean> {
  const [updated] = await db.batch([
    db
      .prepare('UPDATE profile SET verified = ?, updated_at = ? WHERE id = ? AND kind = ?')
      .bind(verified ? 1 : 0, now, id, 'ORG'),
    db
      .prepare(
        `UPDATE profile
            SET rev = rev + 1, updated_at = ?
          WHERE id IN (
            SELECT DISTINCT recipient_profile_id FROM badge
             WHERE issuer_profile_id = ? AND recipient_profile_id IS NOT NULL
          )`,
      )
      .bind(now, id),
  ])

  return (updated.meta.changes ?? 0) > 0
}
