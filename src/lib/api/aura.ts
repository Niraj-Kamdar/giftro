/**
 * Aura account endpoints: link, refresh, unlink, read.
 *
 * Every handler resolves the profile from the SESSION WALLET, never from a
 * handle or id in the request. That is the ownership gate: a caller can only
 * ever touch the profile their cookie proves they own, and there is no path
 * parameter to get wrong.
 *
 * Nothing here trusts a client-supplied score. Link stores a challenge,
 * refresh stores what GitHub returned, and every number in the response is
 * derived from those raw signals by `lib/aura`.
 */

import { resolveAuthenticatedWallet } from '../auth/ownership'
import type { SessionConfig } from '../auth/session'
import type { Profile } from '../db/profile'
import { findProfileByOwnerId } from '../db/profile'
import {
  deleteLinkedAccount,
  findLinkedAccount,
  listLinkedAccountsByProfileId,
  upsertLinkedAccount,
  type LinkedAccount,
} from '../db/aura'
import {
  AURA_PROVIDERS,
  isAuraProvider,
  toAuraState,
  type AuraProvider,
  type AuraRefreshError,
} from '../aura/accounts'
import {
  bioContainsChallenge,
  challengeFromSignals,
  fetchGitHubSignals,
  newChallengeToken,
  type FetchLike,
} from '../aura/github'
import { githubBaseScore } from '../aura/score'
import { normalizeGitHubUsername } from '../onboarding/github'
import { FieldReader } from '../validation/field'
import { apiError, invalidBody, json, notFound, readJsonBody, runWrite } from './http'

type OwnerContext = { ok: true; profile: Profile } | { ok: false; response: Response }

/**
 * The one gate. `findProfileByOwnerId` is keyed by the wallet the session
 * proved, so ownership is a property of the query rather than a comparison
 * somebody could forget to make.
 */
async function requireOwnerProfile(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<OwnerContext> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth

  const profile = await findProfileByOwnerId(db, auth.wallet.walletAddress)
  if (!profile) return { ok: false, response: notFound('profile') }

  return { ok: true, profile }
}

async function readAccounts(db: D1Database, profileId: string): Promise<LinkedAccount[]> {
  return listLinkedAccountsByProfileId(db, profileId)
}

/* ── Read ──────────────────────────────────────────────────────────────── */

export async function handleListAuraAccounts(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const owner = await requireOwnerProfile(db, request, config)
  if (!owner.ok) return owner.response

  return json(toAuraState(await readAccounts(db, owner.profile.id)))
}

/* ── Link ──────────────────────────────────────────────────────────────── */

/**
 * Starts a GitHub link: stores a fresh challenge and returns it.
 *
 * No GitHub call happens here on purpose -- the user has to put the token in
 * their bio first, so fetching now would only spend rate limit to learn
 * nothing. The refresh endpoint does the checking.
 *
 * X is a documented stub. There is no trustworthy public data source for it
 * yet, so the endpoint refuses rather than inventing a score.
 */
export async function handleLinkAura(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const owner = await requireOwnerProfile(db, request, config)
  if (!owner.ok) return owner.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const reader = new FieldReader(body.body)
  const provider = reader.enum('provider', AURA_PROVIDERS)
  const rawUsername = reader.text('username', 64)

  const errors = [...reader.errors]
  if (provider === undefined && !reader.has('provider')) {
    errors.push({ field: 'provider', reason: 'REQUIRED' })
  }
  if (rawUsername === undefined && !reader.has('username')) {
    errors.push({ field: 'username', reason: 'REQUIRED' })
  }
  if (errors.length > 0 || provider === undefined || rawUsername === undefined) {
    return invalidBody(errors)
  }

  if (provider === 'X') {
    return apiError(422, 'VALIDATION_FAILED', 'X linking is not available yet.', [
      { field: 'provider', reason: 'UNSUPPORTED' },
    ])
  }

  const username = normalizeGitHubUsername(rawUsername)
  if (!username) {
    return apiError(422, 'VALIDATION_FAILED', 'That is not a GitHub username.', [
      { field: 'username', reason: 'INVALID' },
    ])
  }

  const existing = await findLinkedAccount(db, owner.profile.id, 'GITHUB')
  // Re-linking the account that is already verified is a no-op, not a reset:
  // otherwise pressing LINK again would silently downgrade a proven link to a
  // pending challenge with a token nobody has in their bio yet.
  if (existing?.verified && existing.username.toLowerCase() === username.toLowerCase()) {
    return json(toAuraState(await readAccounts(db, owner.profile.id)))
  }

  const challenge = newChallengeToken()
  const written = await runWrite(() =>
    upsertLinkedAccount(db, {
      profileId: owner.profile.id,
      provider: 'GITHUB',
      username,
      verified: false,
      signals: { challenge },
      score: 0,
      refreshedAt: null,
    }),
  )
  if (!written.ok) return written.response

  return json(toAuraState(await readAccounts(db, owner.profile.id)), 201)
}

