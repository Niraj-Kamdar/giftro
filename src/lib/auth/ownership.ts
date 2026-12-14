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

import { claimProfileOwner, findProfileByOwnerId, type Profile } from '../db/profile'
import { walletControlsProfile } from '../db/wallet'
import { apiError } from '../api/http'
import { verifyRequestSession, type SessionConfig } from './session'

export type AuthenticatedWallet = {
  walletAddress: string
}

export type AuthResult =
  { ok: true; wallet: AuthenticatedWallet } | { ok: false; response: Response }

/** Verifies the request carries a wallet identity at all. No ownership check yet. */
export async function resolveAuthenticatedWallet(
  request: Request,
  config: SessionConfig,
): Promise<AuthResult> {
  const session = await verifyRequestSession(request, config)

  if (!session) {
    return {
      ok: false,
      response: apiError(401, 'UNAUTHORIZED', 'Sign in with your wallet to do this.'),
    }
  }

  return { ok: true, wallet: { walletAddress: session.address } }
}

export type OwnershipResult =
  { ok: true; profile: Profile; wallet: AuthenticatedWallet } | { ok: false; response: Response }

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
    // A wallet that already controls another profile (as owner or link) must
    // not claim a second one: one wallet, one profile. The migration's trigger
    // refuses the write anyway; this turns that abort into a readable 403.
    const elsewhere = await findProfileByOwnerId(db, auth.wallet.walletAddress)
    if (elsewhere && elsewhere.id !== profile.id) {
      return {
        ok: false,
        response: apiError(403, 'FORBIDDEN', 'This wallet already controls another profile.'),
      }
    }

    const claimed = await claimProfileOwner(db, profile.id, auth.wallet.walletAddress)
    // `claimed` is `null` when another wallet won the race between the read and
    // this UPDATE, or when this wallet already owns a different profile (the
    // owner unique index refused it). Ask which, so the message is true.
    if (!claimed) {
      const ownsElsewhere = await findProfileByOwnerId(db, auth.wallet.walletAddress)
      return {
        ok: false,
        response: apiError(
          403,
          'FORBIDDEN',
          ownsElsewhere
            ? 'This wallet already controls another profile.'
            : 'This profile has an owner already.',
        ),
      }
    }
    return { ok: true, profile: claimed, wallet: auth.wallet }
  }

  // The primary wallet is `ownerId`; anything else has to be a linked wallet
  // (F-022). Both are "this wallet controls this profile".
  if (!(await walletControlsProfile(db, profile, auth.wallet.walletAddress))) {
    return {
      ok: false,
      response: apiError(403, 'FORBIDDEN', 'This wallet does not own this profile.'),
    }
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
  profile: Pick<Profile, 'id' | 'ownerId'>,
  request: Request,
  config: SessionConfig,
  db?: D1Database,
): Promise<boolean> {
  if (profile.ownerId === null) return false

  const session = await verifyRequestSession(request, config)
  if (!session) return false

  // With a database, a linked wallet is an owner too (F-022). Without one
  // (a pure unit test), the primary wallet is the only answer knowable.
  if (db) return !(await walletControlsProfile(db, profile, session.address))
  return profile.ownerId !== session.address
}
