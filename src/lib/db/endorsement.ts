/**
 * Endorsement queries.
 *
 * The invariant this module owns, beyond the SQL: **every write bumps the
 * target's `rev` in the same `batch()` as the write**. An endorsement is part
 * of what the target's sheet renders, and `rev` is what the ETag and every
 * downstream cache key derive from -- so creating one, deleting one or hiding
 * one must move it. A spurious bump (a lost race) is harmless; a missing one
 * serves a stale sheet for as long as the edge holds it.
 *
 * Duplicates are a result, not an exception: the unique index on the pair is
 * the concurrency guard, and its violation becomes `ALREADY_EXISTS`.
 */

import { isUniqueViolation } from './profile'

export type Endorsement = {
  id: string
  endorserProfileId: string
  targetProfileId: string
  body: string
  createdAt: string
  hiddenAt: string | null
}

/** The sheet's shape: the endorsement plus who wrote it. Never the target. */
export type EndorsementOnSheet = {
  id: string
  body: string
  createdAt: string
  endorserProfileId: string
  endorserHandle: string
  endorserDisplayName: string
  endorserTitle: string | null
}

type EndorsementRow = {
  id: string
  endorser_profile_id: string
  target_profile_id: string
  body: string
  created_at: string
  hidden_at: string | null
}

type EndorsementSheetRow = EndorsementRow & {
  endorser_handle: string
  endorser_display_name: string
  endorser_title: string | null
}

function toEndorsement(row: EndorsementRow): Endorsement {
  return {
    id: row.id,
    endorserProfileId: row.endorser_profile_id,
    targetProfileId: row.target_profile_id,
    body: row.body,
    createdAt: row.created_at,
    hiddenAt: row.hidden_at,
  }
}

function toSheet(row: EndorsementSheetRow): EndorsementOnSheet {
  return {
    id: row.id,
    body: row.body,
    createdAt: row.created_at,
    endorserProfileId: row.endorser_profile_id,
    endorserHandle: row.endorser_handle,
    endorserDisplayName: row.endorser_display_name,
    endorserTitle: row.endorser_title,
  }
}

const SELECT_SHEET = `
  SELECT e.*, p.handle AS endorser_handle,
         p.display_name AS endorser_display_name, p.title AS endorser_title
    FROM endorsement e
    JOIN profile p ON p.id = e.endorser_profile_id`

/** Visible endorsements for one sheet, newest first. */
export async function listEndorsementsForTarget(
  db: D1Database,
  targetProfileId: string,
  limit = 24,
): Promise<EndorsementOnSheet[]> {
  const { results } = await db
    .prepare(
      `${SELECT_SHEET}
        WHERE e.target_profile_id = ? AND e.hidden_at IS NULL
        ORDER BY e.created_at DESC, e.id DESC
        LIMIT ?`,
    )
    .bind(targetProfileId, limit)
    .all<EndorsementSheetRow>()

  return results.map(toSheet)
}

/** The permission check's read: both ends, so a handler can say who may act. */
export async function findEndorsementById(
  db: D1Database,
  id: string,
): Promise<Endorsement | null> {
  const row = await db
    .prepare('SELECT * FROM endorsement WHERE id = ?')
    .bind(id)
    .first<EndorsementRow>()
  return row ? toEndorsement(row) : null
}

export type InsertEndorsementInput = {
  endorserProfileId: string
  targetProfileId: string
  body: string
}

export type InsertEndorsementResult =
  | { ok: true; endorsement: EndorsementOnSheet }
  | { ok: false; reason: 'ALREADY_EXISTS' }

export async function insertEndorsement(
  db: D1Database,
  input: InsertEndorsementInput,
  now = new Date().toISOString(),
): Promise<InsertEndorsementResult> {
  const id = crypto.randomUUID()

  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO endorsement (
             id, endorser_profile_id, target_profile_id, body, created_at
           ) VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(id, input.endorserProfileId, input.targetProfileId, input.body, now),
      db
        .prepare('UPDATE profile SET rev = rev + 1, updated_at = ? WHERE id = ?')
        .bind(now, input.targetProfileId),
    ])
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: 'ALREADY_EXISTS' }
    throw error
  }

  const row = await db
    .prepare(`${SELECT_SHEET} WHERE e.id = ?`)
    .bind(id)
    .first<EndorsementSheetRow>()

  // The insert just committed, so a missing row is a bug, not a state.
  return { ok: true, endorsement: toSheet(row!) }
}

/**
 * The endorser taking their own words back. `WHERE endorser_profile_id` is the
 * ownership check, not just a filter: a target cannot delete an endorsement
 * through this path (they hide it instead), and neither can anyone else.
 */
export async function deleteEndorsementByEndorser(
  db: D1Database,
  id: string,
  endorserProfileId: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  const [bumped] = await db.batch([
    db
      .prepare(
        `UPDATE profile
            SET rev = rev + 1, updated_at = ?
          WHERE id = (
            SELECT target_profile_id FROM endorsement
             WHERE id = ? AND endorser_profile_id = ?
          )`,
      )
      .bind(now, id, endorserProfileId),
    db
      .prepare('DELETE FROM endorsement WHERE id = ? AND endorser_profile_id = ?')
      .bind(id, endorserProfileId),
  ])

  return (bumped.meta.changes ?? 0) > 0
}

/**
 * The target's decision. Hides or restores a row they did not write; the row
 * and its uniqueness survive either way, so the same endorsement cannot be
 * re-posted around a hide.
 */
export async function setEndorsementHidden(
  db: D1Database,
  id: string,
  targetProfileId: string,
  hidden: boolean,
  now = new Date().toISOString(),
): Promise<boolean> {
  const hiddenAt = hidden ? now : null

  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE endorsement SET hidden_at = ?
          WHERE id = ? AND target_profile_id = ? AND hidden_at IS NOT ?`,
      )
      .bind(hiddenAt, id, targetProfileId, hiddenAt),
    db
      .prepare(
        `UPDATE profile SET rev = rev + 1, updated_at = ?
          WHERE id = ? AND EXISTS (
            SELECT 1 FROM endorsement
             WHERE id = ? AND target_profile_id = ? AND hidden_at IS ?
          )`,
      )
      .bind(now, targetProfileId, id, targetProfileId, hiddenAt),
  ])

  return (updated.meta.changes ?? 0) > 0
}
