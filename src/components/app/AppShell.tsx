// The app surface at /app: search, then whatever this wallet owns.
//
// Search comes first and is never gated — reading Giftro is public, and a
// wallet is only ever needed to *make* something. So the box is the page: it
// sits in the middle, it is the largest thing on it, and it renders before the
// wallet is even ready.
//
// The wallet moved to the header, where every other app puts it. What is left
// down here is one quiet line about what this wallet owns — or, once there is
// something to show, the card for it.

import { useEffect, useState } from 'react'
import { WalletProvider } from '../providers/WalletProvider'
import { useWalletSession } from '../../hooks/useWalletSession'
import { api } from '../../lib/api/client'
import type { Profile } from '../../lib/db/profile'
import { Dices } from '../icons'
import { AppHeader } from './AppHeader'
import { MyProfileCard } from './MyProfileCard'
import { SearchBox } from '../search/SearchBox'

/** A quiet line under the search box. Never a box — the box is the search box. */
function Aside({ children }: { children: React.ReactNode }) {
  return <p className="text-center font-data text-[11px] text-white/35">{children}</p>
}

function Link({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} className="text-aqua-500 transition hover:text-aqua-500/70">
      {children}
    </a>
  )
}

function AppShellInner() {
  const { ready, connected, signedIn, address, connect, signIn, signOut } = useWalletSession()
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
    <div className="relative min-h-screen overflow-x-hidden bg-[#04040a] text-white">
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="deco-grid absolute inset-0" />
        <div className="deco-scan absolute inset-0 opacity-40" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_35%,rgba(0,245,212,0.10),transparent_60%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_25%,#04040a_92%)]" />
      </div>

      <AppHeader
        ready={ready}
        connected={connected}
        signedIn={signedIn}
        address={address}
        onConnect={connect}
        onSignIn={signIn}
        onSignOut={signOut}
      />

      <main className="relative z-10 mx-auto flex min-h-[calc(100dvh-57px)] max-w-2xl flex-col justify-center px-4 py-12 md:px-6">
        <div className="text-center">
          <span className="cut-sm inline-flex items-center gap-1.5 border border-aqua-500/35 bg-aqua-500/8 px-2.5 py-1 font-display text-[9px] tracking-[0.2em] text-aqua-500">
            GIFTRO.FUN · THE SOLANA DIRECTORY
          </span>
          <h1 className="mt-5 font-display text-3xl font-bold tracking-tight md:text-5xl">
            Who are you <span className="text-lavender-500">looking for</span>?
          </h1>
        </div>

        <div className="mt-8">
          <SearchBox
            autoFocus
            size="xl"
            placeholder="a name, a role, or the handle you want"
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 font-data text-[11px] text-white/30">
          <span>no wallet needed to look</span>
          <a
            href="/random"
            className="inline-flex items-center gap-1.5 text-white/45 transition hover:text-lavender-500"
          >
            <Dices className="h-3.5 w-3.5" /> surprise me
          </a>
        </div>

        <div className="mt-12">
          <Mine
            ready={ready}
            connected={connected}
            signedIn={signedIn}
            profile={profile}
            profileChecked={profileChecked}
          />
        </div>
      </main>
    </div>
  )
}

/** What this wallet owns — one line, until there is a real thing to show. */
function Mine({
  ready,
  connected,
  signedIn,
  profile,
  profileChecked,
}: {
  ready: boolean
  connected: boolean
  signedIn: boolean
  profile: Profile | null
  profileChecked: boolean
}) {
  if (!ready) return null

  if (!connected) {
    return (
      <Aside>
        got one already? connect your wallet up there — or{' '}
        <Link href="/new">claim a handle</Link>
      </Aside>
    )
  }

  if (!signedIn) {
    return <Aside>verify your wallet up there and this is where your giftro lands</Aside>
  }

  if (!profileChecked) return <Aside>checking what this wallet owns…</Aside>

  if (!profile) {
    return (
      <Aside>
        this wallet doesn't own a giftro yet — <Link href="/new">make one</Link>
      </Aside>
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
