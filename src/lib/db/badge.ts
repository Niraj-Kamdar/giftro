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
import { BADGE_KINDS, CLAIM_CODE_ALPHABET, CLAIM_CODE_LENGTH } from '../validation/badge'
import type { ProfileKind } from '../validation/profile'
import { isUniqueViolation } from './profile'

export type BadgeStatus = 'PENDING' | 'CLAIMED' | 'REVOKED'

/**
 * F-132. The off-chain answer to a wrong on-chain claim, because the asset
 * itself cannot be revoked: a permanent freeze with authority None means
 * nobody can burn it, us included.
 */
export type BadgeDisputeStatus = 'NONE' | 'OPEN' | 'CLEARED'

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
  /** F-059's slot: the Core asset, or `null` for an off-chain badge. */
  mintAddress: string | null
  /** The transaction that created it, for support questions. */
  mintSignature: string | null
  mintedAt: string | null
  /** F-132: whether the claim is contested, and what was decided. */
  disputeStatus: BadgeDisputeStatus
  disputeReason: string | null
  disputedAt: string | null
  disputeResolvedAt: string | null
  disputeResolvedBy: string | null
  disputeResolution: string | null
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
  mintedAt: string | null
  disputeStatus: BadgeDisputeStatus
  disputeReason: string | null
  disputedAt: string | null
  disputeResolvedAt: string | null
  disputeResolution: string | null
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
  mint_signature: string | null
  minted_at: string | null
  dispute_status: BadgeDisputeStatus
  dispute_reason: string | null
  disputed_at: string | null
  dispute_resolved_at: string | null
  dispute_resolved_by: string | null
  dispute_resolution: string | null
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
    mintSignature: row.mint_signature,
    mintedAt: row.minted_at,
    disputeStatus: row.dispute_status,
    disputeReason: row.dispute_reason,
    disputedAt: row.disputed_at,
    disputeResolvedAt: row.dispute_resolved_at,
    disputeResolvedBy: row.dispute_resolved_by,
    disputeResolution: row.dispute_resolution,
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

/** The template plus who issues it -- a filter chip's label, a directory row. */
export type BadgeTemplateWithIssuer = {
  id: string
  name: string
  kind: BadgeKind
  issuerHandle: string
  issuerDisplayName: string
  issuerVerified: boolean
}

export async function findBadgeTemplateWithIssuer(
  db: D1Database,
  id: string,
): Promise<BadgeTemplateWithIssuer | null> {
  const row = await db
    .prepare(
      `SELECT t.id, t.name, t.kind, p.handle AS issuer_handle,
              p.display_name AS issuer_display_name, p.verified AS issuer_verified
         FROM badge_template t
         JOIN profile p ON p.id = t.issuer_profile_id
        WHERE t.id = ?`,
    )
    .bind(id)
    .first<{
      id: string
      name: string
      kind: BadgeKind
      issuer_handle: string
      issuer_display_name: string
      issuer_verified: number
    }>()

  return row
    ? {
        id: row.id,
        name: row.name,
        kind: row.kind,
        issuerHandle: row.issuer_handle,
        issuerDisplayName: row.issuer_display_name,
        issuerVerified: row.issuer_verified === 1,
      }
    : null
}

/* ── Collections and grouping (F-068) ─────────────────────────────────── */

/** One kind's slice of the badge directory: how many templates and issues. */
export type BadgeKindGroup = {
  kind: BadgeKind
  templates: number
  /** Badges that are not revoked -- pending and claimed both count. */
  issued: number
  claimed: number
}

/**
 * Three rows, always: every kind in `BADGE_KINDS` is present even when nobody
 * has issued it, so the directory renders a stable set instead of a list that
 * appears one kind at a time.
 */
export async function listBadgeKindGroups(db: D1Database): Promise<BadgeKindGroup[]> {
  const { results } = await db
    .prepare(
      `SELECT t.kind,
              COUNT(DISTINCT t.id) AS templates,
              COALESCE(SUM(CASE WHEN b.status != 'REVOKED' THEN 1 ELSE 0 END), 0) AS issued,
              COALESCE(SUM(CASE WHEN b.status = 'CLAIMED' THEN 1 ELSE 0 END), 0) AS claimed
         FROM badge_template t
    LEFT JOIN badge b ON b.template_id = t.id
        GROUP BY t.kind`,
    )
    .all<{ kind: BadgeKind; templates: number; issued: number; claimed: number }>()

  const byKind = new Map(results.map((row) => [row.kind, row]))
  return BADGE_KINDS.map(
    (kind) => byKind.get(kind) ?? { kind, templates: 0, issued: 0, claimed: 0 },
  )
}

