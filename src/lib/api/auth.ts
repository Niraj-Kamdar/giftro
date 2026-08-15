import type { PrivyConfig } from '../auth/privy'
import { resolveAuthenticatedWallet } from '../auth/ownership'
import { findProfileByOwnerId } from '../db/profile'
import { json } from './http'

/**
 * The landing page's sign-up-vs-sign-in fork: once a wallet is connected,
 * this is the one lookup that decides whether it goes to `/new` (no profile
 * yet) or straight to `/<handle>/edit` (it already owns one).
 */
export async function handleGetSession(
  db: D1Database,
  request: Request,
  config: PrivyConfig,
): Promise<Response> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth.response

  const profile = await findProfileByOwnerId(db, auth.wallet.walletAddress)
  return json({ profile })
}
