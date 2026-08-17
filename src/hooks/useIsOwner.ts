// Whether the visitor viewing a sheet is the wallet that owns it — deciding
// this needs only the session cookie, not the whole Privy wallet stack, so
// this deliberately does not go through `useWalletSession`/`WalletProvider`:
// every visitor to a public sheet would otherwise pay for booting Privy just
// to find out they can't edit anything. A plain cookie-authenticated fetch is
// enough, and it is why `Sheet` stays `client:load` without a provider around
// it — see `src/pages/[handle].astro`.

import { useEffect, useState } from 'react'
import { api } from '../lib/api/client'
import type { Profile } from '../lib/db/profile'

/**
 * `ownerId === null` is claimable by whoever saves first — see
 * `claimProfileOwner` — so any signed-in wallet counts as the owner for the
 * sheet's edit affordances, matching what the PATCH/DELETE handlers actually
 * allow.
 */
export function useIsOwner(profile: Pick<Profile, 'ownerId'>): boolean {
  const [address, setAddress] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    void (async () => {
      const result = await api.get<{ address: string }>('/api/auth/session')
      if (!cancelled && result.ok) setAddress(result.value.address)
    })()

    return () => {
      cancelled = true
    }
  }, [])

  if (address === null) return false
  return profile.ownerId === null || profile.ownerId === address
}
