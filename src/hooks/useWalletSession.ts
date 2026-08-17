// The wallet identity layer. Connecting a wallet (Privy) and being signed in
// (a SIWS session) are two different things now — a wallet can be connected
// without a session, which is exactly the ENS-style "Skip for now" state, so
// `address` here is the *session* address, never just whichever wallet Privy
// happens to have connected. That is what makes it safe to compare against
// `profile.ownerId` — see `useIsOwner`.

import { useCallback, useEffect, useState } from 'react'
import { usePrivy } from '@privy-io/react-auth'
import { useSignMessage, useWallets } from '@privy-io/react-auth/solana'
import { api } from '../lib/api/client'
import { buildSiwsMessage } from '../lib/auth/siws'

export type WalletSession = {
  /** Privy is booted and this hook's own session check has resolved. */
  ready: boolean
  /** A wallet is connected through Privy, signed in or not. */
  connected: boolean
  /** The session's authenticated address, or `null` when not signed in. */
  address: string | null
  signedIn: boolean
  connect: () => void
  /** Signs a SIWS message with the active wallet and exchanges it for a session cookie. Throws on failure. */
  signIn: () => Promise<void>
  signOut: () => Promise<void>
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/** Must be called under `WalletProvider`. */
export function useWalletSession(): WalletSession {
  const { ready: privyReady, authenticated, login } = usePrivy()
  const { wallets } = useWallets()
  const { signMessage } = useSignMessage()

  const [session, setSession] = useState<{ address: string | null; checked: boolean }>({
    address: null,
    checked: false,
  })

  useEffect(() => {
    let cancelled = false

    void (async () => {
      const result = await api.get<{ address: string }>('/api/auth/session')
      if (!cancelled) setSession({ address: result.ok ? result.value.address : null, checked: true })
    })()

    return () => {
      cancelled = true
    }
  }, [])

  const signIn = useCallback(async () => {
    const wallet = wallets[0]
    if (!wallet) throw new Error('Connect a wallet first.')

    const nonceResult = await api.post<{ nonce: string; issuedAt: string }>('/api/auth/nonce', undefined)
    if (!nonceResult.ok) throw new Error(nonceResult.error.message)

    const message = buildSiwsMessage({
      domain: window.location.host,
      address: wallet.address,
      nonce: nonceResult.value.nonce,
      issuedAt: nonceResult.value.issuedAt,
      uri: window.location.origin,
    })

    const { signature } = await signMessage({ message: new TextEncoder().encode(message), wallet })

    const verifyResult = await api.post<{ address: string }>('/api/auth/verify', {
      message,
      signature: toBase64(signature),
    })
    if (!verifyResult.ok) throw new Error(verifyResult.error.message)

    setSession({ address: verifyResult.value.address, checked: true })
  }, [wallets, signMessage])

  const signOut = useCallback(async () => {
    await api.post('/api/auth/logout', undefined)
    setSession({ address: null, checked: true })
  }, [])

  return {
    ready: privyReady && session.checked,
    connected: authenticated && wallets.length > 0,
    address: session.address,
    signedIn: session.address !== null,
    connect: () => login(),
    signIn,
    // Only ends the SIWS session, not the Privy wallet connection — matches
    // "Skip for now": browsing never requires a session, only a wallet.
    signOut,
  }
}
