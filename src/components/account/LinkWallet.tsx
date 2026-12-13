// Linking a second wallet, the one flow that needs a wallet stack.
//
// The proof is two-sided and this page only supplies the second half: the
// session cookie already proves the profile's owner, and the wallet connected
// here signs a server nonce to prove the wallet being added. Nothing is
// reissued -- you stay signed in as the wallet you arrived as.
//
// Mounted on its own page rather than inside Settings so there is exactly one
// `WalletProvider` in the tree; Settings' header can mount one lazily too, and
// two Privy providers nested is not a thing that works.

import { useState } from 'react'
import { WalletProvider } from '../providers/WalletProvider'
import { useWalletSession } from '../../hooks/useWalletSession'
import { buildSiwsMessage } from '../../lib/auth/siws'
import { api } from '../../lib/api/client'
import { Loader2, Wallet } from '../icons'
import { FormError, PrimaryButton, SecondaryButton } from '../forms/controls'

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function LinkWalletForm() {
  const { ready, connected, walletAddress, signer, connect } = useWalletSession()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const link = async () => {
    if (!walletAddress || !signer) return
    setBusy(true)
    setError('')

    try {
      // Same nonce endpoint as sign-in: the message is bound to this host and
      // this server-issued nonce, so a signature from elsewhere is useless.
      const nonce = await api.post<{ nonce: string; issuedAt: string }>(
        '/api/auth/nonce',
        undefined,
      )
      if (!nonce.ok) throw new Error(nonce.error.message)

      const message = buildSiwsMessage({
        domain: window.location.host,
        address: walletAddress,
        nonce: nonce.value.nonce,
        issuedAt: nonce.value.issuedAt,
        uri: window.location.origin,
      })
      const signature = await signer.signMessage(new TextEncoder().encode(message))

      const result = await api.post('/api/account/wallets', {
        message,
        signature: toBase64(signature),
      })
      if (!result.ok) throw new Error(result.error.message)

      window.location.href = '/settings'
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not link that wallet.')
      setBusy(false)
    }
  }

  return (
    <div className="max-w-md">
      <div className="cut-sm border border-white/10 bg-black/30 p-3">
        <div className="flex items-center gap-2">
          <Wallet className="h-3.5 w-3.5 text-white/55" />
          <span className="font-display text-[10px] tracking-[0.18em] text-white/80">
            {connected && walletAddress ? walletAddress : 'NO WALLET CONNECTED'}
          </span>
        </div>
        {connected && (
          <p className="mt-2 font-data text-[10px] leading-relaxed text-white/55">
            This is the wallet being added. To use a different one, switch accounts in your
            wallet extension first.
          </p>
        )}
      </div>

      {error && (
        <div className="mt-3">
          <FormError message={error} />
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {connected ? (
          <PrimaryButton onClick={() => void link()} disabled={busy || !ready || !signer}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wallet className="h-3.5 w-3.5" />}
            {busy ? 'LINKING' : 'SIGN AND LINK'}
          </PrimaryButton>
        ) : (
          <PrimaryButton onClick={() => void connect()} disabled={!ready}>
            <Wallet className="h-3.5 w-3.5" /> CONNECT WALLET
          </PrimaryButton>
        )}
        <a href="/settings">
          <SecondaryButton>CANCEL</SecondaryButton>
        </a>
      </div>
    </div>
  )
}

export function LinkWallet() {
  return (
    <WalletProvider>
      <LinkWalletForm />
    </WalletProvider>
  )
}
