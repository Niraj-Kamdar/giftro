// The full-screen state shown in place of a wallet-gated page — onboarding
// and the editor both need "still booting" and "not connected yet", so this
// is shared rather than duplicated per page.

import { Loader2 } from '../icons'
import { PrimaryButton, SecondaryButton } from '../forms/controls'
import { SignInPrompt } from './SignInPrompt'
import { Wordmark } from '../Wordmark'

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
      <p className="mt-6 flex items-center justify-center gap-1.5 font-data text-[11px] text-white/40">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> one sec…
      </p>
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
    </GateShell>
  )
}

/** Wallet connected, no session yet — the SIWS step, full-page. */
export function WalletGateSignIn({
  message,
  onSignIn,
  onSkip,
}: {
  message: string
  onSignIn: () => Promise<void>
  onSkip?: () => void
}) {
  return (
    <GateShell>
      <SignInPrompt message={message} onSignIn={onSignIn} onSkip={onSkip} />
    </GateShell>
  )
}

/** The wallet connected is not the one this page belongs to. */
export function WalletGateMismatch({ message }: { message: string }) {
  return (
    <GateShell>
      <p className="mt-6 text-[14px] leading-relaxed text-white/60">{message}</p>
      <div className="mt-6 flex justify-center">
        <SecondaryButton onClick={() => (window.location.href = '/')}>
          BACK TO GIFTRO
        </SecondaryButton>
      </div>
    </GateShell>
  )
}
