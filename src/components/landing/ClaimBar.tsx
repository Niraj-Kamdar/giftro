// The landing page's one job, now wallet-first: connecting and signing in
// either signs up (no profile yet — the typed handle carries into /new) or
// signs in (the wallet already owns a profile — straight to editing it, the
// typed handle ignored). Validates the handle locally; availability is still
// checked on /new, so a second debounced lookup here would just duplicate it.
//
// Claiming a handle is a write, so it needs a session, not just a connected
// wallet — there is no "skip for now" here the way there is on a page you can
// merely browse.

import { useState, type FormEvent } from 'react'
import { useLogin } from '@privy-io/react-auth'
import { ArrowRight } from '../icons'
import { WalletProvider } from '../providers/WalletProvider'
import { useWalletSession } from '../../hooks/useWalletSession'
import { api } from '../../lib/api/client'
import type { Profile } from '../../lib/db/profile'
import {
  HANDLE_MAX_LENGTH,
  HANDLE_MIN_LENGTH,
  normalizeHandle,
  validateHandle,
} from '../../lib/validation/handle'

const REASONS: Record<string, string> = {
  TOO_SHORT: `At least ${HANDLE_MIN_LENGTH} characters.`,
  TOO_LONG: `At most ${HANDLE_MAX_LENGTH} characters.`,
  CHARSET: 'Letters, numbers and hyphens only.',
  EDGE_HYPHEN: "Can't start or end with a hyphen.",
  RESERVED: 'That one is reserved.',
}

function ClaimBarForm() {
  const [handle, setHandle] = useState('')
  const [touched, setTouched] = useState(false)
  const [routing, setRouting] = useState(false)
  const [error, setError] = useState('')
  const { ready, connected, signedIn, signIn } = useWalletSession()

  const check = validateHandle(handle)
  const fieldError = touched && handle && !check.ok ? (REASONS[check.reason] ?? 'Not usable.') : ''

  // A wallet that already owns a profile signs in to it, regardless of what
  // is typed here — the handle field only matters for a wallet claiming one
  // for the first time.
  const route = async () => {
    const session = await api.get<{ profile: Profile | null }>('/api/auth/session')
    const owned = session.ok ? session.value.profile : null

    window.location.href = owned
      ? `/${owned.handle}/edit`
      : check.ok
        ? `/new?handle=${encodeURIComponent(check.handle)}`
        : '/new'
  }

  const verifyThenRoute = async () => {
    setRouting(true)
    setError('')
    try {
      await signIn()
      await route()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify your wallet. Try again.')
      setRouting(false)
    }
  }

  const { login } = useLogin({ onComplete: () => void verifyThenRoute() })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setTouched(true)
    if (handle && !check.ok) return

    if (signedIn) {
      setRouting(true)
      void route()
    } else if (connected) {
      void verifyThenRoute()
    } else {
      login()
    }
  }

  return (
    <form onSubmit={submit} className="w-full max-w-lg">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="flex flex-1 items-center">
          <span className="cut-sm shrink-0 border border-r-0 border-white/12 bg-black/40 px-3 py-3 font-data text-[14px] text-white/35">
            giftro.dev/
          </span>
          <input
            type="text"
            value={handle}
            onChange={(event) => setHandle(normalizeHandle(event.target.value))}
            onBlur={() => setTouched(true)}
            placeholder="your-handle"
            maxLength={HANDLE_MAX_LENGTH}
            aria-label="Choose your handle"
            className="cut-sm w-full border border-white/12 bg-black/40 px-3 py-3 font-data text-[14px] text-white placeholder-white/25 outline-none transition focus:border-lavender-500 focus:shadow-[0_0_0_1px_#9b5de5]"
          />
        </div>
        <button
          type="submit"
          disabled={!ready || routing}
          className="cut-sm flex shrink-0 items-center justify-center gap-2 bg-gradient-to-r from-aqua-500 via-sky-500 to-lavender-500 px-5 py-3 font-display text-[11px] font-semibold tracking-[0.2em] text-black transition hover:brightness-110 disabled:opacity-50"
        >
          {routing ? 'ONE SEC…' : connected && !signedIn ? 'VERIFY WALLET' : 'CLAIM IT'}{' '}
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
      <p className={`mt-2 font-data text-[11px] ${fieldError || error ? 'text-pink-500' : 'text-white/30'}`}>
        {fieldError ||
          error ||
          'Connect a wallet to claim your handle. Viewing a sheet never needs one.'}
      </p>
    </form>
  )
}

export function ClaimBar() {
  return (
    <WalletProvider>
      <ClaimBarForm />
    </WalletProvider>
  )
}
