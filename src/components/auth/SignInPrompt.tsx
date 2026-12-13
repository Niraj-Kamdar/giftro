// The ENS-style "Verify your wallet" step: a connected wallet is not yet a
// session, so this is the moment that turns one into the other by signing a
// SIWS message. Skippable — browsing never needs a session, only a
// privileged write does, which is why `onSkip` is optional: a caller that
// omits it (a page you can only reach already needing to save something)
// makes signing in the only way forward.
//
// `onSwitchWallet` is not optional in the same way. Without a skip this screen
// is the whole page, and a wallet is a thing people connect the wrong one of —
// so leaving it out means the only way out of a wrong wallet is the browser's
// back button.

import { useState } from 'react'
import { Loader2, Wallet } from '../icons'
import { FormError, PrimaryButton, SecondaryButton } from '../forms/controls'
import { shortAddress } from '../../hooks/useWalletSession'

export function SignInPrompt({
  message,
  address,
  onSignIn,
  onSwitchWallet,
  onSkip,
  signingIn = false,
}: {
  message: string
  /** The connected wallet, when it is known — see below for why it is shown. */
  address?: string | null
  onSignIn: () => Promise<void>
  /** Drop this wallet and reopen the picker. May reject. */
  onSwitchWallet?: () => Promise<unknown>
  onSkip?: () => void
  /** A sign-in already in flight, including one nobody pressed for. */
  signingIn?: boolean
}) {
  const [pressed, setPressed] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [error, setError] = useState('')

  // A sign-in running without a press is the embedded wallet signing itself
  // in: there is no popup to go and look at, so saying so would send somebody
  // hunting for a window that is never going to open.
  const busy = pressed || signingIn || switching

  const handleSignIn = async () => {
    setPressed(true)
    setError('')
    try {
      await onSignIn()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify your wallet. Try again.')
      setPressed(false)
    }
  }

  // The picker opening is not the end of this: it can be dismissed, which
  // lands back here on the wallet we just disconnected. Nothing to report —
  // only a failure to let go of the old one is worth a message.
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
    <>
      <p className="mt-6 text-[14px] leading-relaxed text-white/60">{message}</p>

      {/* Which wallet, in full-enough detail to recognise. Without it "verify
          your wallet" is a question nobody can answer after a refresh, when
          the wallet reconnected by itself and there is nothing on screen
          saying which one it picked. */}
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
        <PrimaryButton onClick={handleSignIn} disabled={busy}>
          {pressed || signingIn ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />{' '}
              {pressed ? 'CHECK YOUR WALLET' : 'SIGNING YOU IN'}
            </>
          ) : (
            'VERIFY WALLET'
          )}
        </PrimaryButton>
        {onSkip && (
          <SecondaryButton onClick={onSkip} disabled={busy}>
            SKIP FOR NOW
          </SecondaryButton>
        )}
      </div>

      {onSwitchWallet && (
        <>
          <button
            type="button"
            onClick={() => void handleSwitch()}
            disabled={busy}
            className="mt-5 font-data text-[10px] tracking-[0.14em] text-white/55 transition hover:text-white/70 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {switching ? 'DISCONNECTING…' : 'USE A DIFFERENT WALLET'}
          </button>
          {/* Said out loud because the button above genuinely cannot do it,
              and a different account looks like a different wallet from here. */}
          <p className="mt-2 font-data text-[10px] leading-relaxed text-white/55">
            Wrong account in the same wallet? Switch it there — we'll follow.
          </p>
        </>
      )}
    </>
  )
}
