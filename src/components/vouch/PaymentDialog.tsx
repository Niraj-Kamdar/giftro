// Paying one server-priced Solana quote, as a small state machine.
//
// Two boundaries this component exists to respect:
//
// - The wallet stack is mounted **lazily**, only when the surrounding page has
//   not mounted one already. Same rule and same reason as MintLauncher: no
//   island's entry chunk may statically import WalletProvider (see CLAUDE.md).
// - The transaction module is imported on the click that signs. web3.js is
//   not part of reading a page.
//
// It never decides a price and never trusts one: `target.payment` came from
// the server, and the server verifies the transfer again before anything is
// applied. This component's only job is to get the user from "here is a quote"
// to "here is a signature the server can check".

import { Suspense, lazy, useContext, useState } from 'react'
import { WalletSessionContext, useWalletSession, shortAddress } from '../../hooks/useWalletSession'
import { api, type ApiResult } from '../../lib/api/client'
import { formatSol } from '../../lib/mint/price'
import { AlertTriangle, Check, Loader2, Wallet } from '../icons'
import { PrimaryButton, SecondaryButton } from '../forms/controls'
import type { PaymentQuoteView, PaymentTarget } from './types'

const WalletProvider = lazy(() =>
  import('../providers/WalletProvider').then((module) => ({ default: module.WalletProvider })),
)

const cents = (value: number) =>
  value % 100 === 0 ? `$${value / 100}` : `$${(value / 100).toFixed(2)}`

function expired(payment: PaymentQuoteView): boolean {
  return Math.floor(Date.now() / 1000) >= payment.expiresAt
}

/**
 * Outer half: decides whether a wallet provider is needed, and defers it.
 * Rendered inline rather than in a portal -- these are panels inside the vouch
 * page and Settings, not modal dialogs.
 */
export function PaymentDialog({
  target,
  onPaid,
  onClose,
}: {
  target: PaymentTarget
  onPaid: (result: unknown) => void
  onClose: () => void
}) {
  const hasWalletStack = useContext(WalletSessionContext) !== null

  return (
    <div className="cut-sm slab space-y-3 p-4">
      <header className="flex flex-wrap items-baseline gap-2">
        <span className="font-display text-[11px] tracking-[0.18em] text-white/80">
          PAY · {target.label}
        </span>
        <span className="flex-1" />
        <span className="font-data text-[11px] text-aqua-500">{cents(target.priceCents)}</span>
      </header>

      <p className="font-data text-[10px] leading-relaxed text-white/55">
        One transfer of {formatSol(target.payment.lamports)} SOL to the Giftro treasury, signed by
        your wallet. The quote is good until{' '}
        {new Date(target.payment.expiresAt * 1000).toLocaleTimeString()}.
      </p>

      <Suspense
        fallback={
          <p className="flex items-center gap-2 font-data text-[10px] text-white/55">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> loading the wallet…
          </p>
        }
      >
        {hasWalletStack ? (
          <PayInner target={target} onPaid={onPaid} onClose={onClose} />
        ) : (
          <WalletProvider>
            <PayInner target={target} onPaid={onPaid} onClose={onClose} />
          </WalletProvider>
        )}
      </Suspense>
    </div>
  )
}

type Phase = 'idle' | 'signing' | 'confirming' | 'done'

function PayInner({
  target,
  onPaid,
  onClose,
}: {
  target: PaymentTarget
  onPaid: (result: unknown) => void
  onClose: () => void
}) {
  const session = useWalletSession()
  const { ready, signer, address, walletAddress, mismatched, connect } = session

  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState('')
  const [connecting, setConnecting] = useState(false)

  const busy = phase === 'signing' || phase === 'confirming'
  const stale = expired(target.payment)

  const pay = async () => {
    if (!signer) return
    if (stale) {
      setError('That quote expired. Start the purchase again for a fresh rate.')
      return
    }

    setPhase('signing')
    setError('')
    try {
      // Lazy: this import is web3.js, and only a payer needs it.
      const { paySolTransfer } = await import('./paySol')
      const signature = await paySolTransfer({
        rpcUrl: target.payment.rpcUrl,
        treasury: target.payment.treasury,
        lamports: target.payment.lamports,
        signer,
      })

      setPhase('confirming')
      const result: ApiResult<unknown> = await api.post(target.verifyPath, {
        signature,
        // Ignored by the vouch route (its id is in the path) and required by
        // the subscription one. One body shape for both.
        purchaseId: target.id,
      })

      if (!result.ok) {
        setError(result.error.message)
        setPhase('idle')
        return
      }

      setPhase('done')
      onPaid(result.value)
    } catch (caught) {
      setError(payErrorMessage(caught))
      setPhase('idle')
    }
  }

  if (!ready) {
    return (
      <p className="flex items-center gap-2 font-data text-[10px] text-white/55">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> finding your wallet…
      </p>
    )
  }

  if (phase === 'done') {
    return (
      <p className="flex items-center gap-2 font-data text-[11px] text-aqua-500">
        <Check className="h-3.5 w-3.5" /> paid and verified
      </p>
    )
  }

  return (
    <div className="space-y-2">
      {mismatched && (
        <p className="cut-sm border border-banana-500/30 bg-banana-500/5 px-3 py-2 font-data text-[10px] leading-relaxed text-banana-500">
          Your wallet is {walletAddress ? shortAddress(walletAddress) : 'on another account'}, but
          this profile belongs to {address ? shortAddress(address) : 'another wallet'}. Switch back
          before paying.
        </p>
      )}

      {error && (
        <p className="flex items-start gap-1.5 font-data text-[10px] leading-relaxed text-pink-500">
          <AlertTriangle className="mt-px h-3 w-3 shrink-0" /> {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {!signer ? (
          <PrimaryButton
            onClick={() => {
              setConnecting(true)
              void connect().finally(() => setConnecting(false))
            }}
            disabled={connecting}
          >
            {connecting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Wallet className="h-3.5 w-3.5" />
            )}
            CONNECT WALLET
          </PrimaryButton>
        ) : (
          <PrimaryButton onClick={() => void pay()} disabled={busy || mismatched || stale}>
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Wallet className="h-3.5 w-3.5" />
            )}
            {phase === 'signing'
              ? 'APPROVE IN YOUR WALLET…'
              : phase === 'confirming'
                ? 'VERIFYING…'
                : stale
                  ? 'QUOTE EXPIRED'
                  : `PAY ${formatSol(target.payment.lamports)} SOL`}
          </PrimaryButton>
        )}

        <SecondaryButton onClick={onClose} disabled={busy}>
          LATER
        </SecondaryButton>
      </div>

      <p className="font-data text-[9px] leading-relaxed text-white/35">
        Nothing is applied until the server has checked this transfer on-chain. If the payment lands
        and verification cannot, the purchase stays visible here to retry -- the signature is the
        receipt.
      </p>
    </div>
  )
}

/** Wallet rejections are the common case and should not read like a crash. */
function payErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (/user rejected|rejected the request|declined|denied/i.test(message)) {
    return 'You cancelled the transfer. Nothing was charged.'
  }
  if (/insufficient|not enough|0x1\b/i.test(message)) {
    return 'Not enough SOL in that wallet to cover the transfer and fees.'
  }
  if (/blockhash|expired|timed out|timeout/i.test(message)) {
    return 'The transaction expired before it confirmed. Nothing was charged -- try again.'
  }
  return message || 'The transfer failed. Nothing was charged.'
}
