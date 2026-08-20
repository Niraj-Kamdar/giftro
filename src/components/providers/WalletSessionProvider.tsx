// The one place that knows there are two kinds of wallet behind the app.
//
// External wallets come from the official Solana wallet adapter; the embedded
// wallet comes from Privy, which is now used for nothing else. Everything
// above this file sees a single identity through `useWalletSession` and does
// not care which half produced it.
//
// This is a provider rather than a plain hook because `connect()` opens *our*
// picker, and a modal has to be rendered somewhere. Putting it here also makes
// connecting awaitable, which Privy's `login()` never was — the wizard used to
// need a `useLogin({onComplete})` callback to pick the thread back up.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePrivy } from '@privy-io/react-auth'
import {
  useSignMessage as usePrivySignMessage,
  useWallets as usePrivyWallets,
} from '@privy-io/react-auth/solana'
import { useWallet } from '@solana/wallet-adapter-react'
import { api } from '../../lib/api/client'
import { buildSiwsMessage } from '../../lib/auth/siws'
import { clearSession, refreshSession, useSession } from '../../hooks/useSession'
import { WalletSessionContext, type WalletSession } from '../../hooks/useWalletSession'
import { ConnectModal } from '../auth/ConnectModal'

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

// Neither layer times out a signature request on its own. A wallet popup that
// is never answered, or an embedded iframe that was not provisioned, otherwise
// hangs the caller forever with nothing to catch — which is what "stuck on
// forging" was.
const SIGN_TIMEOUT_MS = 30_000

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

export function WalletSessionProvider({
  children,
  connectError,
  clearConnectError,
}: {
  children: React.ReactNode
  connectError: string
  clearConnectError: () => void
}) {
  const adapter = useWallet()
  const { authenticated, logout } = usePrivy()
  const { wallets: privyWallets, ready: privyWalletsReady } = usePrivyWallets()
  const { signMessage: privySignMessage } = usePrivySignMessage()

  const session = useSession()
  const [pickerOpen, setPickerOpen] = useState(false)

  // Privy's wallet list holds only the embedded wallet: the provider config
  // registers no external connectors any more, so every injected wallet
  // arrives through the adapter instead. An external wallet wins when both
  // are present — it is the one the person just picked.
  const externalAddress = adapter.publicKey?.toBase58() ?? null
  const embedded = authenticated ? (privyWallets[0] ?? null) : null
  const address = externalAddress ?? embedded?.address ?? null

  // `connect()` hands back a promise that only settles once a wallet really
  // landed, so a caller can `await` it and carry straight on.
  const pending = useRef<((connected: boolean) => void) | null>(null)

  const settle = useCallback((connected: boolean) => {
    const resolve = pending.current
    pending.current = null
    resolve?.(connected)
  }, [])

  // Resolving is all this does — the picker's visibility is derived from
  // `address` below, so a connection closes it without a second render pass.
  useEffect(() => {
    if (address) settle(true)
  }, [address, settle])

  const connect = useCallback(() => {
    if (address) return Promise.resolve(true)
    clearConnectError()
    setPickerOpen(true)
    return new Promise<boolean>((resolve) => {
      // A second call supersedes the first rather than orphaning it.
      settle(false)
      pending.current = resolve
    })
  }, [address, clearConnectError, settle])

  const closePicker = useCallback(() => {
    setPickerOpen(false)
    settle(false)
  }, [settle])

  const signBytes = useCallback(
    async (bytes: Uint8Array): Promise<Uint8Array> => {
      if (externalAddress) {
        if (!adapter.signMessage) throw new Error('That wallet cannot sign messages.')
        return adapter.signMessage(bytes)
      }
      if (embedded) {
        // The list can be non-empty but still mid-initialisation right after
        // login, which Privy's own troubleshooting names as the cause of
        // "wallet proxy not initialized".
        if (!privyWalletsReady) {
          throw new Error('Still setting up your wallet — try again in a moment.')
        }
        const { signature } = await privySignMessage({
          message: bytes,
          wallet: embedded,
          // We own the flow; Privy's confirmation modal is not part of it.
          options: { uiOptions: { showWalletUIs: false } },
        })
        return signature
      }
      throw new Error('Connect a wallet first.')
    },
    [adapter, externalAddress, embedded, privyWalletsReady, privySignMessage],
  )

  const signIn = useCallback(async () => {
    if (!address) throw new Error('Connect a wallet first.')

    const nonceResult = await api.post<{ nonce: string; issuedAt: string }>(
      '/api/auth/nonce',
      undefined,
    )
    if (!nonceResult.ok) throw new Error(nonceResult.error.message)

    const message = buildSiwsMessage({
      domain: window.location.host,
      address,
      nonce: nonceResult.value.nonce,
      issuedAt: nonceResult.value.issuedAt,
      uri: window.location.origin,
    })

    const signature = await withTimeout(
      signBytes(new TextEncoder().encode(message)),
      SIGN_TIMEOUT_MS,
      "Your wallet didn't respond. Check for a popup, or try again.",
    )

    const verifyResult = await api.post<{ address: string }>('/api/auth/verify', {
      message,
      signature: toBase64(signature),
    })
    if (!verifyResult.ok) throw new Error(verifyResult.error.message)

    // Re-asked rather than assumed: the cookie is the source of truth, and the
    // same call is what tells the header whether this wallet owns a giftro.
    await refreshSession()
  }, [address, signBytes])

  // Drops every half: our session cookie, the adapter's connection (which also
  // clears the wallet it remembers, so autoConnect will not resurrect it) and
  // the Privy login. Without all three, `connect()` silently re-attaches the
  // same wallet and there is no way to pick a different one.
  const signOut = useCallback(async () => {
    // The picker hides on `address`, so a stale open flag would make it
    // reappear the moment disconnecting clears one.
    setPickerOpen(false)
    await Promise.all([
      api.post('/api/auth/logout', undefined),
      // Rejects when nothing is connected, which is not a failure here.
      adapter.disconnect().catch(() => {}),
      authenticated ? logout() : Promise.resolve(),
    ])
    clearSession()
  }, [adapter, authenticated, logout])

  const value = useMemo<WalletSession>(
    () => ({
      // Deliberately not waiting on Privy. Its `ready` is the slowest thing on
      // the page by a wide margin — an SDK and an iframe — and nothing outside
      // the email pane of `ConnectModal` needs it, so gating the whole header
      // on it just meant no CONNECT button for a second on every page load.
      //
      // `session.checked` costs a round-trip, which is more than long enough
      // for the adapter's autoConnect to have settled — so this covers the
      // reconnect flicker without the adapter exposing a ready flag.
      ready: session.checked && !adapter.connecting,
      connected: address !== null,
      address: session.address,
      signedIn: session.address !== null,
      connect,
      signIn,
      signOut,
    }),
    [session, adapter.connecting, address, connect, signIn, signOut],
  )

  return (
    <WalletSessionContext.Provider value={value}>
      {children}
      {pickerOpen && !address && (
        <ConnectModal
          onClose={closePicker}
          error={connectError}
          clearError={clearConnectError}
        />
      )}
    </WalletSessionContext.Provider>
  )
}
