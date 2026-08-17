// The signed-in surface at /app. Four states, walked in order: no wallet, a
// wallet not yet verified, a verified wallet that already owns a sheet, and
// one that does not yet.
//
// Verifying is skippable here, unlike Editor/Onboarding — nothing on this
// page writes anything, so "browse without a session" is a legitimate state
// rather than a dead end. Skipping just means the app cannot yet say which of
// the two verified states applies, so it falls back to the same connect
// prompt, now asking for a signature instead of a wallet.

import { useEffect, useState } from 'react'
import { WalletGateLoading } from '../auth/WalletGate'
import { SignInPrompt } from '../auth/SignInPrompt'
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
import { ArrowRight, Loader2 } from '../icons'
import { Field, PrimaryButton, TextInput } from '../forms/controls'
import { AppHeader } from './AppHeader'
import { MyProfileCard } from './MyProfileCard'

const HANDLE_REASONS: Record<string, string> = {
  TOO_SHORT: `At least ${HANDLE_MIN_LENGTH} characters.`,
  TOO_LONG: `At most ${HANDLE_MAX_LENGTH} characters.`,
  CHARSET: 'Letters, numbers and hyphens only.',
  EDGE_HYPHEN: "Can't start or end with a hyphen.",
  RESERVED: 'That one is reserved.',
}

function Shell({
  address,
  onSignOut,
  children,
}: {
  address: string | null
  onSignOut: () => void
  children: React.ReactNode
}) {
  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#04040a] text-white">
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="deco-grid absolute inset-0" />
        <div className="deco-scan absolute inset-0 opacity-40" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_25%,#04040a_92%)]" />
      </div>
      <AppHeader address={address} onSignOut={onSignOut} />
      <main className="relative z-10 mx-auto max-w-3xl px-4 py-14 md:px-6">{children}</main>
    </div>
  )
}

function Loading() {
  return (
    <p className="flex items-center justify-center gap-1.5 font-data text-[11px] text-white/40">
      <Loader2 className="h-3.5 w-3.5 animate-spin" /> one sec…
    </p>
  )
}

function Hero({
  title,
  blurb,
  actionLabel,
  onAction,
}: {
  title: string
  blurb: string
  actionLabel: string
  onAction: () => void
}) {
  return (
    <div className="mx-auto max-w-sm text-center">
      <h1 className="font-display text-2xl font-bold tracking-tight">{title}</h1>
      <p className="mt-3 text-[14px] leading-relaxed text-white/60">{blurb}</p>
      <div className="mt-6 flex justify-center">
        <PrimaryButton onClick={onAction}>{actionLabel}</PrimaryButton>
      </div>
    </div>
  )
}

function ClaimHandle() {
  const [handle, setHandle] = useState('')

  const check = validateHandle(handle)
  const error = handle && !check.ok ? (HANDLE_REASONS[check.reason] ?? 'Not usable.') : ''

  const claim = () => {
    if (!check.ok) return
    window.location.href = `/new?handle=${encodeURIComponent(check.handle)}`
  }

  return (
    <div className="mx-auto max-w-sm text-center">
      <h1 className="font-display text-2xl font-bold tracking-tight">CLAIM YOUR HANDLE</h1>
      <p className="mt-3 text-[14px] leading-relaxed text-white/60">
        This wallet doesn't own a sheet yet. Pick the handle it becomes.
      </p>
      <div className="mt-6 text-left">
        <Field label="HANDLE" error={error}>
          <div className="flex items-center gap-0">
            <span className="cut-sm shrink-0 border border-r-0 border-white/12 bg-black/25 px-3 py-2 font-data text-[13px] text-white/35">
              giftro.dev/
            </span>
            <TextInput
              value={handle}
              onChange={(value) => setHandle(normalizeHandle(value))}
              placeholder="your-handle"
              maxLength={HANDLE_MAX_LENGTH}
              autoFocus
            />
          </div>
        </Field>
      </div>
      <div className="mt-5 flex justify-center">
        <PrimaryButton onClick={claim}>
          CONTINUE <ArrowRight className="h-3.5 w-3.5" />
        </PrimaryButton>
      </div>
    </div>
  )
}

function AppShellInner() {
  const { ready, connected, signedIn, address, connect, signIn, signOut } = useWalletSession()
  const [skipped, setSkipped] = useState(false)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [profileChecked, setProfileChecked] = useState(false)

  useEffect(() => {
    let cancelled = false

    void (async () => {
      if (!signedIn) {
        if (!cancelled) {
          setProfile(null)
          setProfileChecked(false)
        }
        return
      }
      const result = await api.get<{ profile: Profile | null }>('/api/auth/session')
      if (!cancelled) {
        setProfile(result.ok ? result.value.profile : null)
        setProfileChecked(true)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [signedIn])

  if (!ready) return <WalletGateLoading />

  if (!connected) {
    return (
      <Shell address={null} onSignOut={signOut}>
        <Hero
          title="YOUR CHARACTER SHEET"
          blurb="Connect a wallet to see what it owns, or claim a handle for it."
          actionLabel="CONNECT WALLET"
          onAction={connect}
        />
      </Shell>
    )
  }

  if (!signedIn && !skipped) {
    return (
      <Shell address={null} onSignOut={signOut}>
        <div className="mx-auto max-w-sm text-center">
          <h1 className="font-display text-2xl font-bold tracking-tight">VERIFY YOUR WALLET</h1>
          <SignInPrompt
            message="Verify the wallet you just connected to see what it owns."
            onSignIn={signIn}
            onSkip={() => setSkipped(true)}
          />
        </div>
      </Shell>
    )
  }

  if (!signedIn) {
    return (
      <Shell address={null} onSignOut={signOut}>
        <Hero
          title="BROWSING ONLY"
          blurb="Without verifying, the app can't tell what this wallet owns. Verify whenever you're ready."
          actionLabel="VERIFY WALLET"
          onAction={signIn}
        />
      </Shell>
    )
  }

  if (!profileChecked) {
    return (
      <Shell address={address} onSignOut={signOut}>
        <Loading />
      </Shell>
    )
  }

  return (
    <Shell address={address} onSignOut={signOut}>
      {profile ? <MyProfileCard profile={profile} /> : <ClaimHandle />}
    </Shell>
  )
}

export function AppShell() {
  return (
    <WalletProvider>
      <AppShellInner />
    </WalletProvider>
  )
}
