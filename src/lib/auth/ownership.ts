/**
 * The request-level half of the gate: `session.ts` proves *which* wallet is
 * asking (by verifying the SIWS session cookie), this decides whether that
 * wallet is *allowed*.
 *
 * A profile with a `null` owner_id is claimed by whichever authenticated
 * wallet first mutates it — see `claimProfileOwner`. That covers every
 * pre-auth row without a backfill migration, and is race-safe by
 * construction (the conditional `UPDATE` matches at most one caller).
 */

import { claimProfileOwner, type Profile } from '../db/profile'
import { apiError } from '../api/http'
import { readSession, verifySession, type SessionConfig } from './session'

export type AuthenticatedWallet = {
  walletAddress: string
}

export type AuthResult =
  | { ok: true; wallet: AuthenticatedWallet }
  | { ok: false; response: Response }

/** Verifies the request carries a wallet identity at all. No ownership check yet. */
export async function resolveAuthenticatedWallet(
  request: Request,
  config: SessionConfig,
): Promise<AuthResult> {
  const token = readSession(request)
  const session = token ? await verifySession(token, config.secret) : null

  if (!session) {
    return {
      ok: false,
      response: apiError(401, 'UNAUTHORIZED', 'Sign in with your wallet to do this.'),
    }
  }

  return { ok: true, wallet: { walletAddress: session.address } }
}

export type OwnershipResult =
  | { ok: true; profile: Profile; wallet: AuthenticatedWallet }
  | { ok: false; response: Response }

/**
 * Authenticates the request, then either claims an ownerless profile for the
 * calling wallet or checks it already owns this one. Callers pass the
 * profile they already looked up (by handle, or by quest → profile), so this
 * never re-reads it — the caller's copy is what gets patched/deleted next.
 */
export async function requireProfileOwner(
  db: D1Database,
  profile: Profile,
  request: Request,
  config: SessionConfig,
): Promise<OwnershipResult> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth

  if (profile.ownerId === null) {
    const claimed = await claimProfileOwner(db, profile.id, auth.wallet.walletAddress)
    // `claimed` is `null` only if another wallet won the race between the read
    // and this UPDATE — that wallet is now the owner, and it was not this one.
    if (!claimed) {
      return { ok: false, response: apiError(403, 'FORBIDDEN', 'This profile has an owner already.') }
    }
    return { ok: true, profile: claimed, wallet: auth.wallet }
  }

  if (profile.ownerId !== auth.wallet.walletAddress) {
    return { ok: false, response: apiError(403, 'FORBIDDEN', 'This wallet does not own this profile.') }
  }

  return { ok: true, profile, wallet: auth.wallet }
}

/**
 * The page-level half of the edit gate, for `/<handle>/edit`. The API is what
 * actually protects the data; this only decides whether it is worth rendering
 * an editor at all.
 *
 * `true` for exactly one case: the request proves a wallet identity, and that
 * wallet is not this profile's owner. The two it deliberately lets through:
 *
 * - **Signed out.** The owner arrives with no cookie and signs in *on this
 *   page*. Redirecting them would make the editor unreachable.
 * - **Ownerless profile.** Nobody is locked out of a profile nobody owns; the
 *   first save claims it, exactly as `requireProfileOwner` does above.
 *
 * Both remaining cases are handled client-side by `Editor`, which mirrors this
 * check and can offer a connect/sign-in prompt where a redirect cannot.
 */
export async function isSignedInNonOwner(
  profile: Pick<Profile, 'ownerId'>,
  request: Request,
  config: SessionConfig,
): Promise<boolean> {
  if (profile.ownerId === null) return false

  const token = readSession(request)
  const session = token ? await verifySession(token, config.secret) : null
  if (!session) return false

  return profile.ownerId !== session.address
}
