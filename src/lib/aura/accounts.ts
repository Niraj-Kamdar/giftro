/**
 * The shape the API hands the settings page, and the sheet reads for its base.
 *
 * Everything here is derived from a stored row. `score` is recomputed from the
 * raw signals on every call -- the column of the same name in the database is
 * diagnostics, never this number -- so a client can never supply or edit Aura.
 */

import type { LinkedAccount, LinkedAccountProvider } from '../db/aura'
import { challengeFromSignals, parseGitHubSignals, type GitHubSignals } from './github'
import { baseAuraFromAccounts, githubBaseScore } from './score'

export const AURA_PROVIDERS = ['GITHUB', 'X'] as const satisfies readonly LinkedAccountProvider[]

export type AuraProvider = (typeof AURA_PROVIDERS)[number]

export function isAuraProvider(value: string): value is AuraProvider {
  return (AURA_PROVIDERS as readonly string[]).includes(value)
}

/** One linked account as its owner sees it. Never includes another wallet's data. */
export type AuraAccountView = {
  provider: AuraProvider
  username: string
  verified: boolean
  /** Derived from `signals`; 0 while a challenge is pending. */
  score: number
  /** The phrase to put in the GitHub bio while unverified. */
  challenge: string | null
  /** Whether this provider can currently be verified at all. */
  supported: boolean
  linkedAt: string
  refreshedAt: string | null
  signals: GitHubSignals | null
}

/**
 * Why a refresh could not move an account. Kept per account rather than as one
 * request-level error: a refresh can touch several accounts and one GitHub
 * outage should not hide that the other one worked.
 */
export type AuraRefreshError = {
  provider: AuraProvider
  reason:
    | 'INVALID_USERNAME'
    | 'NOT_FOUND'
    | 'RATE_LIMITED'
    | 'UNAVAILABLE'
    | 'BIO_MISMATCH'
    | 'ALREADY_LINKED'
    | 'UNSUPPORTED'
  /** Only for RATE_LIMITED: seconds GitHub asked us to wait. */
  retryAfterSeconds?: number
}

export type AuraState = {
  accounts: AuraAccountView[]
  /** Sum of verified GitHub base scores. The only number the sheet uses. */
  baseAura: number
  errors: AuraRefreshError[]
}

export function toAuraAccountView(account: LinkedAccount, now = Date.now()): AuraAccountView {
  const supported = account.provider === 'GITHUB'
  const signals = supported ? parseGitHubSignals(account.signals) : null

  return {
    provider: account.provider,
    username: account.username,
    verified: account.verified,
    score: account.verified && signals ? githubBaseScore(signals, now).total : 0,
    challenge: account.verified ? null : challengeFromSignals(account.signals),
    supported,
    linkedAt: account.linkedAt,
    refreshedAt: account.refreshedAt,
    signals,
  }
}

export function toAuraState(
  accounts: readonly LinkedAccount[],
  errors: AuraRefreshError[] = [],
  now = Date.now(),
): AuraState {
  return {
    accounts: accounts.map((account) => toAuraAccountView(account, now)),
    baseAura: baseAuraFromAccounts(accounts, now),
    errors,
  }
}