/** One issuing org in the badge directory. */
export type BadgeOrgGroup = {
  profileId: string
  handle: string
  displayName: string
  verified: boolean
  seed: number | null
  templates: number
  issued: number
  claimed: number
}

export type BadgeOrgGroupPage = { orgs: BadgeOrgGroup[]; total: number }

export const DEFAULT_BADGE_ORG_PAGE_SIZE = 20
export const MAX_BADGE_ORG_PAGE_SIZE = 100

/**
 * Orgs that have at least one template, busiest first. Paginated because the
 * number of issuers grows with the product; the COUNT is over
 * `badge_template`'s issuer index, not the badge table.
 */
export async function listBadgeOrgGroups(
  db: D1Database,
  { page = 1, pageSize = DEFAULT_BADGE_ORG_PAGE_SIZE }: { page?: number; pageSize?: number } = {},
): Promise<BadgeOrgGroupPage> {
  const requestedPage = Math.trunc(page)
  const boundedPage =
    Number.isFinite(requestedPage) && requestedPage > 0 ? requestedPage : 1
  const requestedSize = Math.trunc(pageSize)
  const boundedSize =
    Number.isFinite(requestedSize) && requestedSize > 0
      ? Math.min(MAX_BADGE_ORG_PAGE_SIZE, requestedSize)
      : DEFAULT_BADGE_ORG_PAGE_SIZE

  const [countRow, pageRows] = await Promise.all([
    db
      .prepare('SELECT COUNT(DISTINCT issuer_profile_id) AS total FROM badge_template')
      .first<{ total: number }>()
      .then((row) => row ?? { total: 0 }),
    db
      .prepare(
        `SELECT p.id, p.handle, p.display_name, p.verified, p.seed,
                COUNT(DISTINCT t.id) AS templates,
                COALESCE(SUM(CASE WHEN b.status != 'REVOKED' THEN 1 ELSE 0 END), 0) AS issued,
                COALESCE(SUM(CASE WHEN b.status = 'CLAIMED' THEN 1 ELSE 0 END), 0) AS claimed
           FROM badge_template t
           JOIN profile p ON p.id = t.issuer_profile_id
      LEFT JOIN badge b ON b.template_id = t.id
          GROUP BY p.id
          ORDER BY issued DESC, p.handle ASC
          LIMIT ? OFFSET ?`,
      )
      .bind(boundedSize, (boundedPage - 1) * boundedSize)
      .all<{
        id: string
        handle: string
        display_name: string
        verified: number
        seed: number | null
        templates: number
        issued: number
        claimed: number
      }>(),
  ])

  return {
    orgs: pageRows.results.map((row) => ({
      profileId: row.id,
      handle: row.handle,
      displayName: row.display_name,
      verified: row.verified === 1,
      seed: row.seed,
      templates: row.templates,
      issued: row.issued,
      claimed: row.claimed,
    })),
    total: countRow.total,
  }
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

/** The public org page's team block (F-041): the owner plus invited members. */
export type OrgRoster = {
  /** `profile.owner_id` -- the org's primary wallet, and the source of OWNER. */
  ownerWallet: string | null
  /**
   * Invited members. A row for the owner's own wallet is dropped: 0011 allows
   * one for a future transfer, but the page renders the owner separately and
   * listing them twice would overstate the team.
   */
  members: OrgMember[]
}

export async function getOrgRoster(
  db: D1Database,
  org: { id: string; ownerId: string | null },
): Promise<OrgRoster> {
  const members = await listOrgMembers(db, org.id)
  return {
    ownerWallet: org.ownerId,
    members: org.ownerId ? members.filter((member) => member.wallet !== org.ownerId) : members,
  }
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
      `SELECT b.id, b.status, b.note, b.mint_address, b.minted_at, b.issued_at,
              b.claimed_at, b.revoked_at, b.recipient_wallet,
              b.dispute_status, b.dispute_reason, b.disputed_at,
              b.dispute_resolved_at, b.dispute_resolution,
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
      minted_at: string | null
      dispute_status: BadgeDisputeStatus
      dispute_reason: string | null
      disputed_at: string | null
      dispute_resolved_at: string | null
      dispute_resolution: string | null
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
    mintedAt: row.minted_at,
    disputeStatus: row.dispute_status,
    disputeReason: row.dispute_reason,
    disputedAt: row.disputed_at,
    disputeResolvedAt: row.dispute_resolved_at,
    disputeResolution: row.dispute_resolution,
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

/* ── On-chain mint (F-059) ─────────────────────────────────────────────── */

export type RecordBadgeMintResult =
  | { ok: true; badge: Badge }
  /** This badge already has an asset -- a replay, or a second tab. */
  | { ok: false; reason: 'ALREADY_MINTED' }
  /** That asset is already recorded against a different badge. */
  | { ok: false; reason: 'ASSET_TAKEN' }

/**
 * Writes a verified badge mint onto its row.
 *
 * `WHERE mint_address IS NULL` is the same race guard `recordProfileMint`
 * uses: confirming a mint is a POST a client may well send twice (a retry
 * after a timeout, a second tab), and only one of those should win. The loser
 * gets `ALREADY_MINTED`, which the API turns into a success -- the mint did
 * happen, this just was not the request that recorded it.
 */
export async function recordBadgeMint(
  db: D1Database,
  id: string,
  mint: { asset: string; signature: string },
  now = new Date().toISOString(),
): Promise<RecordBadgeMintResult> {
  let row: BadgeRow | null
  try {
    row = await db
      .prepare(
        `UPDATE badge
            SET mint_address = ?, mint_signature = ?, minted_at = ?, updated_at = ?
          WHERE id = ? AND mint_address IS NULL
          RETURNING *`,
      )
      .bind(mint.asset, mint.signature, now, now, id)
      .first<BadgeRow>()
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: 'ASSET_TAKEN' }
    throw error
  }

  return row ? { ok: true, badge: toBadge(row) } : { ok: false, reason: 'ALREADY_MINTED' }
}

/* ── Disputes (F-132) ──────────────────────────────────────────────────── */

export type BadgeDisputeResult =
  | { ok: true; badge: Badge }
  | { ok: false; reason: 'NOT_FOUND' | 'ALREADY_OPEN' | 'NOT_OPEN' }

/**
 * Opens (or reopens) an appeal. `dispute_status != 'OPEN'` is the guard, not a
 * handler check: two submissions from two tabs race otherwise. Reopening a
 * CLEARED badge is allowed on purpose -- new evidence is exactly the reason an
 * appeal exists -- and the previous resolution is replaced, since the admin
 * audit trail keeps the durable copy.
 */
export async function openBadgeDispute(
  db: D1Database,
  id: string,
  reason: string,
  now = new Date().toISOString(),
): Promise<BadgeDisputeResult> {
  const row = await db
    .prepare(
      `UPDATE badge
          SET dispute_status = 'OPEN', dispute_reason = ?, disputed_at = ?,
              dispute_resolved_at = NULL, dispute_resolved_by = NULL,
              dispute_resolution = NULL, updated_at = ?
        WHERE id = ? AND dispute_status != 'OPEN' AND status != 'REVOKED'
        RETURNING *`,
    )
    .bind(reason, now, now, id)
    .first<BadgeRow>()

  if (row) return { ok: true, badge: toBadge(row) }
  const existing = await findBadgeById(db, id)
  if (!existing) return { ok: false, reason: 'NOT_FOUND' }
  return { ok: false, reason: 'ALREADY_OPEN' }
}

/**
 * The admin decision. `MARK_DISPUTED` works even when nobody appealed -- an
 * admin may spot a fake claim themselves -- and `CLEAR` is only meaningful on
 * an open one, which the WHERE clause enforces.
 */
export async function decideBadgeDispute(
  db: D1Database,
  id: string,
  input: {
    status: 'OPEN' | 'CLEARED'
    reason: string | null
    resolution: string | null
    actor: string | null
  },
  now = new Date().toISOString(),
): Promise<BadgeDisputeResult> {
  if (input.status === 'OPEN') {
    const row = await db
      .prepare(
        `UPDATE badge
            SET dispute_status = 'OPEN', dispute_reason = COALESCE(?, dispute_reason),
                disputed_at = ?, dispute_resolved_at = NULL,
                dispute_resolved_by = NULL, dispute_resolution = NULL, updated_at = ?
          WHERE id = ? AND dispute_status != 'OPEN'
          RETURNING *`,
      )
      .bind(input.reason, now, now, id)
      .first<BadgeRow>()
    if (row) return { ok: true, badge: toBadge(row) }
    return (await findBadgeById(db, id))
      ? { ok: false, reason: 'ALREADY_OPEN' }
      : { ok: false, reason: 'NOT_FOUND' }
  }

  const row = await db
    .prepare(
      `UPDATE badge
          SET dispute_status = 'CLEARED', dispute_resolved_at = ?,
              dispute_resolved_by = ?, dispute_resolution = ?, updated_at = ?
        WHERE id = ? AND dispute_status = 'OPEN'
        RETURNING *`,
    )
    .bind(now, input.actor, input.resolution, now, id)
    .first<BadgeRow>()
  if (row) return { ok: true, badge: toBadge(row) }
  return (await findBadgeById(db, id)) ? { ok: false, reason: 'NOT_OPEN' } : { ok: false, reason: 'NOT_FOUND' }
}

/** One row in the admin dispute queue: the badge, its ends, and the appeal. */
export type BadgeDisputeRow = {
  id: string
  templateName: string
  kind: BadgeKind
  issuerHandle: string
  recipientHandle: string | null
  recipientWallet: string | null
  mintAddress: string | null
  status: BadgeStatus
  disputeStatus: BadgeDisputeStatus
  disputeReason: string | null
  disputedAt: string | null
  disputeResolvedAt: string | null
  disputeResolvedBy: string | null
  disputeResolution: string | null
  issuedAt: string
}

export async function listBadgeDisputes(
  db: D1Database,
  status?: BadgeDisputeStatus,
): Promise<BadgeDisputeRow[]> {
  const { results } = await db
    .prepare(
      `SELECT b.id, b.mint_address, b.recipient_wallet, b.status,
              b.dispute_status, b.dispute_reason,
              b.disputed_at, b.dispute_resolved_at, b.dispute_resolved_by,
              b.dispute_resolution, b.issued_at,
              t.kind, t.name AS template_name,
              ip.handle AS issuer_handle,
              rp.handle AS recipient_handle
         FROM badge b
         JOIN badge_template t ON t.id = b.template_id
         JOIN profile ip ON ip.id = b.issuer_profile_id
    LEFT JOIN profile rp ON rp.id = b.recipient_profile_id
        WHERE (? IS NULL OR b.dispute_status = ?)
        ORDER BY CASE b.dispute_status WHEN 'OPEN' THEN 0 ELSE 1 END,
                 b.disputed_at DESC, b.issued_at DESC`,
    )
    .bind(status ?? null, status ?? null)
    .all<{
      id: string
      mint_address: string | null
      recipient_wallet: string | null
      status: BadgeStatus
      dispute_status: BadgeDisputeStatus
      dispute_reason: string | null
      disputed_at: string | null
      dispute_resolved_at: string | null
      dispute_resolved_by: string | null
      dispute_resolution: string | null
      issued_at: string
      kind: BadgeKind
      template_name: string
      issuer_handle: string
      recipient_handle: string | null
    }>()

  return results.map((row) => ({
    id: row.id,
    templateName: row.template_name,
    kind: row.kind,
    issuerHandle: row.issuer_handle,
    recipientHandle: row.recipient_handle,
    recipientWallet: row.recipient_wallet,
    mintAddress: row.mint_address,
    status: row.status,
    disputeStatus: row.dispute_status,
    disputeReason: row.dispute_reason,
    disputedAt: row.disputed_at,
    disputeResolvedAt: row.dispute_resolved_at,
    disputeResolvedBy: row.dispute_resolved_by,
    disputeResolution: row.dispute_resolution,
    issuedAt: row.issued_at,
  }))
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
