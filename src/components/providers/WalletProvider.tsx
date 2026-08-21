// The wallet identity layer: connecting a wallet IS sign-up or sign-in, since
// there is no separate account system underneath it.
//
// Two stacks, one job each. The official Solana wallet adapter owns external
// wallets — it discovers whatever the browser registered through the Wallet
// Standard, so Phantom, Solflare and Backpack need no integration of their
// own. Privy is kept only for people arriving *without* a wallet, where an
// email code ends in an embedded one.
//
// Privy's modal is gone, and with it every appearance/walletList/connector
// setting that only ever configured it. Login, wallet choice and logout are
// ours now, in `ConnectModal` and `WalletSessionProvider`.
//
// No `ConnectionProvider` here on purpose: it exists to hand out an RPC
// endpoint, and nothing in this app talks to the chain — a SIWS signature is
// verified on our own server. The adapter treats it as optional.
//
// Astro islands hydrate independently, so this is mounted fresh by each of
// AppShell, Onboarding and Editor rather than once at the app root. Staying
// connected across pages relies on the adapter's remembered wallet and Privy's
// persisted session, not on shared React state.

// First, and for its side effect: both wallet stacks below expect a global
// `Buffer` at signing time, and the browser has none.
import '../../lib/wallet/buffer-global'

import { useState } from 'react'
import { PrivyProvider } from '@privy-io/react-auth'
import { WalletError, type Adapter } from '@solana/wallet-adapter-base'
import { WalletProvider as SolanaWalletProvider } from '@solana/wallet-adapter-react'
import { WalletSessionProvider } from './WalletSessionProvider'

// Every wallet is discovered through the Wallet Standard, so the static list
// is empty. Hoisted because a new array each render re-runs the adapter's
// discovery memo.
const NO_STATIC_ADAPTERS: Adapter[] = []

/** Adapter errors are class names, not sentences. */
function readableWalletError(error: WalletError): string {
  switch (error.name) {
    case 'WalletNotReadyError':
      return 'That wallet is not installed in this browser.'
    case 'WalletWindowClosedError':
    case 'WalletWindowBlockedError':
      return 'The wallet window closed before it could connect.'
    case 'WalletTimeoutError':
      return "That wallet didn't respond. Try again."
    case 'WalletConnectionError':
      // Rejecting in the extension lands here, and is the common case.
      return 'Connection was refused. Approve it in your wallet to continue.'
    default:
      return error.message || 'Could not connect to that wallet.'
  }
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const appId = import.meta.env.PUBLIC_PRIVY_APP_ID
  const [connectError, setConnectError] = useState('')

  // `PrivyProvider` throws synchronously on an empty/invalid app id rather
  // than degrading — with no error boundary above it, that blanks the whole
  // island. An unconfigured deployment should say so, not crash, same as the
  // admin gate's "not configured" response when ACCESS_TEAM_DOMAIN is empty.
  if (!appId) {
    return (
      <p className="p-4 text-center font-data text-[11px] text-white/40">
        Wallet connect is not configured on this deployment.
      </p>
    )
  }

  return (
    <SolanaWalletProvider
      wallets={NO_STATIC_ADAPTERS}
      autoConnect
      onError={(error) => setConnectError(readableWalletError(error))}
    >
      <PrivyProvider
        appId={appId}
        config={{
          // Off, not 'users-without-wallets': automatic creation only fires
          // for logins through Privy's own modal, which we no longer use.
          // `ConnectModal` creates the wallet itself after an email login.
          embeddedWallets: { solana: { createOnLogin: 'off' } },
        }}
      >
        <WalletSessionProvider
          connectError={connectError}
          clearConnectError={() => setConnectError('')}
        >
          {children}
        </WalletSessionProvider>
      </PrivyProvider>
    </SolanaWalletProvider>
  )
}
