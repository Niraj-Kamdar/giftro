/**
 * F-022: wallets that act for a profile beyond the primary one.
 *
 * `profile.owner_id` stays the PRIMARY wallet -- it is what a profile is
 * created with, what `/api/auth/session` resolves first, and what every
 * existing ownership check already compares against. This module adds the
 * other wallets, so "who may edit this" becomes "the owner or anybody linked",
 * without a second source of truth for the primary.
 *
 * The one-wallet-one-profile rule spans two tables, so it is enforced by the
 * triggers in migration 0021 as well as here. A handler check alone loses a
 * race; the trigger cannot.
 */

import { findProfileById, isUniqueViolation, type Profile } from './profile'

export type LinkedWallet = {
  address: string
  label: string | null
  createdAt: string
}

export type WalletList = {
  /** `profile.owner_id`, or null for a profile nobody has claimed yet. */
  primary: string | null
  linked: LinkedWallet[]
}

type LinkedWalletRow = {
  profile_id: string
  address: string
  label: string | null
  created_at: string
}

function toLinkedWallet(row: LinkedWalletRow): LinkedWallet {
  return { address: row.address, label: row.label, createdAt: row.created_at }
}

/** The primary first, then linked wallets oldest-first. */
export async function listWallets(db: D1Database, profile: Profile): Promise<WalletList> {
  const { results } = await db
    .prepare('SELECT * FROM linked_wallet WHERE profile_id = ? ORDER BY created_at, address')
    .bind(profile.id)
    .all<LinkedWalletRow>()

  return { primary: profile.ownerId, linked: results.map(toLinkedWallet) }
}

/**
 * Is this wallet allowed to act for this profile? The primary is checked from
 * the profile row; everything else is one indexed read.
 */
export async function walletControlsProfile(
  db: D1Database,
  profile: Pick<Profile, 'id' | 'ownerId'>,
  address: string,
): Promise<boolean> {
  if (profile.ownerId === address) return true

  const row = await db
    .prepare('SELECT 1 FROM linked_wallet WHERE profile_id = ? AND address = ?')
    .bind(profile.id, address)
    .first()

  return row !== null
}

export type LinkWalletResult =
  | { ok: true; wallet: LinkedWallet }
  /** This profile already has that wallet, as its primary or a link. */
  | { ok: false; reason: 'ALREADY_LINKED' }
  /** Some *other* profile owns or linked it first. */
  | { ok: false; reason: 'WALLET_TAKEN' }

/**
 * Adds a wallet the caller has just proved control of (the proof is the
 * caller's job -- see `handleLinkWallet`; this only writes).
 */
export async function linkWallet(
  db: D1Database,
  profile: Profile,
  address: string,
  label: string | null,
  now = new Date().toISOString(),
): Promise<LinkWalletResult> {
  if (profile.ownerId === address) return { ok: false, reason: 'ALREADY_LINKED' }

  const existing = await db
    .prepare(
      `SELECT profile_id FROM linked_wallet WHERE address = ?
       UNION ALL
       SELECT id AS profile_id FROM profile WHERE owner_id = ?`,
    )
    .bind(address, address)
    .first<{ profile_id: string }>()

  if (existing) {
    return existing.profile_id === profile.id
      ? { ok: false, reason: 'ALREADY_LINKED' }
      : { ok: false, reason: 'WALLET_TAKEN' }
  }

  try {
    const row = await db
      .prepare(
        `INSERT INTO linked_wallet (profile_id, address, label, created_at)
         VALUES (?, ?, ?, ?)
         RETURNING *`,
      )
      .bind(profile.id, address, label, now)
      .first<LinkedWalletRow>()

    return { ok: true, wallet: toLinkedWallet(row!) }
  } catch (error) {
    // The triggers and the unique index are the race-proof half: a wallet that
    // landed between the read above and this insert aborts here.
    if (isUniqueViolation(error) || /wallet (already owns|is linked)/i.test(String(error))) {
      return { ok: false, reason: 'WALLET_TAKEN' }
    }
    throw error
  }
}

/** `false` when the row did not exist (or was the primary, which never lives here). */
export async function unlinkWallet(
  db: D1Database,
  profileId: string,
  address: string,
): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM linked_wallet WHERE profile_id = ? AND address = ?')
    .bind(profileId, address)
    .run()

  return (result.meta.changes ?? 0) > 0
}

export type SetPrimaryResult =
  | { ok: true; profile: Profile }
  | { ok: false; reason: 'NOT_LINKED' | 'NO_PRIMARY' }

/**
 * Makes a linked wallet the primary, demoting the old primary to a link.
 *
 * One `batch`, so the two halves cannot disagree: delete the target link,
 * move `owner_id`, insert the old owner as a link. That order is what the
 * migration's triggers require -- inserting first would look like a wallet
 * owning two profiles for the length of one statement.
 */
export async function setPrimaryWallet(
  db: D1Database,
  profile: Profile,
  address: string,
  now = new Date().toISOString(),
): Promise<SetPrimaryResult> {
  if (profile.ownerId === address) return { ok: true, profile }
  if (profile.ownerId === null) return { ok: false, reason: 'NO_PRIMARY' }

  const linked = await db
    .prepare('SELECT 1 FROM linked_wallet WHERE profile_id = ? AND address = ?')
    .bind(profile.id, address)
    .first()
  if (!linked) return { ok: false, reason: 'NOT_LINKED' }

  const previous = profile.ownerId
  const [, updated] = await db.batch<never>([
    db
      .prepare('DELETE FROM linked_wallet WHERE profile_id = ? AND address = ?')
      .bind(profile.id, address),
    db
      .prepare(
        `UPDATE profile
            SET owner_id = ?, rev = rev + 1, updated_at = ?
          WHERE id = ? AND owner_id = ?`,
      )
      .bind(address, now, profile.id, previous),
    db
      .prepare(
        `INSERT INTO linked_wallet (profile_id, address, label, created_at)
         VALUES (?, ?, NULL, ?)`,
      )
      .bind(profile.id, previous, now),
  ])

  // The guarded UPDATE is the authority. If another swap won between the read
  // and this batch, re-read rather than report a state we did not write.
  const current = await findProfileById(db, profile.id)
  if (!current || (updated.meta.changes ?? 0) === 0) {
    return current && current.ownerId === address
      ? { ok: true, profile: current }
      : { ok: false, reason: 'NOT_LINKED' }
  }

  return { ok: true, profile: current }
}

/**
 * Every wallet that controls a profile, primary first. Used when a destructive
 * action has to revoke *all* of them, not just the one that asked.
 */
export async function listControllingWallets(
  db: D1Database,
  profile: Profile,
): Promise<string[]> {
  const { results } = await db
    .prepare('SELECT address FROM linked_wallet WHERE profile_id = ? ORDER BY created_at')
    .bind(profile.id)
    .all<{ address: string }>()

  return [...(profile.ownerId ? [profile.ownerId] : []), ...results.map((row) => row.address)]
}
