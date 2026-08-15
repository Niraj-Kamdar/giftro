// The wallet identity layer: connecting a wallet through Privy IS sign-up or
// sign-in, since there is no separate account system underneath it.
//
// Privy's own modal already covers both halves of "need a modal for all
// solana wallets" and "seedless login for new users" — `login()` shows email/
// social alongside any wallet-standard wallet the browser has installed, and
// `embeddedWallets.solana.createOnLogin` auto-creates a wallet for whoever
// arrives without one. That is why there is no separate connector-kit modal
// here: one provider does both jobs.
//
// Astro islands hydrate independently, so this is mounted fresh by each of
// ClaimBar, Onboarding and Editor rather than once at the app root — "stay
// signed in" across pages relies entirely on Privy's own persisted session,
// not on shared React state.

import { useEffect } from 'react'
import { PrivyProvider, getIdentityToken } from '@privy-io/react-auth'
import { setAuthTokenProvider } from '../../lib/api/client'

/**
 * Registers the identity-token getter with the API client for as long as this
 * provider is mounted. `getIdentityToken` is Privy's own imperative accessor —
 * it always returns the current token, so there is nothing here to keep in
 * sync by hand.
 */
function SyncAuthToken() {
  useEffect(() => {
    setAuthTokenProvider(getIdentityToken)
    return () => setAuthTokenProvider(null)
  }, [])

  return null
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  return (
    <PrivyProvider
      appId={import.meta.env.PUBLIC_PRIVY_APP_ID}
      config={{
        appearance: { walletChainType: 'solana-only' },
        embeddedWallets: { solana: { createOnLogin: 'users-without-wallets' } },
      }}
    >
      <SyncAuthToken />
      {children}
    </PrivyProvider>
  )
}
