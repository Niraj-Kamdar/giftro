/**
 * Base Aura: what a linked account is worth, derived from raw signals.
 *
 * The shape is deliberately the same as quest XP: a flat rate per unit, a cap
 * per signal, and a total you can work out in your head. No multipliers, no
 * diminishing curves, no per-repo weighting -- a formula nobody can explain is
 * a formula nobody can trust, and this number is meant to be trusted.
 *
 * The rates are calibrated so the four GitHub signals together top out at
 * 1000, roughly two levels: an established open-source account is worth a
 * couple of projects, not a career. Everything here is a pure function of the
 * stored signals and a clock, which is what lets the tests pin exact numbers.
 */

import { parseGitHubSignals, type GitHubSignals } from './github'

export type GitHubSignalKey = 'AGE' | 'FOLLOWERS' | 'REPOS' | 'STARS'

export type GitHubSignalWeight = {
  /** Points per whole unit (a year, a follower, a repo, a star). */
  per: number
  /** Most this signal can ever contribute. */
  cap: number
  label: string
  /** What one unit is, for the methodology page and the UI. */
  unit: string
}

/**
 * Four signals, one table. Editing a number here changes every profile's base
 * Aura at read time -- no migration, no backfill -- which is the whole point
 * of storing signals rather than a score.
 */
export const GITHUB_SIGNAL_WEIGHTS: Record<GitHubSignalKey, GitHubSignalWeight> = {
  AGE: { per: 100, cap: 300, label: 'ACCOUNT AGE', unit: 'year' },
  FOLLOWERS: { per: 5, cap: 200, label: 'FOLLOWERS', unit: 'follower' },
  REPOS: { per: 10, cap: 200, label: 'PUBLIC REPOS', unit: 'repo' },
  STARS: { per: 2, cap: 300, label: 'STARS', unit: 'star' },
}

/** Sum of the per-signal caps. Stated once so a changed cap cannot drift from it. */
export const GITHUB_SCORE_CAP = 1000

export type ScorePart = {
  key: GitHubSignalKey
  label: string
  /** The measured quantity, clamped at zero. */
  raw: number
  points: number
  cap: number
}

export type GitHubBaseScore = {
  total: number
  parts: ScorePart[]
}

/**
 * Whole calendar years since the account was created, floored.
 *
 * Calendar fields rather than `(now - born) / 365.25 days`: the average year
 * is longer than six actual years with one leap day in them, so the arithmetic
 * version reports 5 on a sixth anniversary. A missing or malformed date is
 * zero years rather than a thrown error: an old row should render, not break
 * the sheet.
 */
export function accountAgeYears(createdAt: string | null, now = Date.now()): number {
  if (!createdAt) return 0
  const born = Date.parse(createdAt)
  if (!Number.isFinite(born) || born >= now) return 0

  const from = new Date(born)
  const to = new Date(now)
  let years = to.getUTCFullYear() - from.getUTCFullYear()

  const monthDelta = to.getUTCMonth() - from.getUTCMonth()
  if (monthDelta < 0 || (monthDelta === 0 && to.getUTCDate() < from.getUTCDate())) {
    years -= 1
  }

  return Math.max(0, years)
}

function signalPoints(raw: number, weight: GitHubSignalWeight): number {
  const units = Math.max(0, Math.floor(raw))
  return Math.min(weight.cap, units * weight.per)
}

/**
 * The GitHub half of base Aura. `stars: null` (the repos call failed) scores
 * as zero stars but stays distinguishable in the raw signals.
 */
export function githubBaseScore(signals: GitHubSignals, now = Date.now()): GitHubBaseScore {
  const raw: Record<GitHubSignalKey, number> = {
    AGE: accountAgeYears(signals.accountCreatedAt, now),
    FOLLOWERS: signals.followers,
    REPOS: signals.publicRepos,
    STARS: signals.stars ?? 0,
  }

  const parts = (Object.keys(GITHUB_SIGNAL_WEIGHTS) as GitHubSignalKey[]).map((key) => {
    const weight = GITHUB_SIGNAL_WEIGHTS[key]
    return {
      key,
      label: weight.label,
      raw: raw[key],
      points: signalPoints(raw[key], weight),
      cap: weight.cap,
    }
  })

  return {
    total: Math.min(
      GITHUB_SCORE_CAP,
      parts.reduce((sum, part) => sum + part.points, 0),
    ),
    parts,
  }
}

/**
 * What a profile's linked accounts are worth together.
 *
 * Structural input rather than the D1 row type so the sheet, the API and tests
 * all call the same function with whatever they happen to hold. Unverified
 * rows are skipped: a challenge nobody completed is not a claim.
 */
export type BaseAuraAccount = {
  provider: string
  verified: boolean
  signals: unknown
}

export function baseAuraFromAccounts(
  accounts: readonly BaseAuraAccount[],
  now = Date.now(),
): number {
  return accounts.reduce((sum, account) => {
    if (!account.verified || account.provider !== 'GITHUB') return sum
    const signals = parseGitHubSignals(account.signals)
    return sum + (signals ? githubBaseScore(signals, now).total : 0)
  }, 0)
}

/* ── The breakdown the sheet and the methodology page describe ─────────── */

export type AuraSourceKey = 'BASE' | 'QUESTS' | 'BADGES' | 'VOUCHES'

export type AuraSource = {
  key: AuraSourceKey
  label: string
  /** `null` means the source exists in the design but is not live yet. */
  value: number | null
  live: boolean
  note: string
}

export type AuraBreakdown = {
  total: number
  sources: AuraSource[]
}

/**
 * One list of every source, so the sheet panel and the methodology page cannot
 * disagree about what counts. Vouches are the one source the caller may not
 * have loaded: this breakdown marks the row not-live by default, and
 * `AuraPanel` overrides it with the ledger sum when the sheet passes one.
 */
export function auraBreakdown(input: {
  baseAura?: number
  questAura?: number
  badgeAura?: number
}): AuraBreakdown {
  const base = Math.max(0, input.baseAura ?? 0)
  const quests = Math.max(0, input.questAura ?? 0)
  const badges = Math.max(0, input.badgeAura ?? 0)

  return {
    total: base + quests + badges,
    sources: [
      {
        key: 'BASE',
        label: 'LINKED ACCOUNTS',
        value: base,
        live: true,
        note: 'GitHub signals, verified through your bio',
      },
      {
        key: 'QUESTS',
        label: 'QUESTS',
        value: quests,
        live: true,
        note: 'PROJECT 500 · CONTENT 300',
      },
      {
        key: 'BADGES',
        label: 'BADGES',
        value: badges,
        live: true,
        note: 'AWARD 500 · MEMBERSHIP 250 · ATTENDANCE 100',
      },
      {
        key: 'VOUCHES',
        label: 'VOUCHES',
        value: null,
        live: false,
        note: 'not live yet',
      },
    ],
  }
}
