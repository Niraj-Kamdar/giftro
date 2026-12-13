/**
 * F-107: premium theme ownership.
 *
 * Cosmetic only. Owning a theme changes how a sheet looks; it never changes
 * Aura, level, rank, search order or what a badge claims. The purchase record
 * is the same honest shape the Aura purchases use: creating one means
 * PENDING_PAYMENT, and only a verified payment (not wired here) can make it
 * OWNED. Nothing in this module ever grants ownership for free.
 *
 * The schema has the last word: the triggers in 0026 refuse to save a premium
 * theme into `profile.appearance` without an OWNED row, so the picker is a
 * convenience, not the gate.
 */

import {
  isPremiumTheme,
  SHEET_THEMES,
  themePriceCents,
  type ThemeId,
} from '../sheet/appearance'

export type ThemeOwnershipStatus =
  | 'PENDING_PAYMENT'
  | 'OWNED'
  | 'CANCELLED'
  | 'EXPIRED'

export type ThemeOwnership = {
  themeId: string
  status: ThemeOwnershipStatus
  priceCents: number
  createdAt: string
  updatedAt: string
  paidAt: string | null
}

type ThemeOwnershipRow = {
  theme_id: string
  status: ThemeOwnershipStatus
  price_cents: number
  created_at: string
  updated_at: string
  paid_at: string | null
}

const toOwnership = (row: ThemeOwnershipRow): ThemeOwnership => ({
  themeId: row.theme_id,
  status: row.status,
  priceCents: row.price_cents,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  paidAt: row.paid_at,
})

export async function listThemeOwnership(
  db: D1Database,
  profileId: string,
): Promise<ThemeOwnership[]> {
  const { results } = await db
    .prepare(
      `SELECT theme_id, status, price_cents, created_at, updated_at, paid_at
         FROM theme_ownership WHERE profile_id = ? ORDER BY created_at`,
    )
    .bind(profileId)
    .all<ThemeOwnershipRow>()
  return results.map(toOwnership)
}

export async function findThemeOwnership(
  db: D1Database,
  profileId: string,
  themeId: string,
): Promise<ThemeOwnership | null> {
  const row = await db
    .prepare(
      `SELECT theme_id, status, price_cents, created_at, updated_at, paid_at
         FROM theme_ownership WHERE profile_id = ? AND theme_id = ?`,
    )
    .bind(profileId, themeId)
    .first<ThemeOwnershipRow>()
  return row ? toOwnership(row) : null
}

/**
 * Creates the PENDING_PAYMENT record for a premium theme, or returns the one
 * that already exists. Never downgrades OWNED, never resurrects a PAID row
 * into a new pending one; a cancelled/expired attempt may be retried.
 */
export async function createPendingThemePurchase(
  db: D1Database,
  input: { profileId: string; themeId: ThemeId; now: string },
): Promise<ThemeOwnership> {
  const priceCents = themePriceCents(input.themeId) ?? 0

  await db
    .prepare(
      `INSERT INTO theme_ownership
         (profile_id, theme_id, status, price_cents, created_at, updated_at, paid_at)
       VALUES (?, ?, 'PENDING_PAYMENT', ?, ?, ?, NULL)
       ON CONFLICT(profile_id, theme_id) DO UPDATE SET
         status = CASE
                    WHEN theme_ownership.status IN ('CANCELLED', 'EXPIRED')
                    THEN 'PENDING_PAYMENT'
                    ELSE theme_ownership.status
                  END,
         price_cents = excluded.price_cents,
         updated_at = excluded.updated_at`,
    )
    .bind(input.profileId, input.themeId, priceCents, input.now, input.now)
    .run()

  const ownership = await findThemeOwnership(db, input.profileId, input.themeId)
  if (!ownership) throw new Error('theme purchase vanished after insert')
  return ownership
}

export type ThemeStatus = 'FREE' | 'LOCKED' | ThemeOwnershipStatus

export type ThemeOption = {
  id: ThemeId
  label: string
  blurb: string
  premium: boolean
  priceCents: number | null
  status: ThemeStatus
}

/**
 * The picker's whole model: every theme, always, with a status. A theme is
 * never removed from the list -- somebody who owns one must keep seeing it,
 * and somebody who does not sees it locked rather than silently absent (which
 * would make the paid set unadvertised and the free set confusing).
 */
export function themeOptions(ownership: readonly ThemeOwnership[]): ThemeOption[] {
  const byId = new Map(ownership.map((entry) => [entry.themeId, entry]))

  return SHEET_THEMES.map((theme) => {
    const premium = isPremiumTheme(theme.id)
    const record = byId.get(theme.id)
    return {
      id: theme.id,
      label: theme.label,
      blurb: theme.blurb,
      premium,
      priceCents: premium ? themePriceCents(theme.id) : null,
      status: !premium ? 'FREE' : (record?.status ?? 'LOCKED'),
    }
  })
}

/** Whether a stored appearance theme may be used at all. */
export function canUseTheme(themeId: string, ownership: readonly ThemeOwnership[]): boolean {
  if (!isPremiumTheme(themeId)) return true
  return ownership.some((entry) => entry.themeId === themeId && entry.status === 'OWNED')
}
