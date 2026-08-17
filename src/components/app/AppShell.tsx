// The app surface at /app: search, then whatever this wallet owns.
//
// Search comes first and is never gated — reading Giftro is public, and a
// wallet is only ever needed to *make* something. So the box renders before
// the wallet is even ready, and every wallet state below it is a strip that
// can say "not yet" without taking the page hostage.
//
// Verifying is skippable here, unlike Editor/Onboarding — nothing on this
// page writes anything, so "browse without a session" is a legitimate state
// rather than a dead end. Skipping just means the app cannot yet say which of
// the two verified states applies.

import { useEffect, useState } from 'react'
import { SignInPrompt } from '../auth/SignInPrompt'
import { WalletProvider } from '../providers/WalletProvider'
import { useWalletSession } from '../../hooks/useWalletSession'
import { api } from '../../lib/api/client'
import type { Profile } from '../../lib/db/profile'
import { ArrowRight, Loader2, Sparkles } from '../icons'
import { PrimaryButton, SecondaryButton } from '../forms/controls'
import { AppHeader } from './AppHeader'
import { MyProfileCard } from './MyProfileCard'
import { SearchBox } from '../search/SearchBox'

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
      <main className="relative z-10 mx-auto max-w-2xl px-4 py-12 md:px-6">{children}</main>
    </div>
  )
}

/** The wallet strip under the search box, in every state it can be in. */
function Strip({
  label,
  blurb,
  children,
}: {
  label: string
  blurb: string
  children?: React.ReactNode
}) {
  return (
    <div className="cut-sm border border-white/10 bg-black/30 p-5 text-center">
      <p className="font-display text-[10px] tracking-[0.24em] text-white/40">{label}</p>
      <p className="mx-auto mt-2 max-w-sm text-[13px] leading-relaxed text-white/55">{blurb}</p>
      {children && <div className="mt-5 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  )
}

function Waiting({ message }: { message: string }) {
  return (
    <p className="flex items-center justify-center gap-1.5 py-4 font-data text-[11px] text-white/40">
      <Loader2 className="h-3.5 w-3.5 animate-spin" /> {message}
    </p>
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

  return (
    <Shell address={signedIn ? address : null} onSignOut={signOut}>
      <div className="text-center">
        <h1 className="font-display text-2xl font-bold tracking-tight">SEARCH GIFTRO</h1>
        <p className="mx-auto mt-2 max-w-sm text-[13px] leading-relaxed text-white/55">
          Everyone who has claimed a handle, by name, role or handle. No wallet needed to look.
        </p>
      </div>

      <div className="mx-auto mt-6 max-w-md">
        <SearchBox autoFocus />
      </div>

      <div className="mt-10 border-t border-white/8 pt-8">
        <Wallet
          ready={ready}
          connected={connected}
          signedIn={signedIn}
          skipped={skipped}
          profile={profile}
          profileChecked={profileChecked}
          onConnect={connect}
          onSignIn={signIn}
          onSkip={() => setSkipped(true)}
        />
      </div>
    </Shell>
  )
}

function Wallet({
  ready,
  connected,
  signedIn,
  skipped,
  profile,
  profileChecked,
  onConnect,
  onSignIn,
  onSkip,
}: {
  ready: boolean
  connected: boolean
  signedIn: boolean
  skipped: boolean
  profile: Profile | null
  profileChecked: boolean
  onConnect: () => void
  onSignIn: () => Promise<void>
  onSkip: () => void
}) {
  if (!ready) return <Waiting message="looking for a wallet…" />

  if (!connected) {
    return (
      <Strip
        label="YOUR GIFTRO"
        blurb="Connect a wallet to see the giftro it owns — or to claim a handle and make one."
      >
        <PrimaryButton onClick={onConnect}>CONNECT WALLET</PrimaryButton>
        <a href="/new">
          <SecondaryButton>
            <Sparkles className="h-3.5 w-3.5" /> CLAIM A HANDLE
          </SecondaryButton>
        </a>
      </Strip>
    )
  }

  if (!signedIn && !skipped) {
    return (
      <div className="cut-sm border border-white/10 bg-black/30 p-5 text-center">
        <p className="font-display text-[10px] tracking-[0.24em] text-white/40">YOUR GIFTRO</p>
        <SignInPrompt
          message="Sign a message to prove this wallet is yours, and the app can show what it owns."
          onSignIn={onSignIn}
          onSkip={onSkip}
        />
      </div>
    )
  }

  if (!signedIn) {
    return (
      <Strip
        label="NOT VERIFIED"
        blurb="Search works fine unverified. Verifying is only how the app knows which giftro is yours."
      >
        <SecondaryButton onClick={() => void onSignIn()}>VERIFY WALLET</SecondaryButton>
      </Strip>
    )
  }

  if (!profileChecked) return <Waiting message="checking what this wallet owns…" />

  if (!profile) {
    return (
      <Strip
        label="YOUR GIFTRO"
        blurb="This wallet doesn't own one yet. Take a handle above, or start from scratch."
      >
        <a href="/new">
          <PrimaryButton>
            CLAIM A HANDLE <ArrowRight className="h-3.5 w-3.5" />
          </PrimaryButton>
        </a>
      </Strip>
    )
  }

  return <MyProfileCard profile={profile} />
}

export function AppShell() {
  return (
    <WalletProvider>
      <AppShellInner />
    </WalletProvider>
  )
}