/* ── Refresh ───────────────────────────────────────────────────────────── */

function refreshError(
  provider: AuraProvider,
  reason: AuraRefreshError['reason'],
  retryAfterSeconds?: number,
): AuraRefreshError {
  return retryAfterSeconds === undefined
    ? { provider, reason }
    : { provider, reason, retryAfterSeconds }
}

/**
 * Re-reads every linked account from its provider and returns the derived
 * numbers.
 *
 * A failure is reported per account in a 200 response rather than as a failed
 * request: GitHub being rate-limited is not Giftro being broken, and a pending
 * link with a bio mismatch still has a useful answer (the challenge to show).
 * Only auth and malformed requests fail the request itself.
 *
 * `fetchImpl` is injectable so the integration tests can prove the bio check
 * without reaching the real GitHub.
 */
export async function handleRefreshAura(
  db: D1Database,
  request: Request,
  config: SessionConfig,
  fetchImpl: FetchLike = fetch,
  now = Date.now(),
): Promise<Response> {
  const owner = await requireOwnerProfile(db, request, config)
  if (!owner.ok) return owner.response

  const accounts = await readAccounts(db, owner.profile.id)
  const errors: AuraRefreshError[] = []

  for (const account of accounts) {
    if (account.provider !== 'GITHUB') {
      errors.push(refreshError(account.provider, 'UNSUPPORTED'))
      continue
    }

    const fetched = await fetchGitHubSignals(account.username, fetchImpl)
    if (!fetched.ok) {
      errors.push(refreshError('GITHUB', fetched.reason, fetched.retryAfterSeconds))
      continue
    }

    // A pending link becomes verified only when the bio proves it. A verified
    // one stays verified: the proof was a moment, and removing the token from a
    // bio afterwards should not silently erase Aura that was earned honestly.
    const challenge = challengeFromSignals(account.signals)
    const verified =
      account.verified ||
      (challenge !== null && bioContainsChallenge(fetched.signals.bio, challenge))
    if (!verified) {
      errors.push(refreshError('GITHUB', 'BIO_MISMATCH'))
      continue
    }

    const { total } = githubBaseScore(fetched.signals, now)
    const written = await runWrite(() =>
      upsertLinkedAccount(
        db,
        {
          profileId: owner.profile.id,
          provider: 'GITHUB',
          // GitHub's own spelling, not what was typed: the unique index is
          // case-insensitive, but the stored value should still be canonical.
          username: fetched.signals.login,
          verified: true,
          signals: { ...fetched.signals },
          score: total,
          refreshedAt: new Date(now).toISOString(),
        },
        new Date(now).toISOString(),
      ),
    )
    if (!written.ok) return written.response
    if (!written.value.ok) errors.push(refreshError('GITHUB', 'ALREADY_LINKED'))
  }

  return json(toAuraState(await readAccounts(db, owner.profile.id), errors, now))
}

/* ── Unlink ────────────────────────────────────────────────────────────── */

/**
 * Removes one provider's link and returns the state that remains.
 *
 * Idempotent: unlinking what is not linked is a success, so a double click or
 * a stale tab does not produce an error nobody can act on.
 */
export async function handleUnlinkAura(
  db: D1Database,
  request: Request,
  config: SessionConfig,
  provider: string,
): Promise<Response> {
  const owner = await requireOwnerProfile(db, request, config)
  if (!owner.ok) return owner.response

  if (!isAuraProvider(provider)) return notFound('linked account')

  await deleteLinkedAccount(db, owner.profile.id, provider)
  return json(toAuraState(await readAccounts(db, owner.profile.id)))
}
