/**
 * The request-level half of the gate: `privy.ts` proves *which* wallet is
 * asking, this decides whether that wallet is *allowed*.
 *
 * A profile with a `null` owner_id is claimed by whichever authenticated
 * wallet first mutates it — see `claimProfileOwner`. That covers every
 * pre-auth row without a backfill migration, and is race-safe by
 * construction (the conditional `UPDATE` matches at most one caller).
 */

import { claimProfileOwner, type Profile } from '../db/profile'
import { apiError } from '../api/http'
import { readIdentityToken, verifyPrivyIdentityToken, type PrivyConfig } from './privy'

export type AuthenticatedWallet = {
  walletAddress: string
  userId: string
}

export type AuthResult =
  | { ok: true; wallet: AuthenticatedWallet }
  | { ok: false; response: Response }

/** Verifies the request carries a wallet identity at all. No ownership check yet. */
export async function resolveAuthenticatedWallet(
  request: Request,
  config: PrivyConfig,
): Promise<AuthResult> {
  const token = readIdentityToken(request)
  const identity = token ? await verifyPrivyIdentityToken(token, config) : null

  if (!identity) {
    return {
      ok: false,
      response: apiError(401, 'UNAUTHORIZED', 'Connect a wallet to do this.'),
    }
  }

  return { ok: true, wallet: { walletAddress: identity.walletAddress, userId: identity.userId } }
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
  config: PrivyConfig,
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
