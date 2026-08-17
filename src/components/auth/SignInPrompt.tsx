// The ENS-style "Verify your wallet" step: a connected wallet is not yet a
// session, so this is the moment that turns one into the other by signing a
// SIWS message. Skippable — browsing never needs a session, only a
// privileged write does, which is why `onSkip` is optional: a caller that
// omits it (a page you can only reach already needing to save something)
// makes signing in the only way forward.

import { useState } from 'react'
import { Loader2 } from '../icons'
import { FormError, PrimaryButton, SecondaryButton } from '../forms/controls'

export function SignInPrompt({
  message,
  onSignIn,
  onSkip,
}: {
  message: string
  onSignIn: () => Promise<void>
  onSkip?: () => void
}) {
  const [signing, setSigning] = useState(false)
  const [error, setError] = useState('')

  const handleSignIn = async () => {
    setSigning(true)
    setError('')
    try {
      await onSignIn()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify your wallet. Try again.')
      setSigning(false)
    }
  }

  return (
    <>
      <p className="mt-6 text-[14px] leading-relaxed text-white/60">{message}</p>
      {error && (
        <div className="mt-4">
          <FormError message={error} />
        </div>
      )}
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <PrimaryButton onClick={handleSignIn} disabled={signing}>
          {signing ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> CHECK YOUR WALLET
            </>
          ) : (
            'VERIFY WALLET'
          )}
        </PrimaryButton>
        {onSkip && (
          <SecondaryButton onClick={onSkip} disabled={signing}>
            SKIP FOR NOW
          </SecondaryButton>
        )}
      </div>
    </>
  )
}
