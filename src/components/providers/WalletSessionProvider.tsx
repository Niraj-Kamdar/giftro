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
  useSignTransaction as usePrivySignTransaction,
  useWallets as usePrivyWallets,
} from '@privy-io/react-auth/solana'
import { useWallet } from '@solana/wallet-adapter-react'
import { PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js'
import { api } from '../../lib/api/client'
import { buildSiwsMessage } from '../../lib/auth/siws'
import { clearSession, refreshSession, useSession } from '../../hooks/useSession'
import {
  WalletSessionContext,
  type TransactionSigner,
  type WalletSession,
} from '../../hooks/useWalletSession'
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

// Switching wallets waits for Privy's logout, which LOG OUT deliberately does
// not — see `runSignOut`. Shorter than a signature because nobody is being
// asked anything: it is a spinner over an iframe call that normally takes
// milliseconds.
const LOGOUT_TIMEOUT_MS = 8_000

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

// Privy signs transaction *bytes*; the adapter and Umi both speak web3.js
// objects. The round trip is lossless in the direction that matters — the
// signature array travels inside the wire format, so a transaction that comes
// back signed is still signed after being parsed.
function serializeTransaction(transaction: Transaction | VersionedTransaction): Uint8Array {
  return transaction instanceof VersionedTransaction
    ? transaction.serialize()
    : // Not yet signed by anybody at this point, and the point of the call is
      // to fix that — so neither check can be left on.
      transaction.serialize({ requireAllSignatures: false, verifySignatures: false })
}

function parseLike<T extends Transaction | VersionedTransaction>(original: T, bytes: Uint8Array): T {
  return (
    original instanceof VersionedTransaction
      ? VersionedTransaction.deserialize(bytes)
      : Transaction.from(bytes)
  ) as T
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
  const { signTransaction: privySignTransaction } = usePrivySignTransaction()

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

  // Whether the automatic sign-in further down has already run for a wallet,
  // and whether an explicit sign-out has disarmed it. Both are read by an
  // effect and written by callbacks, so neither can be state — a stale copy
  // would sign somebody back in after they asked to leave.
  const autoSignedFor = useRef<string | null>(null)
  const signedOutHere = useRef(false)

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

  // Split from `connect` so that `switchWallet` can reach it without the
  // `address` guard below — and, more importantly, without depending on
  // `address` at all. A callback that closes over it is stale by the time an
  // awaited sign-out returns, which is exactly when switching needs to open
  // the picker: the old closure still sees the wallet it just disconnected.
  const openPicker = useCallback(() => {
    clearConnectError()
    // Asking to connect is asking to be signed in, so whatever a previous
    // sign-out disarmed is armed again.
    signedOutHere.current = false
    setPickerOpen(true)
    return new Promise<boolean>((resolve) => {
      // A second call supersedes the first rather than orphaning it.
      settle(false)
      pending.current = resolve
    })
  }, [clearConnectError, settle])

  const connect = useCallback(() => {
    if (address) return Promise.resolve(true)
    return openPicker()
  }, [address, openPicker])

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

  /**
   * The same reconciliation as `signBytes`, for transactions.
   *
   * Minting used to reach for `useWallet()` directly, which was wrong twice
   * over: it throws outside a `WalletProvider` (a sheet mounts none), and even
   * inside one it sees only the external half — so anybody who signed up with
   * an email had a wallet the mint flow could not find.
   */
  const signer = useMemo<TransactionSigner | null>(() => {
    if (externalAddress && adapter.publicKey && adapter.signTransaction) {
      const { publicKey, signTransaction, signAllTransactions } = adapter
      return {
        publicKey,
        signTransaction,
        // Not every adapter implements the batch call. Signing one at a time
        // is the same result with more prompts, which beats failing.
        signAllTransactions:
          signAllTransactions ??
          (async (transactions) => {
            const signed = []
            for (const transaction of transactions) signed.push(await signTransaction(transaction))
            return signed
          }),
        signMessage: signBytes,
      }
    }

    if (embedded) {
      const wallet = embedded
      const sign = async <T extends Transaction | VersionedTransaction>(
        transaction: T,
      ): Promise<T> => {
        if (!privyWalletsReady) {
          throw new Error('Still setting up your wallet — try again in a moment.')
        }
        const { signedTransaction } = await privySignTransaction({
          transaction: serializeTransaction(transaction),
          wallet,
          // Same reasoning as `signBytes`: we own this flow. The mint dialog
          // has already named the exact donation and the network rent, so
          // Privy's sheet would be a second confirmation of a number the
          // person just chose.
          options: { uiOptions: { showWalletUIs: false } },
        })
        return parseLike(transaction, signedTransaction)
      }

      return {
        publicKey: new PublicKey(wallet.address),
        signTransaction: sign,
        signAllTransactions: async (transactions) => {
          const signed = []
          for (const transaction of transactions) signed.push(await sign(transaction))
          return signed
        },
        signMessage: signBytes,
      }
    }

    return null
  }, [adapter, externalAddress, embedded, privyWalletsReady, privySignTransaction, signBytes])

  const runSignIn = useCallback(async () => {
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

  // One attempt at a time. Two callers now really can arrive together — the
  // automatic sign-in below and a click on the button it is racing — and
  // asking a wallet to sign the same login twice burns a nonce and, on an
  // external wallet, opens a second popup.
  const [signingIn, setSigningIn] = useState(false)
  const signInFlight = useRef<Promise<void> | null>(null)

  const signIn = useCallback((): Promise<void> => {
    if (signInFlight.current) return signInFlight.current
    setSigningIn(true)
    const attempt = runSignIn().finally(() => {
      signInFlight.current = null
      setSigningIn(false)
    })
    signInFlight.current = attempt
    return attempt
  }, [runSignIn])

  // The embedded wallet signs itself in.
  //
  // Privy holds its key and `showWalletUIs: false` keeps signing silent, so
  // the VERIFY WALLET step an email login used to land on was asking for a
  // click that carried no decision and showed nothing — the person had
  // already proved who they were with the code. Signing as soon as the wallet
  // is usable closes that gap, and also renews a session whose cookie expired
  // without anybody noticing it had.
  //
  // External wallets keep the button deliberately: there a signature is a real
  // prompt in somebody's extension, and firing one unasked on page load is the
  // behaviour wallets teach people to refuse.
  //
  // `signedOutHere` is what makes LOG OUT stick: dropping the cookie is the
  // fast half of signing out and Privy's logout is the slow one, so without it
  // the person would watch the wallet still sitting there sign them straight
  // back in — and if Privy's half failed outright, they could never leave.
  useEffect(() => {
    // Privy really is logged out now: re-arm, so signing back in — even as the
    // same wallet — is automatic again.
    if (!authenticated) {
      autoSignedFor.current = null
      signedOutHere.current = false
      return
    }
    if (signedOutHere.current) return
    if (externalAddress || !embedded || !privyWalletsReady) return
    if (!session.checked || session.address) return
    // Once per wallet: a failure falls back to the button rather than
    // retrying on every render for as long as the failure lasts.
    if (autoSignedFor.current === embedded.address) return
    autoSignedFor.current = embedded.address
    // Off this tick, because `signIn` flips a render flag and doing that
    // straight from an effect body is the cascading render React warns about.
    // Whatever is rendering the button surfaces the reason if this fails.
    queueMicrotask(() => void signIn().catch(() => {}))
  }, [
    authenticated,
    externalAddress,
    embedded,
    privyWalletsReady,
    session.checked,
    session.address,
    signIn,
  ])

  // Drops every half: our session cookie, the adapter's connection (which also
  // clears the wallet it remembers, so autoConnect will not resurrect it) and
  // the Privy login. Without all three, `connect()` silently re-attaches the
  // same wallet and there is no way to pick a different one.
  const runSignOut = useCallback(
    async (waitForPrivy: boolean) => {
      // The picker hides on `address`, so a stale open flag would make it
      // reappear the moment disconnecting clears one.
      setPickerOpen(false)
      signedOutHere.current = true

      // Folded to a boolean immediately: nothing must ever see this promise
      // reject, because on the `waitForPrivy: false` path nobody awaits it and
      // on the other path the await is several ticks away — long enough for an
      // early rejection to be reported as unhandled.
      const privyLogout = authenticated
        ? logout().then(
            () => true,
            () => false,
          )
        : Promise.resolve(true)

      await Promise.all([
        api.post('/api/auth/logout', undefined),
        // Rejects when nothing is connected, which is not a failure here.
        adapter.disconnect().catch(() => {}),
      ])
      clearSession()

      // LOG OUT stops here: Privy's logout goes through an iframe that can hang
      // or throw, and waiting on it meant one slow third party could hold the
      // click hostage — LOG OUT spinning forever over a session the server had
      // already dropped. `signedOutHere` covers it never answering at all.
      if (!waitForPrivy) return

      // Switching wallets cannot skip it. While Privy is still authenticated
      // its embedded wallet keeps `address` set, and the picker is hidden for
      // as long as that is true — so reopening it now would put a modal behind
      // a condition that renders nothing, and `connect()` would report success
      // over a wallet the person just asked to leave.
      const out = await withTimeout(privyLogout, LOGOUT_TIMEOUT_MS, 'timeout').catch(() => false)
      if (!out) {
        throw new Error('Could not disconnect that wallet. Reload the page and try again.')
      }
    },
    [adapter, authenticated, logout],
  )

  const signOut = useCallback(() => runSignOut(false), [runSignOut])

  /**
   * Leave the current wallet and pick another. The two halves have to be one
   * action: dropping the wallet without reopening the picker strands somebody
   * on a page whose whole content is a wallet gate.
   */
  const switchWallet = useCallback(async () => {
    await runSignOut(true)
    return openPicker()
  }, [runSignOut, openPicker])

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
      walletAddress: address,
      signer,
      signedIn: session.address !== null,
      // Switching accounts inside Phantom changes `publicKey` under a cookie
      // that still names the old address — the adapter reports it, nothing
      // asked for it, and the two halves quietly stop agreeing. The cookie
      // stays the truth (it is what the API checks), so this is a prompt to
      // resolve the disagreement, never a reason to act on the wallet.
      mismatched: session.address !== null && address !== null && address !== session.address,
      signingIn,
      connect,
      signIn,
      signOut,
      switchWallet,
    }),
    [
      session,
      adapter.connecting,
      address,
      signer,
      signingIn,
      connect,
      signIn,
      signOut,
      switchWallet,
    ],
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
