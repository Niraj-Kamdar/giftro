import type { SessionConfig } from '../auth/session'
import { readSession, touchSession } from '../auth/session'
import { resolveAuthenticatedWallet } from '../auth/ownership'
import { findProfileByOwnerId } from '../db/profile'
import { json } from './http'

/**
 * The landing page's sign-up-vs-sign-in fork: once a wallet is signed in,
 * this is the one lookup that decides whether it goes to `/new` (no profile
 * yet) or straight to `/<handle>/edit` (it already owns one).
 *
 * Also the cheap heartbeat for F-023's "last seen": every page load asks this,
 * and the auth layer throttles the write to once per window.
 */
export async function handleGetSession(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth.response

  const token = readSession(request)
  if (token) await touchSession(config, token)

  const profile = await findProfileByOwnerId(db, auth.wallet.walletAddress)
  return json({ profile, address: auth.wallet.walletAddress })
}
