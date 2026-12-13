/**
 * F-034: invite waves, their codes, and the redemption that ties a code to the
 * profile it created.
 *
 * Uses are COUNTed from `invite_redemption` rather than kept in a counter, so
 * deleting a profile returns its seat and no row can claim a use that is not
 * backed by a redemption. The capacity trigger in migration 0021 is what makes
 * that count safe under two simultaneous redemptions.
 */

import {
  isUniqueViolation,
  insertProfileStatement,
  toProfile,
  type ProfileRow,
} from './profile'
import type { ProfileCreate } from '../validation/profile'

export type InviteWave = {
  id: string
  name: string
  /** Signing up needs a code from this wave. */
  gated: boolean
  createdBy: string | null
  createdAt: string
  archivedAt: string | null
}

export type InviteCode = {
  id: string
  waveId: string
  label: string | null
  maxUses: number
  uses: number
  expiresAt: string | null
  createdAt: string
  createdBy: string | null
  revokedAt: string | null
}

type WaveRow = {
  id: string
  name: string
  gated: number
  created_by: string | null
  created_at: string
  archived_at: string | null
}

type CodeRow = {
  id: string
  wave_id: string
  label: string | null
  max_uses: number
  uses: number
  expires_at: string | null
  created_at: string
  created_by: string | null
  revoked_at: string | null
}

function toWave(row: WaveRow): InviteWave {
  return {
    id: row.id,
    name: row.name,
    gated: row.gated === 1,
    createdBy: row.created_by,
    createdAt: row.created_at,
    archivedAt: row.archived_at,
  }
}

function toCode(row: CodeRow): InviteCode {
  return {
    id: row.id,
    waveId: row.wave_id,
    label: row.label,
    maxUses: row.max_uses,
    uses: row.uses,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    createdBy: row.created_by,
    revokedAt: row.revoked_at,
  }
}

/**
 * Whether signing up is gated at all. Any live gated wave turns it on; with
 * none, onboarding stays open and a code is optional. This is a database
 * fact rather than a deploy-time flag, so turning a beta on or off is an
 * admin write.
 */
export async function inviteRequired(db: D1Database): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 FROM invite_wave WHERE gated = 1 AND archived_at IS NULL LIMIT 1')
    .first()
  return row !== null
}

/** A code that is live, unexpired and has a seat left. `null` otherwise. */
export async function findUsableInviteByHash(
  db: D1Database,
  codeHash: string,
  now = new Date().toISOString(),
): Promise<{ id: string; waveId: string } | null> {
  const row = await db
    .prepare(
      `SELECT c.id, c.wave_id
         FROM invite_code c
        WHERE c.code_hash = ?
          AND c.revoked_at IS NULL
          AND (c.expires_at IS NULL OR c.expires_at > ?)
          AND (SELECT COUNT(*) FROM invite_redemption r WHERE r.code_id = c.id) < c.max_uses`,
    )
    .bind(codeHash, now)
    .first<{ id: string; wave_id: string }>()

  return row ? { id: row.id, waveId: row.wave_id } : null
}

export async function insertInviteWave(
  db: D1Database,
  input: { name: string; gated: boolean },
  actor: string | null,
  now = new Date().toISOString(),
): Promise<InviteWave> {
  const row = await db
    .prepare(
      `INSERT INTO invite_wave (id, name, gated, created_at, created_by)
       VALUES (?, ?, ?, ?, ?)
       RETURNING *`,
    )
    .bind(crypto.randomUUID(), input.name, input.gated ? 1 : 0, now, actor)
    .first<WaveRow>()

  return toWave(row!)
}

export async function insertInviteCode(
  db: D1Database,
  input: {
    waveId: string
    codeHash: string
    label: string | null
    maxUses: number
    expiresAt: string | null
  },
  actor: string | null,
  now = new Date().toISOString(),
): Promise<InviteCode> {
  const row = await db
    .prepare(
      `INSERT INTO invite_code
         (id, wave_id, code_hash, label, max_uses, expires_at, created_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING *`,
    )
    .bind(
      crypto.randomUUID(),
      input.waveId,
      input.codeHash,
      input.label,
      input.maxUses,
      input.expiresAt,
      now,
      actor,
    )
    .first<CodeRow>()

  // Fresh row, no redemptions yet.
  return toCode({ ...row!, uses: 0 })
}

export async function findInviteWaveById(
  db: D1Database,
  id: string,
): Promise<InviteWave | null> {
  const row = await db.prepare('SELECT * FROM invite_wave WHERE id = ?').bind(id).first<WaveRow>()
  return row ? toWave(row) : null
}

/** Every wave, newest first, with its codes and their use counts. */
export async function listInviteWaves(
  db: D1Database,
): Promise<(InviteWave & { codes: InviteCode[] })[]> {
  const [{ results: waves }, { results: codes }] = await Promise.all([
    db.prepare('SELECT * FROM invite_wave ORDER BY created_at DESC').all<WaveRow>(),
    db
      .prepare(
        `SELECT c.*,
                (SELECT COUNT(*) FROM invite_redemption r WHERE r.code_id = c.id) AS uses
           FROM invite_code c
          ORDER BY c.created_at DESC`,
      )
      .all<CodeRow>(),
  ])

  return waves.map((row) => ({
    ...toWave(row),
    codes: codes.filter((code) => code.wave_id === row.id).map(toCode),
  }))
}

/** `false` when it was already revoked or never existed. */
export async function revokeInviteCode(
  db: D1Database,
  id: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  const result = await db
    .prepare('UPDATE invite_code SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
    .bind(now, id)
    .run()

  return (result.meta.changes ?? 0) > 0
}

export type CreateWithInviteResult =
  | { ok: true; profile: ReturnType<typeof toProfile> }
  | { ok: false; reason: 'HANDLE_TAKEN' | 'WALLET_TAKEN' | 'INVITE_INVALID' | 'INVITE_EXHAUSTED' }

/**
 * Creates a profile and burns one seat of `codeId` in one transaction.
 *
 * The redemption insert comes second because it references the profile, and
 * the whole batch rolls back if either half fails -- so a handle collision does
 * not burn a code, and an exhausted code does not leave a profile behind.
 */
export async function insertProfileWithInvite(
  db: D1Database,
  input: ProfileCreate,
  ownerId: string,
  codeId: string,
  now = new Date().toISOString(),
): Promise<CreateWithInviteResult> {
  const profileId = crypto.randomUUID()

  try {
    const [inserted] = await db.batch<ProfileRow>([
      insertProfileStatement(db, input, profileId, now, ownerId),
      db
        .prepare('INSERT INTO invite_redemption (code_id, profile_id, redeemed_at) VALUES (?, ?, ?)')
        .bind(codeId, profileId, now),
    ])

    return { ok: true, profile: toProfile(inserted.results[0]) }
  } catch (error) {
    const message = String((error as Error)?.message ?? '')
    if (isUniqueViolation(error) || /handle is an alias/i.test(message)) {
      return { ok: false, reason: 'HANDLE_TAKEN' }
    }
    if (/wallet is linked to another profile/i.test(message)) {
      return { ok: false, reason: 'WALLET_TAKEN' }
    }
    if (/invite code is exhausted/i.test(message)) return { ok: false, reason: 'INVITE_EXHAUSTED' }
    if (/invite code is not usable/i.test(message)) return { ok: false, reason: 'INVITE_INVALID' }
    throw error
  }
}
