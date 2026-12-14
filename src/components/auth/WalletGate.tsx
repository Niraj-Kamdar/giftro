// The full-screen state shown in place of a wallet-gated page — onboarding
// and the editor both need "still booting" and "not connected yet", so this
// is shared rather than duplicated per page.

import { useState } from 'react'
import { Loader2, Wallet } from '../icons'
import { FormError, PrimaryButton, SecondaryButton } from '../forms/controls'
import { Skeleton } from '../ui/Skeleton'
import { SignInPrompt } from './SignInPrompt'
import { Wordmark } from '../Wordmark'
import { shortAddress } from '../../hooks/useWalletSession'

function GateShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-x-hidden bg-[#04040a] text-white">
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="deco-grid absolute inset-0" />
        <div className="deco-scan absolute inset-0 opacity-40" />
      </div>
      <div className="relative z-10 max-w-sm px-4 text-center">
        <Wordmark className="mx-auto" />
        {children}
      </div>
    </div>
  )
}

export function WalletGateLoading() {
  return (
    <GateShell>
      {/* The shape of what is coming (a line of copy, then a button) rather
          than a spinner: it reads as the page loading, not as a stall. */}
      <div className="mt-6 flex flex-col items-center gap-3" aria-busy="true">
        <span role="status" className="sr-only">
          Loading your wallet…
        </span>
        <Skeleton className="h-3 w-60 max-w-full" />
        <Skeleton className="h-3 w-44 max-w-full" />
        <Skeleton className="mt-3 h-11 w-40" />
      </div>
    </GateShell>
  )
}

export function WalletGateConnect({
  message,
  onConnect,
}: {
  message: string
  onConnect: () => void
}) {
  return (
    <GateShell>
      <p className="mt-6 text-[14px] leading-relaxed text-white/60">{message}</p>
      <div className="mt-6 flex justify-center">
        <PrimaryButton onClick={onConnect}>CONNECT WALLET</PrimaryButton>
      </div>
      <p className="mt-3 font-data text-[10px] leading-relaxed text-white/45">
        No wallet installed? The picker can make you one from an email instead.
      </p>
    </GateShell>
  )
}

/** Wallet connected, no session yet — the SIWS step, full-page. */
export function WalletGateSignIn({
  message,
  address,
  onSignIn,
  onSwitchWallet,
  onSkip,
  signingIn,
}: {
  message: string
  address?: string | null
  onSignIn: () => Promise<void>
  onSwitchWallet?: () => Promise<unknown>
  onSkip?: () => void
  signingIn?: boolean
}) {
  return (
    <GateShell>
      <SignInPrompt
        message={message}
        address={address}
        onSignIn={onSignIn}
        onSwitchWallet={onSwitchWallet}
        onSkip={onSkip}
        signingIn={signingIn}
      />
    </GateShell>
  )
}

/**
 * The wallet connected is not the one this page belongs to.
 *
 * The screen that most needs a way to change wallets, and the one where it was
 * missing longest: being told the wrong wallet is connected and then offered
 * only a link home is an answer to a question nobody asked.
 */
export function WalletGateMismatch({
  message,
  address,
  onSwitchWallet,
}: {
  message: string
  address?: string | null
  onSwitchWallet?: () => Promise<unknown>
}) {
  const [switching, setSwitching] = useState(false)
  const [error, setError] = useState('')

  const handleSwitch = async () => {
    if (!onSwitchWallet) return
    setSwitching(true)
    setError('')
    try {
      await onSwitchWallet()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not disconnect that wallet.')
    }
    setSwitching(false)
  }

  return (
    <GateShell>
      <p className="mt-6 text-[14px] leading-relaxed text-white/60">{message}</p>
      {address && (
        <p className="mt-3 font-data text-[11px] text-white/55">
          <Wallet className="mr-1.5 inline h-3 w-3 align-[-1px]" />
          {shortAddress(address)}
        </p>
      )}
      {error && (
        <div className="mt-4">
          <FormError message={error} />
        </div>
      )}
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {onSwitchWallet && (
          <PrimaryButton onClick={() => void handleSwitch()} disabled={switching}>
            {switching ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> DISCONNECTING…
              </>
            ) : (
              'USE A DIFFERENT WALLET'
            )}
          </PrimaryButton>
        )}
        <SecondaryButton disabled={switching} onClick={() => (window.location.href = '/')}>
          BACK TO GIFTRO
        </SecondaryButton>
      </div>
    </GateShell>
  )
}
