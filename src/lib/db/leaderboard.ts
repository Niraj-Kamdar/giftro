/**
 * The public leaderboard (F-044).
 *
 * Per `docs/aura-design.md`, only **minted** profiles are rankable: a mint is a
 * real commitment (a soulbound asset on Solana), and the board doubles as the
 * incentive to make one. A free profile is still a sheet; it just is not on the
 * board.
 *
 * Nothing here stores a score. Ranking reads `currentAuraByProfile`, the same
 * derivation the vouch engine and the sheet use, so the board cannot drift
 * from what a profile's page says. The per-source split is read only for the
 * visible page, because that is all the board shows.
 */

import { baseAuraFromAccounts } from '../aura/score'
import { currentAuraByProfile } from '../aura/vouchStore'
import { levelForAura, QUEST_XP } from '../sheet/view'
import { badgeAura, type BadgeKind } from '../validation/badge'
import type { ProfileKind } from '../validation/profile'

export const LEADERBOARD_PAGE_SIZE = 20

/** The four things an Aura total is made of, for the row's detail line. */
export type AuraSourceBreakdown = {
  base: number
  quests: number
  badges: number
  vouches: number
}

export type LeaderboardEntry = {
  /** Competition rank: equal Aura shares a rank, and the next one skips. */
  rank: number
  id: string
  handle: string
  displayName: string
  kind: ProfileKind
  /** The portrait seed; the page hashes the handle when this is null. */
  seed: number | null
  aura: number
  level: number
  sources: AuraSourceBreakdown
}

export type LeaderboardPage = {
  entries: LeaderboardEntry[]
  total: number
  page: number
  pageSize: number
  totalPages: number
  hasPrev: boolean
  hasNext: boolean
}

type LeaderboardRow = {
  id: string
  handle: string
  display_name: string
  kind: ProfileKind
  seed: number | null
}

function parseSignals(raw: string | null): unknown {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/**
 * The source split for one page of rows.
 *
 * Every piece is derived with the same pure function the sheet uses --
 * `QUEST_XP`, `badgeAura`, `baseAuraFromAccounts` -- so a rate change moves
 * the board and the sheet together. The sum can differ from the entry's total
 * only when the vouch component went negative enough to hit the zero wall; the
 * total stays authoritative and the split stays honest about why.
 */
async function sourcesForProfiles(
  db: D1Database,
  ids: readonly string[],
): Promise<Map<string, AuraSourceBreakdown>> {
  const sources = new Map<string, AuraSourceBreakdown>(
    ids.map((id) => [id, { base: 0, quests: 0, badges: 0, vouches: 0 }]),
  )
  if (ids.length === 0) return sources

  const placeholders = ids.map(() => '?').join(', ')

  const [quests, badges, accounts, ledger] = await Promise.all([
    db
      .prepare(
        `SELECT profile_id, type, COUNT(*) AS n FROM quest
          WHERE profile_id IN (${placeholders})
          GROUP BY profile_id, type`,
      )
      .bind(...ids)
      .all<{ profile_id: string; type: keyof typeof QUEST_XP; n: number }>(),
    db
      .prepare(
        `SELECT b.recipient_profile_id AS profile_id, t.kind FROM badge b
           JOIN badge_template t ON t.id = b.template_id
          WHERE b.status = 'CLAIMED' AND b.recipient_profile_id IN (${placeholders})`,
      )
      .bind(...ids)
      .all<{ profile_id: string; kind: BadgeKind }>(),
    db
      .prepare(
        `SELECT profile_id, provider, verified, signals FROM linked_account
          WHERE profile_id IN (${placeholders})`,
      )
      .bind(...ids)
      .all<{ profile_id: string; provider: string; verified: number; signals: string | null }>(),
    db
      .prepare(
        `SELECT profile_id, COALESCE(SUM(delta), 0) AS aura FROM aura_ledger
          WHERE profile_id IN (${placeholders}) GROUP BY profile_id`,
      )
      .bind(...ids)
      .all<{ profile_id: string; aura: number }>(),
  ])

  for (const row of quests.results) {
    const entry = sources.get(row.profile_id)
    if (entry) entry.quests += (QUEST_XP[row.type] ?? 0) * row.n
  }

  for (const row of badges.results) {
    const entry = sources.get(row.profile_id)
    if (entry) entry.badges += badgeAura(row.kind)
  }

  const accountsByProfile = new Map<
    string,
    { provider: string; verified: boolean; signals: unknown }[]
  >()
  for (const row of accounts.results) {
    const list = accountsByProfile.get(row.profile_id) ?? []
    list.push({ provider: row.provider, verified: row.verified === 1, signals: parseSignals(row.signals) })
    accountsByProfile.set(row.profile_id, list)
  }
  for (const [profileId, list] of accountsByProfile) {
    const entry = sources.get(profileId)
    if (entry) entry.base = baseAuraFromAccounts(list)
  }

  for (const row of ledger.results) {
    const entry = sources.get(row.profile_id)
    if (entry) entry.vouches = row.aura
  }

  return sources
}

/**
 * One page of the board, with ranks computed over the whole set.
 *
 * Rank is competition style (1, 2, 2, 4): equal Aura is equal standing, and a
 * tie must not be broken by something invisible like row order. Handles break
 * the tie for *ordering* only, so the same two profiles always appear in the
 * same order without one of them being told it is second.
 */
export async function listLeaderboardPage(
  db: D1Database,
  { page = 1, pageSize = LEADERBOARD_PAGE_SIZE }: { page?: number; pageSize?: number } = {},
): Promise<LeaderboardPage> {
  const size = Math.min(100, Math.max(1, Math.trunc(pageSize) || LEADERBOARD_PAGE_SIZE))

  const [{ results: minted }, auraByProfile] = await Promise.all([
    db
      .prepare(
        `SELECT id, handle, display_name, kind, seed FROM profile
          WHERE mint_asset IS NOT NULL
          ORDER BY handle`,
      )
      .all<LeaderboardRow>(),
    currentAuraByProfile(db),
  ])

  const ranked = minted
    .map((row) => ({ row, aura: Math.max(0, auraByProfile.get(row.id)?.aura ?? 0) }))
    .sort((a, b) => b.aura - a.aura || a.row.handle.localeCompare(b.row.handle))

  let rank = 0
  let previousAura: number | null = null
  const withRanks = ranked.map((entry, index) => {
    if (previousAura === null || entry.aura !== previousAura) rank = index + 1
    previousAura = entry.aura
    return { ...entry, rank }
  })

  const total = withRanks.length
  const totalPages = Math.max(1, Math.ceil(total / size))
  const current = Math.min(Math.max(1, Math.trunc(page) || 1), totalPages)
  const visible = withRanks.slice((current - 1) * size, current * size)
  const sources = await sourcesForProfiles(
    db,
    visible.map((entry) => entry.row.id),
  )

  return {
    entries: visible.map((entry) => ({
      rank: entry.rank,
      id: entry.row.id,
      handle: entry.row.handle,
      displayName: entry.row.display_name,
      kind: entry.row.kind,
      seed: entry.row.seed,
      aura: entry.aura,
      level: levelForAura(entry.aura),
      sources: sources.get(entry.row.id) ?? { base: 0, quests: 0, badges: 0, vouches: 0 },
    })),
    total,
    page: current,
    pageSize: size,
    totalPages,
    hasPrev: current > 1,
    hasNext: current < totalPages,
  }
}
