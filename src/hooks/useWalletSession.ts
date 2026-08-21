// The wallet identity layer. Connecting a wallet and being signed in (a SIWS
// session) are two different things — a wallet can be connected without a
// session, which is exactly the ENS-style "Skip for now" state, so `address`
// here is the *session* address, never just whichever wallet happens to be
// connected. That is what makes it safe to compare against `profile.ownerId`
// — see `useIsOwner`.
//
// The work lives in `WalletSessionProvider`, which reconciles the external
// (Solana wallet adapter) and embedded (Privy) halves and renders the connect
// modal. The context lives here rather than beside it so that file exports
// only a component, and so nothing has to import a provider to read a session.

import { createContext, useContext } from 'react'
import type {
  PublicKey,
  Transaction,
  VersionedTransaction,
} from '@solana/web3.js'

/**
 * A wallet that can sign transactions, whichever half it came from.
 *
 * Deliberately the *structural* shape Umi's `walletAdapterIdentity` accepts,
 * rather than the adapter's own `WalletAdapter` class — because the embedded
 * (Privy) wallet is not one and never will be. Anything that signs a
 * transaction takes this, so the two halves stay reconciled in exactly one
 * file, the same way `signIn` already reconciles message signing.
 *
 * Type-only: web3.js is erased at build time, so naming these here costs a
 * sheet nothing.
 */
export type TransactionSigner = {
  publicKey: PublicKey
  signTransaction: <T extends Transaction | VersionedTransaction>(transaction: T) => Promise<T>
  signAllTransactions: <T extends Transaction | VersionedTransaction>(
    transactions: T[],
  ) => Promise<T[]>
  signMessage: (message: Uint8Array) => Promise<Uint8Array>
}

export type WalletSession = {
  /** The wallet layers have booted and this hook's own session check resolved. */
  ready: boolean
  /** A wallet is connected, signed in or not. */
  connected: boolean
  /** The session's authenticated address, or `null` when not signed in. */
  address: string | null
  /**
   * The address of the wallet that is *connected*, signed in or not. Only for
   * telling somebody which wallet they are about to sign with, and for spotting
   * the drift below — never for an ownership check, which is what `address` is.
   */
  walletAddress: string | null
  /**
   * The connected wallet, ready to sign a transaction — `null` when nothing is
   * connected. Only minting uses it; signing in goes through `signIn`, which
   * needs a message rather than a transaction.
   */
  signer: TransactionSigner | null
  signedIn: boolean
  /**
   * The connected wallet is not the one the session belongs to. Reachable
   * without doing anything wrong: wallets let you switch accounts from their
   * own UI, and ours finds out by being told the address changed.
   */
  mismatched: boolean
  /**
   * A sign-in is in flight — including the automatic one an embedded wallet
   * starts by itself, which is why this is on the session rather than local
   * state next to a button nobody pressed.
   */
  signingIn: boolean
  /** Opens the picker. Resolves true once a wallet is actually connected. */
  connect: () => Promise<boolean>
  /**
   * Signs a SIWS message with the active wallet and exchanges it for a session
   * cookie. Throws on failure. Concurrent calls join the attempt already
   * running rather than asking the wallet to sign twice.
   */
  signIn: () => Promise<void>
  signOut: () => Promise<void>
  /**
   * Drops the current wallet and reopens the picker, as one action. Throws if
   * the wallet could not be let go of, in which case nothing was opened.
   *
   * This is how somebody reaches a *different* wallet — Phantom to Solflare,
   * either to the embedded one. It cannot reach a different account inside the
   * same wallet: which account is connected is the extension's to choose, and
   * reconnecting to an already-trusted site does not reprompt. That switch has
   * to happen in the wallet, and arrives here as `mismatched`.
   */
  switchWallet: () => Promise<boolean>
}

/** `7xKX…9fPq` — an address, at the width a button can hold. */
export function shortAddress(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`
}

export const WalletSessionContext = createContext<WalletSession | null>(null)

/** Must be called under `WalletProvider`. */
export function useWalletSession(): WalletSession {
  const value = useContext(WalletSessionContext)
  if (!value) throw new Error('useWalletSession must be called under WalletProvider.')
  return value
}
